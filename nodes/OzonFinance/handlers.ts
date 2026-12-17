import type { ExtraProperties } from '../shared/properties';
import type { OperationHandler } from '../shared/execute';

/** Hand-written operations of this node, by "resource.operation". */
export const HANDLERS: Record<string, OperationHandler> = {};

/** Parameters the hand-written operations add, by "resource.operation". */
export const EXTRA_PROPERTIES: ExtraProperties = {};
