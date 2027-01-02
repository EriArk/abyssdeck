# Текущий статус — 2 января 2027

## Терминал и Remote после автовхода

Веб-версия `76cd5f307252` установлена без перезапуска Hub, движка или guacd. Терминал создавался, но сервер отклонял выдачу билета и освобождение сессии с HTTP 415. Ошибка воспроизведена при передаче пустого POST через прокси с `Transfer-Encoding: chunked`. Веб-клиент теперь отправляет пустой JSON-объект для POST без параметров. Передача файлов и явных значений сохранена.

- Прошли 28 проверок. Все 318 установленных файлов совпали со сборкой. На установленных ресурсах в изолированном окружении Chromium и WebKit при 440 × 956 получили HTTP 200 для выдачи билета и освобождения терминала. Проверены ввод, сохранение работы после закрытия и возврат в сеанс. Через рабочий движок отдельно проверены ввод, ответ и изменение размера PTY на Linux.
- На Mac mini автовход сработал. Служба подготовки Remote ошибочно зависела от изменения всей связки GNOME. Теперь зашифрованная запись привязана к сертификату Remote и загружается в коллекцию текущего сеанса. Основная связка осталась закрытой. Рабочий шлюз передал кадр 2560 × 1440. Новый запуск с нуля после исправления и физический iPhone не проверялись.
- Во время внешней проверки публичный адрес вернул ошибку Cloudflare 1033. После переподключения только туннеля публичный адрес отдал новую версию с HTTP 200.

## Открытие клавиатуры в чате

Веб-версия `d8a671ef2a4f` учитывает сдвиг видимой области при фокусе, даже если браузер запоздал с обновлением `offsetTop`. Сдвиг из `pageTop` вычисляется за вычетом прокрутки документа. Эти две оценки одного смещения не складываются. В WebKit описан [сходный случай при открытии клавиатуры](https://bugs.webkit.org/show_bug.cgi?id=311821). На телефоне владельца точные показания браузера неизвестны.

- На предыдущей сборке при моделировании видимой области от 416 до 956 CSS-пикселей рабочее пространство оставалось между 0 и 540. В новой сборке границы совпали с видимой областью. Для Codex и GPT в WebKit и Chromium проверены задержка сдвига, повторный фокус без уведомления о размере, прокрутка страницы при открытой клавиатуре, попадание в поле ввода, сохранение фокуса и текста. Проверки проводились с моделированием клавиатуры.
- Повторно проверены поворот, диалоги с длинным текстом, расположение окон, десять вариантов размеров iPhone и iPad. Публичный HTTPS вернул сборку `fdb76bb31400`. Контрольные суммы основного скрипта и модуля с вычислением размеров совпали с проверенными. Сверены 318 файлов. Службы продолжили работу без перезапуска.

## Возврат в вертикальное положение на iPhone

Веб-версия `7db2e2dddf15` использует общую точку отсчёта для рабочего пространства и окон. При полной высоте без масштабирования интерфейс игнорирует оставшееся смещение браузера и после поворота возвращает прокрутку документа в начало. У чата и редакторов своя прокрутка. Сходную проблему с координатами касаний после закрытия клавиатуры описывает [WebKit 254861](https://bugs.webkit.org/show_bug.cgi?id=254861). После отрисовки интерфейс повторно измеряет окно на случай, если браузер обновит высоту без нового события.

- В WebKit на предыдущей сборке при моделировании остаточного смещения 62 CSS-пикселя рабочая область занимала участок от 62 до 1018 при высоте 956. На новой сборке в WebKit и Chromium границы вернулись к 0 и 956. Касания по координатам, записанным до поворота, открыли меню, «Результаты» и чат. Отдельно проверены остаточная прокрутка документа, сдвиг при клавиатуре, позднее восстановление высоты и сохранность черновика.
- Прошли проверки окон и редакторов в обоих браузерах, панели GPT и десяти вариантов окна iPhone и iPad в WebKit. Размеры, сдвиг и клавиатура моделировались. Поведение сенсорного экрана физического iPhone не проверено.
- Через публичный HTTPS проверены версия `3a828396b6ee` и контрольная сумма главного файла JavaScript. Сверены 318 файлов веб-интерфейса. Службы продолжили работу без перезапуска.

## Нижние вкладки на iPhone и iPad

Веб-версия `544a6c8d6c68` уменьшила отступ под кнопками «Чат» и «Результаты» в Codex и GPT. В расчёте учтена свободная область под подписями внутри кнопок. Размер кнопок и отступы остальных окон сохранены.

- В WebKit на размере iPhone 16 Pro Max от кнопок до края осталось 22 CSS-пикселя вместо 38 в портретном режиме и 15 вместо 25 в альбомном. На большом iPad в портретном режиме осталось 16 вместо 28. Значки, подписи и четырёхзначный счётчик остались выше границы системного жеста.
- Проверены десять вариантов окна, включая узкие окна iPad, поворот, ввод и возврат из «Результатов» с сохранением черновика. Отдельно проверена панель GPT. Размеры экранов, отступы и клавиатура моделировались в WebKit. Физические устройства не проверялись.
- Публичный HTTPS вернул стили сборки `817a94a98c7f`. Сверены все 318 файлов установленного интерфейса. Движок, шлюз, GPT, guacd и рабочий стол сервера продолжили работу без перезапуска.

## Рабочее устройство и интерфейс на iPhone и iPad

29 декабря установлены движок и шлюз `09d8d8ad4196` со схемой 31. Веб-клиент `d71bcba79343` исправил контраст индикаторов. Веб-версия `b8aef9f1bd03` сохранила это исправление и устранила сдвиг списка уведомлений. [Переключатель «Компьютер / Сервер»](OWNER_SERVER.md) находится между настройками и быстрой записью в личном режиме Codex. Каждое устройство запоминает проект и чат. Черновики остаются в своих чатах. Переключение не переносит файлы или задания и не повторяет отправку.

- На работающем сервере подтверждены единственное прямое подключение владельца, существующий вход ChatGPT, рабочая папка, 9 моделей и 9 команд браузера и рабочего стола. После установки серверный ход прошёл от состояния работы до подтверждённого завершения. Для проверки не создавали дополнительный диалог.
- Профиль GPT, обе постоянные службы Codex, серверный рабочий стол и guacd сохранили процессы. Два начатых до обновления хода Linux получили те же привязки к проектам, каталогам, нативным чатам и ходам после запуска нового движка. Обновление прошло без принудительного допуска. Контрольную копию проверили с пробным восстановлением. От остановки шлюза до подтверждения публикации прошло около 23 минут 26 секунд.
- Первичная проверка Doctor после открытия сайта сообщила об ошибках. У одного из прежних компьютеров отсутствовал сетевой маршрут, а имя закрытого дисплея было доступно только из сети шлюза. [Проверка установки](MAINTENANCE.md#owner-server-postchecks) подтвердила эти границы и получила приветствие VNC через сеть guacd. Сохранены исходный результат Doctor и отдельная квитанция завершения. Настройки резервного копирования указывают на установленный движок. Повторной установки и отката после открытия сайта не было.
- В теме CRT выделенная строка проекта получала старый тёмный цвет кольца на тёмной подложке. В WebKit до исправления тест измерил контраст 1,11 к 1. После исправления минимум по девяти сочетаниям темы и оформления на размерах телефона и планшета в WebKit и Chromium составил 4,84 к 1. Проверены выбранный и соседний проекты, выбранный чат, счётчик, вращение и режим уменьшения движения. Публичный HTTPS вернул исправленные стили. При публикации стилей все службы продолжали работать.
- При появлении данных из кеша обновление уведомлений GitHub сдвигало список на 15 пикселей. Пока видны карточки, индикатор теперь занимает место значка на кнопке обновления. В Chromium и WebKit сохранены координата карточки и позиция прокрутки во время обновления и после него. HTTPS-стенд проверил открытие вложения с его фактическим размером и контрольной суммой. Повторно проверены быстрые настройки и четыре темы на пяти ширинах окна, варианты палитры, журнал чата, архивные диалоги и навигация. Внешний HTTPS вернул версию `8414cbecb81f`, все 318 файлов совпали с проверенной сборкой.
- В изолированной установке проверены зависший ответ ПК, отсутствие добавленного ПК, раздельные черновики, файлы, настройки, устройства и выбор с клавиатуры. WebKit моделировал размеры iPhone 16 Pro Max и больших iPad, поворот, безопасные отступы, узкие окна и уменьшение видимой области под клавиатуру. Физические устройства и выключение рабочего компьютера для испытаний не использовались.
- Проверки основного выпуска включают сборку, типы, линтер, проверку репозитория, 1 474 прошедших теста Node, 18 тестов медиа, 42 теста установки и клиента GPT, 9 проверок инструментов Linux и 31 браузерный прогон. Пропущен один тест для Windows. Расширенная проверка обновления после диагностики охватила 36 сценариев, включая семь новых. [Обзор возможностей Codex](CODEX_CAPABILITIES_2026-12-26.md) и [матрица 197 методов](CODEX_RPC_COVERAGE.md) разделяют готовые действия, частичную поддержку и отдельные функции клиента.

## Пауза 27 декабря, 00:43 по Израилю

- На Mac mini ранее проверены экран 2560 × 1440 и инструменты Linux. На сервере обновлён клиент GPT до 26.1218.51550, проверены вход, каталог и чтение истории. Службы Codex и рабочего стола владельца подготовлены с существующим входом. Новая версия Hub и веб-интерфейса ещё не опубликована.
- В рабочей копии сохранены изменения интерфейса, работы на сервере, возможностей Codex, удалённого экрана и тестов. После правки обновления лимитов прошли проверки сбросов, геометрии, дока, рабочих окон, тем планшета и панели GPT на сборке ui-ten. Полный прогон прерван по просьбе владельца. Завершение процесса не означает отказ всех оставшихся тестов.
- Последняя правка отключает переходы при уменьшении движения и синхронизирует измерение окон с видимой областью. В отдельной проверке CSS в Chromium при переходе с 844 × 390 на 768 × 1024 высота окна восстановилась с 360 до 860 пикселей, между панелью Remote и кнопками осталось 8 пикселей. Полная сборка после этой правки, WebKit и физический iPhone не проверены.
- При следующем явном запуске начать с проверки сохранённых правок справки, обзора проекта и просмотра файлов, затем проверить notebook-surface, remote-tools, remote-scope, settings-sections и usage-resets на свежей сборке. Отдельно завершить сверку возможностей Codex, проверки серверного режима, совместимости и прерванные тесты. До публикации проверить резервную копию и штатный допуск обновления по отсутствию активной работы. Не возобновлять чаты и не повторять отправки.

## Linux desktop and Codex capabilities (2026-12-26)

The Mac mini now keeps one 2560 × 1440 Wayland output without an RDP
viewer. Its private GNOME Remote Desktop service mirrors the primary
output. The gateway returned frames and the same output survived disconnect.
The user's app-server reported 0.180.0-alpha.5.1. A configuration reload
connected four browser and five computer-use tools without a Codex restart.
The stock browser host was unavailable. The installed Linux adapters use
a separate WebKitGTK profile and the unlocked Pantheon desktop.

A disposable page retained local storage across a browser process restart.
Through the live tools a desktop click and mixed US/RU text reached the page,
and a browser click verified the result. The installed stdio test also switched
between two GTK windows, pressed Enter and checked rejection of stale input
and browser password filling. No third-party sign-in or OS reboot was tested.

See [Linux operation and limits](LINUX_DESKTOP.md) and the
[capability inventory](CODEX_CAPABILITIES_2026-12-26.md). The revised Hub
routing hint names both Linux and Windows in source. Its text was checked
directly and awaits a normal Hub release. No engine restart for this change.

## Remote on phones (2026-12-26)

The web client requests a landscape desktop of at least 2560 × 1440
when connecting. Rotation fits the same session to the available area.
An earlier session needs one reconnect after loading the new client.
The first 1280 × 720 fix left only 690 pixels below the system panel.
The Mac mini restored a 1270-pixel-tall browser window, so a correctly
scaled frame still lost the lower part of that window.

The installed web release `3856d0f414e8` (source tree `f57c73a21a96`)
matched the tested bundle. Hub, engine, GPT and guacd kept running.
Chromium and WebKit exercised both initial orientations, rotation without
reconnecting, a click near the window bottom and composer preservation using
a simulated display sized from the actual connection parameters. The installed
gateway separately received 2560 × 1440 image data from the Mac mini without
a physical monitor. The desktop reported a 1410-pixel work area with the
same window height. The new layout has not been checked on a physical iPhone.

The separate shared settings test failed its GPT draft assertion before
opening Remote on both the original build and the first rotation fix.

## Astra and Linux continuity (2026-12-12)

The Linux Codex service runs 0.177.3. Hub, engine and the published web
release run `ff46d903` with schema 31. The production model list for the
same account returned GPT-6.3-Astra, Persistent, priority speed and audio.
The guarded upgrade ran without force. Its HDD checkpoint passed the
restore rehearsal. The gateway was unavailable for 20 min 50 s. The Linux
process kept running and the same Hub-owned turn received new command,
progress and assistant events after publication.

- Reasoning levels, Fast and audio follow the selected model's catalog
  capabilities. Fast changes the service tier and can consume more quota.
  Expand «Ход работы» to see elapsed time and the last recorded action.
- Linux checks a small native turn summary independently of large output.
  Restoring the subscription requires the live binding and exact active turn.
  Recovery never resubmits a prompt.
- Under «Поиск и команды», choose «Поиск по содержимому» to search the
  current chat, a project or all visible conversations. Native results can
  arrive incrementally. Saved server history remains available separately
  if the PC is offline. Archive hits stay read-only.
- Originals are retained with the attachment. For supported media, FFmpeg
  prepares up to six frames in one sheet and up to 180 seconds of mono audio
  from the beginning for compatible models. Preview generation is bounded and
  can fail. Frame sampling does not provide continuous native video input.

Chromium and WebKit exercised model switches, persisted settings, streaming
search, cancellation and widths of 320, 393 and 1280 CSS pixels. An isolated
Astra turn identified a green video and a tone across a transport disconnect.
Native search found that thread and a matching message. The checks covered
a short Persistent turn and simulated network loss. Physical iPhone acceptance
and a multi-hour Persistent run remain untested.

## Attachment cleanup under quota pressure (2026-12-04)

The repeated upload error had two concrete causes: nightly cleanup coincided
with the backup/deployment lock and deferred until the following night; old
unknown library metadata actions also pinned entire inactive chats indefinitely.
No unfinished transfer reservation remained at diagnosis. Upload usage had grown
back to 2,083,825,718 bytes under the unchanged 2 GiB quota.

The owner now requests cleanup as capacity approaches the limit and immediate
reclamation. `--pressure` checks used bytes plus incomplete Codex reservations,
triggers at 80%, and expires oldest eligible sent uploads toward 65%. The last
seven days, drafts, live/uncertain work, genuine uncertain commands and pinned
references remain protected. Only exact old failed library metadata scopes are
excluded from the command guard; their durable receipts are never modified.
The manual age-only mode remains available without `--pressure`.

Immediate cleanup removed 69 attachments: 446,864,540 quota bytes and
459,864,315 physical bytes including previews. Usage fell to 1,621,479,858 bytes
(75.5%), leaving 526,003,790 bytes before subsequent uploads. Remaining protected
files prevented reaching 65%; the cleanup correctly stopped without weakening
those protections. Removed originals/previews were verified absent. Hub/engine
remained healthy and were not restarted. Two subsequent uploads completed
(84,049,456 and 15,481,320 bytes), proving capacity was usable again. A following
pressure run removed one more eligible 197,468-byte file: 70 files and 460,061,783
physical bytes reclaimed in total. After those new uploads, 426,670,482 quota
bytes remain free; protected content still prevents reaching the low watermark.

The installed timer now checks every five minutes (up to 20 seconds jitter) and
after boot. A busy backup causes a skip followed by another check rather than a
full day's wait. The enabled timer/service and current helper were verified on
the server. Below 80% no age-based automatic deletion occurs. This supersedes
the November 28 daily schedule. Eleven focused cases cover pressure thresholds,
oldest-first ordering, active/recent protection, upload reservations, distinguishing
library failures from uncertain sends, dry runs, interrupted deletion, changed
files, resuming durable expiry below the trigger and lock contention. New uploads still need sufficient unprotected quota;
this timer is not a synchronous upload-admission hook.


## Old uploaded attachment retention (2026-11-28)

The owner's upload failure was the separate 2 GiB attachment quota, not disk
exhaustion. Before cleanup, 650 uploads occupied 2,095,498,971 quota bytes.
The installed host cleanup removed 107 eligible sent uploads older than 30 days,
reclaiming 630,494,506 physical bytes including JPEG previews. Remaining quota
usage is 1,483,879,674 bytes (543 attachments), leaving 663,603,974 bytes available.
All removed original/preview paths were verified absent. All 57 threads and both
message-history tables were preserved; history counts continued increasing.

`ops/linux/attachment_retention.py` uses the owner database and canonical uploads
root only. It excludes recent files, drafts, active/unknown native work, uncertain
commands, and attachment/message references in reviews, notes and GUI previews.
A durable `host_attachment_retention` ledger permits recovery after interrupted
unlinking and rejects changed file identities. Expired metadata is removed so
ordinary attachment reads return not-found instead of a missing-file stream.
Dry runs are the default; deletion requires `--apply`. Runs share the existing
`send-handoff-deploy.lock`, defer during deployment/backup, and process up to
1,000 attachments. Other users, native history and PC originals are untouched.

The helper is installed at `~/.local/lib/codex-web/attachment_retention.py` on the
server. `codex-web-attachment-retention.timer` is enabled in the lingering
`abysscloud` user manager: daily at 03:40 server time plus up to five minutes of
jitter, and after boot. Its service reads the existing `backup.env` state path.
The first service run succeeded; next scheduled run is November 29 at 03:43 UTC.
The last run summary is `attachment-retention-last.json` in the server state root.
Six focused Python cases cover eligibility/history, dry run, unsafe files,
interrupted deletion, changed-file recovery and deployment-lock deferral.
Hub health remains OK; no application or native Codex restart was performed.


## HTML gallery preview size (2026-11-22)

The reported 21-image gallery is 2,220,873 bytes: a saved artifact was available,
but the HTML preview rejected it at 2 MiB. Explicit file previews now share a
32 MiB source/asset ceiling across captured artifacts and machine readers,
including the Windows base64 transport guard. The bundle admits 32 MiB of sources
and retains its bounded 64 MiB packed-output ceiling. Oversized entry HTML is
rejected before parsing. Automatic inline message blocks retain their 2 MiB
storage budget. Authenticated iframe isolation and exact source bytes are unchanged.

Source revision `47937e26` and its image are staged. All 24 focused preview/
capture/image tests, 28 checkpoint/admission tests, build/typecheck and repository
checks passed. Chromium and WebKit loaded all 21 images and exercised enlargement
at a phone viewport using the exact reported gallery. Both browsers also passed
bundle and iframe-isolation coverage (six browser runs total).

The actual candidate image read the existing saved capture through
GeneratedArtifacts and Previews using an isolated in-memory database and read-only
production assets: 2,220,873 bytes, unchanged SHA-256, 21 images. Runtime revision
and schema compatibility were verified. Source is integrated into main.

Engine/gateway revision `47937e26` is now installed and healthy. The owner's
explicit in-app force receipt matched the pending revision and installation ID.
The original ordinary blocker was HTTP 503 from the separate GPT service's
`/active` and `/bridge-health`; this update does not claim to repair that service.

The apparent subsequent stall was checkpoint preparation and SQLite validation
on the backup HDD. Final stopped-service checks took much longer than expected:
recorded downtime was 965 seconds. A bounded read-only mapping of the checkpoint
DB kept its pages resident and allowed validation to finish; no integrity check
was bypassed. All 57 pre-existing thread identities and history/attachment counts
were retained. The installed engine itself opened the exact original gallery
through GeneratedArtifacts/Previews: unchanged checksum, 2,220,873 bytes, 21 images.
The PC Codex process remains PID 13479 from November 14 and its live turn recovered.

The host installer now distinguishes `BACKUP_PREPARING` from `WAITING_FOR_IDLE`.
The owner notice shows backup preparation, admission waiting and installation
separately; accepting force no longer claims installation has already started.
Both Chromium/WebKit owner-notice tests and all 28 checkpoint/admission cases pass.
Compatible web-only revision `88d24980` is published as release
`5cfdfe470a923ae7f0523ec6b070184f9de0b6ccf78e85567654deacd7646ca5`,
entry `index-D6FNoNLN.js`. Gateway-served HTML and entry bytes match that release.
The web publication required no second engine restart. Physical iPhone acceptance
remains the owner's next use; no phone test is inferred from headless WebKit.


## Linux live-turn recovery after Hub reboot (2026-11-15)

The owner's server reboot left Linux turns running on the PC while Hub marked
those exact turns unknown. Recovery still required Windows Companion instance
metadata and event subscriptions were lost with the server connection. Read-only
Linux inspection now checks the exact turn plus the live native thread status,
identity and working directory on the account-bound dedicated Unix socket.
A stale rollout, other turn/path, external writer or missing runtime remains
unconfirmed. Saved server archive history is not reactivated.

Background recovery restores the event subscription only for that already-live,
Hub-owned Linux turn, using metadata-only native `thread/resume` without input,
settings or permission overrides. Ordinary status checks remain read-only. This
is the native running-thread subscription path, not a prompt replay; terminal
history is recovered without subscription. A post-attach read and current-turn
check protect completion while reconnecting. Narrow inspection is also available
while execution is frozen for maintenance; revocation remains enforced.

The repeated recovery controls reproduced when switching chats: ConnectionRecovery
and MessageQueue had identical sibling keys. Distinct component-prefixed keys
remove the old recovery DOM on selection changes and preserve each draft.
Chromium and WebKit regression runs now cover repeated failed checks, switching
away/back, one control, restored progress and no automatic message submission.
Verification: 28 native-runtime/Linux transport cases, 28 checkpoint/rollback/
admission cases, repository checks, TypeScript and production build passed.
Four browser suites passed in both Chromium and WebKit. The actual candidate
Docker image recovered a disposable live native turn after its original controller
disconnected, received 32 native events and its final response without resending
input; the test chat was archived. Real Team startup also verified that native
discovery stays frozen before admission and resumes afterward.

Web revision `9df9b289` is published as release
`fe13170cbaf8737835aca591b02c15643f5bfd7590d4d2226e1427ddd8e8ed55`,
entry `index-yjsBD1d7.js`; gateway HTML and entry bytes match the immutable build.
The owner explicitly approved replacing the server pair with this exact revision
while native Linux work continues. The engine/gateway pair is installed after
HDD checkpoint, byte-verified restore and account admission. All 56 existing
thread identities, history/attachment counts and configuration were preserved.
Both previously active threads report `running` again and receive fresh native
command/progress events. The first cutover took 215 seconds; the PC native
service remains the same process started on November 14.

The composed services now explicitly take their diagnostic `HUB_REVISION` from
the deployed engine/web revision, avoiding stale metadata inherited by a derived
image. The installed pair uses the same verified image with this corrected launch
environment. Its correction used the ordinary read-only maintenance/reservation
check, which now accepts the independently persistent Linux turns. No native
process or prompt was restarted. The immutable web release remains unchanged.

The server backup HDD was initially unmounted after reboot. It is mounted again;
its existing UUID entry now supplies systemd automount. The disk-bound restic
backup/check/restore/retention completed without errors. Data automount, PC Codex
autostart/lingering and server Docker restart policies were also verified; no
physical PC/server reboot or physical iPhone acceptance is claimed here.


## Linux boot recovery, Codex 0.169 and local controls (2026-11-14)

After a PC reboot, the NTFS Data volume was absent from its expected mount path.
Its old desktop autostart UDisks command required interactive authorization;
`/etc/fstab` had no Data entry. Both server containers were healthy. The owner
confirmed the Linux administrator dialog, and Data now has a UUID-bound systemd
automount at its original path. Generated boot dependencies are present. SSH and
user lingering were already enabled; Codex is enabled and now verifies the actual
project filesystem UUID before launch, retrying missing-disk startup failures.
A physical reboot was not performed during this active desktop conversation.

The complete official Linux Codex package 0.169.0 was SHA-256 verified, probed
with the existing account without changing its identity, and activated in the
independent web service. The terminal CLI now selects the same package. Version
0.167.0 and the previous unit/CLI target remain available for rollback. The
installed desktop package remains 26.1111.21308: its cached APT candidate matches,
but fresh official repository/download requests return HTTP 403, so remote
latest-desktop availability could not be established. No desktop restart occurred.

Installed server -> SSH -> Linux -> native acceptance confirmed the retained
account binding, eight models, real project directory access, metadata reads of
retained chats, command execution, and a disposable model turn surviving bridge
disconnection/reconnection. The test chat was archived. Native protocol and the
existing installed adapter are compatible; no engine replacement was needed.
Three older unknown turns remain unresolved rather than being relabeled complete
or resent; the current active desktop conversation keeps its own writer.

`ops/linux/companion` installs a small GTK window and CLI under the user's home.
It shows disk/client/server status, opens the website and provides explicit scoped
restart buttons. It creates no listener and does not copy authentication data.
Its startup path waits for native readiness, addressing the observed active-unit /
not-yet-listening socket race. The installed local restart, disk precheck and native
status were exercised; the GTK construction smoke, eight Python regressions and
18 existing native-runtime/Linux transport tests passed. Server restart behavior
was tested with command fixtures; healthy production containers were not restarted.


## Codex connection recovery after suspension (2026-11-14)

The owner reported `Codex connection is closed` across chats after a transport
failure. Server logs confirmed failed history/status reads; neither the native
Codex process nor the installed engine had restarted. The original cause of the
transport closure is not established by those logs.

A browser regression reproduced a stale recovery control after a new native
turn had already started. Native turn start/completion now clears the stale
connection error. Late failed status reads cannot restore a resolved error.
Returning to the foreground, a restored page/network, or recovery of a lost
event stream offers one coalesced status read. The local event-stream refresh
performed by that read does not create a retry loop when work remains unknown.
Drafts, messages, native ownership and uncertain send receipts are preserved;
recovery never sends a prompt or restarts a native process.

This is a compatible web-only correction. The focused Chromium/WebKit phone
regression covers native progress, a late failed read, page restoration, event
stream recovery, one recovery control and no input replay. Existing recovery,
status and initial-history browser coverage remains the adjacent acceptance.
Physical iPhone behavior and an explanation of the two controls in the owner's
capture are not inferred from headless WebKit tests.

All four browser suites passed in Chromium and WebKit (eight runs), alongside
the web build/typecheck, scoped formatting checks and repository guard.
Web revision `0f98eec6` is installed as release
`0090ef108d0bc156b042d81434260f4261a8690685126014aae1f5218be9a1a4`.
Gateway-served HTML/entry/chat assets match the release SHA-256 hashes and the
previous entry remains available. Both services retain their November 10 start
times and healthy state; the engine stays on `14228a9e`. Anonymous public HTTPS
verification returned 403, so installed delivery was verified through the
serving gateway rather than claimed as a physical phone acceptance.

## Explicit folder reconnection (2026-11-10)

Project setup reused a restored native group but left it classified as server
archive. Explicit setup now activates the exact native group without requiring
a new chat, retaining saved history separately. Existing completed setup receipts
also count for their exact project/machine/path, so the owner's completed
JavaGameEmu addition is recovered. Old Windows paths, parent folders, other
machines and incomplete operations do not activate a group. Missing/deleted
native groups cannot satisfy a new registration. Automatic discovery alone
still leaves old recovery groups in the server archive.

The folder picker now keeps its confirmation in the fixed wizard footer; while
browsing, the old-path Review action is unavailable. Reopening starts at the
selected folder, and Back cancels browsing without changing that selection.
The setup step says “Добавить проект в список” to distinguish the application
from a project coincidentally named AbyssDeck. Nested filesystem folders remain
independent projects; current native chat/project roots are not rewritten.

The preceding engine `bfdc7fcc` is installed and healthy, with all 47 thread
identities and 43 saved histories preserved. This correction requires the
guarded engine/web installation; source checks and activation are recorded
separately in its deployment evidence.
Build/type checks, 35 focused tests (including Team checkpoint/rollback
admission), repository checks and Chromium/WebKit phone setup flows passed.
The existing setup recovery/theme/browser suite also passed. Real-PC directory
reads confirmed both the parent and selected child are available independently.

## Recovered-project deletion correction (2026-11-09)

Deleting CodexWeb hit THREAD_NOT_LOADED because the project mutation guard
queried old `historyMode: saved` conversations in the new native profile.
Project guards now inspect all native chats, including hidden entries beyond
the sidebar's 200-item limit, while saved recovery histories remain local.
Deletion detaches their existing IDs/text into unassigned archive navigation;
it never resumes or deletes a native conversation or removes source files.
The real owner project is not deleted during verification. Build/type checks,
24 focused tests (including checkpoint/rollback admission), and Chromium/WebKit
phone confirmation flows passed. Native acceptance uses a disposable group.

The preceding archive membership engine `b8c1a07e` installed successfully,
preserving all 45 thread identities and 43 saved histories. Its temporary SSD
checkpoint was removed only after the installed health and identity proof.

## HDD backup policy and cleanup (2026-11-09)

Configured a fresh disk-UUID-bound restic repository on the owner's separate
HDD. Next daily backup and future engine checkpoint/rehearsal use that disk;
old SSD copies were not migrated. Daily and weekly maintenance retain their
existing schedules and run through one incremental repository wrapper. Missing
HDD fails closed. One verified snapshot per stream and one current engine
rollback checkpoint replace the old three-full-copy policy for this owner.

Five policy tests, five retention tests, 28 checkpoint/rollback cases and a real
HDD/restic fixture passed: a 1 MiB random first input added about 1 MiB, changing
only its manifest added 2,691 bytes; one snapshot remained, restore bytes matched
and full repository read verification passed. The first real daily snapshot is
still scheduled, not claimed completed. Old SSD copies were removed except the
in-progress `b8c1a07e` checkpoint; that one stays until its post-install checks.
Unused Docker build cache older than seven days released 56.26 GB. Running
containers, images, volumes, profiles and working files were preserved.

## Server archive membership correction (2026-11-09)

The OS recovery automatically recreated native project groups for surviving
folders. Treating their new source IDs as working-project proof incorrectly
left empty old groups in the normal list. Recovered groups now remain in the
server archive until a new native chat exists on the replacement PC; ordinary
new empty projects are unaffected. Sidebar and search use the same rule.
A complete native catalog removing a recovered group retains its Hub/archive
identity; transient failures still keep the last snapshot. No directories,
messages or receipts are deleted. Build/type checks, 19 focused tests including
Team checkpoint/rollback admission, and Chromium/WebKit across four responsive
themes passed. Activation requires the guarded engine update.

## Server archive navigation (2026-11-09)

Installed engine/web `67cf4e80`: the owner-requested collapsed «Серверный архив» below personal chat
navigation. Retained `historyMode: saved` chats are separated from live chats;
unrebound recovery projects leave the ordinary project list, while surviving
projects remain available for new work. Saved histories have a read-only label
and no composer. Recent shortcuts omit these entries; explicit search labels
them as server archive. No histories, native IDs or operation receipts move.

Type checks and 18 focused tests passed, including navigation, recovery and
the existing coordinated Team checkpoint/rollback wrapper. Chromium/WebKit
verify four responsive themes, preserved working drafts and archive reads
without native resume/send. Guarded installation completed with a verified checkpoint; all 45 thread
identities and 43 retained saved histories were preserved.

The owner corrected the archive presentation: reuse ordinary project folders,
inline chat disclosure and single-chat shortcuts, with live-only actions omitted.
The compatible web correction uses the same row renderer for both sections,
independent expansion/selection state, and no bulk native refresh on disclosure.
Build/type checks, 12 focused tests and Chromium/WebKit in all four responsive
themes passed; screenshots were inspected. Publication is compatible with the
installed engine and does not restart native work.

## Linux PC recovery (2026-11-09)

The owner clarified that everyday web work is the priority, not a separate
Linux Companion application. Additional real-PC acceptance through the installed
engine image passed: authenticated Files create/read/save with revision checks,
Git inspection, uploaded attachment delivery to Codex, actual Node execution,
file creation, retained native history and byte-verified Results download.
The check used a disposable chat and scratch directory with an isolated Hub
store; it did not take over the owner's current desktop conversation. Existing
PTY/RDP acceptance remains separate. GitHub sign-in is still deferred.

Follow-up: the web client now presents platform-neutral `THREAD_IN_USE`
guidance, including when the installed engine returns its older Windows text.
The recovered current Linux conversation is a live native chat; its desktop
writer conflict is distinct from the 43 retained read-only histories. No writer
is forcibly released. Type checks, six error tests and Chromium/WebKit phone
checks passed: drafts survive refusal and access recovery never sends them.
This is a compatible web-only publication; engine/runtime behavior is unchanged.

Installed engine/web `ec13ce32` with the pinned Linux Codex **0.167.0**.
Real-account acceptance covered a Hub chat and history, SSH reconnection, PTY,
file/Git inspection, one-effect systemd script launch and authenticated RDP
image delivery. Chromium/WebKit Remote checks and the local Linux build passed.
The installed check preserved original thread identities, account/Team settings
and existing GPT container identities. GitHub CLI login is deferred by the owner.

The first candidate was rolled back before public admission because background
native discovery added a desktop thread during exact checkpoint validation.
Discovery now waits for installation admission, with a real Team startup test
verifying both the frozen and resumed phases; strict identity checks remain.

Personal Linux PCs now have an SSH transport for Codex and project operations,
a persistent Codex 0.167 Unix-WebSocket bridge, RDP certificate pins, Linux file
launch and the existing device terminal. Guarded OS replacement preserves Team
state and exposes retained old chat text without replaying missing native history.
See [Linux setup and recovery](LINUX_PC.md) for acceptance and platform limits.


### Runtime compatibility recovery — November 1 (installed)

Installed engine/web revision `e3581884` and owner Windows Codex **0.166.0**.
The previous October 30 activation did fail after queueing: 0.166 added
`account/read.workspaceName`, which the old Hub incorrectly included in its
account fingerprint. The rejected idle native child then prevented rollback,
leaving maintenance admission closed. Anonymous/isolated protocol checks had
missed this authenticated-account boundary; the earlier queued result was not
installation proof.

The shared account matcher now excludes documented mutable presentation fields
`planType` and `workspaceName`, while retaining real identity/unknown-field
checks. Exact legacy matches migrate without clearing the binding. A newly
created maintenance runtime rejected for identity mismatch receives capability-
bound idle-close; active turns, questions and calls still prevent closure.
Ordinary reconnects never close a mismatched runtime. This permits the existing
verified childless rollback instead of stranding the Hub.

The independent Windows coordinator now checks the candidate against the actual
owner profile and installed Hub matcher **before** acquiring a drain: initialize,
authenticated account/read without refresh, model/list and harmless command/exec.
An incompatible candidate leaves the selected runtime and chat admission alone.
Account data is not persisted in preflight receipts or command-line arguments.
Nested native error codes are preserved instead of reducing failures to HTTP 409.
No compatibility banners or new status controls were added.

Recovery first reconciled the exact old drained operation
`c04d35c9-39d5-4a7c-bb24-5daab8a6cade`, closed its verified idle candidate and
completed ordinary rollback to 0.162.1. The repaired Hub was then installed through
`upgrade-engine.py` with schema 31, full Team checkpoint/admission and retention.
Deployment completed at `2026-11-01T08:30:18Z`; preparation took 270 seconds with
the site live and the guarded engine switch took 344 seconds. Public health and
web release `4c276632c708673760b818f304b8647813860df4f976ac70e176791ea0ce7860`
were verified. Native GPT's container and October 13 start time are unchanged.

New independent operation `5c199252-2e57-46ec-99da-9c40ddb2b8e2` passed real-account
preflight, reached `completed`, cleared its fence and completed runtime retention.
The coordinator verified the exact selected/running 0.166.0 executable and Hub
account. A post-activation probe again verified the preserved identity, ten models
and actual executor output. Hub maintenance reports idle with no blockers.
Managed packages remain under the existing `companion-persistent/runtime` root.

Windows recovery restored sshd and TightVNC with the existing credentials and
Hub-scoped firewall access, and re-enabled the exact installed CodexWeb tasks.
Persistent/legacy Companion, browser and Computer Use are running; delivery,
file launch, project setup, GitHub releases, GUI preview and desktop control are
ready. Browser/Computer Use MCP entries were also disabled; they are re-enabled,
their actual status replies are ready and 0.166 discovers four tools from each.
The newer built-in Codex tools/configuration were preserved. No desktop restart,
chat replay, history deletion or credential replacement was performed.

Validation: local TypeScript build; server build/typecheck/repository checks;
40 focused runtime/image/Results tests passed (one Windows-only staging fixture
skipped on Linux); 17 maintenance/checkpoint/rollback tests passed, overlapping
some coordinator coverage. Chromium and WebKit real-Hub lost-acknowledgement,
reload and explicit-retry fixtures passed. Isolated production-image smoke
verified private socket/auth boundaries, schema 31, gateway restart continuity
and engine reconnect. The 0.166 image fileId+savedPath regression preserves exact
source paths and never fabricates bytes/URLs for an unsupported bare fileId.
These checks do not claim fresh model inference, every third-party integration,
or physical iPhone UI acceptance.

Server evidence: `/home/abysscloud/codex-web-releases/e3581884/`,
`deployment-e3581884.json` in the existing service root, and the exact Windows
coordinator operation above. See [runtime updates](CODEX_RUNTIME_UPDATES.md).

### Per-chat Results — October 24 (installed)

The owner now requests separate Results for each chat. Codex's workspace tab was
using the project aggregation endpoint and a project-keyed mounted feed. It now
uses the existing thread endpoint and a thread-keyed feed, including its search,
counts, pagination, gallery, selected items and reasoning. GPT and intake Results
already use their exact conversation/thread endpoints. Stored results and source
identities are unchanged. This is a compatible web-only change.

Build/type checks passed. The authenticated full-app fixture passed in Chromium
and WebKit at 390/1024 px: two chats with identical filenames and turn IDs,
pagination, exact result access (cross-chat 404), counts, search, image gallery,
reasoning, an empty third chat, delayed old responses and retained composer draft.
See `tests/results-chat.browser.mjs`. Physical iPhone interaction is not claimed.

Web-only release `f5c5fbe6` is published through the normal compatibility-checked
publisher. The public manifest and entry JavaScript match the verified build:
`4c276632c708673760b818f304b8647813860df4f976ac70e176791ea0ce7860`.
Engine, gateway and native GPT container IDs/start times are unchanged. No data
migration or service restart. Exact source comparison, build/browser logs and
publication proof are in the private host's `codex-web-releases/f5c5fbe6/`.

### Result source locations — October 24 (installed)

File/image cards now show their known original computer path below the title in
small wrapping text. The shared result projection resolves existing captured and
failed file metadata by exact thread/source identity; native image capture keeps
file paths while dropping inline image bytes after caching. A matching later
history observation can restore an older image's cleared path. Inline images and
unknown legacy paths do not invent a computer location or expose a Hub cache URL.
Thread/project feeds and nested reasoning use the same projection.

Build/type checks and 31 focused image/result/storage tests passed. Chromium and
WebKit verified phone/tablet layouts in four themes, long paths, downloads,
gallery, saved drafts/disclosure and existing actions. Screenshots were inspected.
Release `0ffa2acc` is committed on main and installed in engine and gateway after
the owner reported all tasks stopped. Its actual runtime image passed ten
source-location/expiry checks. Independent user service
`abyssdeck-result-paths-upgrade-0ffa2acc` verified the preceding `31803507`
activation, fresh native continuity and the ordinary guarded engine/web upgrade.
Actual container image IDs and public web manifest match the packaged release;
manifest `53ff088252c4f14b98f818964d1d4ff24d2795aff24512cb0f74ee37d8b332f3`.
Native GPT identity/start time are unchanged. Installed shared result projection
verified 281 available artifacts, zero pending captures and 38 known original
paths across the 54 selected turns. Physical iPhone interaction is not claimed.
Online checkpoint preparation took 430895 ms; final validation, snapshot/restore
and activation caused 415522 ms of gateway downtime. Three verified engine
checkpoints are retained. Private release evidence is under
`/home/abysscloud/codex-web-releases/<revision>/verification.json`.

### Result artifact quota and expiry — October 24 (installed)

The reported missing `slopes-green-3.png` was reproduced in the installed Hub as
`ARTIFACT_STORAGE_FULL`: the 8 GiB artifact quota had 54,373 bytes remaining,
although the host had approximately 634 GiB free. The exact Windows source read
successfully. Its SHA-256-checked preview was recovered into the original native
image identity without changing any thread or restarting native work.

The owner requested 60 GiB and automatic oldest-first deletion. Private host
configuration and the installed engine use that budget and
`artifactRetention: oldest`. The new shared
artifact writer expires eligible old PNG/file/streamed result bytes on pressure,
preserving text, IDs, receipts, uploads, active/uncertain work and saved evidence.
Expiry is durable and reports HTTP 410, including after restart/backup/restore.
The default for other installations remains `keep`. GPT native storage is separate.

Linux build/type checks and 41 focused artifact/image/storage/backup/upgrade tests
passed. Chromium and WebKit passed phone/tablet live/completed/reload/viewer/draft
checks plus an expired-image card. Guarded production activation is verified;
native tasks were not interrupted. Evidence is in the host's `artifact-quota-*.log` files
and isolated `codex-artifact-quota-20261024` workspace.

Release `31803507` is committed on main, packaged, and passed the same eight
expiry checks inside its actual runtime image. An independent user systemd unit
completed ordinary idle-guarded activation and verified the installed 60 GiB
policy, public web version and unchanged native GPT process. No force flag.
The subsequent `0ffa2acc` release retains the same verified policy.
The owner narrowed backfill to the last two requests per affected chat. That
bounded pass recovered 43 additional images and 9 files successfully, without
replaying model work; already restored older images were retained. The exact
selected turn IDs and per-item receipts remain in private host recovery journals.
Post-installation validation found all 252 images and 29 files available with no
missing bytes or pending captures in that scope. Total artifact storage is
10,550,531,036 bytes of 64,424,509,440. Older recovery outside the requested scope
was stopped; already saved content was retained.

### Independent project chats — October 21 (installed)

Two defects were reproduced and repaired at their shared boundaries. The Hub's
turn admission rejected a send whenever any ordinary chat in the project was
active; it now checks the exact target chat. Same-chat busy/unknown admission,
native writer ownership, approvals and the short project operation lock remain.
In the web client a delayed catalog response after creation/send/refresh could
replace a newer explicit chat selection. Navigation now invalidates that older
request, including the device and overview project entries.

Linux build/type checks and 37 focused Hub/access/queue/maintenance/Team-upgrade
tests passed. Chromium and WebKit mobile fixtures cover five identically named
empty chats, repeated selection without creation POSTs, separate drafts, delayed
catalog selection and a second running chat while the first keeps its exact turn.
The delayed-catalog case fails on the original frontend and passes after repair.
See `tests/multi-chat.browser.mjs` and the independent-chat case in `hub.test.mjs`.

The owner's reported creation of additional empty chats by tapping an existing
title is not fully explained: stored receipts prove separate successful create
commands, but ordinary title taps did not reproduce them in either browser.
The selection race is verified separately and is not proof of that symptom's
root cause. No existing chat, draft or receipt was removed; no native task was
interrupted. Physical iPhone behavior is not claimed.

Engine and gateway `codex-web-hub:fbbf8770` are installed through the normal idle
guard (no force). The public HTTPS entry matches the verified release image;
manifest `e4895824a654f3303f4703024e7507425550f7a5d2482a131b1fbac37ee2d076`.
The actual packaged modules passed isolated authenticated HTTP checks for parallel
sends, same-chat rejection, read-only navigation and completion isolation.
Post-installation checks confirm the seven reported chat identities and all five
empty-chat creation receipts remain. Native GPT container identity/start time are
unchanged. The checkpoint and restore checks caused 459876 ms of gateway downtime;
three verified engine checkpoints are retained. Exact evidence is in the host's
`codex-web-releases/fbbf8770/verification.json` and adjacent logs. PR: #241.

### Codex public images — October 14 (installed)

Fixed the shared live/history image path. `imageView`, function output, dynamic
tools and native image generation were previously omitted; Results reasoning also
filtered out the image category. Public tool images now retain exact turn/item
identity, appear in chat and reasoning, and are captured before anyone opens a
thumbnail. Existing saved images are reused; old available native history repairs
on opening. No native input is resumed or replayed.

Installed engine/gateway `codex-web-hub:e3abb768` through the guarded idle update,
with checkpoint/restore admission and three-checkpoint retention. Public HTTPS,
local gateway and the packaged web serve manifest
`bdd734bd67d423b53cc2edeccee2ab6710fecb05d07108ad718f018850757fda`;
the public entry asset matches the release bytes. Native GPT container identity
and start time are unchanged. Post-installation SSH, Codex login/executable and
Companion checks passed. The actual installed Hub modules passed isolated HTTP
history, image, reasoning and Results checks, including unauthenticated denial.
This uses a separate test database; authenticated owner browser interaction and
physical iPhone behavior are not claimed. Evidence, exact source bundle and
browser captures are in `codex-web-releases/e3abb768/verification.json` and its
adjacent files. The release includes the previous background-upload changes.

Linux build/type checks and 35 focused backend tests passed. Chromium/WebKit passed
the dedicated chat image test (live, completed, reload, viewer, draft, phone/tablet)
and Results feed test (four themes, phone/tablet, reasoning image viewer). Phone
chat and reasoning screenshots were inspected. Two broader, unmodified browser
checks exposed unrelated stale expectations: `native-work.browser.mjs` expects a
download dialog where the shared viewer opens; `message-results.browser.mjs`
times out at its existing external-thumbnail scroll check. They are not counted
as passing. The focused new image scenarios run independently and pass.

See [native image coverage and recovery limits](CODEX_INTEGRATION.md#public-tool-images-2026-10-14).

### Background Files uploads — October 14 (web installed)

Web-only release `e3d4a22d` is published. Public HTTPS and the local gateway both
serve manifest `02c011ba687d831a0e1d2b258af4226643d6c5b2e50ffb3c7d2aaba56eca7986`;
the entry asset matches the verified image byte-for-byte. Engine and native GPT
container IDs/start times are unchanged (`be49917a`). Evidence and the source bundle
are in `codex-web-releases/e3d4a22d/verification.json` and adjacent build/browser logs.
The production browser reached login, so authenticated production upload interaction
is not claimed; browser functional evidence below uses isolated fixtures.

Started project uploads, edited copies and archive extraction now share a page-owned
queue per exact project/checkout. Closing the upload dialog or Files no longer
aborts requests, discards File handles or revokes the transfer's own grant. Grants
renew between requests for long transfers. Returning online/visible reconciles
transport-interrupted uploads with their existing IDs and completion receipts.
Cancellation, logout, byte-prefix verification, destination and conflict checks remain.
No new header button or status panel was added; the cancelled header-upload proposal
was not included.

Linux type/build checks and eight focused upload/chunk tests passed. Chromium and
WebKit passed the upload suite (closed windows during chunks/commit, wake recovery,
grant renewal, cancellation/logout, receipt and prefix checks), archive-selection
suite and manual-edit suite. Phone/tablet/desktop and four-theme checks passed;
the phone upload render was inspected. These are fixtures, not physical iPhone proof.

iOS can suspend or destroy Safari/PWA. The web implementation continues while
execution is allowed and resumes on return; uninterrupted phone-to-Hub transmission
during OS suspension is not guaranteed. Full page destruction requires original-file
reselection when bytes remain. See [background upload boundaries](BACKGROUND_FILE_UPLOADS.md).

### GPT new-chat readiness follow-up — October 13 (installed verification)

Installed engine/gateway `codex-web-hub:be49917a` and owner adapter
`codex-web-gpt-native:26.1007.21434-be49917a`. The guarded update verified its
checkpoint and restore rehearsal, retained the latest three completed checkpoints,
and preserved the native profile, account and prior operation receipts. Web assets
are unchanged. Build/type checks, 257 native GPT tests (including saturated-read
readiness and recovery/account admission), and nine adapter-upgrade tests passed.

Post-installation, the actual HTTP handlers, GptService queue and native transport
created another new conversation and returned `ABYSSDECK_READY_OK`. Canonical
readback verified exactly one matching user message and a completed assistant final.
The diagnostic used its own database and durable operation identity; it did not
replay any owner request. Owner queued/preparing/running job counts are zero, the
recovered delivered request remains idle, and four old uncertain receipts remain.
GPT, public HTTPS, SSH, Codex login and Companion checks passed; native task/memory
refusal counters remained zero. Evidence is on the host in
`codex-web-releases/be49917a/verification.json` and
`services/codex-web/data/verification-new-chat-be49917a/operation.json`.
Browser automation was unavailable in this session, so authenticated browser
interaction is not claimed. This supersedes the earlier `bb8ab08e` installation.

Owner ordinary use exposed a remaining renderer hang after the update: the native
supervisor answered, but two history lanes and a dispatch were retained while one
renderer consumed a CPU core. Cgroup memory/task counters were zero. Explicit
scoped recovery restored the renderer; exact canonical readback proved delivery of
the retained request with no answer. Audited recovery preserved that receipt and
marked the job idle, without replay or a claim of successful completion.

Found an additional shared admission defect: local account/app-shell readiness was
queued behind upstream history reads both in the Hub transport and native service.
It now has one coalesced independent lane. Manual recovery and exact account checks
still apply; network read and writer limits are unchanged. No upstream probe,
arbitrary network deadline, automatic restart or extra status UI is added.

A live diagnostic using the installed HTTP handlers, GptService queue and native
transport created a new chat and saved `ABYSSDECK_HUB_OK`, with exact delivery proof.
It used an isolated diagnostic database; this is not an authenticated production
browser test. The low-level native test alone from the earlier snapshot did not
cover these Hub boundaries. The CPU hang's underlying native cause is not yet
established; readiness lane isolation does not claim to repair a frozen renderer.

### GPT client update and recovery — October 13 (earlier installed verification)

Installed official native ChatGPT `26.1007.21434` with the matching adapter image
`codex-web-gpt-native:26.1007.21434-bb8ab08e`; engine and gateway now run
`codex-web-hub:bb8ab08e`, schema 31. This supersedes the activation-pending snapshot
below. Public web release is
`ed4bade7b3694be67af0ac214c26cddac557ece79285f0cf0c76e358bd48a8c6`.
The guarded update verified its checkpoint and restore rehearsal before activation;
completed checkpoint retention kept the newest three backups.

The owner confirmed that no GPT work was active. Explicit owner-client recovery
and the audited exact-job recovery command released the stale delivered running
job as **idle**, retaining its receipt and 862 characters of saved output. No old
request was resent or declared complete. Finished native streams now release their
exact delivered jobs even when canonical history is temporarily unavailable,
including recovery after Hub restart; uncertain delivery remains protected.
The sequential deletion and public-output repairs described below are activated.

Candidate compatibility passed on a private profile copy. The actual restored
installation additionally exposed Chromium renderer startup failures at the old
512-task/3-GiB limits. The owner container now has bounded 1,024-task/4-GiB memory
and 5-GiB memory+swap limits, preserving its CPU limit, sandbox and seccomp.
After explicit recovery, cgroup refusal/OOM counters remained zero through history,
model and real-send checks. Other users' clients were not resized or restarted.

Validation: production build/type checks, 315 focused Linux tests, nine native
upgrade/rollback tests and four audited-recovery tests passed. Earlier Chromium and
WebKit library/progress tests cover the unchanged web assets. Installed account,
model catalog and canonical history reads succeeded. A single durable test send in
a separate conversation returned `ABYSSDECK_NATIVE_OK`; canonical readback verified
exactly one matching user message and the exact completed assistant response.
No HTTP 429 occurred in these post-recovery checks; this does not eliminate future
upstream rate limits or establish a full-library content audit.

Post-activation maintenance reports idle with no blockers; owner jobs contain no
queued/preparing/running entries. Four older uncertain receipts remain preserved.
GPT, SSH, Codex login, Companion and model checks are healthy. Private deployment,
native send/readback and resource evidence are recorded in
`codex-web-releases/bb8ab08e/verification.json` and
`codex-web-native-update-20261013/send-proof.json` on the host. Public HTTPS and its
release manifest were checked; authenticated installed-browser interaction was not
claimed from the login-page check. The previous native container remains stopped
for rollback; account/profile/history storage and selected Codex runtime are retained.

### GPT deletion and public-output recovery — October 13 (earlier pre-activation snapshot)

Compared ten exact pinned/recent native conversation identities with the owner's
Hub library and retained history. Titles and identities agree; chats not previously
opened through the Hub do not necessarily have a local history copy. Native history
reads themselves return HTTP 429, so this is not proof of a complete content audit.
One retained job is still `running`; native sidebar `idle` is insufficient to mark
its exact turn complete. The engine admission check currently retains that blocker.
The engine, gateway and native supervisor are responsive; no resource-exhaustion
cause or upstream rate-limit cause has been established.

Fixed two shared failure classes:

- Deletion keeps a durable FIFO head and hides all requested chats immediately.
  Uncertain effects are reconciled through the same receipt. A stale send guard
  now permits read-only proof that another client already deleted the exact chat;
  it does not bypass write admission or modify the original send receipt. Repeated
  unchanged admission refusals become spaced absence checks. Native Retry-After
  controls the whole deletion queue without extension. High local attempt counts
  were queue passes without native delete receipts, not evidence of repeated DELETEs.
- Already delivered public output is retained by exact message ID and prefix,
  including recent idle receipts. A stale partial history cannot truncate it.
  Final canonical text wins; live output cannot establish delivery, branch membership
  or completion, and cannot resume an expired idle watch. No additional history poll.

Focused source tests and type checks pass, including queue restart/order, external
deletion with stale receipts, lost acknowledgements, short/long Retry-After, exact
message identity, account/payload mismatch, history failure and idle-watch expiry.
Production Hub/web build passed with 116 focused Linux tests and nine native
upgrade/rollback tests. Chromium and WebKit verified lost-acknowledgement deletion,
reload reconciliation, queued-following work and settled public-progress display.
The old browser expectation that settled progress must disappear was corrected:
saved steps remain available, with no spinner or Stop action. Repository checks pass.

Prepared exact-source candidates `codex-web-hub:a29727ae` and
`codex-web-gpt-native:26.928.31416-a29727ae`. Schema-31 compatibility, module imports
and the final native module/source equality were checked in the packaged images.
The native image changes the adapter only, retaining the current native application.
Host source and proof are under `codex-web-releases/a29727ae/` (`verification.json`).
**Not activated:** the actual installed engine's final maintenance check still
reports one active GPT job. The native client still returns HTTP 429 for its
canonical history. No automatic activation worker was started and no completion
was inferred from elapsed time or the sidebar badge. Source fixes are `04fdbb11`
and `a29727ae`; installed engine/native images remain unchanged.
No live chat operation was replayed, no saved receipt was manually rewritten and
no native client was restarted to work around HTTP 429.

### Quiet composer — October 13 (web publication verified)

Removed the shared Codex compatibility disclosure from `ComposerOptions` for all
projects and chats. The installed engine's historical version allowlist produces
the notice even for the now verified 0.162.1; this is not an observed RPC failure.
The composer no longer displays capability diagnostic warnings. Actual settings
and operation errors retain their existing handling; no backend compatibility
claim, capability support or send admission is changed by this presentation fix.

Production web build passed. A browser check injected the exact old-engine
warning and verified its absence in mobile and wide layouts, available model/mode
controls and preserved draft. Published `bd6b141f` through the checked web-only
publisher; public release is
`c6226262fb8e4224549deb028dc138367848e6999411d6cee9c4eac5f25736f9`.
HTTPS version and entry asset were verified. Engine/gateway container IDs, start
times and restart counts were unchanged. No native restart or chat replay.

### Durable Codex runtime coordinator — October 13 (installed, activation verified)

Installed the owner-scoped `CodexWebRuntimeUpdate` Scheduled Task, Limited /
Interactive, IgnoreNew, one-minute repeat plus logon recovery. Its immutable
coordinator release and per-operation sealed snapshots live under the existing
Companion updates root. A file lock excludes parallel installers/runners; it
persists intents before effects and reconciles the exact Hub operation, selected
config and real processes after interruption. Release verifies the preserved
account and selected executable. Safe startup rollback and post-activation
retention are included; identity conflicts remain explicit and never force-stop
native work. The old one-off helper stays retired.

17 focused staging, Hub maintenance and coordinator tests passed, including
process death at every modeled journal/effect boundary. A real disposable
Scheduled Task survived the launching command and confirmed ancestry outside
Codex. The installed coordinator independently reported PowerShell → svchost →
services → wininit, completed its initial pass successfully and resumed the same
operation on a second scheduled start. Read back the actual task's logon/repeat
triggers, limited principal, IgnoreNew and three-minute execution bound.

Operation `1dbf6afd-2862-4c1f-bb5e-f64fb00bd186` selects the verified 0.162.1
candidate. A subsequent live check confirmed `completed` at 13:12:07 +03:00,
with cleanup complete. The selected command and actual native process PID 20892
(broker parent 25444) both use `runtime/0.162.1/bin/codex.exe`; the executable
reports `codex-cli 0.162.1`. The exact Hub operation returns `released` (HTTP 200),
and the activation receipt is present. The scheduled task reports result 0.
**0.162.1 activation is verified.** No physical reboot was performed. This
operations coordinator has no dedicated update-progress indicator in the web UI.
See [operation and recovery guide](CODEX_RUNTIME_UPDATES.md) for paths, commands,
retention, owner-only scope and remaining failure boundaries. Companion UI wizard
integration is not part of this installed operations command.

### Recovery from orphaned Codex update — October 13 (live recovery verified)

The one-off update coordinator disappeared while the server retained its exact
maintenance lease in `drained`. Its local journal still said `waitingIdle` and
the configured runtime was unchanged. Windows subsequently shows a fresh boot;
the exact cause/time of coordinator termination has not been established.
The durable admission fence caused chat queue/capability requests to return 409
while the website and engine stayed healthy. This was an update coordination
failure, not proof of a broken 0.162.1 binary.

Recovered the original operation with the existing Hub `release` path, including
preserved-account validation. The lease is now `released`; a real broker child
runs the unchanged 0.159.2 path and the user's chat queue requests return 200.
No messages were replayed and no Hub/GPT service was restarted. Retired both
copies of the unsafe one-off activation entry point (they now fail before any
operation); retained its original script/journal as evidence. Local update state
is `cancelledRecovered`. There is no pending activation from that helper.

Future automatic activation must run in a durable coordinator independent of the
native process being drained, with restart reconciliation before acquiring or
releasing admission. `Start-Process -WindowStyle Hidden` alone does not prove
independence from the native process/job lifetime. Local state may lag a confirmed
server side effect; recovery must read the exact server lease first. Do not
auto-expire the server fence merely by time or replay an uncertain chat operation.
The durable coordinator above supersedes this recovery checkpoint; do not reuse
the retired helper.

### Codex update and compatibility audit — October 13 (candidate verified, activation waiting)

Historical checkpoint below; superseded by the recovery above.

Desktop Codex `26.1007.2314.0` matches the official Windows package. Companion
still runs `0.159.2`; stable `0.162.1` is staged as a complete verified package
under its existing runtime root. The existing adapter passed initialize, account,
model catalogue, bounded thread/turn/item history, MCP inventory and command
execution against the new binary. 31 focused tests passed, including the new
idempotent package-staging and integrity regression. Browser and node_repl smoke
checks passed; Computer Use capture works but input remains untested on locked
Windows. Native cua_repl returns an empty surface inventory.

A bounded background activation is queued through the existing owner Hub's
native-idle maintenance lease, preserving account/operation receipts. The latest
observed state is `waitingIdle`, **not activated**. Durable result:
`%LOCALAPPDATA%\CodexWeb\companion-persistent\updates\0.162.1\state.json`.
No active native writer, GPT, Hub engine or other Companion module was restarted.
See [the full audit](CODEX_UPDATE_AUDIT_2026-10-13.md) for package paths, warnings,
new-feature priorities and the outstanding activation/retention/GUI checks.

### Mobile panel on mode switching — October 11 (installed)

The shared mode transition opens the destination's navigation drawer in compact
layouts. Top-level Codex/GPT share drawer state; embedded GPT retains its local
drawer. The Codex drawer reattaches on returning from GPT, and entering wide
layout releases compact modality. Desktop retains ordinary non-modal navigation.
TypeScript and Vite passed. Chromium/WebKit checks at 390/1024/1366 verify the
destination panel directly after every mode click, without manually opening it;
chats, Results and drafts survive, with no Codex turn dispatch. The Chromium
keyboard/two-mode navigation suite also passed. Screenshots were inspected.
Web-only publication installed `2d2d85d3`, public version
`0c1a2a3b2183143fec32109bf0996839273e7e1a716060b814802cb702a81d7c`.
The publisher verified the served version. Engine, gateway and both native GPT
clients retained identical images, start times, health and restart counts.
Evidence: `/tmp/abyssdeck-mode-panel-20261011/`. This is browser verification,
not a claim of physical iPhone testing.

### Three-mode navigation — October 11 (installed)

The existing footer client button cycles Codex → GPT → shared projects → Codex.
The separate shared-spaces header button is removed. Keyboard switching uses the
same cycle; accounts without shared spaces retain two modes. Codex/shared project
locations remain separate, including empty shared home and project overviews;
GPT remembers its results/chat view and overview across client switches.
The shared/browser build and TypeScript checks passed. Focused Chromium/WebKit
checks at 390/1024 verify separate personal/shared chats, GPT chat and Results
restoration, retained drafts, one footer mode button and no Codex turn dispatch.
The Chromium navigation suite also passed two-mode fallback, keyboard commands,
shortcut persistence, private pins and 16 themed layouts. The test now waits for
drawer closure before typing; its initial empty-draft result was input attempted
while the document was still inert. WebKit's known aborted presence request is
excluded only during the fixture's explicit account-document reload.

Web-only publication installed `99fb2163`, public version
`ecb63b32a5e4ddee331719909f1d232271680043e3de34bbbfe8dc808c78268e`.
The publisher verified the served version. A fresh before/after Docker inspection
confirms unchanged images, start times, health and restart counts for engine,
gateway and both native GPT clients. Engine/gateway remain on `62bc546e`;
no running chat was restarted. Browser screenshots and the publication/runtime
receipts are in `/tmp/abyssdeck-modes-20261011/`. These checks are not a physical
iPhone acceptance claim. Personal/shared mode locations are retained within the
mounted workspace; this change does not add cross-reload persistence for them.

### Full-width message file cards — October 10 (installed)

File attachment cards fill the available message width in the shared Codex
attachment list (including Intake) and GPT messages. Filenames use the remaining
row width instead of the old 135px cap. Image galleries and composer attachments
retain their existing layout. TypeScript and the clean Vite build passed.
Chromium/WebKit layout checks at 390/1024 show cards matching their container
width, filenames using the available space, and no page overflow; composer cards
retain their compact width. Web-only publication installed `4be37881`, public
version `644c0000488a50241155104c8ee5a89c960ea298633b46e7833cfecfbc9752e6`.
The publisher verified the served version. Engine, gateway and both native GPT
clients retained identical images, start times, health and restart counts.
Browser screenshots are in `/tmp/abyssdeck-attachments-20261010/proof/`;
these checks are not a physical-device acceptance claim.

### Project activity: deleted-chat counts — October 10 (installed)

Correction to the previous diagnosis and web release `765bd08c`: TrainerOS has
one visible chat. The other two stored rows are explicitly deleted in the Codex
library. The navigation aggregator and project thread count ignored these
tombstones while the UI hid their rows; a deleted chat's unseen failed outcome
produced the extra indicator. Replacing checkmarks with inbox icons did not fix
this defect and is reverted.

Presentation queries now share one library-aware visibility rule before counting,
sorting and pagination: navigation snapshots/streams, project counts, chat lists,
overview and automatic current-chat selection exclude archived/deleted entries
using exact native/local identities. Storage/history/receipts and runtime safety
queries remain intact. A single active chat suppresses its previous unread badge;
only aggregate project/section badges may represent different visible chats.
The clean build/typecheck and 62 focused tests passed, including 210 deleted
predecessors, native/local library identity, cross-client isolation, catalog
counts, HTTP/WebSocket snapshots, archive/unarchive and preserved receipts.
Chromium/WebKit passed activity states at 390/1024 and queue/read-receipt checks.
Guarded engine/web activation installed `62bc546e` at 21:02 UTC October 9
(October 10 locally), public version
`ba993d600daf505a6df35ec624ecdb4753193d822078cbf29b65b0c2ec6a66c3`.
Engine/gateway are healthy. Both GPT containers retained their prior images,
start times and zero restarts. Checkpoint retention completed normally.

Authenticated live readback confirms TrainerOS has exactly one visible chat;
the hidden predecessor and its receipt still exist. At verification the current
chat had already ended with native `CODEX_ERROR` / `Bad Request`, so its correct
aggregate was active=0, unread=1. No chat was resumed or message replayed during
this check. Evidence is in `/tmp/abyssdeck-visibility-20261009/`; browser checks
are not a physical-device acceptance claim.

### Document navigation and interactive layouts — October 9 (installed)

Owner screenshots exposed two shared gaps: Markdown readers removed all links and
images, and native interactive layouts lost local state/setter callbacks. The
Screenshots link in the reported Codex answer really targets README.md, an image
index; no artifact substitution was found. Shared reading now preserves linked
images/files, opens the common nested viewer, and keeps document position/draft.
Image transfers do not delay text. Captured Markdown authorizes only its actual
links, bound to the exact source machine/root and immutable parent; no filename
matching or current-project fallback. Existing storage/transfer checks remain.

The shared GPT renderer now supports local state and setter-based controls/presets.
The actual four-channel mixer passes Chromium/WebKit at 390 and 1024 widths,
including independent messages, input focus, three presets and no action requests.
Source support/limits are in GPT_CONTENT_SUPPORT.md. The systemic-fix rule is
recorded in AGENTS.md and the owner-requested persistent memory note.

Guarded delivery installed engine/gateway `29d44ea6` on October 9 at 20:14 UTC,
public web `4c409d88c1e278bc25650c5ea79a1b57ef39b4afb43f538aa9084758ab9226fb`.
Both services are healthy. Both native GPT clients retained their existing images,
process start times and zero restarts; no native update or input replay occurred.
Checkpoint preparation took 208 seconds while the old Hub remained available;
the verified cold checkpoint and activation took 241 seconds of Hub downtime.
Normal checkpoint retention completed, retaining the latest three complete copies.

The clean release build/typecheck and 103 focused tests passed. Browser coverage
passed in Chromium/WebKit: document links and the actual interactive mixer at
390/1024 widths (four runs each), complete book reading in both engines, and rich
content at phone/tablet/desktop widths (six runs). Mixer screenshots wait for
all eight actual SVG icons. These are automated/browser checks, not a physical
iPhone acceptance claim.

Authenticated readback through the installed public Hub resolved the exact original
Codex message's README and all three linked PNGs: `event-attendance-wide.png`
(427777 bytes), `event-attendance-narrow.png` (262872), and
`event-attendance-history.png` (30949). All three SHA-256 values match the owner's
original files in the referenced checkout. The original link still correctly
opens its README image index; that reader now displays and opens the images.
The README's focused-render provenance is preserved, not relabeled as installed
application screenshots. Private verification output is retained with the server
release evidence in `/tmp/abyssdeck-document-20261009/`.

Compact Markdown previews share the same source resolver/nested viewer without
starting full-book pagination. The large-book Chromium/WebKit regression passes
with a 30-second initial full-index assertion window; the shared-host WebKit run
exceeded its old five-second assertion. Current-chapter text remains readable
while the complete page total is calculated. No timeout/restart behavior was
added to the application.

### Systemic GPT content pipeline repair — October 9 (installed)

Replaced screenshot-specific handling with a shared parser/renderer and a typed
public component projection across native graph, live events, receipts, Hub
history and Results. Covers original AsyncImage/Cite metadata, per-message
resolution, metadata-only updates, SVG, template conditions/arithmetic, isolated
unsupported children, WritingBlock/FileCite and full public commentary. Results
and steps now use the same message renderer and known file viewer entry. Original
copy/export text and hidden-content filtering are preserved. See
[content coverage](GPT_CONTENT_SUPPORT.md#systemic-correction--october-9).

Source checks and an isolated Linux build passed: 126 pipeline tests, followed
by 64 parser/metadata and previous-defect/deployment regression checks (overlapping
suites). Chromium/WebKit passed phone, tablet and desktop coverage; final
parser-bound verification is recorded with the release proof. Native inspector
probes remain prohibited after the earlier incident.

The first engine activation (`9bebda5b`) reached a healthy process but failed the
web publisher's three-second `/internal/runtime` read during cold startup,
before exposing the candidate. The standard updater entered checkpoint rollback;
native GPT was not replaced. The same timeout affected the old gateway's first
startup during rollback; its existing service recovery then restored the old
healthy pair. The common identity read now waits up to 30 seconds for gateway,
publisher and owner migration startup, without polling or weakening admission.
A delayed-startup regression covers both publisher and gateway; previous gateway,
maintenance and Team rollback checks pass in Linux. The final pass also shares
one citation-file index across server/browser Results, with a 10,000-file
regression. Guarded retry installed engine/gateway `b9487e6e` at 19:00 UTC,
public web `c387a84b98efd41abe6f70aa64df300bf565471cdc39d95c0949be66ca07cc5d`,
and the owner adapter `26.928.31416-b9487e6e` after verified native idle. Account,
profile, receipts and the other member client were retained; no input replay.
The exact G2 answer initially exposed opaque resolution IDs absent from raw
markup. The completed binding correction and real readback are recorded below.

The karaoke follow-up is published as web revision `1d60af86`, version
`c620aba1`.
All six Chromium/WebKit viewport checks include the complete native diagram,
68 waveform bars, eight grid lines, color markers and catalogue icons. Original
Hub/engine processes were retained for this web publication. The owner adapter
binding reader was initially at `26.928.31416-1d60af86`; fresh G2 readback exposed
compiler-hoisted constants that the first literal reader did not resolve.

Final owner adapter `26.928.31416-be390707` resolves the actual
`__dilConstants["key"]` bindings. A scoped local presentation read established
that contract without inspector probes or executable-program evaluation.
Authenticated production readback now matches all three Cite nodes (five original
sources) and the AsyncImage; the original image URL returns HTTP 200 image/jpeg.
Chromium and WebKit render that real returned answer with one loaded image, five
source links and no horizontal overflow. Opaque IDs and exact-props aliases are
both retained, so raw reference counts include aliases, not duplicate rendered
assets. All native activations used verified-idle admission; the other member
client, profile/account bindings and uncertain receipts were preserved.
The engine/gateway remain healthy `b9487e6e` with no further restart for these
web/native follow-ups. Public authenticated version read matches `c620aba1`.

Evidence is in `/tmp/abyssdeck-rich-systemic-20261009` on the owner host:
`audit-tests.log` (52 native tests), `browsers-final.log` (six viewport checks),
`readback-check.json`, `real-browser.log` and `evidence/*-karaoke-*.png`,
`evidence/*-real-g2.png`. The exact-answer metadata stays in private local files,
not committed fixtures. Physical iPhone behavior is assessed through ordinary
owner use; desktop WebKit checks are not claimed as iPhone verification.

### GPT missing image layout and unresolved native assets — October 9

The G2 comparison screenshot exposes an `AsyncImage` placeholder ignoring the
authored `maxWidth="155px"` and `aspectRatio="4:3"`, squeezing its sibling text.
The fallback now respects those dimensions, shrinks within its parent and wraps
its explanation. A reproduction in actual GPT message containers passes all six
Chromium/WebKit width combinations; fifteen parser tests, web typecheck and
production build pass. Published web-only revision `8754450c`, public version
`79260a25154788e6f4f37e3efabdc0a5b4a4b4a792c4282cd75b5ebf4c87ea39`.
Public readback matches. This publication did not restart native GPT, Hub or
engine; the earlier diagnostic restart is recorded separately below.

The image and citations themselves are **not restored**. An exact public native
graph read returns no attachments or content references for this answer. Offline
inspection of installed build 26.928.31416 locates the missing public data in
`metadata.model_dil_v2.appData.opGenui.componentResults` (legacy `componentData`).
Native `AsyncImage` consumes resolved `state.images`; `Cite` consumes `state.items`.
The current adapter projects neither. See the content-support document for the
mapping contract; do not substitute newly searched images or guessed source URLs.

Diagnostic incident: a live inspector probe at 16:52:34 UTC was immediately
followed by native GPT exit code 1 and automatic restart at 16:52:35 UTC. Exact
failure cause was not established; the probe is not safe to repeat on the active
client. Owner informed. No input was replayed; ordinary adapter status and the
exact public graph read subsequently succeeded. Hub/engine were not restarted.

### GPT layout fidelity — October 9 comparison

The owner compared the same native answer and AbyssDeck rendering. Read the exact
cached public answer without refreshing or restarting GPT: its header is a row
with `layers` and Markdown, not the simplified title used in the initial fixture.
Rows now keep icon/text together unless wrapping is explicitly requested; layout
paragraph spacing overrides ordinary chat paragraph margins. Added the layers
icon and its secondary color. Neutral layout surfaces no longer inherit CRT green
text color, keeping supplied translucent green highlights visibly distinct.
The reproduction now uses the actual header inside the real GPT message classes.
Fifteen parser tests, web typecheck and production build pass. Chromium/WebKit
pass at 390/820/1366 widths with icon/title geometry and zero paragraph margins
verified; phone captures also cover Organizer, Classic Dark and Hi-Tech 2000.
Published web-only revision `c520cd82`, public version
`148c4bf883232d9fc045f87918b3e43e12d6e11ea23b52ff4e3bb56a207ca7ad`.
Public readback matches. GPT, Hub and engine identities/start times are unchanged.

### GPT local layout declarations — October 9 follow-up

The owner's next screenshots use `{@body const tabs=...}` before nested loops,
conditional backgrounds and object padding. The earlier inline-list release did
not cover this structure. Added scoped data declarations, comparison/Boolean/
ternary data expressions and balanced attribute parsing; supplied units, axis
padding, RGBA backgrounds, text alignment/sizes and explicit grid columns render
through the same themed layout. No JavaScript execution or chat operations.
The complete three-game/fifteen-tab reproduction is retained as a public fixture.
Fifteen focused tests, web typecheck and production build pass. Chromium/WebKit
pass at 390/820/1366 widths, including all fifteen cells, six highlighted tabs,
axis padding and preserved five-column rows. Published web-only revision
`1819145c`, public version
`7b7312457e4ec171e867680ee9875ed18feb109fddcc2f4f58896c9b1a64c6a6`.
Public readback matches; GPT, Hub and engine container identities/start times
are unchanged. Physical iPhone behavior remains subject to ordinary use feedback.

### GPT layout list templates — October 9

The reported game-menu cards displayed `{#each ...}` and `{item.name}` as raw
text. The shared public layout renderer now expands literal list templates,
including nested local lists and optional indices, and binds scalar text/icon
attributes. Added the observed play, minimize, settings, chat and logout icons.
Original message/copy bytes, code offsets and literal code remain unchanged;
unsupported expressions remain visible and no model-supplied JavaScript runs.
Thirteen focused parser/projection tests, web typecheck and production build pass.
Chromium/WebKit checks pass at 390/820/1366 widths; the five observed game actions
render as individual rows with resolved icons and no raw each/path placeholders.
Published web-only revision `8484ba37`, public version
`32648ed79545c05ede1ee74027494f4d430850a52a79a3acf990c2019b33de7b`.
Public readback matches; native GPT, Hub and engine containers/start times are
unchanged. Browser evidence is not a claim of physical iPhone acceptance.

### GPT large-history recovery — October 9

The owner reported two chats remaining at a loading indicator. Live diagnosis
found a native renderer using one CPU core for about 20 hours and one recorded
container OOM kill. An explicit, receipt-backed recovery restarted only the
owner's native GPT client; account/catalog reads recovered. Profile/binding and
dispatch receipts were preserved, with private evidence and a receipt backup in
`/tmp/abyssdeck-chat-loading-20261009`. No prompt was replayed.

Further reads distinguished two failures: the Yuri conversation hit the adapter's
16 MiB **raw upstream history** cutoff, while the TrainerOS evaluation conversation
returned upstream HTTP 500. Remove that raw cutoff: native/tool payload size must
not prevent extracting a much smaller public conversation. Public projection and
IPC budgets, exact account/branch checks and existing read coalescing remain.
This adds no timer, automatic restart or new history polling.

All 43 native renderer tests pass, including a raw response over 16 MiB with hidden
tool content that projects to under 4 KiB and reuses its unchanged revision.
Installed native adapter image `codex-web-gpt-native:26.928.31416-d47d92b7`
through the ordinary idle/manual-lease updater, retaining the previous container.
Live Yuri history now returns HTTP 200 through the public Hub route, with a fresh
completed final answer (3,204 characters); GPT status is healthy and readable.
TrainerOS evaluation still returns upstream HTTP 500 on an exact native read.
The Hub preserves its cached history and returns it as explicitly stale; this
upstream failure remains unresolved. No second send, automatic restart, Hub,
engine, Companion or web release was introduced by this fix.

### GPT file citation display - October 8

The reported `FileCite` markup now renders as compact file/line-range markers
in messages and public steps. Exact file IDs matching loaded conversation
attachments open the existing viewer with the attachment's source message.
Unresolved references retain their ID in the tooltip without inventing an URL
or a jump to extracted line numbers. Literal code and original message text
remain unchanged; no native read, polling or restart was added.

Linux typecheck/build and ten focused parser/projection tests passed. Chromium
and WebKit cover 390/820/1366 widths, including repeated citations, multiline
attributes, literal code, exact attachment URL dispatch and retained drafts.
Phone rendering was reviewed. Evidence: `/tmp/abyssdeck-file-cite` and local
`.tmp/gpt-rich-evidence`.

Activated source `f934e728`, web release
`2e018691f158af420709482ac9ce2b1cc3886c8e110ac1b345cde3381e9bbc27`.
Public page and `/assets/index-BOEsD68o.js` returned HTTP 200 and the served asset
contains the citation renderer. Hub, engine, native GPT and gateway identities
and start times remained unchanged throughout this publication.

### GPT WritingBlock display follow-up - October 8

The reported native `WritingBlock` tag now renders as a themed document card
in the shared GPT Markdown renderer. Its copy action uses the exact inner text,
without wrapper tags or surrounding commentary. Markdown, title/subject and
chat-message/email labels are retained. Code examples and incomplete blocks
remain readable; this adds no native editor or email-send action.

Linux typecheck/build and all nine focused rich-content checks passed.
Chromium and WebKit passed at 390/820/1366 widths, including block-body copying,
Markdown, neighboring prose and retained drafts. Phone and desktop screenshots
were reviewed. Evidence: `/tmp/abyssdeck-writing-block` and local
`.tmp/gpt-rich-evidence`.

Activated web source `f108c86c`, release
`07ce7c0617cfa69f22b3328a18285121b8a6ea5a4b7090f07bfcc44637ce4e13`.
Public page and `/assets/index-BzaUNWfy.js` returned HTTP 200; the served asset
contains the WritingBlock renderer. Hub, engine, GPT native client and gateway
container identities/start times stayed unchanged. Engine remains `eebc3a4a`
with schema 31. Physical iPhone acceptance is left to ordinary use.

### GPT public progress continuity follow-up - October 8

The owner's simultaneous native/web screenshots exposed missing live content
after the earlier request-card fix. The stream observer excluded public summary
formats accepted by the canonical reader; Results received no live updates and
its whole-card merge could replace newer steps with an older history card. The
chat also hid all received steps whenever local activity stopped.

The native stream and history now share the pinned public-content projection.
Web Results includes the existing live stream, merges by exact request/step IDs,
and retains canonical final/incomplete output. The last turn's public steps stay
reachable in chat independently of activity visibility. MemoryCite renders as a
memory-use marker. No extra history polling, send replay, private thought export
or elapsed-time completion was introduced.

Read-only diagnosis of the affected conversation verified public intermediate
messages in both the native projection and saved Hub history. The final history
available during diagnosis cannot prove the exact timing/content seen by the
iPhone while streaming. Linux typecheck/build and 96 focused checks passed.
Chromium and WebKit passed at 390/820/1366 widths, including live summary arrival,
stale Results response, retained chat steps and literal MemoryCite code. Private evidence is stored in
`/tmp/abyssdeck-public-progress`; no private transcript is committed.

Activated source `45d65400`: web release
`029589a9e525245a6f7f0f84d71cd556ab838dccb81923c94be41de57d02704b`
serves `/assets/index-DNVzeKFJ.js`; public page and entry returned HTTP 200.
The owner adapter is `codex-web-gpt-native:26.928.31416-45d65400`, installed through
ordinary idle admission with its profile and stopped rollback container preserved.
The installed reader successfully returned the affected chat's 46 public messages,
including 14 intermediate messages. Hub/engine and GPT gateway identities/start
times were unchanged; engine remains `eebc3a4a` / schema 31. No owner prompt was
sent as a test; real iPhone live-stream parity is not claimed from fixtures.

### Immediate GPT request cards and rich public content - October 8

Results now displays the request using its native user-message identity as soon
as existing delivery receipts confirm acceptance, or canonical history contains
the request. Public steps fill in as received; canonical Results replace the
same card. No new polling, native request, automatic restart or input replay.

GPT answers and public progress render the observed layout vocabulary with
themed rows, grids, lists, typography and icons while preserving Markdown,
literal code, original copy text and code-source offsets. Known inline entities
and supplied links render normally. Missing citation/image destinations remain
explicitly unavailable; no destinations or native actions are invented.
See [the content coverage inventory](GPT_CONTENT_SUPPORT.md) for supported
formats, official references and remaining math/media/widget metadata work.
This is not full native ChatGPT feature parity.

Linux typecheck/build and 22 focused parser, receipt, incremental-history,
public-progress and link tests passed. Chromium and WebKit passed at phone,
tablet and desktop widths, including seven private public-answer samples from
the affected conversation, pending Results reads, immediate confirmed cards,
canonical identity, draft continuity, safe markup and retained literal code.
Private evidence is in `/tmp/abyssdeck-gpt-rich` on the host and
`.tmp/gpt-rich-evidence` locally; private samples are excluded from Git.
Activated source `4088704c` through the compatible web-only publisher. Release
`1fa6a17a2f81b4d869ba5c0e81b927552a73d49bb16b164e749a21e3bf2a633a`
serves `/assets/index-hwkyNh4y.js`; public page, version and entry returned
HTTP 200. Hub, engine, owner native GPT and GPT gateway retained their container
identities and start times. Engine remains `eebc3a4a` / schema 31; only
`WEB_REVISION` changed. Browser evidence is not a physical iPhone test.

### Contextual quick settings and explicit client recovery - October 8

Settings home now follows the current GPT/Codex mode, with common theme/text-size
links and the existing selected-machine limits overview. GPT offers connection
checks, client access and explicit one-tap restart; Codex reuses the exact selected
computer's existing restart controls and retains confirmation for stopping tasks.

GPT recovery is a typed, actor-bound supervisor operation, independent of the
renderer lane. Durable operation keys coalesce simultaneous taps and survive
restart/lost acknowledgements. It preserves the profile and message receipts;
there is no health-triggered restart, automatic send replay or caller-selected
command/container. Recovery reads run only on the visible settings home after a
manual request. Opening settings performs no restart.

Source validation: Linux type/build and 42 distinct native/service/provider and
Team checkpoint/rollback checks passed;
Chromium and WebKit covered mode selection, one-tap Codex control, GPT duplicate
taps/lost acknowledgement, draft continuity and phone/tablet/desktop layout.
The existing Chromium settings continuity check also passed; its home-limit
expectation now reflects the already-approved usage overview, and it waits for
responsive geometry before checking keyboard resizing.

Installed Hub/engine and web source `eebc3a4a`; both containers are healthy.
Web release `08c349fe9a5be9f5b3fdd6238a01580b9462eaa43d085490e43af9f66fefd263`
serves `/assets/index-TYlqEy-H.js`; public page and entry returned HTTP 200.
The owner's native image is `codex-web-gpt-native:26.928.31416-eebc3a4a`.
Its ordinary idle-admitted replacement preserved the profile and receipts;
subsequent native activity reported ready, and the installed Hub read the new
recovery capability successfully. The GPT gateway and native container were
unchanged during the later Hub update. Other users' older adapters are not
silently replaced; unsupported runtimes report restart unavailable.

An isolated offline enrollment container verified one actual restart, new
instance identity and no repeated restart from the same durable key. No owner
prompt was sent and the owner's recovery button was not invoked as a test.
Private evidence: `/tmp/abyssdeck-quick-settings` on the host. Normal user feedback
remains the source of device-specific findings, not a separate acceptance gate.

### GPT stale native conversation state recovery ? October 8

The reported TrainerOS GPT send failed before submission with
`NATIVE_CONVERSATION_BUSY`. A fresh canonical read showed the latest answer was
`finished_successfully` with `end_turn=true`; the native UI reported no visible
Stop. The current catalog explicitly accepts `latest` / preset 6 as
`gpt-6-thinking` / `max`, so the selection itself was valid. A prepare-only probe
still reproduced the busy rejection without sending input.

Applied the owner's already-authorized recovery restart to only
`codex-web-gpt-native-lab`, preserving its profile and durable receipts. After
initial UI loading (one `NATIVE_CONTROL_TIMEOUT`), the same prepare-only check
succeeded with the unchanged canonical parent and the selected model/effort.
No user message was resent, no unknown receipt cleared, and Hub, engine and
GPT-connect container identities/start times remained unchanged. No source
change or claim about the cause of the native stale state is made; the owner's
next ordinary send remains the end-to-end confirmation.

### Durable Codex conversation recovery logs — October 8

The project overview now offers a chat selector and ZIP export from the Hub's
saved public history, including archived and failed conversations. The archive
contains START-HERE.md, ordered Markdown parts, JSONL with message/turn identity,
coverage metadata and file references only. Attachment/artifact bytes are never
read, fetched or included by the recovery export. Export never resumes a
chat or contacts its computer. Explicit deletion removes the log with its chat.

Schema 31 retains native public history pages separately from the existing live
message journal. Existing catalog discovery starts one initial paginated copy;
its durable cursor survives interruption. Later source-version changes read only
the new tail, while live messages continue through the existing event stream.
There is no new polling timer. Unchanged sources, including failed reads, are not
queried again by the logger. Hidden reasoning and native tool inputs are excluded.
Existing native reads also preserve public pages. All files remain references; incomplete history is explicitly reported rather than invented.

The text-only ZIP uses the common DownloadLink and one closeable saving overlay
on iPhone/PWA. Backfill has a separate public-text mapping path: it does not
register old artifacts, copy images, import tool results or prepare previews.
Linux build/typecheck, 26 focused tests and 3 account-scope/maintenance tests pass.
Chromium and WebKit verified phone/desktop selection, one closeable save overlay,
no document navigation and retained composer draft. Initial copy, unchanged-source
suppression, new-tail reads, interrupted cursor recovery and offline export with
missing attachment bytes are covered. No physical iPhone acceptance is claimed.
Activated as `18ffcee9` through ordinary idle-admitted maintenance with a verified
checkpoint and three-copy retention. Hub/engine are healthy; public web release
`5abfcab39d4306bb27fb4a62f8fe3e8778883f2f80fde29541f7f0415805d957`
and its entry return HTTP 200. Native GPT container IDs/start times are unchanged.
Initial native backfill is running sequentially and has already completed several
conversations. Existing live-journal text is immediately exportable; no claim that
every historical conversation has completed its first copy yet.

### Codex gallery images and failed-thread library actions - October 8

The reported TrainerOS gallery is a local HTML export with 41 sibling PNGs,
several larger than 3 MiB. Its HTML was already captured correctly. Preview
sidecar transfer imposed a 2 MiB cap and the base64 bundle imposed 16 MiB total,
so a valid gallery failed with a misleading generic transfer error.

Interactive Codex previews now keep image references in a private source-bound
manifest, transfer visible images independently into quota-accounted artifact
storage, and deliver them through the authenticated parent to the sandbox as
Blobs. Image originals open in an in-frame dialog with Close; individual failures
offer Retry. No image count, per-image size or total-gallery byte ceiling is
introduced. The old 30-second bundle deadline is removed. Static text/script/CSS
parser budgets remain; the owner requested a separate broader limits audit next.
Old browser clients retain the portable bundle protocol; new clients explicitly
request the interactive image protocol. Portable share/export bundling is still
the old path. Server-backed HTTP/IP/port applications are distinct from local
HTML exports and are not newly proxied by this repair.

Native `systemError` no longer means ENTITY_BUSY for archive/delete. Actual local
turn ownership, native active status and queued work still gate these operations.
Thread deletion also cleans up binary artifacts and the new preview cache files.

Verification: Linux build/typecheck and 23 focused tests passed; Chromium and
WebKit verified lazy images larger than the former ceiling, original/close,
individual retry and parent draft continuity. Both also loaded all 41 images
from the owner's real gallery at phone width. A separate real Linux-to-Windows
transfer probe captured all 41 originals (44,716,217 bytes) with a 24,190-byte
HTML document; it used temporary proof storage, without mutating live history.

Activated as `2133f030` through ordinary idle-admitted engine maintenance with a
verified checkpoint and three-copy retention. Public web release
`f9025242f037ac5ca8a5767b15480884c71c2c5c8050c7bdef1b61bd7752d2d7`
and its entry return HTTP 200. Hub/engine are healthy; native GPT container IDs
and start times are unchanged. The old TrainerOS chat has not been deleted or
archived by the repair; its library actions are available to the owner. Native
iPhone behavior remains subject to ordinary-use feedback.

### Production save-worker policy and Safari sign-in - October 8

Owner feedback exposed a concrete deployment defect in the previous save repair:
the inline blob worker conflicted with the live site's `script-src 'self'` policy.
The old browser fixture did not send that header. Save preparation now loads an
ordinary same-origin worker asset; the site policy remains unchanged. The browser
regression includes the production script/worker restrictions and an exact 38 MiB
transfer, parent return and cancellation.

The explicit Safari copy-link fallback now points to the existing authenticated
file page, preserving its source/name through sign-in, instead of exposing a raw
API URL that answers LOGIN_REQUIRED outside the PWA session. Ordinary in-place
saves do not navigate there. No new file-size or elapsed-transfer limits are added.

The TrainerOS archive is already retained in the private Hub artifact store:
39,733,895 bytes, SHA-256
`6d68a3cae487c8d8ce361ab9860b97dcb9bc633933e8aa7ab627498296a82d2d`,
reverified on the host. A second server buffer would not fix the browser worker
failure. Broader automatic preservation of GPT result files and reuse from server
storage are a proposed product direction, not implemented by this web repair.
Chromium passed the exact-byte transfer, incomplete-stream cancellation, nested
preview return and authenticated fallback under the production script/worker
policy. WebKit passed its supported save/fallback/login paths; its test port has
no OPFS, so it does not prove native iPhone storage/sharing behavior. Linux build
and typecheck passed. Activated as compatible web-only `564385f4`, release
`5b9b1ac03c4832e9321913fa347789ce702c420f912a28896856c2ff286b9401`;
the separate worker asset returns JavaScript successfully. Hub, engine and native
container identities/start times are unchanged. Ordinary iPhone feedback remains
the evidence for the platform's native save UI.

### iPhone save navigation correction - October 7

The owner rejected the `5c7dd818` web handoff in ordinary iPhone use: it added a
second Download page and then opened native ZIP Quick Look without a return.
The passing desktop browser download tests did not establish that interaction.

Current source removes that handoff from ordinary saves. The common save dialog
stays over its parent, prepares remote files into temporary OPFS storage in a
worker, displays progress and invokes native file sharing only on a fresh tap.
There is no application file-size ceiling or elapsed-transfer deadline in this
disk path. Closing aborts preparation and removes temporary bytes; native sharing
retains its backing file until completion. Browser locks protect concurrent saves
and allow abandoned temporary files to be reclaimed after a crashed tab.

Unsupported storage retains the existing small-file memory preparation; its
32 MiB preview/memory budget does not reject browser downloads. Unsupported
iPhone/PWA system saves offer an explicit copy-link fallback without navigating
the app. Desktop browser downloads remain direct. Platform storage capacity and
native sharing support still apply. Previously shared `/download` URLs retain
authentication and now offer the same save dialog plus an explicit return.

The universal viewer and Results preview show a visible Download label, including
when a format has no preview. Source identity, editor snapshots and the installed
quota-based server transfer from `5c7dd818` are preserved. Help is updated.
Chromium verified a disk-backed 38 MiB download by SHA-256, share cancellation,
temporary-file cleanup (including a cancelled incomplete stream) and one request
with no navigation. Chromium and WebKit
verified the visible preview button, closing the nested save back to its preview,
exact local editor bytes, retained draft, and legacy-link login/return/errors.
The Playwright WebKit ports do not expose OPFS: their large-file fallback was
checked, not presented as proof of disk-backed preparation on an iPhone. Native
iPhone sharing remains subject to ordinary-use feedback. The final Linux typecheck
and web build passed. Activated as web-only `57689e42`, release
`4ef01392e75a6745efa112a4c846925bd4d90edd03626975fe44a42abaf2cd35`.
Hub, engine and native-client container identities/start times are unchanged;
the installed server transfer remains `5c7dd818`.

### Download handoff and large Codex exports - October 7

Source fix: standalone PWA saves open an authenticated same-origin download page
instead of navigating directly to an attachment in the iOS browser sheet. The
page retains the exact source through login, checks headers, shows access/network
errors, and provides a native browser download without buffering the body.
Public file URLs and bypass tokens are not introduced. Existing small-file sharing
and local immutable editor snapshots retain their save flow. The 32 MiB preparation
budget is only for in-memory sharing/preview; larger originals use browser streaming.

Codex export capture now uses the available storage quota rather than a fixed
512 MiB ceiling. Transfers no longer expire after ten minutes of total elapsed
time; SSH retains connection/keepalive failure detection. Source identity, checksum,
partial-file cleanup and storage quota checks remain intact. GPT upstream upload
limits and format preview budgets are unchanged.

Verification: Chromium and WebKit downloaded an exact 38 MiB file through the PWA
handoff, retained the parent draft and exact source through sign-in, and handled
denied/malformed/external URLs. Linux build and 18 focused tests passed, including
a real 4 GiB + 16 byte disk transfer with checksum and bounded memory, plus HEAD
and byte ranges beyond 4 GiB. The owner's 39,733,895-byte archive matches its SHA-256
on the Hub. This is not physical iPhone acceptance.

Activated as `5c7dd818` on October 7: compatible web publication followed by the
ordinary idle-admitted engine update with a verified checkpoint and automatic
three-copy retention. Gateway and engine are healthy; the new public download
page is available. Native GPT client/container identities did not change. The
server-side quota-based export transfer is installed too; no force admission was used.

### Website demo using the real application - October 7

The current website edition is `demo/site/index.html` with its entire sibling
asset folder. It builds the real React application, shared windows, editors and
theme CSS with fictional browser-local data. Relative assets support embedding
under a website subdirectory; no Hub, account, external fonts or CDN is needed.
The English demo includes local file edits, notes/tasks/plans, image browsing,
scripted Codex/GPT replies, simulated Git review, terminal and Remote Desktop.
The feature guide distinguishes connected product capabilities from local examples.
Reloading resets the demo. Storage, socket/API calls and service-worker startup are
isolated by the demo build/runtime; production source and services are unchanged.

The earlier independent design and its sources are preserved byte for byte from
`9979549` in `demo/concepts/original/`. The old demo entry redirects to the new
package; embedding now requires copying the whole `demo/site/` directory.
Build/check recipes, iframe markup and redistribution notices are included.
GitHub Actions remain disabled. This is a static website artifact, not a live
deployment or evidence of native AI/device integration.

Verification: Chromium and WebKit passed the nested-path iframe package with
English chat/GPT, Markdown save, Git review/commit simulation, notes/plans,
Devices terminal, Remote canvas, image navigation, settings/help and window
minimize/restore. Both passed all six finishes at 393, 1194 and 1440 px without
page overflow, uncaught JavaScript errors, external requests or API requests
reaching the static host. No installed-app IndexedDB database was created.
WebKit editor input used keyboard focus and a real pointer save with the
automation stability wait bypassed; this is browser evidence, not physical iPad
acceptance. Screenshots and the report are under `.local/real-demo-check/`.

### Standalone English website demo - October 7 (superseded by real-UI edition above)

Added `demo/abyssdeck-demo.html`, a self-contained interactive artifact to copy
into the website's own static files and embed with the documented sandboxed iframe.
All visible text and fictional examples are English. The searchable feature map
covers 54 areas, with six theme finishes and phone/tablet/desktop layouts.
Production theme CSS and icon paths are embedded by a dependency-free builder.
Local text edits, image markup, CSV values, notes, task state, window docking and
downloads work in the browser. AI, GitHub, device and maintenance operations use
explicitly labeled simulations; binary format pages are capability illustrations.
No account, backend, CDN, analytics or external asset requests are required.
This is a distributable demo, not a production client or native integration proof.
No production service, dependency, deployment or GitHub Actions setting changed.

Verification: Chromium and WebKit passed all 54 feature entries with English-only
visible text, retained editor drafts, exact downloaded text, dock restoration,
terminal samples, review receipts and escaped message input. Both engines passed
six finishes at 393, 1194 and 1440 px inside the documented sandboxed iframe,
with no page overflow, JavaScript errors or requests beyond the two local HTML
pages. Chromium screenshots were visually reviewed. The repository guard and
staged whitespace check passed. This is browser evidence, not physical-device
or real AI/device integration acceptance.

### Contributor check repairs - October 7

Cleared all 95 blocking Biome errors: targeted formatting/import ordering,
explicit fixture button types and document languages, callback/assignment cleanup,
a typed screenshot result and a stable settings callback. Narrow documented
suppressions retain intentional control-character sanitization, source-change
speech cleanup, non-form carousel semantics and trusted-code serialization tests.
The shared lint configuration and warning severity remain unchanged.

`ApiError` now uses erasable TypeScript fields so Node's built-in type stripping
can load the quiet-recovery test without a new loader. Two outdated workspace
tests now check read-only inspection: no native writer acquisition or replacement
conversation, with the original identity and native completion status preserved.
The Sessions implementation was not changed to satisfy those tests.

Verification: lint exits 0 (0 errors, 1,310 warnings, 1,893 informational diagnostics);
build/typecheck and 54 focused tests passed on Windows and Linux with Node 24.18.0.
Linux used a disposable network-isolated container with preinstalled dependencies,
not production state. The Linux native-compatibility fixture was rerun separately
after adding its omitted source module to the temporary verification archive.
The focused set covers quiet recovery, workspace tools, book-reader indexing and
speech, native compatibility, GPT links and retained results. Full-suite and
clean-install reproducibility remain open in #238; no additional check framework,
dependency update, GitHub Actions, deployment or service restart was introduced.


### Contributor entry and documentation cleanup - October 7

The owner authorized retiring the four remaining historical branches. PRs #216
and #217 are closed without merging obsolete code; the remote now has only
`main`. All original branch tips remain in the verified local bundle. Local
worktrees and deployed release paths were not removed. GitHub Actions are disabled
at repository level, with no active runs. Issue/PR templates add reporting guidance,
not automation.

README and Contributing now point to an isolated local first run and checks by
platform. The documentation map groups feature/operations guides; HISTORY indexes
dated audits and mixed implementation journals without moving their URLs. Old
platform/UX/native-work specifications are explicitly scoped as historical.
Devices close/minimize behavior and dictation's native transport were reconciled
with source. Member onboarding now uses the reader's own Hub rather than the
maintainer's private installation address.

Verification on Windows, Node 24.18.0 / pnpm 11.13.1: build and typecheck passed;
the documented empty-machine local config started with disposable state, served
the interface and healthy API, and created its private first-use link. No native
account or production service was connected. The repository guard and its test
passed; local Markdown/image paths and documentation anchors passed across 1,983
Markdown files. This was not a clean Linux-host installation rehearsal.

At the end of this documentation pass, lint reported 95 errors, 1,310 warnings and
1,893 informational diagnostics (#238; blocking errors subsequently fixed above).
The dependency audit reported 13 findings
(4 high, 7 moderate, 2 low, none critical; #237). Applicability and upgrades require
their own verification; these counts are not proven exploitable application paths.
The full test baseline, clean-host installer (#11), specialist-document consistency
(#176), and release notice/source packaging (#240) remain open. No application code,
dependency version or installed service changed in this documentation pass.

### Public branch cleanup - October 7

Verified the 76 remote branches against `main`, exact merged PR heads and patch
equivalence. Removed 71 completed branches with an atomic, expected-SHA guarded
push. That first pass retained `main`, PR branches #216/#217 and historical
`fix/settings-live` / `fix/speech-live` backports. The owner's subsequent explicit
retirement of the remaining four is recorded above.
Open PRs, local worktrees and installed releases were preserved. A verified local
Git bundle and exact ref manifest retain all 76 original branch tips.

Contributor guidance now identifies `main` and short-lived PR branches, with
cleanup after verified integration. GitHub Actions remain disabled; no workflow,
automatic merge or deployment was enabled. This was repository maintenance only.

### GPT native-outcome repair - October 7

Owner-authorized follow-up to the audit removes duplicate history/renderer/send
startup deadlines and the two-minute synthetic delivery warning. Real native
stream/read errors now reach the exact chat job through a small typed envelope;
partial output, attachments and uncertain receipts remain. Temporary read errors
no longer cause permanent chat pauses. Explicit Retry-After is honored without
an extra minimum, and repeated cooldown/busy preflight remains queued before any
upload/send. Pending history reads remain shared across cache expiry.

Linux build and both TypeScript checks passed, together with 310 regression
tests and nine native-adapter upgrade/rollback tests. Chromium and WebKit passed
the phone/tablet flow, retained draft/output, one-send lost acknowledgement and
visible native error. Repository guard and focused lint passed.

Activated source `aef6fd3`: Hub/engine and published web use that revision; the
owner native image is `26.928.31416-aef6fd3`, retaining the same official app,
profile/account binding and previous container for rollback. Ordinary idle
admission was used, without force. The verified Team checkpoint retains all
managed namespaces; retention kept three completed checkpoints. Preparation took
138 seconds while online, followed by 91 seconds of gateway/engine downtime.

Post-install checks: gateway/engine healthy; local GPT status 70 ms, bound activity
ready/non-generating in 1.9 s, three model versions in 2.3 s, and the reported
TrainerOS conversation's 282-node canonical history in 8.3 s. Installed adapter
modules match source hashes. No user prompt was submitted/replayed. Fixture tests
cover send/error behavior; these live checks are reads, not a claim about future
upstream availability. The earlier longer outer budgets below are superseded by
native-owned operation completion. See
[the audit and repair evidence](GPT_RELIABILITY_AUDIT_2026-10-07.md).

### GPT reliability audit and bounded polling fixes — October 7

The [GPT integration audit](GPT_RELIABILITY_AUDIT_2026-10-07.md) follows the
owner's failed-send report and request to inspect the whole GPT path. Live checks
found a responsive native conversation reader, a model-read cooldown, and an idle
receipt from October 3 still polled every 30 seconds. The dismissed attempt no
longer retained its original error, so that failure cannot be attributed precisely.

Source now expires unchanged idle receipt watching after five minutes, resumes it
on explicit conversation opening, avoids warming history for unchanged receipts,
preserves metadata caches during read-only preparation/reconciliation, and aligns
outer preparation/receipt deadlines with their slower bounded inner reads.
Actual active work and uncertain receipts remain intact; no send replay was added.

Seven focused suites passed on Linux (120 tests); the metadata-cache regression
passed separately on Linux and the inner slow-history regression passed separately
on Windows. TypeScript build passed; focused lint had no errors, with existing
warnings/information remaining. Temporary Linux test files used an isolated path,
not installed runtime modules or native profiles.

These changes are source-only: production still uses Hub/engine `00c8adc` and the
owner's native runtime `26.928.31416-f7347ec`. No services were restarted and no
user messages were sent. Cooldown timing propagation, consistent read-error
handling and coordinated refresh scheduling remain follow-up work. A local ready
process is not proof of upstream send availability.

### Owner-approved license adoption — October 6

The owner explicitly selected AGPL-3.0, including commercial use and paid hosting
under its source-sharing terms. Original AbyssDeck material now uses
`AGPL-3.0-only`: the full standard text is in LICENSE, with project attribution in
NOTICE and scope/contribution guidance in docs/LICENSING.md. Root/workspace npm
metadata and Companion package-license metadata use the same SPDX identifier.
No future-version permission, copyright assignment or CLA was added.

THIRD_PARTY_NOTICES.md distinguishes dependency licenses, vendored Guacamole/font
notices and the separately licensed MIT DXF Viewer adaptation. Existing upstream
notice files were preserved byte-for-byte. Production npm metadata was inspected
on Windows; this is not a complete native/NuGet/Linux redistribution audit.
Repository license adoption resolves #239; exact binary/container notice and
source packaging remains #240. No application behavior, installed runtime,
service, account or private data changed. GitHub Actions remains disabled.

### Public repository preparation — October 6

Documentation-only cleanup follows the public-readiness audit of `f6b071e`.
The README now uses the English promotional pack with its translation provenance;
the entry architecture/vision/roadmap distinguish current components from history.
Added a documentation map, contribution guidance and a private security-reporting
entry. Deployment now documents the engine/gateway split and initial web-release
publication, with clean-host verification still pending in #11. No runtime or
application source was changed or activated for this pass.

GitHub Actions is disabled at repository level. Automatic security-update PRs and
auto-merge were already disabled; no workflows or webhooks were present. Private
vulnerability reporting is enabled as a manual reporting channel.

New issues: #237 dependency advisories, #238 reproducible local checks, #239 license
decision. Existing #176 retains the broader documentation follow-up. The license
is not selected by this cleanup. Biome now honors Git ignore rules: the 15 errors
from ignored native build output disappear; the 96 tracked-file errors remain
visible and are tracked in #238. The repository guard, local document links and
whitespace checks passed. This is not a fresh Linux installation or full-suite pass.

Removed only the obsolete local `companion-source-052` and `companion-source-053`
build worktrees after checking clean source, merged commits and no referencing
process/service/scheduled task. Other worktrees, private state, histories and
installed runtime releases were preserved. Added `.codex/` to Git ignore rules.

Этот файл содержит текущую установку и остаток. Подробные прежние проверки,
версии и квитанции сохранены в [истории](STATUS_HISTORY_2026-10-02.md).
Историческое «следующее действие» не является новой задачей.

### Computer Use между окнами и диалогами — 5 октября

По уточнению владельца снята привязка задачи к одному окну. Источник `126f49b`,
отдельный Windows Computer Use host **1.1.0** установлен и отвечает через прежние
подключённые MCP-прокси. `observe` следует в активный owned-диалог, а сохранённый ID
закрытого диалога возвращает к исходному приложению. `window="active"` позволяет
увидеть новое активное окно; список включает окна без заголовка и связи владельцев.
Ответ ввода содержит `nextWindow`. Общая блокировка `WINDOW_OCCLUDED` удалена:
частичное перекрытие не запрещает снимок, точная цель клика проверяется отдельно.
Переход к другому окну разрешает новое наблюдение, но не старый ввод; повторов нет.

Исправлена активация между потоками окон; короткое создание native-диалога
дожидается готовности чтением. Проверены protocol/capability suite, реальные
offscreen HWND (включая вложенные диалоги и возврат) и видимые disposable fixtures.
Через **установленный host** трижды подряд пройден настоящий Windows Open picker
с путём на кириллице и возвратом по ID закрытого диалога; проверены переключение
между двумя окнами, отклонение устаревшего ввода, снимок с перекрытием и отказ
клика в перекрывающий элемент. Файлы не загружались в сайты и сообщения не отправлялись.
Последующее наблюдение `window="active"` через прежний MCP-прокси успешно получило
сохранившийся встроенный браузер. Содержимое пользовательских форм не изменялось.

Источник установленного runtime:
`81d3d5a4e1899ba85341a91fee0c79d8ebf1e45c330d8ce38e05cabf91db8744`.
Перезапущен только optional GUI host; остальные 25 отслеженных процессов, включая
браузер, Companion и Codex, сохранили PID/время старта. Предыдущий runtime/task/pointer
сохранён installer. MCP registration обновлена для новых подключений. Уже загруженные
описания tools получат новый текст при обычном reload/reconnect; работающий host
и подсказки в его ответах обновлены сразу. Принудительный перезапуск чатов не делался.

### Повторяющийся WINDOW_OCCLUDED — 5 октября

Исправление `14275ec` установлено в отдельный Windows Computer Use host 1.0.3.
На реальном открытом встроенном браузере воспроизведён отказ 1.0.2:
собственное окно WebView2 `Chrome_WidgetWin_1` с `exStyle=0x082000a0`,
прямым owner HWND браузера и строкой ссылки снизу считалось чужим перекрытием.
Это не потеря связи с Hub и не необходимость постоянно активировать браузер вручную.

Пассивная поверхность того же пользователя/сессии с точным owner и всеми тремя
стилями NOACTIVATE/TOOLWINDOW/TRANSPARENT теперь входит в наблюдаемое окно.
Пустой заголовок или общий процесс не дают исключения. Чужие перекрытия и обычные
диалоги остаются блокирующими; focus, foreground, точная цель указателя и
одноразовые наблюдения сохранены.

Проверки: основной protocol/capability suite и 6 вариантов настоящих offscreen
Win32-окон прошли. После установки существующий MCP-клиент получил полный снимок
того же окна с прежней строкой ссылки; одиночный Shift успешно отправлен, затем
сделано новое наблюдение. Сообщения/вложения не отправлялись и не редактировались.
Перезапущен только `CodexWebComputerUse`; браузер и остальные 24 отслеженных
процесса сохранили PID/время запуска. Main Companion, Codex, Hub и GPT не обновлялись.
Источник установленного runtime:
`6e7e55a958090815ceea017bf159b54bfe36fe8f263b4fa45a5ecb153ec9ef02`.
Предыдущий runtime и резервная копия task/pointer сохранены штатным installer.
Длительная обычная работа после исправления ещё не наблюдалась.

### Вставка текста в Remote — 5 октября

Добавлена кнопка буфера рядом с клавиатурой: местное поле с «Из буфера» и явной
«Вставить». Подготовка текста отделена от Guacamole.Keyboard, включая IME;
запоздавшее чтение буфера не заменяет новую правку. Ввод передаётся существующими
Unicode keysyms порциями, без дополнительного Enter. Переносы строк и Tab имеют
обычное клавиатурное значение. Закрытие/скрытие/разрыв связи останавливает ввод
без повторной отправки; уже введённые символы остаются.

Проверены сборка, 9 scoped Remote-тестов и Chromium/WebKit: кириллица и Unicode,
отказ clipboard API, запоздавшие чтения, отмена и телефон/планшет в трёх темах.
Это браузерные проверки с тестовым транспортом, не проверка живого ввода на ПК.
Совместимый веб `da79b56` опубликован штатным publisher; проверены live version
и SHA-256 загружаемого entry. Квитанция: `verification-da79b56-web/receipt.json`.
ID и время старта Hub, engine, GPT native и guacd сохранились. Переподключение
Companion, установка helper и перезапуск рабочих чатов не выполнялись.

### Пустая история TrainerOs — 4 октября

История сохранена. Подтверждён отказ Companion на страницах `thread/items/list`
с несколькими generated images: ответ 32–36 MB превышал предел кадра 16 MiB.
Catalog теперь уменьшает число элементов только для повторного чтения того же
курсора при типизированном отказе размера. Мутации не повторяются, порядок и
элементы сохраняются. Начальная загрузка веба восстанавливается после временных
502/503/504/сетевых отказов, включая возвращение на вкладку.

Проверены сборка, 22 теста Catalog/error/history, Chromium и WebKit с тремя
начальными отказами и восстановлением без отправок. Отдельное read-only чтение
реальной native-истории TrainerOs подтвердило успешное уменьшение 40 → 20 → 10.
Релиз `90367b5` установлен штатно с проверенным checkpoint. При проверке живого
API обнаружена несовместимость переименования: новый `clientInfo.title` нарушил
точное сравнение initialize у сохранённого Companion runtime. Восстановлено
прежнее служебное имя; видимый бренд остаётся AbyssDeck. Прямое read-only
подключение с исходными параметрами подтвердило тот же instance/PID и два
продолжающихся хода. Добавлен регрессионный тест совместимости инициализации.
Поправка `00c8adc` собрана и подготовлена на сервере: 35 candidate-тестов,
27 checkpoint/admission/rollback-тестов, Chromium/WebKit image smoke прошли.
Обычная проверка установки блокируется двумя Codex-ходами: старый engine
не может подтвердить их из-за изменённого initialize, хотя отдельный read-only
probe с прежними параметрами подтвердил точный instance и PID 17940.
Владелец подтвердил установку. При следующей проверке `00c8adc` уже установлен:
квитанция `deployment-00c8adc.json` фиксирует healthy, проверенный checkpoint и
время 17:28:03 UTC. Повторная установка не запускалась. Публичный history API
TrainerOs вернул HTTP 200, 14 сообщений последней страницы, финальный ответ и
курсор старой истории вместо прежнего 503. Ход завершён, native процесс PID 17940
с прежним временем старта сохранился. Владелец подтвердил: «Уже работает».
Исходники и исправление служебного имени находятся в main; живой Hub/веб —
`00c8adc`. Проверочные сессии API отозваны после чтения.

### Исправление повторных остановок из-за checkpoint — 4 октября

Подтверждён источник остановок Hub/engine каждые 30–40 минут: системный
`codex-workspace-checkpoint.timer` повторял неудачный холодный checkpoint.
Проверка личной SQLite-базы ошибочно применяла лимит чтения небольших файлов
1 GiB; реальная база выросла примерно до 1.5 GiB. ОС не перезагружалась.
Последняя наблюдавшаяся остановка: 16:22:57–16:24:57 UTC.

Лимит снят только для личной SQLite-базы, которую штатный SQLite backup копирует
постранично. До первой остановки coordinator теперь сохраняет durable attempt;
неудачная/оборванная попытка запрещает повторную автоматическую остановку,
включая после перезагрузки. Восстановление сервисов по журналу сохраняется.
Повтор после устранения причины — явный `--retry-failed` с обычной проверкой idle.

Владелец установил `checkpoint-fix-20261004/package-v2` в 16:42:24 UTC.
Квитанция установки подтверждает совпадение всех пяти установленных модулей
с пакетом; installer не запускал checkpoint. Ежедневный backup переключён
на проверенный maintenance-only образ
`sha256:23954d1488a8dd03dc35af9995d87c6d952d9b7e5cc50c1a9f42ca046b699fdc`.
Этот же образ использует verifier холодной копии только для engine `54d9afe`;
после смены engine используется его собственный backup-код. Работающий Hub,
engine и native процессы для установки исправления не заменялись.

Проверки: TypeScript Hub; 27 Linux-тестов coordinator/installer/disk backup;
три сценария Team backup/restore, включая воспроизведение отказа старого кода
при размере SQLite >1 GiB и успешное восстановление с исправлением. Проверки
репозитория и scoped lint прошли. Первая реальная онлайн-попытка выявила ещё
одну причину задержек: внешние записи перезапускали шаги incremental SQLite backup.
Для WAL-базы закреплена read-транзакция на время проверки и копирования;
отдельный writer продолжает записывать. Регрессионный тест воспроизводит
изменение снимка на старом коде и подтверждает стабильный снимок после исправления;
все три maintenance backup/restore теста прошли.

Ежедневный поток использует дополненный maintenance-only образ
`sha256:7d289819180aa878a82aa7ad97913b5033df1baf2be32d595b95c99b2901a9e8`.
Реальный backup завершён успешно в 17:02:15 UTC; квитанция
`daily-wal-activation.json` подтверждает сохранение ID и времени старта Hub/engine.
Холодный verifier остаётся на предыдущем проверенном образе: он читает уже
замороженную базу, поэтому исправление живого WAL ему не требуется. Новый полный
парный checkpoint ещё не подтверждён. Квитанции находятся в
`checkpoint-fix-20261004` и `workspace-checkpoint-install.json` на сервере.

### AbyssDeck: новое имя продукта и репозитория — 4 октября

Продукт переименован в **AbyssDeck**, GitHub —
[`EriArk/abyssdeck`](https://github.com/EriArk/abyssdeck). Обновлены README,
актуальные названия интерфейса/PWA, Companion, документация и ссылки на Issues.
Локальный и серверный origin используют новый адрес. Каталоги данных, службы,
идентификаторы пакетов/MCP, схемы URL, аккаунты и история сохраняют совместимость.
Исторические снимки экрана не перерисовывались.

Исходники: `a4b0eef`. Веб опубликован отдельно, без перезапуска Hub/engine;
совпадение контейнеров и времени запуска проверено до/после. Проверены публичные
HTML, manifest и version.json. Сборка, проверки репозитория, 22 проверки Doctor/
Companion и .NET Companion checks прошли. Экран входа просмотрен в размерах
телефона, планшета и компьютера, переполнения и ошибки страницы не обнаружены.

Подписанный Companion **0.5.7** опубликован и установлен штатным обновлением
на ПК владельца: `committed`, health-подтверждение нового процесса получено.
Ярлык — `AbyssDeck Companion`. Манифест пакета:
`c9f1164d420249276e57226116d5c3a9a8198b085331c694fe04f6219fdbd6ec`.
Открытые окна встроенного браузера не закрывались; новое имя его компонента
подготовлено в пакете и применяется при штатной безопасной замене.
Серверный движок остаётся `54d9afe`: изменения описательных строк backend и
распознавание нового имени проекта Doctor войдут в следующее обычное обновление.
Квитанции: `verification-a4b0eef-web/receipt.json` и
`verification-companion-a4b0eef` на сервере; локальная проверка —
`.local/abyssdeck-qa/browser.json`.

### Владелец использует прямой сервер — 4 октября

По уточнению владельца личное окружение предназначено для приглашённых пользователей.
У аккаунта владельца установки скрыты его создание/подключение и дополнительное
устройство server-workspace; сохранён прямой hub-host. Запросы create/start/connect
для владельца отклоняются до запуска команд. Прежняя ready-запись и диск сохранены.
Обычная роль администратора Hub у другого пользователя не даёт доступа к хосту и
не исключает его из личных изолированных окружений.

Hub `54d9afe` установлен штатно, без force; native и остальные 69 сервисов не
перезапускались. Проверены 19 сценариев transport/workspace/health, подключение
окружения участника во время работы и исключение владельца через HTTP API,
проверки обновления/отката Team. Chromium/WebKit: блок окружения скрыт, подключение
ПК осталось, 390/1024 px и три темы; снимки просмотрены. После установки реальные
API подтвердили отсутствие server-workspace, наличие hub-host, сохранение прежней
ready-записи, доступный ПК и healthy/canSend=true у GPT. Сохранены три checkpoint.
Квитанция: `verification-54d9afe/continuity-after.json`; перерыв Hub 131627 мс.

### Личный Linux без встроенного Codex — 4 октября

Владелец подтвердил удаление обязательного Codex из прежнего серверного окружения.
Подготовлены образ без Codex и отключение автоматического Codex runtime, опроса
проектов/активности и проверок Codex. Устройство, терминал, файловый транспорт и
сохранённые данные остаются. ПК владельца и его Codex не меняются.

Точная причина недоступности окружения — `RECEIPTS_FULL` у rootless broker.
Подготовлено ограниченное хранение завершённых status-проверок и очистка завершённых
записей при переполнении. Неизвестные исходы сохраняются в прежнем сроке хранения.
На Linux прошли 22 проверки broker и два сценария замены образа/отката.
Корневая установка ещё НЕ выполнена: нужен пользовательский sudo в Devices.
`ops/workspaces/remove-bundled-codex.py` по умолчанию делает dry-run; `--apply`
проверяет idle, сохраняет прежний контейнер и SQLite, меняет образ точного владельца
и helpers, повторно использует тот же диск.

Это не установка нового системного Linux/Incus. SSH/SFTP через Tailscale, свои
пакеты/службы и независимая от Hub жизнь остаются отдельным следующим этапом по
`docs/PERSONAL_LINUX.md`.

Hub/web `9edd8da` установлен обычным обновлением, без force. Проверены здоровье
engine/gateway и SHA-256 выдаваемых ресурсов; manifest
`ea36f1f6618f31470787d5dcee3453c8faac090dab625f694e6c61e0a63a8768`.
Авторизованные API подтвердили: устройство server-workspace сохранено, его проекты
Codex и предупреждения каталога отсутствуют; ПК доступен, GPT healthy/canSend=true,
activeJobs=0, unknownJobs=3. Native и 69 остальных сервисов не перезапускались.
Перерыв Hub 49388 мс, сохранены три последних проверенных checkpoint.
Chromium/WebKit проверили настройки на 390/1024 px в трёх темах; снимки просмотрены.
Квитанции: `verification-9edd8da/{receipt,continuity-after}.json`.

Готовый проверенный root-пакет на хосте:
`/home/abysscloud/services/codex-web/workspace-codex-removal-20261004/`.
Образ `sha256:a436cc301a6db48ec51f9d426f35352964e62d2a56d79e35098708fd162ed233`:
запуск, Node/Python/Git/SSH и отсутствие Codex проверены без личных данных.
Host-скрипт из `824cfd0` проверен на замену и откат, не останавливает Hub; применим
к подтверждённому полному broker после проверки простоя именно его контейнеров.
Пакет и исправление хранения receipts пока НЕ установлены: sudo требует пароль.

Повторная проверка после скриншота 09:45: запуск остановился до изменений с
`WORKSPACE_BACKGROUND_WORK`. На хосте у PID 1 прежнего контейнера обнаружены
359 завершённых процессов (358 Z и один Zs), живых дочерних команд нет.
Проверка ошибочно требовала одну строку процессов, а `sleep infinity` не убирал
осиротевших завершённых детей. Пакет обновлён на том же пути: общий разбор
pid/ppid/state для удаления и checkpoint игнорирует только подтверждённые Z,
живые/приостановленные команды по-прежнему блокируют замену. Новый образ использует
Tini как PID 1; реальный тест 40 осиротевших детей оставил ноль зомби.
Прошли 5 проверок удаления/отката/процессов, 11 checkpoint и 22 broker.
Владелец повторно применил root-пакет 4 октября в 10:17; вывод подтверждает
`installed=true`, `diskPreserved=true`, откат сохранён в
`/var/lib/codex-workspace-maintenance/remove-codex-20261004T071728`.
После этого через штатный Hub → SSH → owner-bound broker подтверждены ready/running
и точный новый image digest. Реальная команда в окружении завершилась с кодом 0:
пакет и executable Codex отсутствуют, /workspace/home и /workspace/projects на месте,
PID 1 — tini, процессов Z нет. Прежний RECEIPTS_FULL больше не блокирует status/exec.
Доказательство: `verification-9edd8da/workspace-removal-installed.json`.
Удаление обязательного Codex завершено; это не активация следующего Incus/SSH этапа.

### Готовность GPT и предупреждения проектов — 4 октября

Исправление установлено в Hub/web `f57461f`: общая готовность GPT использует локальный
native `workspace/activity`, проверяющий привязку аккаунта и наличие оболочки.
Загрузка каталога моделей больше не участвует в общем статусе; проверка модели,
лимитов, текущей ветки и квитанций перед настоящей отправкой сохранена. Холодный
Hub/новый native instance всё ещё требует своей проверки аккаунта. Смена аккаунта
сбрасывает прежнюю готовность, временная занятость локального чтения ограничена
backoff. Статус ожидания — starting, а не ложное «GPT работает».

На работающем сервере подтверждён `/api/gpt/status`: busy/canSend=false при нуле
активных задач; затем healthy/canSend=true без перезапуска GPT. Отдельная проверка
проектов показала доступный ПК и SERVER_WORKSPACE_UNAVAILABLE у старого серверного
окружения. Его общее предупреждение ошибочно попадало в чаты проектов ПК.
API теперь передаёт машинную принадлежность предупреждения; веб показывает только
ошибку выбранного устройства, не возвращает закрытую плашку при каждом фоне и
убирает её после восстановления. Одновременные обновления каталога объединены.
Личный Linux не устанавливался; недоступность старого окружения не объявляется
исправленной этой правкой интерфейса.

Локально проверены TypeScript, сценарии provider/аккаунта/квитанций, API каталога
и Chromium/WebKit: отправка при медленной истории/каталоге моделей, сохранение
черновиков, принадлежность предупреждений, закрытие и восстановление.
После установки подтверждены healthy/canSend=true, activeJobs=0; три неизвестные
квитанции сохранены. Native остаётся `26.928.31416-f7347ec` без рестарта; Companion
не изменён. Квитанция установки: `verification-f57461f/receipt.json`.

### Незавершённые ответы GPT и файлы — 4 октября

Установлена передача публичных сводок native `thoughts.summary` и `reasoning_recap`
через общий путь истории и проверки вложений. Скрытые группы, `raw_cot`, внутренний
analysis и тела вызовов инструментов не экспортируются. Ссылка на файл сохраняет
точный исходный message ID и проверку текущей ветки/аккаунта при скачивании.
Окончание хода на ошибке сохраняет доступный текст и файлы в чате/Результатах с
пометкой «Ответ не завершён», не создаёт бесконечную активность и не подтверждает
успешное завершение отправки. Позднее canonical-обновление заменяет это состояние.

Проверены проекция, скачивание, скрытые данные, замена состояния поздним ответом
и сохранение после перезапуска. На Linux прошли 81 проверка логики/IPC/хранения/
обновления Hub и 9 проверок установки native-адаптера. Chromium/WebKit проверили
доступность текста/файла и отправки на 390/1024 px; снимки просмотрены.

Hub/web установлен `f7347ec`, native — `26.928.31416-f7347ec`. Обычное idle admission,
резервная копия и проверка отката сохранены, принудительная установка не применялась.
Проверены здоровье engine/gateway, SHA-256 выдаваемых веб-ресурсов и установленного
`renderer-read.mjs`; 68 остальных контейнеров не изменились. Простой Hub составил
221115 мс, основное время заняла проверка снимка. Сохранены три последних checkpoint.

После установки обычный авторизованный запрос истории вернул HTTP 200 без `stale`:
в сохранённой истории 708 публичных сообщений, из них 370 сводок/комментариев.
«Художественное описание Юри» синхронизирован до `04_dym_nad_dorogoy_v1.md` и
`00_zhurnal_nepreryvnosti_v4.md`. Глава скачана через штатный приватный маршрут:
HTTP 200, 41023 байта. В актуальной canonical-ветке помеченных незавершённых ответов
уже нет; сценарий ошибки без final проверен фикстурами, не объявляется свежим
воспроизведением исходной ошибки iPhone. Ошибку генерации внутри самого ChatGPT
этот перенос не устраняет. Отправки не повторялись.

Квитанции: серверная `verification-f7347ec/{receipt,continuity-after,
exact-chat-readback,download-proof,pair-complete}.json`, а также
`verification-f7347ec/codex-web-gpt-native-lab/installed.json`.

### Лимиты на главной настроек — 4 октября

Возвращены лимиты Codex и остаток кредитов на главную общих настроек Codex/GPT.
Блок использует выбранную машину; подробная страница и подтверждение сбросов
сохранены. Скрытый блок не опрашивает устройство. Обновлена справка.
Сборка web и проверки Chromium/WebKit прошли: главная, переход к сбросам,
сохранение черновиков обоих клиентов и отсутствие чтений после закрытия.
Снимки телефона и широкого окна проверены в четырёх темах.
Web `4e681de` опубликован после серверной сборки и 16 проверок лимитов/квитанций.
HTTP entry, JS/CSS и SHA-256 manifest проверены. Hub, engine и GPT сохранили
прежние процессы и время запуска; Companion не обновлялся.
Доказательство: `verification-4e681de/web-check.json` в каталоге сервиса на сервере.
Личный Linux отложен владельцем.

### Личный Linux и общая роль Companion — подготовка 3 октября

Владелец уточнил и одобрил самостоятельное Linux-окружение для приглашённых
друзей/сотрудников: SSH/SFTP через VPN/Tailscale, администрирование внутри гостя,
пакеты, постоянные файлы и службы. Codex необязателен. Companion обеспечивает
работу устройства в целом; готовность одной интеграции не блокирует остальные.
[Решение, границы и оставшиеся шаги](PERSONAL_LINUX.md).

Подготовлен отдельный Incus host-пакет `ops/personal-linux`: ограниченные
project/pool/profile, отдельная сеть с защитой хоста/LAN/Tailnet/соседей,
устойчивые установочные квитанции и проверка на двух временных контейнерах.
Проверка предусматривает реальные SSH/SFTP, установку пакета, systemd, сохранность
после перезапуска, изоляцию UID/cgroup/seccomp, живые сетевые запреты и ENOSPC.
Она не устанавливает Codex и не использует реальные пользовательские аккаунты.
Упакованный запуск проверяет SHA-256 всех четырёх исходников по manifest.

На реальном Ubuntu 24.04 выполнены 13 Linux-проверок управляющей логики,
компиляция Python и read-only preflight/план. Подтверждены свободное место и
отсутствие пересечения новой подсети с текущими маршрутами. Incus ещё не установлен;
неинтерактивный `sudo` требует пароль. Это **подготовка исходников и установки**,
не доказательство реальной изоляции, готового SSH-маршрута или миграции пользователя.

Старый Podman broker остаётся active, прежние диски и подключения сохранены.
Hub/GPT/Windows Companion этим пакетом не обновляются. Сначала нужен системный
запуск готового пакета через Devices → Сервер и успешный отчёт
`/var/lib/codex-personal-linux-readiness.json`. После этого продолжить закрытый
broker/Companion adapter, ключи и точный маршрут Tailscale, backup/restore и переход.
Предложение про «Планы, задачи и заметки» ниже отложено этим выбором владельца.
Рекомендуемый режим для продолжения: GPT-6 Astra, Высокое (`high`).

Исходники `e76e9cd` отправлены в `main`. Точный пакет размещён на сервере:
`/home/abysscloud/services/codex-web/personal-linux-e76e9cd`.
Повторный запуск `apply-bundle.py` без `--apply` подтвердил все хеши и preflight.
SHA-256 manifest: `016c189d8483399b7f1eb54c7e03b865ea9b47188704a18d50a491aa4cab8a47`.
Команда для системного шага в приватном терминале сервера:

```sh
sudo python3 /home/abysscloud/services/codex-web/personal-linux-e76e9cd/apply-bundle.py --apply
```

### Настройки: одобренная структура в рабочих компонентах — 3 октября

После «Неплохо. Продолжаем» эскиз перенесён в общие настройки Codex/GPT.
Пять обычных разделов, отдельное администрирование, поиск конкретной страницы,
детали компьютера и выбранные лимиты вместо длинной общей страницы подключений.
Один вход в GPT; Doctor сохраняет место возврата. Посещённые формы и прокрутка
сохраняются, скрытые подразделы прекращают чтения; пароли очищаются при уходе.
Существующие права, команды, подтверждения и квитанции сохранены. Обновлена справка.
[Рабочие снимки и карта функций](../polish/07-settings-devices/settings-implementation/README.md).

Сборка web и 16 проверок лимитов/квитанций прошли. В Chromium/WebKit прошли
сценарии сбросов с потерянным подтверждением, повторным открытием и без повторного
расходования; общие настройки из Codex/GPT и точный Remote сохраняют редакторы.
Компоновка проверена в обоих браузерах: четыре темы × пять ширин, по 11 страниц;
отдельно — прокрутка, регулируемая навигация, сохранение форм, очистка пароля,
права администратора, отсутствие скрытого опроса GPT и границы окна с клавиатурой.
Исправлены узкая карточка темы и конфликт старого материала окна с новым корпусом
в теме 2000. Снимки просмотрены. Windows WebKit при намеренной замене документа
оборвал старый presence fetch; этот точный тестовый артефакт ограничен моментом
reload, повторная проверка навигации и смены роли прошла.

Web `6d97f47` опубликован штатным совместимым publisher после Linux-сборки и
повторных 16 проверок. Manifest:
`123bf9e4776c7ecb9675e4cb58f0fe4024257a8744c1240b506be869c4a37d47`.
HTTP entry, основной JS и CSS сверены по SHA-256. ID, образы и время запуска
engine/gateway `f32b7f3` и GPT-коннектора не изменились; Companion не обновлялся.
Квитанции на сервере: `verification-6d97f47/{linux-build-verified.txt,processes-before.json,web-check.json}`.
Это автоматизированные проверки, а не физическая проверка iPhone/iPad.

Следующий предложенный самостоятельный проход — разобрать «Планы, задачи и заметки»:
сначала сопоставить существующие функции и повторы, затем показать небольшой эскиз.
GPT-6 Astra, Высокое (`high`).

### Настройки: интерактивный эскиз структуры — 3 октября

После продолжения владельца подготовлен
[эскиз настроек и 15 экранов с описаниями](../polish/07-settings-devices/settings-study/README.md).
Пять общих разделов, отдельное администрирование, поиск страниц/конкретных действий,
детали компьютера, личного окружения, Codex и GPT. На телефоне — список → раздел →
детали; широкий экран сохраняет регулируемую навигацию слева. У GPT показаны
четыре состояния и один вход в подключённый клиент. Doctor открывается в одном
месте, с возвратом к источнику перехода. Настройки оформления и локальные черновики
сохраняются внутри эскиза; пароль и реальные команды не запрашиваются.
Проверены Chromium/WebKit, четыре темы × четыре ширины, по 16 ключевых страниц
на комбинацию; отдельно — поиск, переходы, черновики, разделитель, состояния GPT
и фокус вложенного окна. Снимки визуально просмотрены; это не аппаратная проверка.
Производственные компоненты, аккаунты, Hub и Companion в этом этапе не менялись.
Последняя подтверждённая установка остаётся веб `43ccf6b`, Hub/engine `f32b7f3`;
в этом этапе повторного опроса установки не было.
Следующий предложенный этап — реализация согласованной структуры в общих
настройках с сохранением функций, прав и квитанций, контекстными чтениями скрытых
разделов и обновлением справки. Сначала обратная связь по эскизу.
GPT-6 Astra, Высокое (`high`).

### Настройки: разбор структуры перед эскизом — 3 октября

Владелец подтвердил следующий проход и попросил объединить связанные настройки.
[Разбор и 26 текущих экранов](../polish/07-settings-devices/settings-review/README.md)
сопоставляют существующие компоненты с предлагаемой структурой: Интерфейс,
Подключения, История и данные, Обновления и диагностика, Мой аккаунт;
Пользователи и доступ — отдельно для администраторов. Предлагаются одна карточка
состояния GPT, единая точка настроек каждой машины и контекстные входы в существующие
Устройства/Doctor; права, квитанции и функции не объединяются и не удаляются.
Сняты реальные React-компоненты на одноразовых демонстрационных данных в Chromium:
телефон/планшет и все четыре темы. Проверено отсутствие ошибок страницы,
native отправок и управляющих действий. Аккаунты и подключения не изменялись.
Производственный UI остаётся `43ccf6b`, что подтверждено status на сервере.
Владелец подтвердил следующий этап — интерактивный эскиз новой структуры
и навигации. Результат и текущий следующий шаг находятся выше.

### Устройства: согласованная рабочая компоновка — 3 октября

После «Продолжаем» компактный выбор машины, общий корпус, сворачиваемая регулируемая
сводка и телефонные вкладки перенесены в существующие Devices-компоненты.
Действия машины и терминала разделены по меню, завершение сессии подтверждается.
Статус соединения перенесён к выбору сессии; дополнительные клавиши раскрываются
снизу. В открытом окне сохраняются выбранные вкладки/сессии машин и отдельные
черновики команд терминалов. Пароли не сохраняются, ввод при переходах не повторяется.
Общие геометрия, док, PTY, прокрутка и idle-release сохранены. Обновлена справка.
[Рабочие экраны и проверки](../polish/07-settings-devices/devices-implementation/README.md).
Проверены сборка web, 7 тестов устройств/жизненного цикла терминала, сценарии ввода,
буфера обмена, дока и освобождения сессий в Chromium/WebKit. Визуальные сценарии
покрывают четыре темы и пять размеров; исправлен уход фокуса в WebKit при Escape
в меню без доступных действий. Это автоматизированные проверки, не физический iPad.
Веб-часть `43ccf6b` опубликована штатным совместимым publisher после Linux-сборки
и повторных 7 тестов. Manifest:
`ea958b119fe056371b3b063317f25680f1ffb5aa50ddfe0912b90e573aa8d3e1`.
HTTP entry, общий CSS и JS/CSS Devices совпали с manifest по SHA-256. Hub/engine
остались `f32b7f3`: ID, образы и время запуска gateway, engine и GPT-коннектора
не изменились. Companion не обновлялся. Серверные квитанции:
`verification-43ccf6b/{linux-build-verified.txt,processes-before.json,web-check.json}`.
Следующий предложенный отдельный проход — разбор окна настроек и подключений,
сначала текущие экраны и обсуждение, без автоматической смены аккаунтов/маршрутов.
Рекомендация: GPT-6 Astra, Высокое (`high`); ожидается продолжение владельца.

### Устройства: интерактивный эскиз — 3 октября

Подготовлен [интерактивный эскиз и экраны](../polish/07-settings-devices/devices-study/README.md):
компактный выбор машины, общий корпус, изменяемая и сворачиваемая системная сводка
рядом с терминалом на широком экране; вкладки на телефоне. Действия машины и сессии
разделены по меню. Показаны ввод, дополнительные клавиши и восстановление локального
состояния выбранных устройств/сессий. Четыре темы проверены в Chromium и WebKit на
четырёх ширинах; рядом с PNG сохранены описания. Это только демонстрация на локальных
данных, без реальных команд и изменений Hub/Companion. Владелец согласовал следующий
этап реализации; актуальное состояние находится выше.

### Устройства: разбор перед эскизом — 3 октября

После завершения Results владелец согласовал переход к разбору «Устройств».
[Свежие экраны и предложение](../polish/07-settings-devices/devices-review/README.md):
сняты текущие компоненты в четырёх темах, телефон 390×844 и планшет 1366×1024,
на одноразовых данных без реальных SSH/команд. Проверена свежая сборка web.
Предлагаются компактный выбор машины, общий корпус, изменяемая сводка слева,
основной терминал справа и меню действий устройства. Существующие функции,
ввод, release и док сохраняются. Производственный интерфейс не изменён.
Предложенный интерактивный эскиз подготовлен следующим этапом выше.
Старые предложения о следующем Results ниже — история.

### Bridge Doctor: спокойное ожидание и отдельный диалог — 3 октября

Установлено в Hub `f32b7f3`: Doctor читает локальный heartbeat и результат обычных операций, без
фонового запроса models к GPT. Медленные чтения, cooldown и временные сбои чтения
не запускают ремонт совместимости. Подготовлен предел чтения 60 с в native, с запасом
во внешних слоях; проверки готовности объединяются и получают ограниченную паузу после сбоев.
Отправки и неопределённые квитанции не переигрываются. Обновление Hub не создаёт
повторный инцидент из-за одной лишь смены его revision.
Старая переписка без финального ответа перестаёт опрашиваться через пять минут
без открытия/изменения. Повторное открытие возвращает наблюдение; мониторинг реальных
выполняющихся задач и их квитанции сохраняются отдельно.

Связанный Bridge Doctor показывается отдельно в «Диалогах», принимает ручные сообщения
и сохраняет прежнюю историю, рабочую папку, ассоциацию и квитанции. Остальные технические
диалоги остаются защищены. Проверены typecheck, 79 тестов Doctor/provider/renderer,
ожидание чтения дольше прежнего таймаута и Chromium/WebKit: 45-секундное ожидание
истории без повторного запроса, сохранение черновика, отдельная навигация Doctor.
В Linux прошли 100 целевых тестов и проверки production image (private socket,
auth, engine/gateway reconnect); helper native-upgrade прошёл 6 своих тестов.
Engine/gateway healthy, HTTP entry и CSS совпали по SHA-256, manifest
`a033eace6ea82cc6bb64d48fb785df6c3be0bee051326174151411706285cb4c`.
Простой веб-части при штатной установке — 55,6 с. Остальные 68 сервисов сохранили
ID/образ/время запуска; автоматическая ротация оставила три последних проверенных checkpoint.
Read-only проверка установленного кода и рабочей базы подтвердила отдельную навигацию
Doctor и разрешение ручного ввода; сохранены native thread ID, рабочая папка и все 6
сообщений. В контрольном окне счётчики инцидентов не выросли.

Владелец разрешил восстановительный перезапуск действительно зависшего GPT, включая
случай недоступной проверки native idle. Это записано в AGENTS; медленное чтение само
по себе не запускает перезапуск. Host-only upgrader получил явный параметр причины
восстановления, сохранив проверки писателей Hub, manual lease, профиль и откат.

Native перезапущен и обновлён до `26.928.31416-3b7ab0d-r1`: внутренний deadline
60 с теперь действует. Первая установка выявила EACCES на двух файлах подготовленного
образа и автоматически вернула прежний контейнер. Исправлена упаковка COPY chmod=0644;
добавлена проверка импорта от runtime-пользователя в изолированном контейнере до остановки
живого клиента. Повторная установка уже прошла штатную проверку простоя.
Все 9 тестов upgrader прошли, включая recovery, отказ при активном писателе Hub,
откат и отказ до остановки при нечитаемом образе. После установки status — 0,02 с,
activity — 0,32 с (ready=true, generating=false), readModels — 1,38 с (3 версии).
Привязка аккаунта сохранена, SHA-256 обоих установленных модулей совпал с исходниками;
ввод не переигрывался. Эти проверки подтверждают готовность и чтение каталога, а не
полный пользовательский цикл отправки/ответа или чтение каждой старой переписки.
Предыдущий контейнер сохранён для отката. Hub/Companion этим действием не заменялись.
Квитанции установки и проверки: `verification-f0d9374/codex-web-gpt-native-lab/installed.json`
и `verification-f0d9374/recovery-check.json`.
Доказательства на сервере: `verification-f32b7f3/{receipt,continuity-after,
doctor-live-admission,doctor-runtime-after}.json`; попытка native — `verification-3b7ab0d`.
Ниже сохранена история предыдущего выпуска, а не текущие версии engine/gateway.

### Согласованный Results: реализация — 3 октября

Уточнение по IMG_0841: из раскрытых «Рассуждений» убраны пустые служебные статусы
«Пишет ответ», «Обдумывает задачу» и аналогичные записи без содержимого. Публичные
пояснения, команды, вывод и сохранённые действия остаются. Пагинация продолжает
работать даже при странице, содержащей только статусы.
Исправление `507b831` опубликовано только в веб-часть; engine/gateway остаются `b3c8666`.
TypeScript и Chromium/WebKit прошли проверку на четырёх темах при 390/1024 px.
HTTP entry и все 29 CSS проверены по SHA-256; все 70 сервисов сохранили процессы.
Квитанция: `verification-507b831/web-published.json`, manifest
`7ff2ac9843e1c55e6e930ef32062ec714759dcef48a5f2ab162df6c0303ded01`.

Реализованы компактные файловые строки, две колонки изображений с общей тонкой рамкой
и меню на миниатюре, боковые меню ссылок/HTML-демо. Плотность свободнее на планшете,
компактнее на телефоне. Сохранились общий просмотрщик и галерея, поиск, выбор нескольких,
подготовка ZIP, отправка, исходные байты скачивания и точный переход к сообщению.

Основные категории — «Файлы», «Изображения», «Рассуждения». В Codex карточка начинается
с запроса; внутри раскрываются сохранённые публичные шаги и карточки работы с командами,
выводом, проверками и diff. Связи строятся по thread/turn/native item, без угадывания
по времени. Чтение не запускает native history, отправку или polling провайдера.
История загружается страницами по 40 шагов; прежнего ограничения восемью шагами нет.
Старые действия без точной связи остаются доступны отдельно, в том числе из дополнительного
меню категорий. Если исходный запрос ещё не сохранён, показан «Ход задачи»; обычное чтение
нативной истории сохраняет публичный запрос. Утраченные рассуждения не выдумываются.

[Снимки реализации и проверка](../polish/05-files/results-implementation/README.md).
TypeScript/build, scoped Biome и 18 Linux-проверок (включая проекцию, поиск, передачу
файлов, Team socket и checkpoint/rollback/admission) прошли. Chromium/WebKit проверили четыре темы на 390/1024 px, позицию меню, галерею,
исходные скачивания, ZIP, вложенную отправку, источник и сохранение раскрытия.
Это автоматизированные проверки контролируемых данных, не физическая проверка iPad.
Выпуск `b3c8666` установлен штатным engine-upgrader поверх `9d148c1` после idle admission
и проверенного checkpoint. Engine и gateway healthy; HTTP entry и все CSS совпали
по SHA-256. Manifest `07c252f8b03ec1d3d3495563f70d01c3f17e6c19758b129e0dc1aca9690bf0c1`.
68 остальных сервисов сохранили ID/образ/время запуска; Companion не менялся.
Подготовка checkpoint шла до остановки; перерыв веб-доступа составил 49,3 с.
Автоматическая ротация оставила три последних проверенных engine-checkpoint.
Доказательства: `verification-b3c8666/{receipt,image-smoke,continuity-after}.json` на сервере.

На больших историях перед установкой найден и исправлен дорогой запрос: подробности
теперь вычисляются только для выбранной страницы из 21 записи, а не для всех ходов
перед сортировкой. На трёх историях с 194–293 тыс. событий повторное чтение страницы
заняло 96–222 мс, timeline — 2–13 мс (read-only замер; холодное чтение было 366–866 мс).
Это замер текущей базы, не гарантия времени для любого объёма.

### Эскиз Results и объединённые «Рассуждения» — 3 октября

Подготовлен [интерактивный эскиз со снимками](../polish/05-files/results-study/README.md):
компактные строки файлов, миниатюры изображений, небольшие действия, поиск и выбор нескольких.
Владелец уточнил: в Codex «Работу» заменить «Рассуждениями», включив раскрываемые карточки
действий в общий ход задачи. В эскизе показаны три публичных шага с вложенными чтением файлов,
изменениями и проверками. После корректировки владельца «Рассуждения» находятся в обычном
ряду категорий. Сначала видны карточки с самими запросами, внутри каждой раскрываются
рассуждения, а в их последовательности — карточки работы. Вложенное раскрытие сохраняется
при сворачивании запроса и переключении категории. Плотность автоматически свободнее
на планшете/десктопе и компактнее на телефоне; отдельный выбор плотности убран.
По IMG_0838 меню изображения перенесено в правый верхний угол миниатюры; тонкая рамка
и тематическая подложка объединяют картинку, имя и размер в одну карточку.
По IMG_0839/0840 ссылки и HTML-демо также получили единое меню «⋯», но сбоку справа
на линии названия, как у файлов. «К сообщению» перенесено в меню; раскрытие содержимого
независимо и не сбрасывается при открытии меню. Это описание проверки макета; последующая реализация указана выше.

Chromium/WebKit проверили четыре темы на 320/390/736 px, меню, галерею, раскрытие действий,
возврат из просмотра к поиску и выбору файлов, автоматическую плотность и оба уровня раскрытия
карточек запросов. PNG и соседние MD обновлены; снимки просмотрены.
Это макет с контролируемыми данными и локальными действиями, не новая серверная функциональность.
На момент этого эскиза production Results не менялся. Последующее одобрение и реализация
согласованного Results указаны выше.
Рекомендация: GPT-6 Astra, Высокое (`high`). Расширение форматных инструментов остаётся отложенным.

### Компактная панель файла и разбор Results — 3 октября

По IMG_0837 действия файла и инструменты встроенного текста сведены в одну строку.
«Сохранённый результат» стал иконкой с доступным названием и подсказкой. Сам текстовый
просмотрщик предоставляет прежние инструменты в общую панель через portal; копирование,
озвучка, перенос и исходный текст сохраняют владельца состояния. Основные действия
остаются смонтированными при загрузке предпросмотра. На особо узкой ширине панель
прокручивается горизонтально, сохраняя кнопки 44 px, вместо второго ряда.

[Снимки панели](../polish/05-files/preview-toolbar/README.md).
Chromium/WebKit проверили один ряд и 44 px кнопки во всех четырёх темах на 390/768/1366,
исходный текст/перенос, вложенное открытие сохранённой копии без сброса состояния,
создание/переименование/копирование с коллизией/перемещение/удаление и родительский черновик.
TypeScript/build и scoped Biome прошли. Реализация `47ecc0d` установлена web-only publisher.
Manifest `7c21a9e33d8942992c025f16f62aaf22d5a0e7a730dbff6b39aabd916b2dd6a6`;
HTTP Hub, current/status/version совпали. SHA-256 entry, общего CSS и ReadableFilePreview
JS/CSS проверены. Engine/Hub/GPT сохранили ID, образы и время запуска при публикации;
Companion не менялся. Доказательство: `verification-47ecc0d/web-check.json` на сервере.
Внешний HTTPS и физическое устройство отдельно не проверялись.

Владелец остановил расширение форматных инструментов и выбрал Results следующим
предметом обсуждения. Кадры видео отложены, Devices не является следующим этапом.
[Разбор текущего Results](../polish/05-files/results-review/README.md): компактные
строки для файлов, миниатюры для изображений, компактные действия и спокойнее категории.
Эскиз этого предложения подготовлен в следующем проходе и указан выше; production-редизайн
описан выше. GPT-6 Astra, Высокое (`high`).

### Поиск и личные закладки книг — 3 октября

В общей читалке EPUB/FB2, а также TXT/Markdown появились поиск по разделам,
переход с подсветкой и личные закладки. Место хранится по текстовому якорю,
поэтому изменение шрифта/ширины не привязывает закладку к старому номеру страницы.
Активная озвучка продолжает с выбранного места; пауза остаётся паузой.
Закладки принадлежат аккаунту, точным байтам книги и этому браузеру; межустройственной
синхронизации пока нет. Оригинал не меняется.
[Подробности](FILE_WORKSPACE_TOOLS.md#восьмой-шаг-поиск-и-закладки-книг-3-октября),
[снимки](../polish/05-files/book-navigation/README.md).

Chromium/WebKit: EPUB/FB2, точные переходы/подсветка, повторное открытие, разные
аккаунты и одноимённые книги, отмена поиска, озвучка и четыре темы. Регрессии
существующей читалки прошли в обоих браузерах. 46 unit/help-проверок, TypeScript,
сборка и scoped Biome пройдены. Это браузерные проверки, не физический iPad.
Реализация `cf8e2c4` интегрирована в `main` и установлена web-only publisher.
Manifest `9bfa6fadc5f64c130b39d3c25d88dfee53ca44bf829103806bcd99d8715595a3`;
HTTP Hub, current/status/version совпали. Проверены SHA-256 entry и ReaderFilePreview
(JS/CSS). Engine/Hub/GPT сохранили ID, образ и время старта во время публикации.
Companion не менялся. Доказательство: `verification-cf8e2c4/web-check.json` на сервере.
Внешний HTTPS и физическое устройство отдельно не проверялись.

Дальнейшее расширение инструментов отложено владельцем. Следующее обсуждение — Results;
текущий порядок и исправление панели файлов указаны выше.

### Выбор и извлечение ZIP — 3 октября

Добавлены выбор файлов/папок, сохранение выбранного ZIP-копией и извлечение в папку
проекта с вложенными путями. Общая очередь сохраняет коллизии и точные квитанции;
повторное открытие незавершённой группы не отправляет завершённые файлы заново.
Границы: 32 файла в очереди, 32 МиБ распакованных данных, пустые папки не извлекаются.
Оригинал не меняется. [Подробности](FILE_WORKSPACE_TOOLS.md#седьмой-шаг-выбор-и-извлечение-zip-3-октября),
[снимки](../polish/05-files/archive-selection/README.md).

Chromium/WebKit проверили реальную запись файлов, коллизии, частичное завершение,
потерянные ответы mkdir/upload и восстановление без повторной записи; регрессии
manual-edit/package-preview также прошли. Unit/help и TypeScript/build пройдены.
Проверки браузерные, физическое устройство не заявляется.
Реализация `82240b6` отправлена в `main` и установлена web-only publisher.
Manifest `844600d74b7a1cb4c84920acc108aeb6669b9a240c2e3f2c1cabc0e837c5f858`;
HTTP Hub, current/status/version совпали. Проверены SHA-256 entry, PackageFilePreview,
worker, FileCopySave и ProjectFileUpload (JS/CSS). Процессы Engine/Hub/GPT сохранили
ID, образ и время старта во время публикации; Companion не менялся.
Доказательство: `verification-82240b6/web-check.json` на сервере.
Это проверка HTTP Hub и браузерных фикстур; внешний HTTPS отдельно не проверялся.

Следующий шаг поиска и закладок выполнен; текущий статус указан выше.

### Чтение PDF в общем просмотрщике — 3 октября

Добавлены выделение/копирование текста, поиск по страницам с подсветкой и лента
миниатюр. Переходы сохраняют разметку; оригинал и экспорт не меняются. PDF/DOCX
остаются фиксированными страницами. Сканам без текстового слоя нужен OCR, которого
этот шаг не добавляет. Поиск ограничен бюджетом с явным указанием неполного результата.
[Границы и проверки](FILE_WORKSPACE_TOOLS.md#шестой-шаг-чтение-pdf-3-октября),
[снимки](../polish/05-files/pdf-reading/README.md).
Реализация `305974a` интегрирована в `main` и установлена web-only publisher.
Manifest `ce59b4473f31cee052ffa3e90cd8102dfe183384a104bc7fb2a641bb5b56584b`;
HTTP Hub, current/status/version совпали. Получены и проверены SHA-256 PDF JS/CSS,
worker, экспорта разметки и DOCX-адаптера. Engine/Hub/GPT сохранили ID контейнеров,
образы и время старта во время публикации; Companion не менялся.
Доказательство на сервере: `verification-305974a/web-check.json`.
Chromium/WebKit, регрессии PDF/CSV, unit/help, TypeScript/build и scoped Biome прошли.
Это проверка HTTP Hub и браузерных фикстур; внешний HTTPS и физическое устройство
не заявляются.
Последующий шаг выбора и извлечения ZIP выполнен; текущий статус указан выше.

### Monaco для кода в общем просмотрщике — 3 октября

Issue #236 реализован с последующим уточнением владельца: Monaco для кода на
поддерживаемом desktop; CodeMirror остаётся для Markdown, CSV/TSV, обычного текста,
телефона/iPad и ошибки загрузки Monaco. Переход в правку сохраняет тот же корпус,
точный источник, черновик, квитанции, сохранение и конфликтные решения.

Проверены Chromium/WebKit: ввод, несколько курсоров, поиск/переход к строке,
настоящие локальные TS-подсказки, Undo после просмотра, CRLF/BOM, конфликт,
потерянное подтверждение с прежней квитанцией, освобождение моделей, точность JSON,
темы/размеры и резервный движок. Регрессии file-tools/manual-edit/format-tools,
TypeScript/build, help и scoped Biome прошли. Терминалы и Companion не изменялись.
[Карта и ограничения](FILE_WORKSPACE_TOOLS.md#пятый-шаг-monaco-для-кода-в-общем-просмотрщике-3-октября),
[снимки](../polish/05-files/code-editor/README.md).
Реализация `9178a0a` находится в `main` и установлена web-only publisher.
Manifest `10b3b20346719b8591dfa9e1adec83affaac34e62dc2165ff72b514e1d373f48`;
HTTP Hub, current/status/version совпали. Получены и проверены SHA-256 движков,
CSS, всех пяти workers и шрифта значков. Engine/Hub/GPT сохранили ID контейнеров,
образы и время старта во время публикации; Companion не менялся.
Доказательство: `verification-9178a0a/web-check.json` на сервере.
Это проверка HTTP Hub; внешний HTTPS и физическое устройство не заявляются.
Последующий шаг чтения PDF описан выше.

### XLSX в общем окне — четвёртый шаг, 3 октября

Реализованы диапазоны, TSV-копирование, правка текстовых/числовых/логических значений
и очистка ячеек, Undo/Redo, локальные черновики и экспорт XLSX-копии через общий
процесс сохранения. Оригинал не меняется. Формулы, оформление и остальные части
книги сохранены; формулы не вычисляются внутри просмотрщика. Полный пересчёт
запрашивается при открытии экспортированной книги в табличном приложении.
Границы и доказательства: [карта форматов](FILE_WORKSPACE_TOOLS.md#четвёртый-шаг-значения-xlsx-и-диапазоны-3-октября).

Реализация `435aebb` отправлена в `main` и опубликована web-only publisher.
Установлен manifest `c30efa134aa98931b214ef8567263c9013e92bac640f39aa051da7a6be40280c`;
HTTP Hub, current/status/version и новый XLSX chunk совпали. Процессы
Engine/Hub/GPT сохранили образы и время старта во время публикации; Companion
не менялся. Проверка: `verification-435aebb/web-check.json` на сервере.
Это проверка HTTP самого Hub, не внешнего HTTPS-входа или физического iPad.
Chromium/WebKit: XLSX round-trip, диапазоны, черновики, четыре темы и высота
с клавиатурой; независимый openpyxl; package unit/browser, manual-edit,
file-preview, help, TypeScript/build и scoped Biome прошли.
[Снимки с описаниями](../polish/05-files/xlsx-tools/README.md).
Следующий предлагаемый шаг — текстовый поиск/выделение и миниатюры PDF;
GPT-6 Astra, Высокое (`high`), после продолжения владельца.

### PDF и CSV/TSV в общем окне — третий шаг, 3 октября

Реализованы PDF-разметка (перо, маркер, комментарии, Undo/Redo), локальные черновики
и экспорт отдельного PDF без растрирования исходных страниц. CSV/TSV получил таблицу,
заголовки, выбор разделителя, фильтр и правку ячеек через тот же CodeMirror-документ:
единые Undo, черновик, сохранение и конфликты. Оригиналы остаются неизменными при
работе с копиями; фильтр не удаляет скрытые записи. Справка обновлена.
[Подробности и границы](FILE_WORKSPACE_TOOLS.md#третий-шаг-pdf-и-csvtsv-3-октября),
[снимки](../polish/05-files/document-tools/README.md).

Проверены Chromium/WebKit, четыре темы, сохранение/восстановление, точные CSV-байты,
Unicode-комментарии и повторное открытие PDF-копии. Прежние file-tools, manual-edit
и file-preview прошли. Unit/help, TypeScript/build и scoped Biome прошли. Установлен веб-выпуск `4f6ac34`, manifest
`3c939ddd9b0c8a6e7673cb94c75057c685e8bcc5554b38eff2eaab256bc5bec0`.
Web-only publisher подтвердил установку; HTTP Hub отдал тот же manifest и новые
DelimitedTable/PdfFilePreview/pdfAnnotations chunks. Процессы Hub/Engine/GPT
сохранили образы и время старта на момент публикации; Companion не менялся.
Доказательство: `verification-4f6ac34/web-check.json` на сервере. Это проверка
через HTTP самого Hub; отдельная проверка внешнего HTTPS-входа не заявляется.
Исходники и документация отправлены в `main` (реализация `c745c44`, компоновка
`b0da579`, сохранение чтения CSV и единиц PDF `4f6ac34`).

Следующий после PDF/CSV шаг XLSX выполнен и установлен; текущий результат
и следующее предложение указаны в разделе выше.

### Инструменты формата в общем окне — второй шаг, 3 октября

В исходниках добавлены Markdown/код-инструменты, проверка JSON/JSONL/XML и точное
форматирование JSON; неразрушающая разметка растров с Undo, обрезкой/поворотом и
экспортом PNG/JPEG-копии; скорость/позиция/A–B для медиа; сортировка ZIP.
Все действия остаются в общем корпусе. Оригиналы, точные источники, конфликты,
квитанции и прежние форматные обработчики сохранены. Справка обновлена.
Подробности и границы: [карта форматов](FILE_WORKSPACE_TOOLS.md#второй-шаг-инструменты-формата-3-октября).
[Снимки](../polish/05-files/format-tools/README.md).

Проверены TypeScript/build, unit-тесты текста и CSP, file-tools/file-preview
и format-tools в Chromium/WebKit. Реальный WAV/A–B проверен в Chromium;
Windows WebKit не предоставляет декодер WAV/MP3, этот сценарий не заявляется.
Найдена и исправлена CSP-причина отказа медиа Blob: разрешение добавлено только
в `media-src`, без расширения script/connect/object. На Linux дополнительно прошли 6 проверок gateway/CSP: активный ответ GPT, очередь
Codex, точная форма, терминал и атомарная публикация/откат. Старый тест публикации
содержал фиксированную схему 28; теперь проверяет версию своей настоящей фикстуры.

Установлен выпуск `2e16c88`, manifest
`baaeea6f072dce516ff3af9f55fb5513d4a02174561573272b72b92387e295c2`.
Веб-шлюз обновлён отдельно по независимому пути; Engine/GPT сохранили контейнеры,
образы и время старта, Companion не переустанавливался. Затем опубликованы assets;
host status, manifest, HTTP `/version.json` и новые lazy chunks совпали.
HTTP самого Hub подтвердил manifest и `media-src 'self' blob:`.
Внешний HTTPS вернул автоматическому запросу 403; проверка через внешний
вход этим запросом не подтверждена.
Доказательства на сервере: `verification-2e16c88/gateway-check.json` и `web-check.json`.
Реализация в `main`: `2e16c88`; корректировка регрессионного теста: `d6498f7`.
Следующий после этого выпуска шаг PDF/CSV описан в текущем разделе выше.

### Единое окно файла — реализация, 3 октября

Просмотр и текстовая правка теперь используют один корпус. CodeMirror остаётся
смонтированным при переключении: черновик, выделение и Undo сохраняются, просмотр
показывает текущие несохранённые изменения. Общие действия стали компактными иконками,
свойства раскрываются отдельно. Закрытие общего окна проверяет изменения; док
сохраняет редактор. Прежние обработчики форматов, полные байты, конфликты, квитанции,
копии и GitHub review сохранены. Новые форматные инструменты ещё не добавлены.

[Снимки и описания](../polish/05-files/viewer-workspace/README.md).
Прошли web typecheck/build, file-tools, manual-edit, file-preview и window-dock
в Chromium/WebKit. Проверены пустой документ, Undo после просмотра, закрытие с
черновиком, сворачивание и восстановление, четыре темы и узкая высота с клавиатурой.
Это браузерные проверки. Веб-выпуск `325441c` установлен web-only publisher;
host status, manifest и HTTP `/version.json` совпали:
`daba124a69c64a9d361ee944390693cb3adc1f07d94c6873af70a9d52158fe93`.
Проверены HTTP-файлы нового редактора, общей оболочки и стилей. Hub, Engine и GPT
сохранили время старта и образы; Companion не переустанавливался. Доказательство:
`verification-325441c/web-check.json` на сервере. Следующий этап — контекстные
инструменты из пункта 2 [карты форматов](FILE_WORKSPACE_TOOLS.md), GPT-6 Astra,
Высокое (`high`), после продолжения владельца.

Исторические разделы ниже описывают предшествующие макеты и выпуски.

### Просмотр ↔ правка: одобренное направление, 3 октября

Владелец одобрил корпус и попросил правку в том же окне, без потери функций,
с подходящими инструментами для всех форматов. Составлена
[карта существующих возможностей и расширений](FILE_WORKSPACE_TOOLS.md).
Эскиз дополнен режимами, MD-инструментами и локальной разметкой PNG/PDF.
Это интерактивное уточнение проекта: настоящие редакторы, экспорт и новая оболочка
ещё не внедрены. Установленный веб-выпуск остаётся `7187de0`.

### Общий просмотрщик — обсуждение после Git, 3 октября

Подготовлен [интерактивный эскиз](../polish/05-files/viewer-study/README.md):
один корпус, компактные группы навигации/формата/действий, большой экран,
раскрываемые свойства и краткий нижний статус. В эскизе PNG/PDF/MD, четыре темы,
переключение файлов/страниц. Chromium/WebKit, узкая и широкая компоновка проверены.
Это предложение для обсуждения; production просмотрщик не менялся, установленным
остаётся веб-выпуск `7187de0`. Остальные форматы и действующие контроллеры сохраняются.

### Git — внедрение согласованного окна, 3 октября

Добавлено отдельное окно Git: изменения по умолчанию, регулируемый узкий список,
большой diff рабочей копии/индекса, история, ветки и релизы. Вход «Файлы» открывает
существующий общий менеджер с точным проектом и путём; Git и черновик остаются
смонтированными. Геометрия, док, телефонная навигация и четыре темы сохранены.

Коммит и push используют прежнюю «Доставку»: отдельная подготовка/подтверждение,
сохранённые квитанции, проверка потерянного ответа без повторного исполнения.
Завершение через повторную проверку обновляет Git; старое завершение сохраняет
более новый черновик. История пока показывает метаданные коммитов: локальный
исторический diff отсутствует в контракте, переключение веток не добавлено.

[Снимки и описания](../polish/03-projects/git-workspace/README.md).
Прошли project-git, project-delivery, window-dock в Chromium/WebKit, web typecheck,
build и help-content. Дополнительно проверены длинное название проекта и доступ
к действиям при высоте 430 px. Это браузерная проверка, не проверка физического iPad.

Веб-выпуск `7187de0` установлен обычным web-only publisher. Host status, manifest
и `/version.json` совпали: `337738f0c4b29ee06e051e2fdbb660b1c25238846a8ff58d32dcdb9df62ded46`.
Проверены HTTP-ресурсы нового Git и квитанций «Доставки». Hub, Engine и GPT сохранили
PID lifetime/время старта и образы; Companion не переустанавливался. Доказательство
на сервере: `verification-7187de0/web-check.json`. Общий просмотрщик — следующее обсуждение.

### Git — предложение и уточнение файлового входа, 3 октября

[Интерактивный макет](../polish/03-projects/git-study/README.md): изменения и
история в общей двухпанельной компоновке, узкий регулируемый список, большое
сравнение, проверка коммита и отдельная отправка. Данные и операции демонстрационные.
Это стадия обсуждения, production Git и установленный веб-выпуск не менялись.

Владелец отменил прежний запрет файлового менеджера из Git: нужна отдельная
кнопка, открывающая **существующий общий файловый менеджер** с тем же контекстом
репозитория. Не создавать вторую реализацию. Макет показывает снимок текущего
общего окна, а не имитирует его операции. Общий просмотрщик обсуждается после Git.
Макет проверен в Chromium/WebKit: 32 сочетания тем/ширин, выбор, diff,
коммит/отправка на примере и сохранение черновика при возврате из Files.
Снимки с соседними MD лежат рядом с предложением. Внедрение следует после обсуждения.

### Общий корпус и движение панелей — 3 октября

Левая навигация и результаты раскрываются внутри общего корпуса за 240 мс.
У зелёной и 2000 убраны вложенный корпус навигации и лишняя рамка результатов;
материалы/цвета сохранены. Короткие ручки заменяют сплошные цветные разделители,
включая клавиатурный фокус. В GPT добавлен общий регулятор ширины результатов.

Рабочие окна получили общий вход; док — выход с сохранением смонтированного
содержимого. Файлы, viewer, настройки и Devices также закрываются с коротким
переходом. Release терминала по-прежнему принадлежит явному закрытию Devices.
Ручная ширина, viewport и reduced motion не ждут анимации; скрытые панели
недоступны для фокуса, а на телефоне возвращаются в обычную навигацию.

[Снимки и описания](../polish/10-themes/expanding-panels-2026-10-03/README.md).
Проверки: workspace-panels, window-dock и devices в Chromium/WebKit, typecheck
и web build. Проверены ввод/reconnect терминала, черновики, темы и телефон.
Веб-выпуск `2178c92` установлен; host status, manifest и `/version.json` совпадают:
`420be1ac055215d7c6ca242459b3ed32063e2cff0d78c1d5ced87a63826aa7d8`.
Проверена отдача нового CSS с переходами и JS модулей. Hub, Engine и GPT сохранили
image и время запуска; Companion не менялся. Квитанция:
`verification-2178c92/web-check.json`. Физический iPad этим не проверяется.

### Файлы: компактные команды и обычные операции — 3 октября

Убрана крупная полоса «Разблокировать файлы / Предпросмотр приложения»:
эти действия стали ключами шапки. Создание, загрузка, выделение и действия
над выбранными файлами находятся в компактном ряду над колонками. Список
остаётся узким относительно просмотра. Сохранены материалы четырёх тем,
изменение геометрии, док и телефонный возврат из просмотра к списку.
Меню элемента доступно также правой кнопкой мыши.

Одиночное копирование/вырезание переведено на общий механизм групповой вставки:
совпадение имён теперь предлагает замену точной версии, другое имя, пропуск
и прежнее слияние папок. Исправлен скачок ширины просмотра: старый предел
700px мог быть меньше исходной процентной ширины; теперь ограничивает
доступное место при сохранении минимума соседнего списка.

[Снимки, описания, ориентиры GNOME/Dolphin/Thunar и карта функциональности](../polish/05-files/commands-2026-10-03/README.md).
Корзина/Undo, перетаскивание файлов, системные сочетания буфера и вкладки
не добавлены. ZIP пока доступен из группового выбора после разблокировки.
Git и архитектура viewer не перерабатывались.

Проверки Chromium/WebKit: file-manager-commands, file-batch, file-tools,
project-file-upload, file-browser, window-dock. Проверены реальные временные
файлы, конфликт и сохранение обоих, перенос, удаление, потерянные подтверждения,
ZIP, черновики, навигация, перегородки и темы. Windows browser-fixture подаёт
байты своих файлов отдельно для download, поскольку local-linux валидирует
POSIX-пути; это не проверка production Linux transfer. Старый editor-тест
приведён к текущему договору перемещаемых окон и вводу через клавиатуру CodeMirror.
Typecheck и web build проходят. Физические устройства этим не проверяются.

Док дополнительно проверен; владелец уточнил, что нашёл его сверху у перегородки.
Изменять его расположение не требовалось.

Веб-выпуск `d99a240` установлен. Host status и `/version.json` совпадают:
`2cd1ca53bdf56047fdf7077eca16d923f0644fa52fb7671f5473ddfd7cfb74ab`.
Проверены новый entry JS и отдаваемый файловый модуль с компактной панелью
и контекстным меню. Hub, Engine и GPT сохранили image и время запуска;
Companion не менялся. Квитанция: `verification-d99a240/web-check.json`.
Следующая отдельная тема — Git (рекомендуемый уровень Высокое / `high`),
после согласования Git — общий просмотрщик.

### Док рабочих окон и клавиатура iPad — 3 октября

Владелец одобрил внедрение макета. Общая регистрация рабочих окон добавляет «−»
и док справа от перегородки, не меняя ширину чата. Док оформлен материалами темы,
сворачивается в язычок со счётчиком, показывает название при наведении/удержании.
Содержимое окон остаётся смонтированным; вложенный viewer сворачивается вместе
с родителем и освобождает нативную модальность. Обычный вход в файлы, настройки
и Devices восстанавливает уже открытое окно. Файлы сохраняют исходный проект
при переходе в другой проект и переключении Codex/GPT. Сворачивание Devices
не запрашивает release и оставляет тот же PTY; явное закрытие работает как прежде.
На телефоне док/«−» скрыты; переход к узкой ширине возвращает окна на экран.
Парковка живёт до закрытия страницы; геометрия хранится прежним общим механизмом.

IMG_0439 показывает схлопнутый интерфейс над клавиатурой. Расчёт высоты больше
не смешивает `innerHeight` и `visualViewport.height` через минимум. Используется
целостный visual viewport; нулевые временные размеры игнорируются. Убрано
наблюдение за размером собственного корня, добавлены pageshow/visibilitychange.
Автоматический сценарий с рассинхронизированными размерами воспроизводит риск
прежнего расчёта и подтверждает новую компоновку. Это не доказательство точной
последовательности событий WebKit на физическом iPad из пользовательского снимка.

Проверки Chromium/WebKit: window-dock, window-geometry, devices, viewport-controls.
Проверены модальность, черновики, исходный проект, переход между клиентами,
восстановление обычным входом, удержание, телефонный режим, отсутствие release
терминала и поля над клавиатурой. Typecheck и web build проходят.
Снимки реализации: [polish](../polish/10-themes/window-dock-live/README.md).
Веб-выпуск `8c5daff` установлен. Host status и `/version.json` совпадают с manifest
`024644a9137f5aa7e328de9b0b027164ad83070854faa023ad552bf1f1de9cda`.
Проверена отдача нового entry JS и модулей; Hub, Engine и GPT сохранили прежние
время запуска и image. Companion не менялся. Квитанция:
`verification-8c5daff/web-check.json`. Следующая отдельная тема — Git, затем viewer.

### Док свёрнутых окон: исходный макет — 3 октября

Подготовлен [интерактивный макет и снимки](../polish/10-themes/window-dock-study/README.md)
для зелёной темы, «2000» и органайзера. Рейка прикреплена справа к перегородке,
сворачивается в язычок и не меняет размеры чата; в телефонном режиме скрыта.
Локальная демонстрация сохраняет черновики, скролл, геометрию и исходный проект
при сворачивании/восстановлении. Проверено 36 сочетаний тем/ширин в Chromium/WebKit.
Это исходное дизайн-предложение; внедрение после одобрения описано выше.
Сам HTML-макет остаётся автономной демонстрацией, не кодом установленного дока.

### IMG_0437: частично нарисованная картинка — 3 октября

Проверен точный снимок `sprites.png` из PikoOS: серверный PNG целый, 45 750 байт,
совпадает с показанной на скриншоте верхней частью. Исходник не повреждён.
В сообщениях введено общее полное декодирование перед показом (`DecodedImage`);
видимый снимок Codex получает eager/high после единственного IntersectionObserver,
вместо второй очереди lazy-загрузки. Картинки вне видимой области по-прежнему
не запрашиваются, обновление истории сохраняет тот же img и текущий запрос.
GPT использует то же декодирование с прежним ограниченным восстановлением ошибок.
Оригиналы, авторизация, кэш сервера и пересылка файлов не меняются.

`image-stream.browser.mjs` в Chromium/WebKit проверяет PNG, передаваемый двумя
частями: неполный растр не показывается, после завершения появляется целое изображение,
повторного GET при decode/обновлении истории нет. Точный источник сетевой паузы
на физическом iPad не установлен; не считаем её устранение доказанным только
по изменению отрисовки. Исправление включено в установленный веб-выпуск `39961aa`.
Также пройдены image-gallery и async-question-images в обоих браузерах.

### Перемещение и размер рабочих окон — 3 октября

Общий `useWindowGeometry` добавляет перетаскивание свободной части шапки, восемь
ручек изменения размера, клавиатурное управление и сброс двойным нажатием/Home.
Ключи отдельных инструментов хранятся локально в пространстве аккаунта; имена
проектов/файлов туда не записываются. Подключены файлы/Git, viewer/редактор,
настройки, устройства, справка, заметки/задачи, работа/ядро/GPT проекта, общение,
brainstorm, расписания, источники Activity, поиск результатов и рабочие окна GitHub.
Компактные подтверждения/меню не меняются. Закрытие терминалов, модальность,
сохранение документов и вложенные окна остаются под управлением исходных компонентов.

Геометрия ограничивается видимой областью, включая изменение высоты клавиатурой.
На телефоне работает штатная компоновка; она и развёрнутый viewer не перезаписывают
сохранённые размеры. Кнопки шапки не начинают drag; touch drag не закрывает настройки
через swipe. Отмена жеста восстанавливает исходное положение без записи.
По умолчанию просмотр занимает 56% файлового окна, расположения — 150 px;
пользовательские ширины разделителей сохраняются. Длинные имена сокращаются
в одну строку; при сужении окна просмотр переключается в отдельную панель.

Проверки: typecheck/build, `window-geometry.browser.mjs` и `device-chassis.browser.mjs`
в Chromium/WebKit: resize по восьми направлениям, drag/отмена, keyboard,
повторное открытие/перезагрузка, вложенный/развёрнутый viewer, черновик,
настройки, размеры телефона/планшета и четыре темы. Touch drag дополнительно
проверен Chromium CDP. Снимки `.local/qa-window-geometry/` и `.local/qa-device-chassis/`.
Это автоматические браузерные проверки, не утверждение о физическом iPhone.
Веб-выпуск `39961aa` установлен: host status и `/version.json` совпадают с manifest
`a0d9cbd5eee5619fea41f07b7595922aed607a572f099bbfd8a5462f24632409`.
Проверена фактическая отдача entry JS и общего модуля геометрии. Engine, Hub, GPT
сохранили прежние время запуска и image; Companion не менялся.
Квитанция: `verification-39961aa/web-check.json`.

### Видимость отправляемого сообщения — 2 октября

Владелец сообщил об исчезновении отправленного текста/картинки на несколько секунд
в Codex и GPT. В Codex добавлено локальное отображение отправки в текущем чате:
оно сохраняет текст и метаданные вложений после HTTP ACK до появления сообщения
в истории. Отстающий снимок истории его не удаляет; новое событие заменяет ровно
одну запись, а сверка снимка учитывает подтверждённый turn и вложения.
В GPT сообщение видно и во время ожидания HTTP ACK, после которого его заменяет
штатная запись задания. Если native user message появился без вложений, исходная
картинка сохраняется по тому же соответствию задания и native-сообщения, которое
заменяет временную запись в ленте (native ID либо однозначное штатное сопоставление).
При отказе черновик остаётся;
смена чата не переносит отправляемое сообщение в чужой диалог. Отправки не повторяются.

Проверки: build/typecheck, history-state; send-visibility и gpt-outbox в Chromium/WebKit
(задержка ACK/истории, картинка, отсутствие дублей, отказ, переход между чатами).
Снимки тестового окружения: `.local/qa-send-visibility/`. Это проверка браузерных
переходов с управляемым транспортом, не физического телефона или работы провайдера.
Веб-выпуск `976f6b1` установлен. Host status и `/version.json` совпадают:
`922a160cdd40ada824042575b3c0fa6bf37be7cfb88bd33c0b4253084429f53e`.
Проверена фактическая отдача исправленного JS обоих клиентов; engine, Hub, GPT
не перезапускались, Companion не менялся. Квитанция: `verification-976f6b1/web-check.json`.

### Уточнение следующего визуального прохода — 2 октября

Файловый список остаётся относительно узким, основное место получает просмотр.
Имена не должны разрываться посреди слова. Внутреннее устройство общего viewer
обсуждается отдельно после Git. Для общих окон запрошены перемещение за шапку,
изменение размера за края/углы и локальное сохранение геометрии по окну/устройству;
малый экран не должен затирать широкую компоновку или скрывать крестик.
Геометрия окон и узкий список реализованы проходом 3 октября выше.
Общая файловая композиция пока не принята владельцем:
избыточны этажи управления, большие служебные кнопки и дробление корпуса.

### Цельный корпус, ширина панелей и IMG_0824 — 2 октября

Владелец подтвердил направление TrainerOS для общих тем CRT Green и Hi-Tech 2000
и регулируемую ширину всех существующих соседних вертикальных панелей.
После [макета](../polish/10-themes/device-study/README.md) владелец подтвердил продолжение.
В исходниках добавлены общий корпус чата/рабочих окон, утопленный экран и компактные
иконки предпросмотра. Цвет корпуса остаётся пользовательским; Organizer/Classic
не получают корпус устройства. Файловый менеджер не добавляется в GitHub или Results.

Общий PanelDivider подключён к расположениям/просмотру файлов, свойствам viewer,
настройкам, справке, устройствам, общению, задачам/заметкам/планам, истории ядра,
расписаниям GPT, редактору общего материала, обзору проекта и выпуску изменений.
Навигация и Results используют тот же жизненный цикл pointer capture, сохраняя
свои прежние размеры/ключи. Ширина новых разделителей сохраняется локально,
ограничивается доступным местом и сбрасывается двойным нажатием; работают стрелки,
Home/End. На узком экране разделитель скрывается вместе с соседним представлением.
Сетки полей, кнопок и карточек не превращаются в панели.

IMG_0824: длинный вопрос больше не рисуется внутри рамки fieldset через legend.
Видимый заголовок находится внутри блока, доступное имя группы сохранено.
Отправка отдельных async-ответов и полный набор ответов Plan не изменены.
Дополнительная сверка Hub (точное событие TrainerOS 824240): один вопрос имел
native-фазу `final_answer`, поэтому под ним ошибочно добавлялись шесть изображений
всего хода. Вопрос исключён из этого fallback; его собственные вложения остаются,
изображения хода доступны в Results и в обычном итоговом ответе.

Проверки: build/typecheck; codex-questions, file-browser, file-batch и
device-chassis и async-question-images в Chromium/WebKit. Проверены длинный вопрос, отдельные ответы,
перетаскивание/клавиатура/сохранение размеров, узкое→широкое окно, вложенный viewer,
настройки/заметки/справка, черновик и четыре темы на 390/768/1366 px. Снимки реальных
компонентов в тестовом окружении: [polish](../polish/10-themes/device-implementation/README.md).
В визуальном тесте транспорт файла заменён точными байтами fixture; он не является
проверкой Linux-переноса через Windows.

Веб-выпуск `21ae865` установлен без перезапуска engine, Hub, GPT или Companion.
`/version.json` и host status подтвердили manifest
`ebf5d439b2512b082b3ddb97be55946747e6e2a5a46293dfc79a6ea288d9d62b`;
проверена отдача JS общего разделителя, CSS корпуса и исправленных вопросов.
Квитанция: `verification-21ae865/web-check.json`. Времена запуска engine/Hub
остались 16:58 UTC; GPT-контейнер работает с 18 сентября.

### Галереи изображений — 2 октября

Соседние картинки в сообщениях Codex/GPT и наборы созданных изображений используют
одну галерею: один снимок, стрелки и номер. Продолжение ответа сохраняет выбранный
слайд. Просмотр изображений из Results листает только изображения и подгружает
следующую страницу по явному нажатию, не меняя фильтр/прокрутку исходной ленты.

Проверено: build/typecheck; Chromium и WebKit — чат обоих клиентов, сохранение
слайда при продолжении, точное открытие, пагинация, черновик и четыре темы на
390/768 px. Снимки: `.local/qa-image-gallery/`. `artifact-navigation` проверен в
режиме `ARTIFACT_LINKS_ONLY=1`; старый сценарий большого ZIP отдельно расходится с
нынешним полным просмотром архивов и не является проверкой этой галереи.

Первый web-only выпуск `cdc1c10` установлен без перезапуска engine. После
сообщения владельца исправлено распознавание native-изображений с названием
«Изображение» без расширения/MIME; тест теперь проверяет реально декодированную
картинку в viewer. Встроенные изображения/вложения сообщений также собраны в
галерею с навигацией в увеличенном просмотре. Chromium/WebKit проверены.

Исправление галереи `81ff835` установлено web-only; revision подтверждён
через `/version.json`. Engine и Companion не перезапускались.

### Общий файловый навигатор — 2 октября

Один FileBrowser подключён к файлам проекта, выбору папки при создании проекта и
выбору папки для сохранения копии. История назад/вперёд, вверх, сегменты пути,
ручной адрес, поиск, сортировка, список/значки. Панель расположений на широком
экране и раскрываемая на телефоне; выбранный файл справа либо поверх списка.
Сохраняются прокрутка, исходный чат и существующие операции/квитанции.
GitHub исключён по решению владельца; Results остаётся лентой.

Проверено: typecheck/build, Chromium/WebKit — пути Linux/Windows, история,
прокрутка, выбор папки проекта, независимые назначения копий, четыре темы на
390/768/1366 px и окно 390×430. File-batch прошёл на Windows; file-tools с
настоящими Linux-файлами — в изолированном Playwright-контейнере на сервере,
включая сохранение, конфликт, потерю ответа и восстановление черновиков. Старый
тест заполненного localStorage актуализирован: черновики уже хранятся также в
IndexedDB. Снимки с описаниями: `polish/05-files/explorer-2026-10-02/`.
Web-only выпуск `695d90f` установлен. `/version.json` вернул manifest
`43e32b0339639ee3ca9dd5ad338a1be54bdcb390b51e830a44de46ce3a888cc7`;
проверена отдача JS-модуля навигатора и его CSS. Engine/Companion не перезапускались.

## Установлено и проверено

| Компонент | Состояние |
| --- | --- |
| Hub и engine | `9d148c1`, установлены 2 октября в 16:58 UTC; healthy. Квитанции на Hub: `verification-9d148c1/receipt.json`, `deployment-9d148c1.json`. |
| Web | `39961aa`, перемещение/размер рабочих окон, узкий файловый список и полное декодирование картинок перед показом. Предыдущая непрерывная видимость отправки сохранена. Manifest и JS проверены; engine не перезапускался. |
| Native ChatGPT | `26.928.31416-e934ed1`; адаптер обновлён после проверки native idle. Исправлено подтверждение сообщения после замены временного родителя в canonical graph; настоящий Altar job сверён как completed без повторной отправки. |
| Windows Companion владельца | UI 0.5.6 установлен через подписанное обновление; Browser 1.0.1 обновлён до комплекта 0.5.6. FileLaunch ждёт фактического UAC; persistent worker — свободного окна обслуживания. Все девять конфигураций ПК сохранены без изменений. |
| Server Workspaces | Host/runtime/features активированы 28 сентября. 2 октября после ремонта scaffold создан личный workspace владельца: Hub ready. Проверены файлы, инструменты и Codex initialize через Hub → SSH → broker; личный Codex пока не авторизован. |
| Daily checkpoints | Таймер уже установлен владельцем; последние три завершённых копии на поток. Не предлагать установку таймера заново. |
| Пользовательские проекты и активные Codex | Persistent runtime на Windows переживает обычные совместимые обновления Hub. Это не обещание пережить перезагрузку самого ПК. |

### Исправление IMG_0811

Обычные асинхронные вопросы отвечаются независимо: нажатие варианта отправляет
только этот ответ сразу, даже если соседний вопрос с текстом пуст. Свой текст
имеет кнопку под собственным полем. Принятые ответы сохраняются отдельно;
переоткрытие не отправляет их повторно и сохраняет недописанные ответы.
Предварительно отмеченный вариант не является согласием без нажатия.
Обязательные вопросы режима плана передаются полным набором в native request.

Проверены Chromium/WebKit: смешанная форма, несколько отдельных выборов,
переоткрытие частично отвеченной формы, точные question IDs, сохранённый черновик,
отсутствие ручного Steer и неизменный native Plan flow. Build/typecheck,
34 серверных теста, 25 проверок updater и smoke производственного образа проходят.
Это автоматические проверки; физический iPhone отдельно не объявляется проверенным.

### Исправление IMG_0816 — подключение окружения

Кнопка подключает готовое серверное окружение к существующей личной сессии,
не пересоздавая её и не ожидая активные чаты/терминалы. Проверены сохранение
активного хода и auth-watch, повторный connect, изоляция пользователей и restore
admission: 40 Linux Team tests. Chromium/WebKit проходят при 390/1024 в трёх темах.
Выпуск `fcd3fb6` установлен. Настоящий POST connect вернул 200, Devices содержит
server-workspace, список активных машин сохранил main-windows и добавил окружение.
Квитанция: `verification-fcd3fb6/live-connect.jsonl`.

### IMG_0817–0819 — вход, каталог и выделение текста

Выпуск `46e51ec` установлен: личное окружение, ожидающее вход Codex, сохраняет
каталог и не создаёт общую ошибку обновления проектов в чатах других машин.
Настоящие ошибки соединения остаются видимыми; личный вход по-прежнему требуется
для работы Codex. В подсказках указан предварительный переключатель входа по
коду устройства в настройках безопасности ChatGPT.

Выделение текста в обоих чатах приостанавливает автоматическую прокрутку и
переход к началу завершённого ответа; нативное выделение/меню копирования не
перехватывается. Проверены Chromium/WebKit: сохранение Range и позиции при
обновлении/завершении ответа, возврат в конец. Длинное нажатие на физическом
iPhone этими проверками не подтверждается.

После установки настоящий `/api/projects?refresh=1` вернул 200 и `warnings: []`;
проекты ПК и обе машины сохранены. Доказательство на Hub:
`verification-46e51ec/live-catalog.jsonl`. Пройдены 19 тестов Linux-образа,
25 проверок обновления/отката, Chromium/WebKit для копирования и выделения,
вход в изолированном производственном образе. Обновление: подготовка 125 с,
простой Hub 214 с (контрольная копия и проверка восстановления); сохранены
три последних завершённых engine checkpoints.

### Сокращение простоя при обновлении

Выпуск `9d148c1` установлен: устранены повторные полные проверки неизменившихся SQLite-баз.
Результат используется только внутри одного updater process и сбрасывается при
изменении базы/WAL/rollback journal, включая замену файла и ctime. Проверка прав,
аккаунтов и thread identities выполняется заново; самостоятельный restore не
использует прежний кэш. Репетиция восстановления сохраняет точную сверку байтов.
Квитанция обновления теперь содержит время отдельных этапов `stages`.

27 Linux regression tests проходят. На изолированной копии настоящих БД (основная
1,1 ГБ) create + admission: 89,0 → 21,2 с; оба restore вернули данные, записанные
после подготовки. Это последовательный стендовый замер, зависящий от файлового
кэша; его нельзя выдавать за простой production. QA-копии после замера удалены.
Доказательства: `update-downtime-qa/test.log`, `update-downtime-qa/benchmark.json`
на Hub. Исходный отдельный verify занимал 51,3 с, из них 28,1 с — SQLite.

Реальное обновление 2 октября: онлайн-подготовка 121,0 с; простой **52,5 с**
против 213,6 с предыдущего обновления. По `deployment-9d148c1.json`: остановка
1,5 с, checkpoint 32,8 с, старт engine 8,9 с, admission 2,3 с, web 6,9 с.
В checkpoint: исходные БД 14,3 с, файлы 0,5 с, SQLite copy 4,3 с, manifest
2,9 с, проверка сохранённых БД 1,0 с, копия восстановления 9,9 с. Это измеренный
запуск, не гарантия постоянного времени при другой нагрузке или размере данных.
Все три ранее активных persistent thread ID сохранились после установки
(`verification-9d148c1/continuity-before.json`, `continuity-after.json`), повторной
отправки не было. Retention оставил последние три завершённые копии.

## Текущая работа и условия

1. **GPT — реальные оставшиеся сбои [#185](https://github.com/EriArk/abyssdeck/issues/185).**
   Владелец сообщает, что отдельные чаты всё ещё проблемные. Глобальный healthy
   status этого не опровергает. Читать точный chat/job/canonical state для нового
   случая; не переотправлять старые запросы и не перезапускать ответ ради диагностики.
   Исправленные stale progress и scoped admission не предлагать реализовать снова.
2. **Companion 0.5.6 — завершение компонентов [#173](https://github.com/EriArk/abyssdeck/issues/173).**
   Владелец вернулся домой и явно разрешил обновление. Подписанный feed опубликован;
   UI 0.5.6 установлен в 13:49:09 UTC. Исправлены кнопки ремонта после обслуживания.
   Browser обновлён и отвечает через независимый MCP. FileLaunch сохранил прежнюю
   установку: Windows elevation не была подтверждена. Persistent worker не заменялся
   во время активных чатов; ожидает обычного idle admission. ПК друга недоступен.
3. **Upstream история [#188](https://github.com/EriArk/abyssdeck/issues/188).**
   Hub cache, incremental native IPC и reuse неизменного HTTP body уже работают.
   Остаётся полный canonical GET от upstream; поддерживаемый delta-контракт не
   установлен. Это отдельная оптимизация, не доказанная причина каждого сбоя GPT.
4. **Polish [#228](https://github.com/EriArk/abyssdeck/issues/228).**
   Каталог [polish](../polish/README.md) уже создан. Обсуждение дизайна с владельцем
   предшествует новым визуальным изменениям; переснимать всё без изменений не нужно.
5. **Server Workspaces [#170/#198](SERVER_WORKSPACES_2026-09-28.md).**
   IMG_0815 подтвердил успешный sudo repair: ready=true, все четыре слота очищены.
   Штатный API сверил старый creating intent: WORKSPACE_MISSING, затем state=absent.
   Новый create вернул 200/ready, повторный GET подтвердил ready. В собственном runtime
   проверены точные бинарные файлы, Git/Node/Python и Codex initialize без запуска чата.
   Добавление подключения исправлено в `fcd3fb6`: готовое окружение подключается
   к текущей сессии без ожидания чатов. Остался собственный codex login --device-auth. Прежняя Windows-машина и аккаунты не заменялись.
   #198 (managed integration copy) остаётся отдельным продуктовым объёмом.

Сверка открытых задач: [ISSUE_RECONCILIATION_2026-10-02.md](ISSUE_RECONCILIATION_2026-10-02.md).
Восемь завершённых/заменённых задач закрыты; большие trackers не означают отсутствия
всех функций внутри них. Оставшиеся архитектурные пункты не запускаются автоматически
из-за открытого issue.

## Проверки при использовании и отложенное

По решению владельца отдельного обязательного этапа аппаратной приёмки больше нет;
#10 закрыт как отменённый. Новые ошибки из реального использования становятся
конкретными исправлениями. Это не утверждение, что все устройства проверены.

Самостоятельный Hub installer #11, сравнение Remote #182 и глобальный AI operator
#206 не входят в выбранный проход. Узкая историческая причина terminal unknown #233
не установлена; текущий close/idle release исправлен и проверен на настоящем SSH.
Она не удерживает обновления и не требует повторять пользовательский ввод.

Текущий порядок владельца: завершение Companion, конкретные GPT-сбои, Server Workspaces.
Рекомендация — GPT-6 Astra, Высокое (`high`). Подробные результаты и реальные остатки:
[обновление 0.5.6 и ремонт GPT](COMPANION_GPT_WORKSPACES_2026-10-02.md).
