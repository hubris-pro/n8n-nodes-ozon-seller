# n8n-nodes-ozon-seller

[English version](README.md)

Ноды n8n для [Seller API Ozon](https://docs.ozon.ru/api/seller/). Они покрывают весь API, доступный продавцу (451 метод): товары и контент, цены, остатки, акции, отзывы, вопросы, чат с покупателями, заказы FBS, rFBS и FBO, этикетки и документы отгрузки, возвраты, поставки, склады, финансы, отчёты и аналитику. Вебхук-триггер реагирует на push-уведомления Ozon, а триггер-опрос следит за отзывами, вопросами и другими списками, о которых Ozon не уведомляет.

Каждая нода работает в воркфлоу сама по себе и как инструмент AI Agent в n8n.

- [Установка](#установка)
- [Ключ API](#ключ-api)
- [Ноды](#ноды)
- [Триггеры](#триггеры)
- [Роли ключа](#роли-ключа)
- [Подписки и лимиты](#подписки-и-лимиты)
- [Примеры](#примеры)
- [Метка запросов](#метка-запросов)
- [Совместимость](#совместимость)

## Установка

В n8n откройте **Settings → Community Nodes → Install**, введите `n8n-nodes-ozon-seller` и подтвердите. Подробнее в [руководстве n8n](https://docs.n8n.io/integrations/community-nodes/installation/).

## Ключ API

Все ноды используют одни креды, **Ozon Seller API**:

1. В кабинете продавца откройте **Настройки → Seller API**.
2. Скопируйте **Client ID**.
3. Нажмите **Сгенерировать ключ**, назовите его и выберите роли под ваши сценарии (см. [Роли ключа](#роли-ключа)). Роль «Администратор» открывает все методы. В цели использования выберите внешний сервис и впишите его название (см. [Метка запросов](#метка-запросов)).
4. Скопируйте ключ. Ozon показывает его один раз, ключ действует 3 месяца. Потом выпустите новый и обновите креды.

Проверка кредов вызывает `/v1/roles`: метод работает с ключом любой роли.

## Ноды

| Нода | Для чего | Ресурсы |
| --- | --- | --- |
| **Ozon Seller** | Товары и покупатели | Account, Barcode, Category, Certificate, Chat, Discount Request, Marking, Ozon Promotion, Price, Pricing Strategy, Product, Push Notification URL, Question, Review, Review Collection, Seller Promotion, Seller Rating, Stock |
| **Ozon Orders** | Заказы и доставка | Digital Posting, FBO Posting, FBS Assembly, FBS Cargo Place, FBS Posting, FBS Shipment, Ozon Logistics Delivery, Ozon Logistics Order, Pass, Receipt, Return, Return Shipment, rFBS Cancellation, rFBS Delivery, rFBS Return |
| **Ozon Supply** | Склады и поставки | Delivery Polygon, FBO Cargo Place, FBO Removal, FBO Supply Act, FBO Supply Draft, FBO Supply Order, FBO Transport Cargo Place, FBP Draft, FBP Supply, FBS Warehouse Setup, rFBS Warehouse Setup, Warehouse |
| **Ozon Finance** | Деньги и цифры | Analytics, Finance, Invoice, Report, Search Query |

Как работают ноды:

- **Списки** возвращают по одному item на элемент. У методов с пагинацией есть **Return All** и **Limit**. Нода сама листает курсоры, `last_id`, смещения и страницы Ozon и учитывает размеры страниц, которые принимает каждый метод.
- **Поля** повторяют документацию Ozon. Обязательные видны сразу, необязательные лежат в **Additional Fields**, **Filters** и похожих коллекциях. Списки ID вводятся через запятую. Даты без часового пояса читаются в часовом поясе воркфлоу и уходят в Ozon в UTC. Глубоко вложенные структуры (например, характеристики товара) задаются JSON-ом, пример есть в описании поля.
- **Файлы** становятся бинарными данными: этикетки FBS, акты и накладные, чеки, штрихкоды возвратов, документы грузомест. Если Ozon отвечает ссылкой (задания на этикетки, отчёты, промокоды, этикетки грузомест), опция **Download File** скачивает файл.
- **Отчёты** (Ozon Finance → Report → любой метод создания) ждут, пока Ozon сформирует отчёт, и скачивают его. Выключите **Wait for Report**, чтобы получить только код отчёта.
- **Chat → Send File** берёт файл из входного бинарного поля.
- **Ошибки** объясняют, что делать: у ключа нет роли, кабинет заблокирован, нужна подписка, превышен лимит и когда повторить. Запросы на чтение нода повторяет после ошибки сервера или короткого ожидания лимита. Запросы, которые меняют данные, не повторяются никогда.

Описания нод собраны из официальных документов Seller API Ozon (OpenAPI от 17 декабря 2026). Устаревшие методы, у которых есть новая версия, не включены, как и методы, которые Ozon уже отключил (например, старый список транзакций: вместо него Finance → начисления).

## Триггеры

**Ozon Seller Trigger** запускает воркфлоу по push-уведомлениям Ozon. События: новые сообщения в чате (а также правка, прочтение и закрытие чата), новые, отменённые и изменённые отправления FBS/rFBS и FBO, заказы Ozon Логистики, создание и изменение товаров, изменение остатков.

- При активации триггер сам подключает свой URL в кабинете продавца через API Ozon, а при выключении удаляет его. n8n должен быть доступен из интернета по HTTPS.
- Ozon отправляет каждый тип уведомлений только на один URL. Если выбранный тип уже уходит в другой сервис (например, в CRM), активация завершится ошибкой и назовёт этот URL. Включите **Take Over Events**, чтобы перенести типы сюда; другой сервис перестанет их получать.
- Ozon не подписывает уведомления. В адресе вебхука есть случайный ID; можно также включить **Only Ozon IP Addresses** (195.34.21.0/24, 185.73.192.0/22, 91.223.93.0/24). За обратным прокси задайте `N8N_PROXY_HOPS`, чтобы n8n видел настоящий адрес.
- Триггер сразу отвечает на проверку соединения Ozon (`TYPE_PING`) и на каждое уведомление, как требует Ozon.

**Ozon Seller Poll Trigger** опрашивает Ozon по расписанию. События: новые отзывы, новые вопросы, чаты с новыми сообщениями, новые отправления FBS и FBO, новые возвраты, заявки на отмену rFBS, ждущие решения, новые заявки на скидку. Первый опрос после активации только запоминает то, что уже есть. Ручной запуск показывает последний элемент, чтобы было видно формат данных.

## Роли ключа

Ozon открывает каждый метод определённым ролям API-ключа. Описание операции в n8n начинается с нужной роли, а ошибка «доступ запрещён» называет роль, которую надо добавить ключу. Роль Admin открывает всё, Admin read only открывает всё чтение. Узкие роли:

| Нода | Ресурсы | Чтение | Запись |
| --- | --- | --- | --- |
| Ozon Seller | Product, Price, Stock, Marking | Product read-only | Product (остатки: Product или Stocks) |
| Ozon Seller | Review, Review Collection | Review read only | Review |
| Ozon Seller | Question | Question read only | Question |
| Ozon Seller | Chat | Chat read-only | Chat |
| Ozon Seller | Ozon Promotion, Seller Promotion | Actions read-only | Actions |
| Ozon Seller | Discount Request | Actions read-only или Want discount | Want discount |
| Ozon Seller | Pricing Strategy | Pricing strategy read-only | Pricing strategy |
| Ozon Seller | Certificate | Certification read-only | Certification |
| Ozon Seller | Barcode | - | Barcode |
| Ozon Seller | Push Notification URL | Notification | Notification |
| Ozon Seller | Account, Seller Rating, Category | Company, Rating, Description Category | - |
| Ozon Orders | FBS Posting, FBS Shipment, FBS Assembly, FBS Cargo Place, rFBS Delivery | Posting FBS read-only (часть: Posting FBS) | Posting FBS |
| Ozon Orders | FBO Posting, Digital Posting | Posting FBO | Posting FBO |
| Ozon Orders | Return, Return Shipment, rFBS Return | Returns read-only (часть: Returns) | Returns |
| Ozon Orders | rFBS Cancellation | Cancelation read-only | Cancelation |
| Ozon Orders | Ozon Logistics Order, Ozon Logistics Delivery | Admin | Admin |
| Ozon Supply | FBO Supply Order, Draft, Act, Cargo Place, Transport Cargo Place | Supply order ReadOnly | Supply order |
| Ozon Supply | FBP Draft, FBP Supply | FBP read-only | FBP, FBP draft или FBP order |
| Ozon Supply | Warehouse, FBS Warehouse Setup, rFBS Warehouse Setup | Warehouse | Warehouse |
| Ozon Supply | Delivery Polygon | Poligon | Poligon |
| Ozon Finance | Finance, Analytics, Search Query, Report | Report | Report |
| Ozon Finance | Invoice | Admin read only | Invoice |

Роль read-only открывает только чтение, полная роль с тем же названием открывает и чтение, и запись. Проверка кредов вызывает `/v1/roles`: метод работает с ключом любой роли.

## Подписки и лимиты

Часть методов Ozon работает только с платной подпиской в кабинете продавца. В n8n у такой операции после названия стоит «(Premium)» — и в списке операций, и в списке действий при добавлении ноды, описание начинается с нужной подписки, а под операцией появляется заметка о ней; ресурсы «Review» и «Question» называют подписку прямо в списке ресурсов.

| Нода | Ресурс | Операции | Нужно |
| --- | --- | --- | --- |
| Ozon Seller | Review | все: Get Many, Get, Count by Status, Reply, Get Comments, Delete Comment, Change Status | «Управление отзывами» или Premium Pro |
| Ozon Seller | Question | все: Get Many, Get, Count by Status, Answer, Get Answers, Delete Answer, Change Status, Get Top Products | Premium Plus |
| Ozon Seller | Chat | Send Message, Send File, Start, Mark as Read | Premium Plus или Premium Pro |
| Ozon Seller | Price | Get Details on Product Prices | Premium Pro |
| Ozon Finance | Finance | Sales Report per Day | Premium Plus или Premium Pro |
| Ozon Finance | Analytics | Get Category Comparison Information | Premium Pro |
| Ozon Finance | Search Query | Get List of Popular Search Queries, Get List of Search Queries by Text | Premium Pro |

Три операции аналитики работают и без подписки, но отдают урезанные данные: Analytics Data (большинство метрик и группировок требуют Premium Plus или Premium Pro), Get Details on Your Product Queries, Get Query Details by Product. Об этом говорит их заметка; пометки «(Premium)» у них нет.

Без подписки Ozon отказывает в запросе, а нода подсказывает, какую подписку подключить.

Ozon разрешает 50 запросов в секунду на Client ID, у некоторых методов лимиты ниже. Правила чата от Ozon: по FBO писать можно в течение 48 часов после последнего сообщения покупателя; по FBS и rFBS — после оплаты и до 72 часов после доставки.

## Примеры

- **Ответы на отзывы с ИИ.** Ozon Seller Poll Trigger (New Review) → AI Agent с промптом о ваших товарах → Ozon Seller → Review → Reply.
- **Поддержка в чате.** Ozon Seller Trigger (New Chat Message) → AI Agent с Ozon Seller как инструментом (Chat → Get History, Product → Get Details, FBS Posting → Get) → Chat → Send Message.
- **Этикетки для новых заказов.** Ozon Seller Trigger (New Shipment) → Ozon Orders → FBS Posting → Get Labels → PDF на принтер или в мессенджер.
- **Ежедневные финансы.** Расписание → Ozon Finance → Finance → Get Accruals by Day → таблица.
- **Цены из таблицы.** Строки таблицы → Ozon Seller → Price → Update.

## Метка запросов

Заголовка для пометки интеграции у Ozon нет. При создании ключа выберите цель «для внешнего сервиса или приложения» и впишите название сервиса: так в кабинете видно, какая интеграция использует ключ. Сервисы из раздела «Сервисы для бизнеса» подключаются через OAuth-приложения Ozon, а не через ключи; эти ноды работают с ключами.

## Совместимость

Собрано на `@n8n/node-cli`, проверено на n8n 2.x. Зависимостей времени выполнения нет.

## Сопровождение

[Wildbots](https://wildbots.ru), команда Hubris. Вопросы и идеи: [GitHub](https://github.com/hubris-pro/n8n-nodes-ozon-seller/issues).

## Лицензия

[MIT](LICENSE.md)
