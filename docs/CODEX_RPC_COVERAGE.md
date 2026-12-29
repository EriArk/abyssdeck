# Покрытие RPC Codex в AbyssDeck

Срез исходного кода на 29 декабря 2026 года. [Версия Codex](CURRENT_STATUS.md#linux-desktop-and-codex-capabilities-2026-12-26) — `0.180.0-alpha.5.1`. Результаты проверок и установки приведены [отдельно](CURRENT_STATUS.md).

Сравниваются имена из `oneOf[].properties.method.enum` двух локальных файлов. В `.local/qa-1229/schema/ClientRequest.json` есть **111** стабильных методов. В `.local/qa-1229/experimental/ClientRequest.json` есть все 111 и ещё **86** экспериментальных. Метка относится к методу целиком. Например, стабильный запрос ветвления использует экспериментальный параметр `deferGoalContinuation`.

| Схема | Есть | Частично | Отдельно | Нет | Всего |
| --- | --- | --- | --- | --- | --- |
| Стабильная (С) | 46 | 13 | 37 | 15 | 111 |
| Только расширенная (Э) | 19 | 8 | 43 | 16 | 86 |
| Всего | **65** | **21** | **80** | **31** | **197** |

- **Есть** — вызов встроен в указанный сценарий Hub или интерфейса. Охват всех необязательных полей не подразумевается.
- **Частично** — вызов ограничен частью данных, узким сценарием, резервным путём или служебной проверкой.
- **Отдельно** — самостоятельная функция Codex вне текущей интеграции. Если у AbyssDeck есть свой механизм, он указан в таблице.
- **Нет** — в AbyssDeck нет вызова для этой задачи. Доступность метода в самом Codex по исходникам Hub определить нельзя.

Браузер работает через [API Hub](../apps/hub/src/app.ts). В счёт вошли исходящие запросы клиента. Уведомления, ответы на запросы сервера, тесты и совпадения имён сами по себе покрытия не дают.

При выключенном ПК [веб-клиент](../apps/web/src/App.tsx) может открыть сохранённый список проектов и чатов при наличии `ownerServer`. [Каталог](../apps/hub/src/catalog.ts) читает архивную историю `saved` без возобновления чата. Для новых запросов нужен работающий Codex выбранной машины. У [серверного проекта](../ops/linux/owner-server/serve.py) это отдельный процесс на сервере владельца.

## Подключение, лимиты и нагрузка

| Схема | Статус | Запросы | Реализация и ограничения |
| --- | --- | --- | --- |
| С | Есть | `initialize` | [CodexClient](../packages/codex/src/index.ts) согласует `experimentalApi` и отправляет уведомление `initialized`. |
| С | Есть | `account/read` | [sessions.ts](../apps/hub/src/sessions.ts) и [codex-runtime.ts](../apps/hub/src/codex-runtime.ts) проверяют вход и привязку аккаунта без обновления токена. |
| С | Есть | `account/rateLimits/read`, `account/rateLimitResetCredit/consume` | [sessions.ts](../apps/hub/src/sessions.ts) и [usage-resets.ts](../apps/hub/src/usage-resets.ts) читают лимиты выбранной машины и применяют сброс после подтверждения, с ключом идемпотентности. |
| С | Есть | `account/usage/read` | [codex-statistics.ts](../apps/hub/src/codex-statistics.ts) и [CodexStatistics.tsx](../apps/web/src/CodexStatistics.tsx) показывают сводку и расход по дням для аккаунта. [Расход чата](../apps/web/src/ChatUsageReader.tsx) отдельно запрашивает оценку по проверенному `threadId` и показывает возвращённую разбивку по моделям. Общие итоги аккаунта в этот ответ не входят. |
| Э | Частично | `server/diagnostics` | [codex-statistics.ts](../apps/hub/src/codex-statistics.ts) показывает объём занятой памяти, число чатов, активных ходов и запросов в очереди. |
| С | Есть | `thread/loaded/list` | [codex-statistics.ts](../apps/hub/src/codex-statistics.ts) считает уникальные загруженные чаты по страницам. При обрыве, повторе курсора или достижении предела в 20 страниц явно отмечает нижнюю границу. Загрузка сама по себе не доказывает активность. |

## Проекты и чаты

| Схема | Статус | Запросы | Реализация и ограничения |
| --- | --- | --- | --- |
| Э | Есть | `project/list`, `project/create`, `project/delete` | [catalog.ts](../apps/hub/src/catalog.ts) синхронизирует каталог, создаёт проект и при удалении сохраняет его папку. |
| Э | Частично | `project/update` | [catalog.ts](../apps/hub/src/catalog.ts) меняет лишь название. Архив и закрепление проекта хранит Hub. |
| Э | Нет | `project/read`, `project/import`, `project/move` | Нет отдельного чтения по ID, импорта с чатами и изменения порядка проектов в Codex. |
| С | Есть | `thread/start`, `thread/resume` | [sessions.ts](../apps/hub/src/sessions.ts) создаёт чат или подключает его по ID. Восстановление подписки Linux требует проверки принадлежности активного хода Hub. |
| С | Есть | `thread/name/set`, `thread/archive`, `thread/unarchive`, `thread/delete` | [sessions.ts](../apps/hub/src/sessions.ts) обрабатывает действия библиотеки. У пустого несохранённого чата возможен локальный архив. |
| С | Есть | `thread/fork` | [sessions.ts](../apps/hub/src/sessions.ts) и [ChatFork.tsx](../apps/web/src/ChatFork.tsx) создают копию или ветку до выбранного ответа включительно. Продолжение цели отложено. |
| С | Нет | `thread/unsubscribe` | Нет явного снятия подписки на один чат. Закрытие вкладки оставляет сеанс Hub. |
| С | Нет | `thread/metadata/update` | Нет смены привязки чата к проекту и правки сохранённых сведений Git через RPC. |
| С | Нет | `thread/revert` | Нет обрезки истории перед выбранным ходом. По схеме файлы на диске остаются без изменений. |
| С | Отдельно | `thread/inject_items` | Прямая запись элементов Responses в историю без пользовательского хода. |

## История и поиск

| Схема | Статус | Запросы | Реализация и ограничения |
| --- | --- | --- | --- |
| С | Есть | `thread/list`, `thread/read` | [catalog.ts](../apps/hub/src/catalog.ts) читает обычные и архивные чаты, сверяет источник и обновляет сведения без возобновления чата. |
| С | Есть | `thread/turns/list`, `thread/items/list` | [catalog.ts](../apps/hub/src/catalog.ts) выбирает страницы элементов или ходов. [sessions.ts](../apps/hub/src/sessions.ts) сверяет последний ход и восстанавливает события. |
| Э | Частично | `thread/items/read` | [thread-actions.ts](../apps/hub/src/thread-actions.ts) проверяет выбранный ответ перед ветвлением. Если метод не поддерживается, ищет по страницам. |
| Э | Нет | `thread/images/read` | Нет запроса отдельного изображения по ходу, элементу и индексу. [nativeImages.ts](../apps/hub/src/nativeImages.ts) работает с уже полученными данными или путём на машине. |
| Э | Частично | `thread/metadata/list` | [recent-turns.ts](../apps/hub/src/recent-turns.ts) запрашивает до 100 записей при нехватке данных об активности в сводках последних 24 ходов. |
| Э | Есть | `thread/readState/update` | [thread-management.ts](../apps/hub/src/thread-management.ts) и [RecentRequests.tsx](../apps/web/src/RecentRequests.tsx) меняют отметку прочтения с проверкой ревизии. |
| Э | Есть | `thread/search/stream`, `thread/search/stream/cancel` | [CodexClient](../packages/codex/src/index.ts) и [content-search.ts](../apps/hub/src/content-search.ts) принимают промежуточные совпадения и отменяют поиск по ID запроса в том же соединении. |
| Э | Есть | `thread/searchOccurrences` | [content-search.ts](../apps/hub/src/content-search.ts) передаёт в [ContentSearch.tsx](../apps/web/src/ContentSearch.tsx) до 80 совпадений выбранного чата с привязкой к сообщению. |
| Э | Частично | `thread/search` | [content-search.ts](../apps/hub/src/content-search.ts) переходит к обычному поиску только при отсутствии потокового метода. |
| Э | Есть | `thread/search/cancel` | [CodexClient](../packages/codex/src/index.ts) отменяет обычный поиск по ID самого запроса после перехода на совместимый метод. |

## Ход, очередь и планирование

| Схема | Статус | Запросы | Реализация и ограничения |
| --- | --- | --- | --- |
| С | Есть | `turn/start`, `turn/interrupt` | [sessions.ts](../apps/hub/src/sessions.ts) отправляет ввод, вложения и настройки модели. Остановка адресована конкретному ходу. |
| С | Есть | `turn/steer` | [queue.ts](../apps/hub/src/queue.ts) переносит уточнение из очереди в активный ход Hub, сверяет `expectedTurnId` и сохраняет подтверждение. |
| Э | Есть | `thread/queue/add`, `thread/queue/list`, `thread/queue/update`, `thread/queue/delete`, `thread/queue/reorder` | [queue.ts](../apps/hub/src/queue.ts) и [MessageQueue.tsx](../apps/web/src/MessageQueue.tsx) управляют очередью Codex. Для перестановки проверяются ревизия и полный набор ID. |
| Э | Нет | `thread/queue/start` | Нет команды вручную запустить выбранное сообщение отдельным ходом. |
| Э | Частично | `thread/settings/update` | [sessions.ts](../apps/hub/src/sessions.ts) и [ComposerOptions.tsx](../apps/web/src/ComposerOptions.tsx) меняют модель, глубину рассуждения, скорость, режим и права для следующих ходов загруженного чата. |
| Э | Частично | `turn/settings/update` | [Управление чатом](../apps/hub/src/thread-management.ts) меняет только уровень размышления для подтверждённого активного хода. Не затрагивает настройки следующих сообщений. Ответ `targetUnavailable` отличается от `applied`. |
| С | Есть | `thread/goal/get`, `thread/goal/set`, `thread/goal/clear` | [thread-actions.ts](../apps/hub/src/thread-actions.ts) и [ThreadActions.tsx](../apps/web/src/ThreadActions.tsx) показывают расход, сохраняют цель с бюджетом на паузе, запускают, приостанавливают и удаляют её. |
| С | Есть | `thread/compact/start` | [thread-actions.ts](../apps/hub/src/thread-actions.ts) запускает сжатие по подтверждению. [sessions.ts](../apps/hub/src/sessions.ts) передаёт отдельное событие завершения. |
| С | Есть | `review/start` | [thread-actions.ts](../apps/hub/src/thread-actions.ts) и [ProjectGit.tsx](../apps/web/src/ProjectGit.tsx) запускают проверку в чате (`inline`). Доступны рабочие изменения, ветка, коммит и своё задание. |
| Э | Нет | `thread/prepareApprovedPlan` | Нет переноса плана в новый чат. [native-plan.ts](../apps/hub/src/native-plan.ts) запускает согласованный план в текущем чате. |
| Э | Нет | `thread/sample`, `thread/sample/cancel`, `thread/prediction/request` | Нет пробного ответа по состоянию чата, отмены этой операции и запроса прогноза. |
| Э | Отдельно | `thread/increment_elicitation`, `thread/decrement_elicitation` | Счётчик внешних запросов к пользователю. Ответы Hub на входящие формы идут через [sessions.ts](../apps/hub/src/sessions.ts). |
| Э | Отдельно | `thread/guardianReview` | Отдельная оценка вызова инструмента Guardian без его выполнения. |
| С | Отдельно | `thread/approveGuardianDeniedAction` | Одобрение действия, отклонённого Guardian. Обычные согласования в [sessions.ts](../apps/hub/src/sessions.ts) используют ответы на входящие запросы. |

## Группы, метки, память и процессы чата

| Схема | Статус | Запросы | Реализация и ограничения |
| --- | --- | --- | --- |
| С | Есть | `threadSection/list`, `threadSection/create`, `threadSection/delete` | [thread-management.ts](../apps/hub/src/thread-management.ts) и [ThreadManagement.tsx](../apps/web/src/ThreadManagement.tsx) позволяют выбрать и создать группу Codex. Перед удалением проверяются и архивные чаты. |
| С | Частично | `threadSection/update`, `thread/section/move` | [thread-management.ts](../apps/hub/src/thread-management.ts) меняет название группы, переносит чат в конец группы или убирает из неё. Оформление и позиция внутри группы не задаются. |
| С | Частично | `thread/attachment/add`, `thread/attachment/list`, `thread/attachment/remove`, `thread/attachmentOwner/list` | [thread-management.ts](../apps/hub/src/thread-management.ts) использует только метки `abyssdeck.topic.v1`. Связанные чаты ограничены видимыми чатами той же папки проекта. Файлы пользователя загружаются отдельно. |
| Э | Есть | `thread/memory/read`, `thread/memoryMode/set` | [thread-management.ts](../apps/hub/src/thread-management.ts) читает сводку загруженного чата и позволяет включить или выключить память. Для просмотра чат не возобновляется. |
| Э | Частично | `memory/status` | [thread-management.ts](../apps/hub/src/thread-management.ts) показывает готовность индекса v2 и число обработанных чатов. |
| Э | Отдельно | `memory/reset`, `rollout/compress` | Сброс общей памяти и фоновое сжатие старых журналов Codex. |
| Э | Есть | `thread/backgroundTerminals/list`, `thread/backgroundTerminals/terminate` | [thread-management.ts](../apps/hub/src/thread-management.ts) выводит процессы загруженного чата. Для остановки одного процесса проверяются принадлежность сеанса и идентификаторы процесса. |
| Э | Нет | `thread/backgroundTerminals/clean` | Массовая остановка фоновых терминалов чата не подключена. |

## Каталог инструментов и MCP

| Схема | Статус | Запросы | Реализация и ограничения |
| --- | --- | --- | --- |
| С | Есть | `skills/list`, `hooks/list` | [native-inventory.ts](../apps/hub/src/native-inventory.ts) формирует имя метода по категории, сверяет рабочую папку и собирает замечания. [NativeInventory.tsx](../apps/web/src/NativeInventory.tsx) показывает разделы по мере загрузки. |
| С | Частично | `skills/config/write` | [thread-management.ts](../apps/hub/src/thread-management.ts) переключает навыки пользователя и репозитория по проверенному пути. Навыки плагинов исключены. |
| С | Нет | `skills/extraRoots/set` | Нет управления дополнительными каталогами навыков. |
| С | Есть | `plugin/installed`, `app/installed` | [native-inventory.ts](../apps/hub/src/native-inventory.ts) читает установленные плагины проекта и приложения. Для ссылки на приложение в запросе проверяет ID, имя, доступность и `callable`. |
| С | Частично | `plugin/list` | [native-inventory.ts](../apps/hub/src/native-inventory.ts) использует локальный каталог как резервный источник списка установленных плагинов. |
| Э | Есть | `plugin/search` | [NativeInventory.tsx](../apps/web/src/NativeInventory.tsx) отправляет запрос только по кнопке «Искать в каталоге Codex». Ввод запроса фильтрует загруженный список локально. |
| С | Есть | `plugin/read`, `app/read` | [native-inventory.ts](../apps/hub/src/native-inventory.ts) повторно проверяет ID и доступность в выбранном проекте. Показывает описание команд приложения и состав включённого плагина. Путь к источнику плагина определяет сам Codex. |
| С | Частично | `app/list` | По кнопке поиска Hub фильтрует до четырёх страниц приложений и сообщает о неполном результате. Подключение и установка требуют отдельного действия. |
| С | Нет | `plugin/skill/read` | В интерфейсе доступны описания навыков. Содержимое файлов неподключённых плагинов не запрашивается. |
| С | Нет | `marketplace/add`, `marketplace/remove`, `marketplace/upgrade` | Управление источниками плагинов не подключено. |
| С | Нет | `plugin/install`, `plugin/uninstall`, `plugin/reconcile` | Нет установки, удаления и сверки состояния плагинов через Hub. |
| С | Отдельно | `plugin/share/save`, `plugin/share/updateTargets`, `plugin/share/list`, `plugin/share/checkout`, `plugin/share/delete` | Публикация плагинов, управление доступом и получение общих копий в Codex. |
| С | Есть | `mcpServerStatus/list` | [native-inventory.ts](../apps/hub/src/native-inventory.ts) читает до четырёх страниц серверов со списками инструментов и состоянием авторизации. При сбое следующей страницы сохраняет полученные данные с пометкой о неполноте. [sessions.ts](../apps/hub/src/sessions.ts) добавляет сведения о последнем вызове из событий чата. |
| С | Есть | `config/mcpServer/reload` | Кнопка «Переподключить MCP» в [NativeInventory.tsx](../apps/web/src/NativeInventory.tsx) вызывает перезагрузку конфигурации через [sessions.ts](../apps/hub/src/sessions.ts). |
| С | Нет | `mcpServer/resource/read`, `mcpServer/tool/call` | Нет прямого чтения ресурсов и запуска инструментов клиентом. Вызовы самой модели видны в событиях. |
| Э | Нет | `mcpServer/event/stream/start`, `mcpServer/event/stream/stop` | Нет подписки клиента на отдельный поток событий инструмента. |
| С | Отдельно | `mcpServer/oauth/login` | Вход на MCP-сервер через OAuth. Входящие запросы согласования обрабатываются отдельно. |

## Модели и настройки

| Схема | Статус | Запросы | Реализация и ограничения |
| --- | --- | --- | --- |
| С | Есть | `model/list` | [sessions.ts](../apps/hub/src/sessions.ts) читает страницы видимых моделей, уровни глубины рассуждения, доступность ускорения и поддерживаемые виды ввода. |
| Э | Есть | `collaborationMode/list` | [sessions.ts](../apps/hub/src/sessions.ts) и [ComposerOptions.tsx](../apps/web/src/ComposerOptions.tsx) используют режимы «Работа» и «План». |
| С | Есть | `modelProvider/list`, `modelProvider/capabilities/read` | [native-inventory.ts](../apps/hub/src/native-inventory.ts) показывает провайдеров, выбор по умолчанию, поддержку генерации изображений и веб-поиска. |
| С | Есть | `experimentalFeature/list` | [native-inventory.ts](../apps/hub/src/native-inventory.ts) показывает состояния функций. [sessions.ts](../apps/hub/src/sessions.ts) проверяет доступность зависимостей для документов. |
| С | Есть | `permissionProfile/list` | [native-inventory.ts](../apps/hub/src/native-inventory.ts) показывает профили. [access.ts](../apps/hub/src/access.ts) проверяет разрешение полного доступа для папки. |
| С | Частично | `config/read`, `configRequirements/read` | [sessions.ts](../apps/hub/src/sessions.ts) читает настройки модели, [native-inventory.ts](../apps/hub/src/native-inventory.ts) выводит выбранные поля без слоёв, [access.ts](../apps/hub/src/access.ts) проверяет допустимую политику согласования. |
| С | Нет | `experimentalFeature/enablement/set` | Переключение функций Codex из каталога не подключено. |
| С | Отдельно | `modelProvider/config/write`, `modelProvider/default/set` | Изменение конфигурации и провайдера по умолчанию на машине. |
| С | Отдельно | `config/value/write`, `config/batchWrite` | Прямая запись конфигурации Codex. Настройки чата Hub хранит отдельно. |
| С | Отдельно | `externalAgentConfig/detect`, `externalAgentConfig/import`, `externalAgentConfig/import/recordHistory`, `externalAgentConfig/import/readHistories` | Обнаружение настроек других агентов, перенос и учёт истории импорта. |

## Файлы, команды и среда выполнения

| Схема | Статус | Запросы | Реализация и ограничения |
| --- | --- | --- | --- |
| С | Есть | `fs/createDirectory`, `fs/getMetadata` | [catalog.ts](../apps/hub/src/catalog.ts) создаёт и проверяет папку проекта. [directory-watch.ts](../apps/hub/src/directory-watch.ts) сверяет свойства наблюдаемой папки. |
| С | Частично | `fs/readDirectory` | [catalog.ts](../apps/hub/src/catalog.ts) передаёт в [ProjectDialog.tsx](../apps/web/src/ProjectDialog.tsx) до 500 подкаталогов при выборе папки проекта. |
| С | Есть | `fs/watch`, `fs/unwatch` | [directory-watch.ts](../apps/hub/src/directory-watch.ts) и [useDirectoryWatch.ts](../apps/web/src/useDirectoryWatch.ts) наблюдают за открытой папкой и снимают подписку на том же соединении. Изменение вызывает перечитывание списка. |
| С | Есть | `fuzzyFileSearch` | [WorkspaceCommands.tsx](../apps/web/src/WorkspaceCommands.tsx) ищет файл в проекте. [sessions.ts](../apps/hub/src/sessions.ts) задаёт корень, [file-matches.ts](../apps/hub/src/file-matches.ts) повторно проверяет пути на машине. |
| Э | Нет | `fuzzyFileSearch/sessionStart`, `fuzzyFileSearch/sessionUpdate`, `fuzzyFileSearch/sessionStop` | Поиск выполняется разовыми запросами без сеанса Codex. |
| С | Отдельно | `fs/readFile`, `fs/writeFile`, `fs/remove`, `fs/copy` | «Файлы» используют транспорт машин через [file-tools.ts](../apps/hub/src/file-tools.ts). Вызов удаления в [smoke-continuity.mjs](../scripts/smoke-continuity.mjs) относится к тесту. |
| Э | Отдельно | `fs/createUniqueDirectory` | Выделение уникального пути при совпадении имён средствами Codex. |
| С | Частично | `command/exec` | Только служебные проверки в [candidate-probe.mjs](../ops/windows/runtime-update/candidate-probe.mjs) и [probe-codex.mjs](../scripts/probe-codex.mjs). |
| С | Отдельно | `command/exec/write`, `command/exec/terminate`, `command/exec/resize` | Управление командой в песочнице Codex. Терминал устройств открывает собственный PTY в [devices.ts](../apps/hub/src/devices.ts). |
| Э | Отдельно | `process/spawn`, `process/writeStdin`, `process/kill`, `process/resizePty` | Запуск и управление процессом на хосте вне песочницы Codex. |
| С | Нет | `thread/shellCommand` | Нет запуска команды от пользователя в контексте чата. |
| Э | Отдельно | `environment/add`, `environment/info`, `environment/status`, `thread/environment/attach` | Удалённые среды Codex и подключение среды к активному ходу. В AbyssDeck машину задаёт проект. |
| С | Отдельно | `windowsSandbox/setupStart`, `windowsSandbox/readiness` | Настройка и проверка песочницы Windows. |

## Аккаунты, вход и обслуживание

| Схема | Статус | Запросы | Реализация и ограничения |
| --- | --- | --- | --- |
| С | Отдельно | `account/login/start`, `account/login/cancel`, `account/logout` | Вход и выход самого Codex. [sessions.ts](../apps/hub/src/sessions.ts) использует уже настроенный аккаунт. |
| Э | Отдельно | `accountSession/add`, `accountSession/list`, `accountSession/switch` | Управление несколькими сеансами Codex и смена аккаунта. |
| С | Отдельно | `account/gatewayOAuth/read`, `account/gatewayOAuth/login`, `account/gatewayOAuth/cancel` | Авторизация через шлюз провайдера. |
| Э | Отдельно | `account/bedrock/discover`, `account/bedrock/setup`, `account/bedrock/checkGovCloudRequirements`, `account/gcp/setup` | Подключение Amazon Bedrock и Google Cloud, проверка требований GovCloud. |
| Э | Отдельно | `userVerification/status`, `userVerification/enroll`, `userVerification/delete`, `userVerification/verify`, `userVerification/cancel` | Регистрация и проверка пользователя на устройстве, отмена проверки и удаление регистрации. |
| С | Отдельно | `account/securitySetup/read`, `account/workspaceMessages/read`, `account/organizationMessages/dismiss`, `account/sendAddCreditsNudgeEmail` | Напоминание о безопасности, сообщения рабочей области и организации и письмо о пополнении кредитов. |
| С | Отдельно | `feedback/upload`, `feedback/save` | Отправка или локальное сохранение диагностического отчёта Codex. |
| Э | Нет | `mock/experimentalMethod` | Тестовый метод схемы для проверки доступа к экспериментальному API. |

## Голос и удалённое управление

| Схема | Статус | Запросы | Реализация и ограничения |
| --- | --- | --- | --- |
| Э | Отдельно | `thread/realtime/start`, `thread/realtime/appendAudio`, `thread/realtime/appendText`, `thread/realtime/appendSpeech`, `thread/realtime/stop` | Диалог Codex в реальном времени. [dictation.ts](../apps/hub/src/dictation.ts) отдельно распознаёт запись для черновика. |
| Э | Отдельно | `thread/realtime/list`, `thread/realtime/listVoices`, `thread/timeline/list` | История голосовых сеансов, голоса и общая хронология обычных и голосовых ходов. |
| Э | Отдельно | `account/voiceSettings/read`, `account/voiceSettings/write` | Настройки голоса аккаунта Codex. |
| Э | Отдельно | `remoteControl/enable`, `remoteControl/disable`, `remoteControl/status/read` | Удалённое управление Codex. Экран AbyssDeck подключается через Guacamole в [remote.ts](../apps/hub/src/remote.ts). |
| Э | Отдельно | `remoteControl/pairing/start`, `remoteControl/pairing/status`, `remoteControl/client/list`, `remoteControl/client/revoke` | Сопряжение, просмотр и отзыв удалённых клиентов Codex. |
