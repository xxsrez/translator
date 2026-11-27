# Проверка многоязычного режима Translator

Дата: 27 ноября 2026 года. До публикации проверены изменения в репозитории: браузерный захват, Worker, два соединения OpenAI, обработка текста и локальные тесты. После выпуска версии 7 проведена проверка сайта и получен ответ пользователя об iPhone. Данные о старом выпуске и проверке первой версии пользователем находятся в [предыдущем отчёте](2026-11-27-release-check.md).

## Наблюдения

- `npm test`: 35 тестов прошли. Они используют подмены внешних сервисов; проверены порядок ответов, дословное восстановление выбранных фрагментов, повтор непроверяемого ответа, отмена и основные ошибки.
- В локальном браузере синтетическая запись с последовательными фразами на португальском, английском, финском и русском прошла через настоящий OpenAI API. Первые три появились на русском, последняя совпала с распознанным русским оригиналом; остановка выключила синтетический источник. В финской фразе распознавание изменило исходное приветствие, что иллюстрирует его ограниченную точность.
- На опубликованном сайте синтетическая английская фраза «Hello there» распозналась и появилась как «Привет». Пользователь подтвердил на iPhone, что английская фраза перевелась, а русская отобразилась без заметных изменений. Это не испытание всех языков и условий.
- Несколько синтетических текстовых фраз со смешением русского, английского и португальского проверены через текстовую модель; в этих примерах русские части сохранились, а другие перевелись. Это не проверка распознавания смешанной устной фразы.
- Одна синтетическая английская запись длиной около 21 секунды проверена непосредственно через OpenAI: принудительная фиксация примерно через восемь секунд создала первый фрагмент, последующая речь создала второй. Это не подтверждает полноту на всех длинных разговорах.
- Совет рассмотрел схему единого потока распознавания и перевода фрагментов; независимое ревью нашло и помогло закрыть несколько проблем порядка, остановки, повторов и незаметного изменения текста.

## Ограничения

- Подтверждение на физическом iPhone ограничено двумя короткими фразами. Смешение языков внутри устной фразы, акценты, шум, перекрывающиеся собеседники и работа при плохой связи остаются открытыми.
- Проверка структуры ответа не гарантирует правильной классификации языка или точного смысла. Языки с общей письменностью могут быть перепутаны; ошибка распознавания уже целевого текста перейдёт в копию. Если ответ нельзя проверить, после одного повтора приложение явно помечает исходный фрагмент как непереведённый.
- Конец последней фразы может не успеть обработаться после остановки. Серверного ограничения частоты создания сеансов нет; клиентские пределы не являются денежным лимитом. Настройки расходов пользователя не менялись.
- Worker доверяет идентификатору шлюза Sites; поведение шлюза при подмене заголовка и вход другого пользователя отдельно не подтверждены. Аудио и распознанный текст поступают в OpenAI, условия хранения у провайдера не проверены непосредственно.

## Учёт покрытия

Единица `site` охватывает браузер, Worker, OpenAI и доставку. `partial` обозначает проверенную часть и существенный пробел; `not-applicable` — отсутствие механизма в просмотренном продукте. Это не гарантия качества или безопасности. Семейства приведены по каталогу project-guardrails, включая отдельное требование пользователя.

```tsv
#ledger v2
#units site
R	security	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	quality-testing	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	architecture-reliability	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	delivery-operations	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	access-control	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	web	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	accessibility	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	data-distributed	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	privacy	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	platforms	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	ai-integrations	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	infrastructure	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	go	not-applicable	site=not-applicable	Product sources use JavaScript; this language is absent from the inspected product.
R	javascript-typescript	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
R	python	not-applicable	site=not-applicable	Product sources use JavaScript; this language is absent from the inspected product.
R	jvm	not-applicable	site=not-applicable	Product sources use JavaScript; this language is absent from the inspected product.
R	dotnet	not-applicable	site=not-applicable	Product sources use JavaScript; this language is absent from the inspected product.
R	rust	not-applicable	site=not-applicable	Product sources use JavaScript; this language is absent from the inspected product.
R	php	not-applicable	site=not-applicable	Product sources use JavaScript; this language is absent from the inspected product.
R	ruby	not-applicable	site=not-applicable	Product sources use JavaScript; this language is absent from the inspected product.
R	c-cpp	not-applicable	site=not-applicable	Product sources use JavaScript; this language is absent from the inspected product.
R	swift	not-applicable	site=not-applicable	Product sources use JavaScript; this language is absent from the inspected product.
R	dart-flutter	not-applicable	site=not-applicable	Product sources use JavaScript; this language is absent from the inspected product.
R	shell	not-applicable	site=not-applicable	Product sources use JavaScript; this language is absent from the inspected product.
R	other	applies	site=applies	Browser, Worker, OpenAI and Sites release flow; relevant evidence and gaps are listed per family.
F	security.identity	partial	site=partial	Sites login and Worker identity check inspected; gateway header trust is not independently established.
F	security.authorization	partial	site=partial	Owner-only Sites setting observed in previous deployment; different authenticated user was not tested.
F	security.input	partial	site=partial	Worker limits request size, origin, content type and language; provider events were not fuzzed.
F	security.files	not-applicable	site=not-applicable	No user file upload or file processing in product flow.
F	security.crypto	partial	site=partial	Server holds permanent key and issues short-lived secrets; project scope and rotation not audited.
F	security.abuse	partial	site=partial	Client duration, queue and timeout are bounded; server session rate and account spending cap are not verified.
F	security.errors	partial	site=partial	Generic Worker and browser error paths tested with doubles; live quota and gateway failures not exhaustively tested.
F	security.dependencies	partial	site=partial	No external runtime npm packages; Sites, browser and OpenAI are external dependencies.
F	security.webhooks	not-applicable	site=not-applicable	No webhook receiver in Worker.
F	security.configuration	partial	site=partial	Worker emits restrictive headers in local tests; effective gateway and account configuration are not fully audited.
F	quality-testing.invariants	partial	site=partial	Exact source reconstruction, ordering and target-language guard are covered by unit tests; language classification remains probabilistic.
F	quality-testing.boundaries	partial	site=partial	Request, queue, capture and result bounds tested locally; physical-device edge cases remain open.
F	quality-testing.errors	partial	site=partial	Malformed and failed responses, retries and termination tested with mocks; network and quota failures on iPhone untested.
F	quality-testing.contracts	partial	site=partial	Real OpenAI synthetic audio and text calls sampled; all provider and browser event sequences not established.
F	quality-testing.tests	partial	site=partial	35 local tests passed; synthetic browser and API cases plus two user-confirmed iPhone phrases are samples, not a comprehensive corpus.
F	quality-testing.properties	partial	site=partial	Unit tests sample source fidelity and output guards; language and acoustic properties are not exhaustively tested.
F	architecture-reliability.behavior	partial	site=partial	One synthetic four-language browser flow succeeded; real concurrent speakers and same-script mixtures remain open.
F	architecture-reliability.dependencies	partial	site=partial	Browser, Sites and two OpenAI connections traced; provider outage behavior is sampled only with doubles.
F	architecture-reliability.concurrency	partial	site=partial	Source order slots, bounded parallel translations and out-of-order results covered locally; not every interleaving tested.
F	architecture-reliability.faults	partial	site=partial	Selected socket, track and processor failures stop capture; device and upstream outage scenarios untested.
F	architecture-reliability.lifecycle	partial	site=partial	Stop, background, drain and final-tail warnings tested with mocks and synthetic browser; final words may be lost.
F	architecture-reliability.maintainability	partial	site=partial	Capture, session, translation and UI have separate modules; future provider changes remain operational dependencies.
F	delivery-operations.release	partial	site=partial	Version 7 deployment succeeded and was checked with synthetic speech and two user-confirmed iPhone phrases; broader device checks remain open.
F	delivery-operations.change	partial	site=partial	Release helper uses source commit and build artifact; no independent automated CI established.
F	delivery-operations.recovery	partial	site=partial	Older Sites versions and new-session action exist; rollback and disaster recovery not rehearsed.
F	delivery-operations.capacity	partial	site=partial	One user, bounded local queues and 20-minute client limit; account quota and sustained load not measured.
F	delivery-operations.observability	partial	site=partial	Client shows errors and Worker returns generic responses; production telemetry and billing alerts not audited.
F	access-control.entrypoints	partial	site=partial	Sites authentication and Worker identity check inspected; gateway protection against forged header is unverified.
F	access-control.objects	partial	site=partial	Owner-only project configuration previously observed; denial to a separate signed-in user untested.
F	access-control.negative	partial	site=partial	Earlier anonymous access showed login; direct spoof attempts were blocked upstream, leaving gateway behavior unverified.
F	access-control.delegation	partial	site=partial	Two short-lived browser secrets are scoped through OpenAI sessions; provider-side scope and reuse are not independently audited.
F	access-control.framework	partial	site=partial	Worker trusts Sites identity header and checks same origin; gateway authenticity guarantees remain unverified.
F	web.xss	partial	site=partial	Text is rendered via textContent; exhaustive injection testing and all provider output not covered.
F	web.framing	partial	site=partial	Worker sets frame-ancestors and X-Frame-Options in local tests; effective response for new version not yet verified here.
F	web.cross-site	partial	site=partial	Session endpoint checks Origin and content type; gateway and browser cross-site paths not exhaustively tested.
F	web.script-policy	partial	site=partial	Local CSP restricts scripts and connections; effective new deployment policy not verified here.
F	web.sessions	partial	site=partial	Owner login and anonymous login page observed in prior deployment; session fixation and expiry not tested.
F	web.messaging	partial	site=partial	OpenAI WebSocket events are parsed and bounded; malformed-event space was not exhaustively fuzzed.
F	web.navigation	partial	site=partial	Hidden and pagehide stop capture in code and mocks; iPhone lifecycle behavior remains untested.
F	web.delivery	partial	site=partial	Worker returns no-store and microphone policies in local tests; gateway responses for new release unverified.
F	web.api	partial	site=partial	Worker validates allowed language and request before issuing secrets; gateway spoofing remains unverified.
F	web.files	not-applicable	site=not-applicable	No user upload or file rendering in inspected product.
F	web.ui	partial	site=partial	Synthetic browser flow and stop were checked; user confirmed two iPhone phrases, while other interaction states remain untested.
F	accessibility.navigation	partial	site=partial	Native controls and scroll container inspected; keyboard and assistive technology flows not fully tested.
F	accessibility.semantics	partial	site=partial	Labels and status regions exist; VoiceOver on iPhone not tested.
F	accessibility.visibility	partial	site=partial	Large text layout exists; contrast, zoom and dynamic type not systematically measured.
F	accessibility.forms	partial	site=partial	Language selector and error text inspected; all focus and announcement paths untested.
F	accessibility.localization	partial	site=partial	Russian UI and target labels inspected; other locale and screen-reader pronunciation untested.
F	data-distributed.integrity	partial	site=partial	Source piece matching and preserved text tested; ASR and model language errors can still lose or alter content.
F	data-distributed.migrations	not-applicable	site=not-applicable	No application database or migration mechanism.
F	data-distributed.semantics	partial	site=partial	One transcription stream feeds translations and ordered slots; detection of same-script languages remains uncertain.
F	data-distributed.durability	partial	site=partial	Text kept in page memory, not intentionally persisted; provider retention not independently observed.
F	data-distributed.delivery	partial	site=partial	Commit events and long speech sampled with real API; real interruption and final audio on iPhone untested.
F	data-distributed.idempotency	partial	site=partial	Events are deduplicated and requests matched by ID locally; paid session creation has no server idempotency quota.
F	data-distributed.consistency	partial	site=partial	Translation responses render in source slot order; model accuracy and cross-segment context are not guaranteed.
F	data-distributed.pipelines	partial	site=partial	Synthetic browser audio passed through OpenAI to ordered output; user confirmed two phrases on iPhone, not noisy or overlapping speech.
F	data-distributed.stores	not-applicable	site=not-applicable	No database, object store or persistent transcript storage in inspected app.
F	privacy.flows	partial	site=partial	Audio and transcript go directly from browser to OpenAI; provider retention and platform logs not independently inspected.
F	privacy.access	partial	site=partial	Private Sites and Worker checks reviewed; separate-account and gateway trust remain unverified.
F	privacy.retention	partial	site=partial	No intentional server or persistent-browser history; provider retention depends on account settings.
F	privacy.protection	partial	site=partial	Permanent key kept in server secret; provider operational access and logging are outside this check.
F	platforms.mobile	partial	site=partial	User confirmed English translation and unchanged Russian on iPhone with version 7; interruptions and broader language scenarios remain untested.
F	platforms.desktop	partial	site=partial	Synthetic audio browser flow succeeded; desktop browser compatibility outside that browser not measured.
F	platforms.cli	not-applicable	site=not-applicable	Node commands are developer test and build tools, not an end-user CLI.
F	platforms.devices	partial	site=partial	User confirmed two short phrases on an iPhone; microphone behavior in noise, with overlap and during interruptions remains untested.
F	ai-integrations.injection	partial	site=partial	Transcript is instructed to be treated as data and model has no application side effects; adversarial speech not systematically tested.
F	ai-integrations.output	partial	site=partial	Schema, source partition, invalid output retry and explicit failure tested; classification and meaning remain probabilistic.
F	ai-integrations.authority	partial	site=partial	Model output cannot directly operate the application or external services; requests consume API funds.
F	ai-integrations.rag	not-applicable	site=not-applicable	No retrieval, embeddings or knowledge index in inspected implementation.
F	ai-integrations.tools	partial	site=partial	A structured-output function schema is used; it has no executable application action. Provider response variants are sampled.
F	ai-integrations.privacy	partial	site=partial	Audio and recognized text are sent to OpenAI; account retention configuration is not established.
F	infrastructure.environments	partial	site=partial	Private Sites version 7 deployment and synthetic browser translation succeeded; account spending settings remain unknown.
F	infrastructure.network	partial	site=partial	Two HTTPS or WebSocket connections to OpenAI and Sites are used; outage and gateway trust not exhaustively checked.
F	infrastructure.containers	not-applicable	site=not-applicable	No container or Kubernetes configuration in inspected product.
F	infrastructure.ci	partial	site=partial	Local Node tests and build used; independent automated CI not established.
F	javascript-typescript.build	partial	site=partial	Build includes browser modules and Worker; deployment runtime compatibility is not proven by local build alone.
F	javascript-typescript.inputs	partial	site=partial	Worker and event handlers validate selected fields; hostile payload and event fuzzing incomplete.
F	javascript-typescript.rendering	partial	site=partial	DOM receives source and translated strings as text; all possible states not exhaustively checked.
F	javascript-typescript.node	partial	site=partial	Node 22-style test and build scripts run locally; other versions and platforms not checked.
F	javascript-typescript.async	partial	site=partial	Ordering, retry, cancellation and selected stop paths tested; all event interleavings not covered.
F	javascript-typescript.dependencies	partial	site=partial	No external npm runtime packages; browser APIs and remote providers remain dependencies.
F	other.realtime	partial	site=partial	Actual OpenAI API handled four synthetic language segments and one forced long-speech commit; physical microphone, overlaps and model drift remain open.
F	user.multilingual	partial	site=partial	Synthetic browser test covered four sequential languages and user confirmed English and Russian on iPhone; same-script mixtures and noisy conversation remain unproven.
```

