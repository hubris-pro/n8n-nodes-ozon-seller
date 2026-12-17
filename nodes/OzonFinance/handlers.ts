import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError, sleep } from 'n8n-workflow';
import { ozonBody } from '../shared/api';
import { buildBody, getPath, parameterSource } from '../shared/body';
import type { CatalogOperation } from '../shared/catalog/types';
import type { OperationHandler } from '../shared/execute';
import { downloadItem } from '../shared/execute';
import type { ExtraProperties } from '../shared/properties';

export const REPORT_INFO_PATH = '/v1/report/info';
/** Pause between checks of a report that is being generated. */
export const REPORT_POLL_MS = 5000;

export type ReportStatus = 'waiting' | 'processing' | 'success' | 'failed';

/** The report code from the answer of a report creation method. */
export function reportCode(answer: unknown): string | undefined {
	const code = getPath(answer, 'result.code') ?? getPath(answer, 'code');
	return typeof code === 'string' && code ? code : undefined;
}

async function reportInfo(ctx: IExecuteFunctions, code: string, itemIndex: number) {
	const answer = await ozonBody<IDataObject>(ctx, {
		path: REPORT_INFO_PATH,
		body: { code },
		itemIndex,
	});
	return (answer.result ?? answer) as IDataObject;
}

/**
 * Waits until Ozon has generated a report. Resolves with the report info on success, rejects when
 * Ozon reports a failure or when the time is up.
 */
export async function waitForReport(
	ctx: IExecuteFunctions,
	code: string,
	itemIndex: number,
	timeoutMs: number,
	pollMs = REPORT_POLL_MS,
): Promise<IDataObject> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const info = await reportInfo(ctx, code, itemIndex);
		const status = String(info.status ?? '') as ReportStatus;
		if (status === 'success') return info;
		if (status === 'failed') {
			throw new NodeOperationError(
				ctx.getNode(),
				`Ozon could not generate the report: ${String(info.error || 'no reason given')}`,
				{ itemIndex, description: `Report code: ${code}` },
			);
		}
		if (Date.now() + pollMs > deadline) {
			throw new NodeOperationError(
				ctx.getNode(),
				`The report is not ready after ${Math.round(timeoutMs / 60000)} min (status: ${status || 'unknown'})`,
				{
					itemIndex,
					description: `Get it later with Report → Get and the report code ${code}, or allow a longer wait.`,
				},
			);
		}
		await sleep(pollMs);
	}
}

const REPORT_FILE: CatalogOperation['output'] = {
	kind: 'binary',
	mime: 'application/octet-stream',
	fileName: 'report.xlsx',
	urlPath: 'file',
};

/** Report → create: asks Ozon for a report, waits for it and downloads the file. */
const createReport: OperationHandler = async (ctx, itemIndex, op) => {
	const answer = await ozonBody<unknown>(ctx, {
		path: op.path,
		body: buildBody(op, parameterSource(ctx, itemIndex)),
		write: op.write,
		premium: op.premium,
		itemIndex,
	});
	const code = reportCode(answer);
	const wait = ctx.getNodeParameter('waitForReport', itemIndex, true) as boolean;
	if (!code || !wait) {
		return [{ json: { ...(answer as IDataObject), code }, pairedItem: { item: itemIndex } }];
	}
	const minutes = ctx.getNodeParameter('waitMinutes', itemIndex, 5) as number;
	const info = await waitForReport(ctx, code, itemIndex, Math.max(1, minutes) * 60_000);
	const download = ctx.getNodeParameter('downloadFile', itemIndex, true) as boolean;
	const url = typeof info.file === 'string' ? info.file : '';
	if (!download || !url) {
		return [{ json: info, pairedItem: { item: itemIndex } } as INodeExecutionData];
	}
	return [await downloadItem(ctx, itemIndex, { ...op, output: REPORT_FILE }, url, info)];
};

/** Hand-written operations of this node, by catalog `custom` name or "resource.operation". */
export const HANDLERS: Record<string, OperationHandler> = { createReport };

/** Parameters the hand-written operations add. */
export const EXTRA_PROPERTIES: ExtraProperties = {
	createReport: [
		{
			displayName: 'Wait for Report',
			name: 'waitForReport',
			type: 'boolean',
			default: true,
			description:
				'Whether to wait until Ozon has generated the report. Otherwise the node returns the report code for Report → Get.',
		},
		{
			displayName: 'Max Wait (Minutes)',
			name: 'waitMinutes',
			type: 'number',
			typeOptions: { minValue: 1, maxValue: 60 },
			default: 5,
			description: 'How long to wait for the report before failing',
			displayOptions: { show: { waitForReport: [true] } },
		},
		{
			displayName: 'Download File',
			name: 'downloadFile',
			type: 'boolean',
			default: true,
			description: 'Whether to download the report file and put it in a binary field',
			displayOptions: { show: { waitForReport: [true] } },
		},
		{
			displayName: 'Put Output File in Field',
			name: 'binaryPropertyName',
			type: 'string',
			default: 'data',
			required: true,
			description: 'Name of the output binary field to put the file in',
			displayOptions: { show: { waitForReport: [true], downloadFile: [true] } },
		},
	],
};
