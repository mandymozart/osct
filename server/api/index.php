<?php
declare(strict_types=1);

/**
 * OSCT users API (docs/server.md) – every request under /api/ comes here (.htaccess).
 *
 *   GET    /health                   { status, version, env, db }
 *   POST   /arrivals                 { source, device, first } → 204: an arrival from a QR code or link with `?s=` (#324,
 *                                    counts only, no cookie)
 *   GET    /instance                 { defaultExperience: id | null } – the experience `/` opens (#484, InstanceSettings)
 *   GET    /experiences/{id}/manifest.webmanifest   the web app manifest of the experience at /{id}/ (#343, ReaderManifest)
 *   POST   /auth/request             send the confirmation email (link + code)
 *   POST   /auth/verify              link token or request id + code → session token, or with `session: "cookie"` (a
 *                                    browser) the session cookie and its CSRF token
 *   POST   /auth/password            email + password → the same (users who set a password)
 *   POST   /auth/logout              end this device's session (and clear the cookie)
 *   POST   /auth/cookie              TEMPORARY (#207): a session token kept in localStorage before → the cookie (Bearer)
 *   GET    /user                     the signed-in user (`roles`: reader for every account, editor, admin)
 *   PATCH  /user                     change the options / language
 *   DELETE /user                     delete the user and everything stored with it
 *   PUT    /user/password            set or change the password
 *   GET    /user/tokens              the AI connections' tokens (docs/server.md "AI connections"; a session only, never a token)
 *   POST   /user/tokens              { name } → 201 { token, apiToken } – the token once (editors and admins, for themselves)
 *   POST   /user/tokens/{id}/renew   expires 182 days from now · DELETE /user/tokens/{id} revoke it
 *   GET    /progress/{experienceId}  stored progress record
 *   PUT    /progress/{experienceId}  store the progress record
 *   POST   /admin/migrate            create missing tables (header X-Admin-Secret: SECRET) – after a deploy
 *
 *   The admin API (docs/server.md "Admin API"; a signed-in user with role admin, or the header X-Admin-Secret: SECRET):
 *   GET    /admin/roles                         the roles
 *   GET    /admin/users?q=&role=&newsletter=1   the users (search by e-mail) with their roles, options, language
 *   GET    /admin/users.csv?newsletter=1        the same as CSV – the newsletter list
 *   PUT    /admin/users/{id}/roles/{role}       grant the role · DELETE … revoke it
 *   POST   /admin/editors                       { email } → make the user an editor, creating it if new
 *   GET    /admin/arrivals?days=30              arrivals by source (#324): the QR codes' and links' `?s=` counts
 *   PUT    /admin/default-experience            { experience: id | null } → the experience `/` opens (#484)
 *
 *   The editor (docs/server.md "Editor data"; a signed-in user with role editor, else 403):
 *   GET    /editor/experiences                  the experiences: id, title, experience, initialScene, scenes, updatedAt, lastPublish
 *   POST   /editor/experiences                  { id, title } → 201 a new, empty experience; id = its slug (#343: lower-case,
 *                                               not one of the site's own paths – 400 invalid-slug / reserved-slug, 409 duplicate-id)
 *   GET    /editor/environments                 the environments: which one this instance publishes to, CDN or this server
 *   POST   /editor/import/preview               the import's body → what it would bring in (experience, build, counts) and the
 *                                               draft of that id it would replace – read-only, nothing imported
 *   POST   /editor/experiences/{id}/import      { configuration, files?, assetsBase? } or { source: "cdn" }, then again with
 *                                               { confirm } → replace the experience's rows (409 confirm-import: the comparison)
 *   GET    /editor/experiences/{id}             the tree: experience, scenes with their entries, each entry's target, the groups
 *   GET    /editor/experiences/{id}/entities    the shared entities { ref: EntityData }
 *   PUT    /editor/experiences/{id}/entities/{ref}    body EntityData → saves it, records a change
 *   PUT    /editor/experiences/{id}/targets/{id}      { entity } | { ref } | { imageSrc } | { place } | { enabled } → the target, records a change
 *   POST   /editor/experiences/{id}/entries     { title, scene, surface?, category?, target?: { imageSrc, place?, entity? } } → 201 a new
 *                                               entry, with its target or without
 *   PUT    /editor/experiences/{id}/entries/{id}      { title?, body?, author?, image?, media?, tags?, category?, scene?, surface? } → an entry's
 *                                               fields; a scene moves it · GET /editor/experiences/{id}/entries: every entry with its fields as written
 *   PUT    /editor/experiences/{id}             { title?, book?: { author?, publisher? } | null } → the title and the printed book
 *   DELETE /editor/experiences/{id}             { confirm? } the whole experience from the editor, in two steps (409 confirm-delete with
 *                                               the impact) – the content store's builds and files stay (#348)
 *   Scenes (content schema 3.0, docs/server.md "Scenes" – its order is its position, nothing renumbers):
 *   GET    /editor/experiences/{id}/scenes      the scenes in order (label, group, surfaces with their reference images, counts) and the groups
 *   POST   /editor/experiences/{id}/scenes      { preset?, after? | before? | position?, id?, label?, group?, surfaces? } → 201 a
 *                                               scene anywhere (double, single, wall)
 *   POST   /editor/experiences/{id}/scenes/move { scenes, after? | before? | position?, group?, apply? } → the plan, written with apply
 *   PUT    /editor/experiences/{id}/scenes/{id} { label?, group?, surfaces?, passes?, logic?, apply? } → the scene's fields
 *   PUT    /editor/experiences/{id}/scenes/{id}/surfaces/{sid}/reference  { url | null, fit?, name? } → the surface's reference image (#314)
 *   DELETE /editor/experiences/{id}/scenes/{id} { confirm?, deleteFiles? } the scene with everything on it, in two steps: 409 confirm-delete
 *                                               (the impact, a confirmation id), then again with { confirm } → removed (409
 *                                               confirmation-void, initial-scene)
 *   POST   /editor/experiences/{id}/groups      { label, scenes, id?, apply? } → a group of the picked scenes: the plan, written with apply
 *   PUT    /editor/experiences/{id}/groups/{gid}      { label } → renamed · DELETE …/groups/{gid} → ungrouped (the scenes stay in place)
 *   PUT    /editor/experiences/{id}/environment { environment: { world, onionSky } | null } → the experience's world and onion sky
 *   PUT    /editor/experiences/{id}/passes      { passes: [{ type, … }] | null } → the experience's post-processing (every scene without its own)
 *   PUT    /editor/experiences/{id}/appearance  { appearance: { reveal?, found?, lost? } | null } → how the experience's entities appear: a look
 *   PUT    /editor/experiences/{id}/logic       { logic: { rules, canvas? } | null } → the experience's rules (content schema 5.0)
 *   PUT    /editor/experiences/{id}/variables   { variables: { name: { type, scope?, default? } } | null } → the rules' typed variables (5.0)
 *                                               { type, … } for the first find, every later find and the lost page
 *   DELETE /editor/experiences/{id}/entries/{id}      { confirm?, deleteFiles? } the entry with its target and entity, the same two steps
 *   GET    /editor/experiences/{id}/draft/latest.json · …/draft/{build}/game.config.json · …/draft/{build}/files.json
 *                                               the draft as a content version (the engine's loader reads it like the CDN)
 *   GET    /editor/experiences/{id}/publish/prepare  { receipt, sources, closure } – the frozen inputs of the next publish
 *                                               (#432, LibraryPublication): the receipt every publish names, the provider
 *                                               sources to compile, the Library documents the edition will carry with their
 *                                               referring paths; 409 invalid-library-closure names a missing reference's path
 *   POST   /editor/experiences/{id}/publish     { env, receipt, note?, replace?, plugins? } → writes the version to the content store (env =
 *                                               this instance's own environment, else 403 other-environment); `receipt` from
 *                                               …/publish/prepare (400 missing-publish-receipt, 409 stale-publish-inputs); `plugins` = the
 *                                               Code tab's sources as the editor transpiled them [{ id, code, api, registered? }]
 *                                               → 200 with the outcome when it is written within PUBLISH_STEP_SECONDS, else
 *                                               202 { job } – the publish runs on as a job (#345, PublishJob)
 *   GET    /editor/experiences/{id}/publish/{job}  the job: status, phase, done / total, result or error (a poll also
 *                                               writes the next part where nothing runs on after the answer)
 *   GET    /editor/experiences/{id}/publish     { job } the newest publish of the experience (null: none)
 *   GET    /editor/experiences/{id}/versions    the publish log
 *   GET    /editor/experiences/{id}/export[?build=]  everything an export needs (#322, Export): the draft's configuration or a
 *                                               published version's, the files it names (url, size, sha256 where known), the
 *                                               print layout, the Code tab's sources, the Library's credit lines
 *   GET    /editor/experiences/{id}/export/file[?build=]  the draft (or a published build) as one JSON file to download – an
 *                                               import body as it is (#348, Export::file); the draft's carries `library`, the
 *                                               frozen Library closure (#432) an import into another project recreates
 *   POST   /editor/experiences/{id}/versions/{build}/activate  make an older published build of this instance's environment
 *                                               live again (#348, Versions): versions.json, latest.json, a publish log row
 *   GET    /editor/recent?limit=                the newest changes across the instance's experiences with their scene (#348:
 *                                               the experiences page's Last worked on)
 *   GET    /editor/experiences/{id}/changes?limit=    the change log, newest first
 *   POST   /editor/experiences/{id}/changes/{cid}/revert { apply? } → one change taken back with the later changes of the same thing:
 *                                               the plan, written with apply as new changes (#312, Reverts)
 *   POST   /editor/experiences/{id}/changes/revert    { ids, apply? } → these changes taken back (the editor's undo and redo)
 *   POST   /editor/experiences/{id}/changes/revert-to { after, apply? } → every change after `after` taken back, newest first
 *   GET    /editor/experiences/{id}/deliveries?limit=  the applied deliveries, newest first (#322)
 *   POST   /editor/experiences/{id}/deliveries  { name, source?, scenes?, entries, apply?, overwrite? } → a publisher's delivery
 *                                               compared with the draft (new / changed / same / conflict), written with apply (#322)
 *   GET    /editor/experiences/{id}/assets[?kind=]    the uploaded files (docs/server.md "Assets"), with their number of uses
 *   GET    /editor/experiences/{id}/assets/{aid}/instrument[?version=N]    the named instrument and pinned version
 *   POST   /editor/experiences/{id}/assets      the file as the body, X-File-Name → 201 { asset } (200 when these bytes exist)
 *   PUT    /editor/experiences/{id}/assets/credits    { items: [{ url, credits }] } → the files' picture credits (#277)
 *   POST   /editor/experiences/{id}/assets/names      { apply? } → the files' names by their use (#298): the plan, then applied
 *   PUT    /editor/experiences/{id}/assets/{aid}/file the new file as the body → a new version, every use relinked
 *   PUT    /editor/experiences/{id}/assets/{aid}      { name } → the file's name by hand (#330; an imported file's too – the URL stays)
 *   GET    /editor/experiences/{id}/assets/{aid}/usages · DELETE /editor/experiences/{id}/assets/{aid}[?force=1]
 *   GET    /editor/experiences/{id}/plugins · GET | PUT { source } | DELETE[?force=1] /editor/experiences/{id}/plugins/{pid}
 *   POST   /editor/experiences/{id}/plugins[?id=]     a script file as the body, X-File-Name → 201 { plugin } (the Library, #186)
 *   PUT    /editor/experiences/{id}/plugins/{pid}/file a script file as the body → { plugin } · GET …/plugins/{pid}/usages
 *                                               the Code tab's plugin sources (docs/server.md "Plugin sources")
 *   GET    /content/{env}/{experience}/{path}   an experience's local content store (json files, plugins – #87) and the
 *                                               Library's files (/content/assets/{experience}/…; public)
 *
 * Signed-in requests from a browser send the session cookie `osct_session` and, with every write, its CSRF token in
 * `X-CSRF-Token`; other clients send `Authorization: Bearer <session token>` – or an AI connection's token `osct_…`
 * (ApiTokens). docs/server.md "Sessions, cookies and CSRF".
 */

foreach (['Version', 'Config', 'Paths', 'Db', 'Http', 'Mailer', 'Smtp', 'LoginMail', 'Auth', 'ApiTokens', 'Passwords', 'Users', 'Progress', 'Roles', 'Admin', 'Editor', 'Migration4', 'Migration5', 'Migration6', 'Migration7', 'Migration7_1', 'Haptics', 'SoundAuthoring', 'Logic', 'Confirmation', 'Removal', 'Experiences', 'ExperienceTexts', 'Landing', 'ContentVersion', 'ContentStore', 'Assets', 'SampleOriginals', 'FlacStrict', 'SampleDelivery', 'SampleEncoder', 'SampleImports', 'Subtitles', 'VideoInfo', 'Images', 'Plugins', 'FactoryInstaller', 'FactoryPlugins', 'FactoryDocuments', 'Scenes', 'AssetNames', 'Reverts', 'SurfaceReferences', 'Arrivals', 'InstanceSettings', 'Export', 'ExportArchive', 'PublishJob', 'Deliveries', 'ReaderManifest', 'Versions', 'LibraryClosure', 'LibraryPublication', 'LibraryRelease', 'LibraryTransfer'] as $class) {
    require __DIR__ . "/src/$class.php";
}

// Errors go to our own log file (var/log/error.log unless LOG_PATH says otherwise; never served – read it on the server).
// Resolved first: the moves out of the old api/db/ folder (Paths) are logged there
$logPath = Paths::log();
if ($logPath !== '') {
    ini_set('log_errors', '1');
    ini_set('error_log', $logPath);
}
Paths::prepare();

// The path below the API folder: /api/auth/request → /auth/request. The folder's place under the document root is
// the base (/api); SCRIPT_NAME is the fallback – `php -S` with a router script reports the request path there for
// file-like URIs (…/latest.json), which would strip the wrong prefix.
$path = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$root = rtrim(str_replace('\\', '/', (string) realpath((string) ($_SERVER['DOCUMENT_ROOT'] ?? ''))), '/');
$here = str_replace('\\', '/', __DIR__);
$base = $root !== '' && str_starts_with($here, $root . '/')
    ? substr($here, strlen($root))
    : rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '')), '/');
if ($base !== '' && str_starts_with($path, $base . '/')) $path = substr($path, strlen($base));
$path = '/' . trim($path, '/');
$GLOBALS['osctApiBase'] = $base !== '' ? $base : '/api';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
// Uuids in paths: users, AI connections' tokens, assets
$uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// Ids in the editor's paths (experiences, scenes, entries, entities, targets, plugins)
$id = Editor::ID;

/** POST /admin/migrate needs the SECRET in X-Admin-Secret, else 403 (the other admin endpoints: Admin::actor()) */
function adminOnly(): void
{
    $secret = Config::get('SECRET');
    $given = (string) ($_SERVER['HTTP_X_ADMIN_SECRET'] ?? '');
    if (strlen($secret) < 32 || !hash_equals($secret, $given)) throw new ApiError(403, 'forbidden', 'Not allowed.');
}

/** POST /admin/migrate – called by the deploy workflow with the SECRET in X-Admin-Secret */
function migrate(): never
{
    adminOnly();
    Http::json(200, ['statements' => Db::migrate()]);
}

try {
    Http::cors();
    $route = "$method $path";
    match (true) {
        $route === 'GET /health' => Http::json(200, ['status' => 'ok', 'version' => Version::APP, 'env' => Config::env(), 'db' => Db::value('SELECT 1') == 1 ? 'ok' : 'error']),
        $route === 'POST /admin/migrate' => migrate(),
        $route === 'POST /admin/editors' => Admin::makeEditor(Http::body()),
        $route === 'GET /admin/arrivals' => Arrivals::admin(),
        $route === 'GET /instance' => InstanceSettings::instance(),
        $route === 'PUT /admin/default-experience' => InstanceSettings::putDefaultExperience(),
        $route === 'POST /arrivals' => Arrivals::record(Http::body()),
        $route === 'GET /admin/roles' => Admin::roles(),
        $route === 'GET /admin/users' => Admin::users(),
        $route === 'GET /admin/users.csv' => Admin::usersCsv(),
        (bool) preg_match("#^(PUT|DELETE) /admin/users/($uuid)/roles/([a-z]{1,32})$#", $route, $match) => Admin::setRole($match[2], $match[3], $match[1] === 'PUT'),
        $route === 'POST /auth/request' => Auth::request(Http::body()),
        $route === 'POST /auth/verify' => Auth::verify(Http::body()),
        $route === 'POST /auth/password' => Passwords::signIn(Http::body()),
        $route === 'POST /auth/logout' => Auth::logout(),
        $route === 'POST /auth/cookie' => Auth::exchange(),
        $route === 'GET /user' => Users::get(),
        $route === 'PATCH /user' => Users::update(Http::body()),
        $route === 'DELETE /user' => Users::delete(),
        $route === 'PUT /user/password' => Passwords::set(Http::body()),
        $route === 'GET /user/tokens' => ApiTokens::list(),
        $route === 'POST /user/tokens' => ApiTokens::create(Http::body()),
        (bool) preg_match("#^POST /user/tokens/($uuid)/renew$#", $route, $match) => ApiTokens::renew($match[1]),
        (bool) preg_match("#^DELETE /user/tokens/($uuid)$#", $route, $match) => ApiTokens::revoke($match[1]),
        (bool) preg_match('#^(GET|PUT) /progress/([A-Za-z0-9_-]{1,64})$#', $route, $match) =>
            $match[1] === 'GET' ? Progress::get($match[2]) : Progress::put($match[2], Http::body()),
        $route === 'GET /editor/experiences' => Experiences::list(),
        $route === 'POST /editor/experiences' => Experiences::create(),
        (bool) preg_match("#^GET /experiences/($id)/manifest\.webmanifest$#", $route, $match) => ReaderManifest::get($match[1]),
        $route === 'GET /editor/environments' => Experiences::environments(),
        $route === 'POST /editor/import/preview' => Experiences::preview(),
        (bool) preg_match("#^POST /editor/experiences/($id)/import$#", $route, $match) => Experiences::import($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)$#", $route, $match) => Experiences::tree($match[1]),
        (bool) preg_match("#^DELETE /editor/experiences/($id)$#", $route, $match) => Experiences::delete($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/entities$#", $route, $match) => Experiences::entities($match[1]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/entities/($id)$#", $route, $match) => Experiences::putEntity($match[1], $match[2]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/targets/($id)$#", $route, $match) => Experiences::putTarget($match[1], $match[2]),
        (bool) preg_match("#^POST /editor/experiences/($id)/entries$#", $route, $match) => Experiences::addEntry($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/entries$#", $route, $match) => ExperienceTexts::entries($match[1]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/entries/($id)$#", $route, $match) => ExperienceTexts::putEntry($match[1], $match[2]),
        (bool) preg_match("#^PUT /editor/experiences/($id)$#", $route, $match) => ExperienceTexts::putExperience($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/scenes$#", $route, $match) => Scenes::list($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/scenes$#", $route, $match) => Scenes::add($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/scenes/move$#", $route, $match) => Scenes::move($match[1]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/scenes/($id)/surfaces/($id)/reference$#", $route, $match) => SurfaceReferences::put($match[1], $match[2], $match[3]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/scenes/($id)$#", $route, $match) => Scenes::put($match[1], $match[2]),
        (bool) preg_match("#^DELETE /editor/experiences/($id)/scenes/($id)$#", $route, $match) => Experiences::deleteScene($match[1], $match[2]),
        (bool) preg_match("#^POST /editor/experiences/($id)/groups$#", $route, $match) => Scenes::addGroup($match[1]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/groups/($id)$#", $route, $match) => Scenes::putGroup($match[1], $match[2]),
        (bool) preg_match("#^DELETE /editor/experiences/($id)/groups/($id)$#", $route, $match) => Scenes::deleteGroup($match[1], $match[2]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/environment$#", $route, $match) => Experiences::putEnvironment($match[1]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/passes$#", $route, $match) => Experiences::putPasses($match[1]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/appearance$#", $route, $match) => Experiences::putAppearance($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/logic/sound$#", $route, $match) => Experiences::getSound($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/scenes/($id)/logic/sound$#", $route, $match) => Experiences::getSound($match[1], $match[2]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/logic$#", $route, $match) => Experiences::putLogic($match[1]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/variables$#", $route, $match) => Experiences::putVariables($match[1]),
        (bool) preg_match("#^DELETE /editor/experiences/($id)/entries/($id)$#", $route, $match) => Experiences::deleteEntry($match[1], $match[2]),
        (bool) preg_match("#^GET /editor/experiences/($id)/draft/latest\\.json$#", $route, $match) => ContentVersion::draftManifest($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/draft/[0-9a-f]{12}/(game\\.config|files)\\.json$#", $route, $match) => ContentVersion::draftFile($match[1], $match[2]),
        (bool) preg_match("#^POST /editor/experiences/($id)/publish$#", $route, $match) => Experiences::publish($match[1], Editor::body()),
        (bool) preg_match("#^GET /editor/experiences/($id)/publish$#", $route, $match) => PublishJob::latest($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/publish/prepare$#", $route, $match) => LibraryPublication::prepare($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/publish/($uuid)$#", $route, $match) => PublishJob::poll($match[1], $match[2]),
        (bool) preg_match("#^GET /editor/experiences/($id)/versions$#", $route, $match) => Experiences::versions($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/export$#", $route, $match) => Export::read($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/export/file$#", $route, $match) => Export::file($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/versions/([0-9a-f]{12})/activate$#", $route, $match) => Versions::activate($match[1], $match[2]),
        $route === 'GET /editor/recent' => Versions::recent(),
        (bool) preg_match("#^GET /editor/experiences/($id)/changes$#", $route, $match) => Experiences::changes($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/changes/revert$#", $route, $match) => Reverts::many($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/changes/revert-to$#", $route, $match) => Reverts::to($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/changes/($uuid)/revert$#", $route, $match) => Reverts::one($match[1], $match[2]),
        // Deliveries (#322)
        (bool) preg_match("#^GET /editor/experiences/($id)/deliveries$#", $route, $match) => Deliveries::list($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/deliveries$#", $route, $match) => Deliveries::post($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/assets$#", $route, $match) => Assets::list($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/assets/($uuid)/instrument$#", $route, $match) => Assets::instrument($match[1], $match[2]),
        (bool) preg_match("#^GET /editor/experiences/($id)/assets/($uuid)/preset$#", $route, $match) => Assets::preset($match[1], $match[2]),
        (bool) preg_match("#^GET /editor/experiences/($id)/assets/presets$#", $route, $match) => Assets::presets($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/assets$#", $route, $match) => Assets::upload($match[1]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/assets/credits$#", $route, $match) => Assets::setCredits($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/assets/names$#", $route, $match) => AssetNames::plan($match[1]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/assets/($uuid)/file$#", $route, $match) => Assets::replace($match[1], $match[2]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/assets/($uuid|import-[0-9a-f]{16})$#", $route, $match) => AssetNames::rename($match[1], $match[2]),
        (bool) preg_match("#^(GET|POST) /editor/experiences/($id)/sample-encoder$#", $route, $match) => SampleEncoder::handle($match[2], $match[1] === 'POST'),
        (bool) preg_match("#^POST /editor/experiences/($id)/sample-imports$#", $route, $match) => SampleImports::begin($match[1]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/sample-imports/($uuid)/(original|64|128|192)$#", $route, $match) => SampleImports::part($match[1], $match[2], $match[3]),
        (bool) preg_match("#^POST /editor/experiences/($id)/sample-imports/($uuid)/finish$#", $route, $match) => SampleImports::finish($match[1], $match[2]),
        (bool) preg_match("#^DELETE /editor/experiences/($id)/sample-imports/($uuid)$#", $route, $match) => SampleImports::cancel($match[1], $match[2]),
        (bool) preg_match("#^GET /editor/experiences/($id)/assets/($uuid)/versions/([1-9][0-9]*)/original$#", $route, $match) => SampleOriginals::download($match[1], $match[2], (int) $match[3]),
        (bool) preg_match("#^GET /editor/experiences/($id)/assets/($uuid)/usages$#", $route, $match) => Assets::usages($match[1], $match[2]),
        (bool) preg_match("#^DELETE /editor/experiences/($id)/assets/($uuid)$#", $route, $match) => Assets::delete($match[1], $match[2]),
        (bool) preg_match("#^GET /editor/experiences/($id)/plugins$#", $route, $match) => Plugins::list($match[1]),
        (bool) preg_match("#^GET /editor/experiences/($id)/factory/(osct)/documents$#", $route, $match) => FactoryDocuments::list($match[1], $match[2]),
        (bool) preg_match("#^GET /editor/experiences/($id)/factory/(osct)/documents/($id)$#", $route, $match) => FactoryDocuments::get($match[1], $match[2], $match[3]),
        (bool) preg_match("#^POST /editor/experiences/($id)/factory/(osct)/documents/($id)/clone$#", $route, $match) => FactoryDocuments::cloneInstrument($match[1], $match[2], $match[3]),
        (bool) preg_match("#^GET /editor/experiences/($id)/factory/osct/install$#", $route, $match) => FactoryInstaller::status($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/factory/osct/install$#", $route, $match) => FactoryInstaller::route($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/plugins$#", $route, $match) => Plugins::upload($match[1]),
        (bool) preg_match("#^POST /editor/experiences/($id)/plugins/($id)/clone$#", $route, $match) => FactoryPlugins::makeClone($match[1], $match[2]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/plugins/($id)/file$#", $route, $match) => Plugins::replaceFile($match[1], $match[2]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/plugins/($id)/registration$#", $route, $match) => Plugins::recordSound($match[1], $match[2]),
        (bool) preg_match("#^GET /editor/experiences/($id)/plugins/($id)/usages$#", $route, $match) => Plugins::usages($match[1], $match[2]),
        (bool) preg_match("#^GET /editor/experiences/($id)/plugins/($id)$#", $route, $match) => Plugins::get($match[1], $match[2]),
        (bool) preg_match("#^PUT /editor/experiences/($id)/plugins/($id)$#", $route, $match) => Plugins::put($match[1], $match[2]),
        (bool) preg_match("#^DELETE /editor/experiences/($id)/plugins/($id)$#", $route, $match) => Plugins::delete($match[1], $match[2]),
        // The local content store, public like the CDN: an environment name (ContentStore::ENV), then the experience
        (bool) preg_match('#^GET /content/(' . ContentStore::ENV . ')/(.+)$#', $route, $match) => ContentStore::serve($match[1], $match[2]),
        default => throw new ApiError(404, 'not-found', 'Unknown endpoint.'),
    };
} catch (ApiError $error) {
    Http::error($error);
} catch (Throwable $error) {
    error_log('[osct] ' . $error::class . ': ' . $error->getMessage() . ' in ' . $error->getFile() . ':' . $error->getLine());
    Http::error(new ApiError(500, 'server-error', 'Something went wrong on the server.'));
}
