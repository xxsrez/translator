# Проверка выпуска Translator

Дата: 27 ноября 2026 года. Проверены исходники сайта, Worker, сборка, локальные тесты и опубликованная закрытая версия. Проверенная логика соответствует коммиту `ea5205d` в исходной истории Sites; после него исправлены название и документация. Очищенная история GitHub имеет другие идентификаторы коммитов. Карта границ получена по файлам `web/`, `worker/`, `scripts/`, `.openai/hosting.json`, `package.json` и `tests/`, а также по конфигурации и ответам опубликованного Sites. Эта проверка не раскрывает внутреннее устройство шлюза Sites или OpenAI.

## Результаты

- Пользователь подтвердил, что в Safari на iPhone после запуска микрофона появились оба текста — исходный и перевод. Это подтверждает один реальный сквозной сценарий, а не все языки и условия.
- Отдельно в реальный OpenAI API передана синтетическая последовательность португальской, английской и русской речи. В исходной расшифровке присутствовали все три языка, перевод первых двух появился на русском. Русская фраза сохранилась в исходном потоке; в переводном её не было. Проверка использовала WebSocket API и не является испытанием браузерного WebRTC с многоязычным входом.
- Локальные тесты Worker и жизненного цикла сеанса проходят; они подменяют внешние сервисы. Адаптивная страница проверена в браузере на ширине 320 px. Войдённый владелец смог открыть сайт и переключить язык.
- Для опубликованной HTML-страницы фактически наблюдались `Content-Security-Policy: frame-ancestors 'none'` и `X-Frame-Options: DENY`, а также `Cache-Control: no-store` и разрешение микрофона только для своего источника.
- В конфигурации Sites указан доступ владельца без внешних посетителей. Браузер без входа получил страницу входа. Автоматические запросы, включая запрос с поддельным заголовком идентичности, остановил Cloudflare до шлюза Sites; они не проверили, как шлюз отклоняет подмену заголовка.

## Существенные ограничения

- Приложение доверяет идентичности, переданной шлюзом Sites. Гарантия подлинности этого заголовка и отрицательный сценарий другого вошедшего пользователя отдельно не проверены; эксплуатация уязвимости не доказана.
- Остановка через 20 минут выполняется браузером; это не жёсткий потолок затрат. Число выдаваемых сеансов сервером не ограничено, а настройки лимита расходов OpenAI для используемого ключа не подтверждены. Изменение лимитов проекта может повлиять на другие приложения и здесь не выполнялось.
- Реальный iPhone проверен только в сценарии запуска и появления двух текстов. Остановка, нестабильная сеть, запуск с домашнего экрана, переход в фон и многоязычная речь в одном разговоре остаются отдельными испытаниями.
- Потоки перевода и исходного текста независимы; они могут отличаться по сегментации. Финальные слова могут не успеть прийти после остановки, поэтому интерфейс предупреждает о возможном неполном окончании.
- Совет рассмотрел архитектуру. Рекомендации проверялись самостоятельно: ответ Opus содержал ссылки на несуществующие файлы, а Neon не смог выполнить запрошенный им доступ к рабочей области, поэтому его покрытие было неполным.

## Учёт покрытия

Единица `site` — один сквозной поток от браузера через Worker к OpenAI и его развёртывание; строки указывают границы внутри потока и пропуски. `checked` относится только к указанной проверке, `partial` означает оставшиеся существенные пробелы, `unknown` — отсутствие достаточных данных, `not-applicable` — отсутствие соответствующего механизма в просмотренной реализации. Это учёт объёма, а не оценка безопасности или гарантия отсутствия ошибок.

```tsv
#ledger v2
#units site
R	security,quality-testing,architecture-reliability,delivery-operations,access-control,web,accessibility,data-distributed,privacy,platforms,ai-integrations,infrastructure,javascript-typescript	applies	site=applies	Integrated browser, Worker, OpenAI and Sites release flow; evidence and gaps are recorded per family below.
R	go,python,jvm,dotnet,rust,php,ruby,c-cpp,swift,dart-flutter,shell	not-applicable	site=not-applicable	Inspected product source and package.json use JavaScript; no product components in these languages were found. One-off audit commands are outside the product.
R	other	applies	site=applies	OpenAI Realtime Translation and Sites hosted Worker are specialized external systems.
F	security.identity	partial	site=partial	Sites requires login and Worker checks identity header; gateway trust and spoofing remain unverified.
F	security.authorization	partial	site=partial	Owner-only Sites configuration and Worker identity check; no negative test from a different authenticated account.
F	security.input	partial	site=partial	Worker validates origin, content type, size and target allowlist in source and unit tests; no exhaustive fuzzing.
F	security.files	not-applicable	site=not-applicable	No user file upload or file processing in inspected browser and Worker.
F	security.crypto	partial	site=partial	Permanent key held in Sites secret; browser receives short-lived secret. Project scope, rotation and billing policy are unverified.
F	security.abuse	partial	site=partial	Short-lived secret and client timeout exist; Worker has no session-rate limit and actual billing cap is unknown.
F	security.errors	partial	site=partial	Worker returns bounded generic errors and client handles failures; live provider error cases were not exhaustively induced.
F	security.dependencies	partial	site=partial	package.json declares no external runtime packages; remote platform and model dependencies were not independently audited.
F	security.webhooks	not-applicable	site=not-applicable	Inspected Worker exposes the session endpoint and static assets, with no webhook receiver.
F	security.configuration	partial	site=partial	Deployed HTML headers and private Sites access were observed; gateway internals and OpenAI project settings remain unknown.
F	quality-testing.invariants	partial	site=partial	Tests cover authentication, origin, language, session and stop behavior; device behavior and transcript completeness remain sampled.
F	quality-testing.boundaries	partial	site=partial	Local Worker tests cover request validation; real gateway identity and physical-device edge cases remain untested.
F	quality-testing.errors	partial	site=partial	Unit tests exercise selected failures and stop paths; real network and quota failures on iPhone remain untested.
F	quality-testing.contracts	partial	site=partial	Realtime events exercised by synthetic WebSocket and one iPhone flow; not all provider or browser event sequences were verified.
F	quality-testing.tests	partial	site=partial	Node test suite passes, plus real synthetic API and one user-reported iPhone flow; coverage is not exhaustive.
F	quality-testing.properties	partial	site=partial	Target allowlist and lifecycle invariants inspected; no property-based or broad adversarial input campaign.
F	architecture-reliability.behavior	partial	site=partial	Browser, Worker and provider flow traced; mixed speech and intermittent-network behavior on iPhone remain open.
F	architecture-reliability.dependencies	partial	site=partial	Sites and OpenAI failure handling inspected; platform outage and changes are outside this test.
F	architecture-reliability.concurrency	partial	site=partial	Client generation checks and microphone-gap regression tested; not every browser event interleaving was explored.
F	architecture-reliability.faults	partial	site=partial	Client stops on selected disconnect and track failures; real network outage on device remains untested.
F	architecture-reliability.lifecycle	partial	site=partial	Local tests cover readiness and graceful close; real final-tail completeness is not guaranteed.
F	architecture-reliability.maintainability	partial	site=partial	Source separated into browser, session and Worker modules; long-term operation was not assessed.
F	delivery-operations.release	partial	site=partial	Private Sites release and authenticated access observed; deployment rollback was not exercised.
F	delivery-operations.change	partial	site=partial	Source is versioned and deployed from a commit; automated pre-deploy CI is not established.
F	delivery-operations.recovery	partial	site=partial	Sites versions exist and client can start a new session; recovery and rollback have not been rehearsed.
F	delivery-operations.capacity	partial	site=partial	One owner and one tested session; provider rate limits, quota exhaustion and load were not exercised.
F	delivery-operations.observability	partial	site=partial	Client displays error state and Worker avoids exposing key; production monitoring and billing alerts are not verified.
F	access-control.entrypoints	partial	site=partial	Sites login protects HTML and Worker checks identity on session endpoint; gateway header trust is not independently established.
F	access-control.objects	partial	site=partial	Owner-only site and server secret inspected; an authenticated non-owner denial was not tested.
F	access-control.negative	partial	site=partial	Anonymous browser saw login; direct spoof tests were blocked upstream by Cloudflare and do not test Sites gateway.
F	access-control.delegation	partial	site=partial	Client receives ephemeral OpenAI key; reuse within validity and project-level permissions were not independently constrained.
F	access-control.framework	partial	site=partial	Worker relies on Sites identity header and same-origin checks; framework guarantees for spoofed headers remain unverified.
F	web.xss	partial	site=partial	Transcript is appended as text nodes and deployed CSP restricts scripts; no exhaustive browser XSS campaign.
F	web.framing	checked	site=checked	Authenticated deployed HTML response had CSP frame-ancestors 'none' and X-Frame-Options DENY; scope is that response only.
F	web.cross-site	partial	site=partial	Worker checks Origin for session POST and CSP restricts connect destinations; gateway-level cross-site and spoof tests incomplete.
F	web.script-policy	partial	site=partial	Deployed CSP limits scripts to self and disallows unsafe defaults; no full CSP bypass assessment.
F	web.sessions	partial	site=partial	Login screen and owner session observed; Sites session expiry, fixation and logout behavior not tested.
F	web.messaging	partial	site=partial	OpenAI data-channel events are handled as transcripts; malformed and adversarial event space was not exhaustively tested.
F	web.navigation	partial	site=partial	Pagehide and hidden state stop capture in client code; physical iPhone background and return behavior not tested.
F	web.delivery	partial	site=partial	Authenticated HTML returned no-store, framing and microphone policies; all error and asset responses not inspected.
F	web.api	partial	site=partial	Same-origin JSON and allowlisted target are validated; actual gateway negative identity cases remain unverified.
F	web.files	not-applicable	site=not-applicable	No upload, download or user-supplied file rendering in inspected application.
F	web.ui	partial	site=partial	Owner saw responsive page and user confirmed basic iPhone text flow; comprehensive interaction testing remains open.
F	accessibility.navigation	partial	site=partial	Controls are native browser elements; keyboard-only and assistive technology flows were not fully tested.
F	accessibility.semantics	partial	site=partial	Source labels and states inspected; VoiceOver behavior on a physical iPhone was not evaluated.
F	accessibility.visibility	partial	site=partial	320 px viewport inspected; contrast, zoom and dynamic type were not systematically measured.
F	accessibility.forms	partial	site=partial	Target language selector uses native control; all focus and error announcements remain untested.
F	accessibility.localization	partial	site=partial	Russian interface and selectable target languages inspected; broader locale and screen-reader pronunciation not tested.
F	data-distributed.integrity	partial	site=partial	Independent source and translation streams are displayed without invented alignment; recognition and tail can be incomplete.
F	data-distributed.migrations	not-applicable	site=not-applicable	No application database or migration mechanism in inspected release.
F	data-distributed.semantics	partial	site=partial	Provider streams can omit speech already in target language; original remains visible and no exact alignment is promised.
F	data-distributed.durability	partial	site=partial	Text is intentionally ephemeral in page memory; provider-side retention is governed by OpenAI and not independently observed.
F	data-distributed.delivery	partial	site=partial	WebRTC and graceful close tested in local doubles; real transport failure and final events on iPhone remain untested.
F	data-distributed.idempotency	partial	site=partial	Each start can create a new paid upstream session; server has no retry deduplication or session quota.
F	data-distributed.consistency	partial	site=partial	Original and translation are independent event streams; synchronized segment ordering is not asserted.
F	data-distributed.pipelines	partial	site=partial	Microphone to WebRTC to OpenAI to UI traced; only one user-reported device path and synthetic API sequence sampled.
F	data-distributed.stores	not-applicable	site=not-applicable	Inspected app does not use a database, object store or persistent browser transcript storage.
F	privacy.flows	partial	site=partial	Microphone audio goes directly to OpenAI; provider retention and all platform logging were not independently inspected.
F	privacy.access	partial	site=partial	Private Sites configuration observed; gateway header guarantees and non-owner denial remain unverified.
F	privacy.retention	partial	site=partial	App does not intentionally persist transcripts; external provider retention depends on account terms.
F	privacy.protection	partial	site=partial	Key is server-side and temporary key expires; actual provider and Sites operational access are not audited.
F	platforms.mobile	partial	site=partial	User confirmed Safari on iPhone shows source and translation; stop, background and home-screen flows are not verified.
F	platforms.desktop	partial	site=partial	Browser owner login, language selector and narrow viewport checked; cross-browser desktop compatibility not assessed.
F	platforms.cli	not-applicable	site=not-applicable	Node commands are developer build and tests, not an end-user CLI.
F	platforms.devices	partial	site=partial	Physical iPhone microphone worked in user-reported basic case; other microphones and permissions are untested.
F	ai-integrations.injection	partial	site=partial	Input speech may influence translation content; model has no application action tools, but adversarial speech was not tested.
F	ai-integrations.output	partial	site=partial	Output rendered as text; multilingual synthetic sample and one real user case do not establish accuracy.
F	ai-integrations.authority	partial	site=partial	Model output has no direct application actions; provider use can still consume API funds.
F	ai-integrations.rag	not-applicable	site=not-applicable	Inspected app has no retrieval, embeddings or knowledge index.
F	ai-integrations.tools	not-applicable	site=not-applicable	No model-invoked application tools or autonomous actions configured.
F	ai-integrations.privacy	partial	site=partial	Audio is sent to OpenAI by design; account retention settings and logs are not independently established.
F	infrastructure.environments	partial	site=partial	Published private Sites version and secret configuration observed; account-level cost controls are unknown.
F	infrastructure.network	partial	site=partial	HTTPS Sites and OpenAI endpoints used; gateway identity guarantees and outage behavior remain unverified.
F	infrastructure.containers	not-applicable	site=not-applicable	No container or Kubernetes configuration in inspected application.
F	infrastructure.ci	partial	site=partial	Local tests, build and Sites source packaging run; no independent automated CI was established.
F	javascript-typescript.build	partial	site=partial	Node build generated Sites Worker and deployment succeeded; only current runtime/build path sampled.
F	javascript-typescript.inputs	partial	site=partial	Worker validates user-controlled fields and browser handles structured events; adversarial event fuzzing not done.
F	javascript-typescript.rendering	partial	site=partial	Transcript text uses text nodes; all possible DOM states were not exhaustively exercised.
F	javascript-typescript.node	partial	site=partial	Node scripts and tests inspected; platform-specific differences outside observed Node version not assessed.
F	javascript-typescript.async	partial	site=partial	Readiness, stop and late wake-lock paths tested; all asynchronous event interleavings are not covered.
F	javascript-typescript.dependencies	partial	site=partial	No external packages in package.json; browser, Sites and OpenAI are external dependencies.
F	other.realtime	partial	site=partial	OpenAI official Realtime Translation guide, synthetic multilingual WebSocket and user-reported iPhone WebRTC success; tail and mixed-language device behavior remain unverified.
```
