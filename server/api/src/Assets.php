<?php
declare(strict_types=1);

/**
 * The editor's assets (docs/server.md "Assets"): the files an experience's nodes and targets use beyond the content build's
 * own – uploaded by an editor, kept in the content store under `assets/<experience>/<asset>/v<n>.<ext>` (the local folder
 * served at GET /content/assets/…, or the CDN's zone), registered in `assets` with one row per upload in
 * `asset_versions`. After Scutoons' asset layer (scutoons/agents/ASSETS.md), sized for OSCT:
 *
 * - a node's `src` and a target's `imageSrc` hold the asset's **absolute URL** (the publish leaves absolute URLs as
 *   they are; the engine loads them like the CDN's), so content, draft and every publish point at the same file;
 * - **replace** uploads a new version at a new path (`v2.ext` – a CDN never has to be purged) and relinks every use
 *   in the experience's rows to it, recording the changes;
 * - **delete** is refused while the asset is used (409 `asset-in-use`, the usages listed) unless `?force=1`;
 * - the same bytes uploaded twice are one asset (sha256);
 * - an image's width and height and a video's width, height and duration are read from the file on upload and replace
 *   (`VideoInfo` for the video containers) – null when the file does not tell;
 * - a picture (jpg, png, webp) is stored under the image rule (#298, `Images`): WebP, at most IMAGE_MAX_SIDE[fit] px;
 * - renditions (1x / 2x / 3x, 480p / 720p / 1080p) and transcoding stay with the content build – open (PLAN 2b);
 * - a **shader** (`.glsl`, `.frag`, `.vert`, `.wgsl`, #186) is an asset of the kind `shader`: text a plugin loads by its
 *   URL (`api.loadText`). Its uses are the plugin sources that name the URL; a replace relinks them as it relinks rows.
 *   A source file is checked as text (`checkText`: a text content type, UTF-8, no binary bytes) and at most
 *   `TEXT_MAX_BYTES`. Scripts (`.ts`, `.js`) are no assets: they are plugin sources (`Plugins::upload`).
 */
final class Assets
{
    /** Kinds of the content contract (`ASSET_TYPES`), `shader` and `subtitles` (a video's WebVTT file, paired by its name – `Subtitles`) by file extension; `kind` = the node's `assetType` (shared/api/rules.ts `ASSET_KIND_EXTENSIONS`) */
    public const KINDS = [
        'glb' => 'glb', 'gltf' => 'gltf',
        'mp4' => 'video', 'webm' => 'video', 'mov' => 'video',
        'jpg' => 'image', 'jpeg' => 'image', 'png' => 'image', 'webp' => 'image',
        'mp3' => 'audio', 'm4a' => 'audio', 'ogg' => 'audio', 'wav' => 'audio',
        'glsl' => 'shader', 'frag' => 'shader', 'vert' => 'shader', 'wgsl' => 'shader',
        'vtt' => 'subtitles',
        // The editor stage's own sky and light (#371) – never content
        'hdr' => 'hdri',
        'instrument' => 'instrument',
        'preset' => 'preset',
    ];
    public const MIMES = [
        'glb' => 'model/gltf-binary', 'gltf' => 'model/gltf+json',
        'mp4' => 'video/mp4', 'webm' => 'video/webm', 'mov' => 'video/quicktime',
        'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp',
        'mp3' => 'audio/mpeg', 'm4a' => 'audio/mp4', 'ogg' => 'audio/ogg', 'wav' => 'audio/wav',
        'glsl' => 'text/x-glsl; charset=utf-8', 'frag' => 'text/x-glsl; charset=utf-8', 'vert' => 'text/x-glsl; charset=utf-8', 'wgsl' => 'text/wgsl; charset=utf-8',
        'vtt' => 'text/vtt; charset=utf-8',
        'hdr' => 'image/vnd.radiance',
        'instrument' => 'application/json',
        'preset' => 'application/json',
    ];
    /** The kinds whose files are text – source code, a video's subtitles (`Subtitles`): checked as text, at most TEXT_MAX_BYTES */
    public const TEXT_KINDS = ['shader', 'subtitles', 'instrument', 'preset'];
    /** A source file (a shader, a script) larger than this is refused – a plugin source's limit */
    public const TEXT_MAX_BYTES = Plugins::MAX_SOURCE_BYTES;
    /** The content types a text file may be sent as besides text/* (a browser sends octet-stream for a type it does not know) */
    private const TEXT_TYPES = ['', 'application/octet-stream', 'application/javascript', 'application/x-javascript', 'application/ecmascript',
        'application/typescript', 'application/x-typescript', 'application/x-glsl'];
    /** The store's pseudo environment the assets live in */
    public const STORE_ENV = 'assets';

    /** GET /editor/experiences/{id}/assets[?kind=] → { assets: [...] } with the number of uses each */
    public static function list(string $experienceId): never
    {
        Editor::user();
        Experiences::exists($experienceId);
        $kind = $_GET['kind'] ?? null;
        $rows = Db::run('SELECT * FROM assets WHERE experience_id = :experience AND status = :status' . (is_string($kind) && $kind !== '' ? ' AND kind = :kind' : '') . ' ORDER BY updated_at DESC',
            ['experience' => $experienceId, 'status' => 'active'] + (is_string($kind) && $kind !== '' ? ['kind' => $kind] : []))->fetchAll();
        // Every use of every file, read once (#298, `AssetNames::usesOf` – the one source the delete check and the names share)
        $uses = AssetNames::usesOf($experienceId);
        $assets = array_map(fn(array $row) => self::summary($row, count($uses[(string) $row['url']] ?? [])), $rows);
        $sidecars = [];
        $assets = array_merge($assets, self::imported($experienceId, is_string($kind) && $kind !== '' ? $kind : null, $uses, $sidecars));
        $credits = self::creditsOf($experienceId);
        // Where each file is used first – the Library groups by it (#298): its scene (null: experience-wide), order, more uses
        foreach ($assets as $i => $asset) {
            $assets[$i]['credits'] = $credits[$asset['url']] ?? null;
            $assets[$i]['place'] = AssetNames::place($uses[$asset['url']] ?? []);
        }
        $documents = !is_string($kind) || $kind === '' || in_array($kind, ['instrument', 'preset'], true)
            ? FactoryDocuments::summaries($experienceId) : [];
        if (is_string($kind) && $kind !== '') $documents = array_values(array_filter($documents, fn($document) => $document['kind'] === $kind));
        Http::json(200, ['assets' => $assets, 'modelSidecars' => $sidecars, ...($documents ? ['factoryDocuments' => $documents] : [])]);
    }

    /** Library documents use the asset's ID and version as their pinned identity. */
    public static function instrument(string $experienceId, string $assetId): never
    {
        Editor::user();
        [$version, $bytes, $sha256] = self::documentBytes($experienceId, $assetId, 'instrument', $_GET['version'] ?? null);
        Http::json(200, ['id' => $assetId, 'version' => $version, 'sha256' => $sha256, 'definition' => self::instrumentDocument($bytes)]);
    }

    public static function preset(string $experienceId, string $assetId): never
    {
        Editor::user();
        Http::json(200, self::readPreset($experienceId, $assetId, $_GET['version'] ?? null));
    }

    /** Internal pinned read, including provenance for closure preflight. The caller owns auth and its read transaction. */
    public static function readPreset(string $experienceId, string $assetId, mixed $version): array
    {
        [$revision, $bytes, $sha256] = self::documentBytes($experienceId, $assetId, 'preset', $version);
        return ['ref' => ['kind' => 'project', 'id' => $assetId], 'version' => $revision, 'sha256' => $sha256, 'definition' => self::presetDocument($bytes)];
    }

    public static function presets(string $experienceId): never
    {
        Editor::user();
        Experiences::exists($experienceId);
        Http::json(200, ['documents' => self::projectPresets($experienceId)]);
    }

    /** Verified current project documents, used by authoring and Library closure. */
    public static function projectPresets(string $experienceId): array
    {
        $rows = Db::run("SELECT id, version, path, sha256 FROM assets WHERE experience_id = :experience AND kind = 'preset' AND status = 'active' ORDER BY name, id",
            ['experience' => $experienceId])->fetchAll();
        $store = ContentStore::assets();
        $documents = [];
        foreach ($rows as $row) {
            $bytes = $store->get((string) $row['path']);
            if ($bytes === null || !hash_equals((string) $row['sha256'], hash('sha256', $bytes))) {
                throw new ApiError(409, 'preset-digest-conflict', "Preset {$row['id']} version {$row['version']} is missing or differs from its stored digest.");
            }
            $documents[] = (object) ['ref' => (object) ['kind' => 'project', 'id' => $row['id']], 'version' => (int) $row['version'],
                'sha256' => $row['sha256'], 'definition' => self::presetDocument($bytes)];
        }
        return $documents;
    }

    public static function libraryDocument(string $experienceId, string $assetId, string $kind, int $revision): array
    {
        [$version, $bytes, $sha256] = self::documentBytes($experienceId, $assetId, $kind, (string) $revision);
        return ['kind' => $kind, 'version' => $version, 'sha256' => $sha256, 'bytes' => $bytes, 'definition' =>
            $kind === 'instrument' ? self::instrumentDocument($bytes) : self::presetDocument($bytes)];
    }

    /** #432 transfer: a document's bytes are a valid instrument or preset (the upload's own check), else 400 invalid-library */
    public static function checkDocument(string $kind, string $bytes, string $path): void
    {
        try {
            $kind === 'instrument' ? self::instrumentDocument($bytes) : self::presetDocument($bytes);
        } catch (ApiError $error) {
            throw new ApiError(400, 'invalid-library', "$path: " . $error->getMessage());
        }
    }

    /**
     * #432 transfer: one transferred Library document as a new asset with its revisions 1…n, inside the caller's
     * transaction. Every file written is added to `$written` (the caller removes them when the transaction fails).
     * @param array{id: string, kind: string, name: string, texts: list<string>} $asset
     * @param array<string, mixed> $user
     */
    public static function importDocument(string $experienceId, array $asset, array $user, array &$written): void
    {
        $extension = $asset['kind'];
        $store = ContentStore::assets();
        $now = Editor::nowMs();
        $versions = [];
        foreach ($asset['texts'] as $i => $data) {
            $path = self::path($experienceId, $asset['id'], $i + 1, $extension);
            $versions[] = ['version' => $i + 1, 'path' => $path, 'url' => self::url($store, $path), 'size' => strlen($data), 'sha' => hash('sha256', $data), 'data' => $data];
        }
        $last = $versions[count($versions) - 1];
        Db::run('INSERT INTO assets (id, experience_id, name, kind, mime, size, sha256, width, height, duration_ms, version, path, url, status, created_by, created_at, updated_at)
                 VALUES (:id, :experience, :name, :kind, :mime, :size, :sha, NULL, NULL, NULL, :version, :path, :url, :status, :by, :created, :updated)',
            ['id' => $asset['id'], 'experience' => $experienceId, 'name' => "{$asset['name']}.$extension", 'kind' => self::KINDS[$extension],
             'mime' => self::MIMES[$extension], 'size' => $last['size'], 'sha' => $last['sha'], 'version' => $last['version'], 'path' => $last['path'],
             'url' => $last['url'], 'status' => 'active', 'by' => $user['id'], 'created' => $now, 'updated' => $now]);
        foreach ($versions as $v) {
            if ($extension === 'preset') self::checkPresetTarget($experienceId, $v['data']);
            $store->put($v['path'], $v['data'], self::MIMES[$extension]);
            $written[] = $v['path'];
            Db::run('INSERT INTO asset_versions (id, asset_id, version, path, url, size, sha256, mime, created_by, created_at) VALUES (:id, :asset, :version, :path, :url, :size, :sha, :mime, :by, :at)',
                ['id' => Db::uuid(), 'asset' => $asset['id'], 'version' => $v['version'], 'path' => $v['path'], 'url' => $v['url'], 'size' => $v['size'], 'sha' => $v['sha'],
                 'mime' => self::MIMES[$extension], 'by' => $user['id'], 'at' => $now]);
        }
    }

    /** #432 transfer: takes back the files of a failed import */
    public static function removeFiles(array $paths): void
    {
        $store = ContentStore::assets();
        foreach ($paths as $path) self::deleteFile($store, $path);
    }

    private static function documentBytes(string $experienceId, string $assetId, string $kind, mixed $version): array
    {
        $asset = self::row($experienceId, $assetId);
        if ($asset['kind'] !== $kind) throw new ApiError(404, "$kind-not-found", "This asset is not a $kind.");
        $version = is_int($version) ? (string) $version : ($version ?? (string) $asset['version']);
        if (!is_string($version) || !preg_match('/^[1-9][0-9]{0,9}$/D', $version)) {
            throw new ApiError(400, 'invalid-version', "Send a positive $kind version.");
        }
        $stored = Db::one('SELECT path, sha256 FROM asset_versions WHERE asset_id = :id AND version = :version', ['id' => $assetId, 'version' => (int) $version]);
        $bytes = $stored ? ContentStore::assets()->get((string) $stored['path']) : null;
        if ($bytes === null) throw new ApiError(404, "$kind-version-not-found", "No $kind version $version.");
        $sha256 = hash('sha256', $bytes);
        if (!hash_equals((string) $stored['sha256'], $sha256)) throw new ApiError(409, "$kind-digest-conflict", "$kind version $version differs from its stored digest.");
        return [(int) $version, $bytes, $sha256];
    }

    private static function presetDocument(string $bytes): stdClass
    {
        $document = json_decode($bytes);
        Logic::checkPresetDocument($document, 'preset', 'invalid-preset');
        return $document;
    }

    private static function checkPresetTarget(string $experienceId, string $bytes): void
    {
        $document = self::presetDocument($bytes);
        $ref = $document->instrument;
        if ($ref->kind === 'project') {
            [, $data] = self::documentBytes($experienceId, $ref->id, 'instrument', $_GET['instrumentVersion'] ?? null);
            $definition = self::instrumentDocument($data);
        } else {
            $version = $_GET['instrumentVersion'] ?? null;
            $definition = is_string($version) && preg_match('/^[1-9][0-9]{0,9}$/D', $version)
                ? FactoryDocuments::instrumentDefinition($experienceId, $ref->bundle, $ref->item, (int) $version)
                : null;
            if ($definition === null) throw new ApiError(400, 'invalid-preset', 'The factory instrument is not installed.');
        }
        foreach ($document->values as $key => $value) {
            $spec = $definition->controls->$key->spec ?? null;
            if (!$spec || $value < $spec->min || $value > $spec->max || (($spec->integer ?? false) && floor($value) !== (float) $value)) {
                throw new ApiError(400, 'invalid-preset', "preset.values.$key: no compatible instrument control.");
            }
        }
    }

    /**
     * The image rule (#298, shared/api/images.ts – pinned by mcp/test/php-rules.test.ts): the longest side per use in px
     * (`?fit=<use>` on an upload; `default` without one), WebP quality, the most pixels decoded. `Images` applies it.
     */
    public const IMAGE_MAX_SIDE = ['reference' => 2048, 'entryImage' => 2048, 'target' => 1200, 'texture' => 4096, 'default' => 2048];
    public const IMAGE_WEBP_QUALITY = 82;
    public const IMAGE_MAX_PIXELS = 50_000_000;

    /** The longest credits line (#277) */
    public const CREDITS_MAX = 1000;
    /** The most files one credits request sets */
    public const CREDITS_BATCH_MAX = 500;

    /**
     * PUT /editor/experiences/{id}/assets/credits { items: [{ url, credits }] } → { saved, credits: { <url>: line|null } } (#277):
     * the picture credits of the experience's files – one free text line per file, as the book prints them
     * ("Book Golem by TER-JAN / DeviantArt"). Kept per file URL, so the imported files (no asset row, read-only) carry them
     * as the uploaded ones do; a replace keeps the line on the old URL (a new version may be another picture). `credits`
     * empty or null removes the line. Every url must be a file the Library lists (400 `invalid-credits` otherwise,
     * nothing saved). Credits are no content: no change in the experience's log, no publish needed.
     */
    public static function setCredits(string $experienceId): never
    {
        $user = Editor::user();
        Experiences::exists($experienceId);
        $items = Editor::body()->items ?? null;
        if (!is_array($items) || $items === [] || count($items) > self::CREDITS_BATCH_MAX) {
            throw new ApiError(400, 'invalid-credits', 'items must be a list of 1–' . self::CREDITS_BATCH_MAX . ' { url, credits }.');
        }
        $known = array_flip(self::fileUrls($experienceId));
        $lines = [];
        foreach ($items as $i => $item) {
            $url = is_object($item) ? ($item->url ?? null) : null;
            $credits = is_object($item) ? ($item->credits ?? null) : null;
            if (!is_string($url) || !isset($known[$url])) throw new ApiError(400, 'invalid-credits', "items[$i].url is no file of the experience's Library.");
            if ($credits !== null && !is_string($credits)) throw new ApiError(400, 'invalid-credits', "items[$i].credits must be text or null.");
            $credits = $credits === null ? '' : trim((string) preg_replace('/\s+/u', ' ', $credits));
            if (mb_strlen($credits) > self::CREDITS_MAX) throw new ApiError(400, 'invalid-credits', "items[$i].credits is longer than " . self::CREDITS_MAX . ' characters.');
            $lines[$url] = $credits === '' ? null : $credits;
        }
        $now = Editor::nowMs();
        Db::transaction(static function () use ($experienceId, $lines, $user, $now) {
            foreach ($lines as $url => $credits) {
                Db::run('DELETE FROM asset_credits WHERE experience_id = :experience AND url = :url', ['experience' => $experienceId, 'url' => (string) $url]);
                if ($credits !== null) {
                    Db::run('INSERT INTO asset_credits (experience_id, url, credits, updated_by, updated_at) VALUES (:experience, :url, :credits, :by, :at)',
                        ['experience' => $experienceId, 'url' => (string) $url, 'credits' => $credits, 'by' => $user['id'], 'at' => $now]);
                }
            }
        });
        Http::json(200, ['saved' => count($lines), 'credits' => $lines]);
    }

    /** @return array<string, string> the experience's credits lines by file URL */
    public static function creditsOf(string $experienceId): array
    {
        $result = [];
        foreach (Db::run('SELECT url, credits FROM asset_credits WHERE experience_id = :experience', ['experience' => $experienceId])->fetchAll() as $row) {
            $result[(string) $row['url']] = (string) $row['credits'];
        }
        return $result;
    }

    /** @return list<string> the URLs the Library lists: the uploaded files and the import's */
    private static function fileUrls(string $experienceId): array
    {
        return array_column(self::libraryFiles($experienceId), 'url');
    }

    /**
     * Every file the Library lists, uploaded first: { id, url, name, imported } – the name as listed (an imported file's
     * from `asset_names` when it has one, #298)
     * @return list<array{id: string, url: string, name: string, imported: bool}>
     */
    public static function libraryFiles(string $experienceId): array
    {
        $files = [];
        foreach (Db::run('SELECT id, url, name FROM assets WHERE experience_id = :experience AND status = :status ORDER BY created_at, id', ['experience' => $experienceId, 'status' => 'active'])->fetchAll() as $row) {
            $files[] = ['id' => (string) $row['id'], 'url' => (string) $row['url'], 'name' => (string) $row['name'], 'imported' => false];
        }
        foreach (self::imported($experienceId, null) as $file) {
            $files[] = ['id' => (string) $file['id'], 'url' => (string) $file['url'], 'name' => (string) $file['name'], 'imported' => true];
        }
        return $files;
    }

    /**
     * The images the Library lists (uploaded and imported), each URL with its name – what a page image may show (#251)
     * @return array<string, string>
     */
    public static function imageNames(string $experienceId): array
    {
        $names = [];
        foreach (Db::run('SELECT url, name FROM assets WHERE experience_id = :experience AND kind = :kind AND status = :status', ['experience' => $experienceId, 'kind' => 'image', 'status' => 'active'])->fetchAll() as $row) {
            $names[(string) $row['url']] = (string) $row['name'];
        }
        foreach (self::imported($experienceId, 'image') as $file) $names[(string) $file['url']] ??= (string) $file['name'];
        return $names;
    }

    /**
     * The files of the experience's import (its `files.json`, keys below the assets base like the content): images, videos,
     * models and sounds the stage uses although nobody uploaded them. Read-only – their ids are no uuids, so replace, usages and
     * delete answer 404; replacing one is the content build's business (`imported: true`, id `import-<hash of the url>`, version 1, no dimensions).
     * `usages` counts the file's uses in `$uses` (`AssetNames::usesOf`, by Library URL) – 0 without them.
     * @param ?array<string, list<array<string, mixed>>> $uses
     * @return array<int, array<string, mixed>>
     */
    private static function imported(string $experienceId, ?string $kind, ?array $uses = null, ?array &$sidecars = null): array
    {
        $experience = Db::one('SELECT files_json, assets_base, updated_at, created_at FROM experiences WHERE id = :id', ['id' => $experienceId]);
        $files = Editor::decode($experience['files_json'] ?? null);
        if (!$files instanceof stdClass) return [];
        $base = rtrim((string) $experience['assets_base'], '/');
        $at = Editor::iso((int) $experience['updated_at']);
        $result = [];
        // A name given by use (#298, `AssetNames`) replaces the file's own in the list – the URL stays the import's
        $names = AssetNames::importedNames($experienceId);
        // the list shows the URL below the assets base, the rows name the content path (`/assets/content/…`) – `usesOf` knows both (#121)
        $paths = array_keys(get_object_vars($files));
        $urls = $base !== '' ? array_keys(get_object_vars(ContentVersion::rewriteFiles($files, $base))) : $paths;
        foreach ($paths as $i => $path) {
            $path = (string) $path;
            $url = (string) $urls[$i];
            $file = $files->{$path};
            $extension = strtolower(pathinfo(parse_url($url, PHP_URL_PATH) ?: $url, PATHINFO_EXTENSION));
            if ($sidecars !== null && $kind === null && !isset(self::KINDS[$extension])) $sidecars[] = $url;
            if (!isset(self::KINDS[$extension]) || ($kind !== null && self::KINDS[$extension] !== $kind)) continue;
            $result[] = [
                'id' => 'import-' . substr(sha1($url), 0, 16), 'name' => $names[$url] ?? rawurldecode(basename(parse_url($url, PHP_URL_PATH) ?: $url)),
                'kind' => self::KINDS[$extension], 'mime' => self::MIMES[$extension], 'size' => (int) (is_object($file) ? ($file->size ?? 0) : 0),
                'width' => null, 'height' => null, 'durationMs' => null, 'version' => 1, 'url' => $url, 'usages' => count($uses[$url] ?? []), 'sha256' => null,
                'createdAt' => $at, 'updatedAt' => $at, 'imported' => true, 'named' => isset($names[$url]),
            ];
        }
        return $result;
    }

    /**
     * A picture of the experience's Library (an entry's image): the URL of an uploaded image, or a file of the import – its
     * content path (`/assets/content/…`) or its URL below the assets base, as the Library lists it
     */
    public static function isExperienceImage(string $experienceId, string $url): bool
    {
        $uploaded = Db::value('SELECT id FROM assets WHERE experience_id = :experience AND url = :url AND kind = :kind AND status = :status',
            ['experience' => $experienceId, 'url' => $url, 'kind' => 'image', 'status' => 'active']);
        if ($uploaded !== null) return true;
        foreach (self::imported($experienceId, 'image') as $file) {
            if ($file['url'] === $url) return true;
        }
        $experience = Db::one('SELECT files_json FROM experiences WHERE id = :id', ['id' => $experienceId]);
        $files = Editor::decode($experience['files_json'] ?? null);
        $extension = strtolower(pathinfo(parse_url($url, PHP_URL_PATH) ?: $url, PATHINFO_EXTENSION));
        return $files instanceof stdClass && property_exists($files, $url) && (self::KINDS[$extension] ?? null) === 'image';
    }

    public static function checkSampleDestination(string $experience, string $asset, int $version, bool $lock = false): array
    {
        $row = self::row($experience, $asset, $lock);
        if ($row['kind'] !== 'audio' || (int)$row['version'] !== $version) {
            throw new ApiError(409, 'sample-version-conflict', 'The destination sample has changed. Reload it before replacing.');
        }
        return $row;
    }

    /** Install only from a locked, complete attempt. Unique storage keys also isolate rollback cleanup. */
    public static function installSample(array $a, array $parts, ContentStore $store, ?array $receipt = null): array
    {
        $experience = $a['experience_id'];
        $id = $a['asset_id'];
        $version = (int)$a['expected_version'] + 1;
        $prior = $version > 1 ? self::checkSampleDestination($experience, $id, $version - 1, true) : null;
        $revision = $a['id'];
        $user = Editor::user();
        $now = Editor::nowMs();
        $levels = [];
        foreach ([64,128,192] as $level) {
            $data = $parts[$level];
            $path = "$experience/$id/$revision/$level.mp3";
            $store->put($path, $data, 'audio/mpeg');
            $levels[$level] = [$path,self::url($store, $path),strlen($data),hash('sha256', $data)];
        }
        [$path,$url,$size,$sha] = $levels[128];
        $name = self::useName($experience, pathinfo($a['filename'], PATHINFO_FILENAME) . '.mp3', 'mp3');
        $duration = (int)round(1000 * $a['source_frames'] / $a['source_rate']);
        if ($prior) {
            Db::run("UPDATE assets SET name=?,mime='audio/mpeg',size=?,sha256=?,duration_ms=?,version=?,path=?,url=?,updated_at=? WHERE id=?",
                [$name,$size,$sha,$duration,$version,$path,$url,$now,$id]);
        } else {
            Db::run("INSERT INTO assets (id,experience_id,name,kind,mime,size,sha256,duration_ms,version,path,url,status,created_by,created_at,updated_at)
                VALUES (?,?,?,'audio','audio/mpeg',?,?,?,?,?,?,'active',?,?,?)",
                [$id,$experience,$name,$size,$sha,$duration,$version,$path,$url,$user['id'],$now,$now]);
        }
        Db::run("INSERT INTO asset_versions (id,asset_id,version,path,url,size,sha256,mime,created_by,created_at) VALUES (?,?,?,?,?,?,?,'audio/mpeg',?,?)",
            [$revision,$id,$version,$path,$url,$size,$sha,$user['id'],$now]);
        foreach ($levels as $level => $file) {
            Db::run('INSERT INTO sample_renditions (revision_id,level,path,url,size,sha256) VALUES (?,?,?,?,?,?)', [$revision,$level,...$file]);
        }
        SampleOriginals::retain($revision,$a['filename'],$parts['original'],$receipt);
        $changed = $prior ? self::relink($experience,$prior['url'],$url,$user) : 0;
        return ['asset' => self::summary(self::row($experience,$id),count(self::usagesOf($experience,['url'=>$url,'id'=>$id]))),
            'relinked'=>$changed,'converted'=>false];
    }

    public static function sampleLevels(string $url): array
    {
        return array_map(static fn($r) => ['level'=>(int)$r['level'],'src'=>$r['url']],
            Db::run('SELECT r.level,r.url FROM sample_renditions r JOIN asset_versions v ON v.id=r.revision_id WHERE v.url=? ORDER BY r.level', [$url])->fetchAll());
    }

    /**
     * Stores bytes the server made itself (the 3.0 migration's combined reference images, #319) as a Library file of the
     * experience, as an upload stores them: the same bytes are the asset they already are. Inside the caller's transaction for
     * the rows; the file is written first. Returns the asset's URL.
     * @param array<string, mixed> $user
     */
    public static function storeMade(string $experienceId, string $name, string $extension, string $data, array $user): string
    {
        $sha = hash('sha256', $data);
        $same = Db::one('SELECT url FROM assets WHERE experience_id = :experience AND sha256 = :sha AND status = :status', ['experience' => $experienceId, 'sha' => $sha, 'status' => 'active']);
        if ($same) return (string) $same['url'];
        $id = Db::uuid();
        $path = self::path($experienceId, $id, 1, $extension);
        $store = ContentStore::assets();
        $url = self::url($store, $path);
        [$width, $height] = self::dimensions($data, $extension);
        $now = Editor::nowMs();
        $row = [
            'id' => $id, 'experience_id' => $experienceId, 'name' => $name, 'kind' => self::KINDS[$extension], 'mime' => self::MIMES[$extension],
            'size' => strlen($data), 'sha256' => $sha, 'width' => $width, 'height' => $height, 'duration_ms' => null, 'version' => 1,
            'path' => $path, 'url' => $url, 'status' => 'active', 'created_by' => $user['id'], 'created_at' => $now, 'updated_at' => $now,
        ];
        $store->put($path, $data, self::MIMES[$extension]);
        Db::run('INSERT INTO assets (id, experience_id, name, kind, mime, size, sha256, width, height, duration_ms, version, path, url, status, created_by, created_at, updated_at)
                 VALUES (:id, :experience_id, :name, :kind, :mime, :size, :sha256, :width, :height, :duration_ms, :version, :path, :url, :status, :created_by, :created_at, :updated_at)', $row);
        Db::run('INSERT INTO asset_versions (id, asset_id, version, path, url, size, sha256, mime, created_by, created_at) VALUES (:id, :asset, 1, :path, :url, :size, :sha, :mime, :by, :at)',
            ['id' => Db::uuid(), 'asset' => $id, 'path' => $path, 'url' => $url, 'size' => $row['size'], 'sha' => $sha, 'mime' => $row['mime'], 'by' => $user['id'], 'at' => $now]);
        return $url;
    }

    /**
     * POST /editor/experiences/{id}/assets[?fit=<use>] – the file as the raw body, `X-File-Name: <name.ext>` → 201 { asset, converted },
     * or 200 with the asset that already holds these bytes, named as this upload names it. A picture (jpg, png, webp) is
     * stored under the image rule (#298, `Images`): WebP, its longest side at most `IMAGE_MAX_SIDE[fit]` (`target` 1200,
     * else 2048), named `<name>.webp`; `converted` says whether that happened (false: no GD on this instance, a file GD
     * cannot read, an animated picture, a WebP within the size – stored as it came). Duplicates are found by the bytes
     * stored (the result), so the same picture uploaded twice for the same use is one asset. 400 `invalid-file` (no name,
     * unsupported type, empty, a shader that is no text), 400 `invalid-fit`, 413 `body-too-large` (ASSET_MAX_BYTES, a
     * shader TEXT_MAX_BYTES), 413 `image-too-large` (above IMAGE_MAX_PIXELS). A known use names the file (#298 phase 3,
     * `AssetNames`): `&entry=<id>` with `fit=target` / `entryImage` → `<id>_target.webp` / `<id>_image.webp`,
     * `&scene=<id>&surface=<id>` with `fit=reference` → `<scene>_<surface>.webp` (a reference image, #314; 400 `invalid-use`
     * for no surface of the experience).
     */
    public static function upload(string $experienceId): never
    {
        $user = Editor::user();
        Experiences::exists($experienceId);
        [$name, $extension, $data, $converted] = self::image(...self::file());
        $name = self::useName($experienceId, $name, $extension);
        $sha = hash('sha256', $data);
        $same = $extension === 'preset' ? null : Db::one('SELECT * FROM assets WHERE experience_id = :experience AND sha256 = :sha AND status = :status AND kind = :kind', ['experience' => $experienceId, 'sha' => $sha, 'status' => 'active', 'kind' => self::KINDS[$extension]]);
        if ($same) {
            // The file keeps its place and its uses; it is listed under the name it was uploaded with last
            if ($same['name'] !== $name) {
                $same = ['name' => $name, 'updated_at' => Editor::nowMs()] + $same;
                Db::run('UPDATE assets SET name = :name, updated_at = :now WHERE id = :id', ['name' => $name, 'now' => $same['updated_at'], 'id' => $same['id']]);
            }
            Http::json(200, ['asset' => self::summary($same, count(self::usagesOf($experienceId, $same))), 'converted' => $converted]);
        }
        $row = self::storeNew($experienceId, $name, $extension, $data, $sha, $user);
        Http::json(201, ['asset' => self::summary($row, 0), 'converted' => $converted]);
    }

    public static function cloneFactoryInstrument(string $experience, string $name, string $bytes, array $user, callable $verify): array
    {
        self::instrumentDocument($bytes);
        $row = self::storeNew($experience, self::storedName($name, 'instrument'), 'instrument', $bytes, hash('sha256', $bytes), $user, $verify);
        return self::summary($row, 0);
    }

    private static function storeNew(string $experience, string $name, string $extension, string $data, string $sha, array $user, ?callable $verify = null): array
    {
        $id = Db::uuid();
        $path = self::path($experience, $id, 1, $extension);
        $store = ContentStore::assets();
        // Resolve the URL first. A configuration refusal leaves no file behind.
        $url = self::url($store, $path);
        [$width, $height, $duration] = self::dimensions($data, $extension);
        $now = Editor::nowMs();
        $row = [
            'id' => $id, 'experience_id' => $experience, 'name' => $name, 'kind' => self::KINDS[$extension], 'mime' => self::MIMES[$extension],
            'size' => strlen($data), 'sha256' => $sha, 'width' => $width, 'height' => $height, 'duration_ms' => $duration, 'version' => 1,
            'path' => $path, 'url' => $url, 'status' => 'active', 'created_by' => $user['id'], 'created_at' => $now, 'updated_at' => $now,
        ];
        // The file first, then its rows in one transaction; rows that cannot be written take the file with them (no orphan)
        $store->put($path, $data, self::MIMES[$extension]);
        try {
            Db::transaction(function () use ($experience, $extension, $data, $row, $user, $now, $verify) {
                Experiences::experienceRow($experience, true);
                if ($extension === 'preset') self::checkPresetTarget($experience, $data);
                if ($verify) $verify();
                Db::run('INSERT INTO assets (id, experience_id, name, kind, mime, size, sha256, width, height, duration_ms, version, path, url, status, created_by, created_at, updated_at)
                         VALUES (:id, :experience_id, :name, :kind, :mime, :size, :sha256, :width, :height, :duration_ms, :version, :path, :url, :status, :created_by, :created_at, :updated_at)', $row);
                Db::run('INSERT INTO asset_versions (id, asset_id, version, path, url, size, sha256, mime, created_by, created_at) VALUES (:id, :asset, 1, :path, :url, :size, :sha, :mime, :by, :at)',
                    ['id' => Db::uuid(), 'asset' => $row['id'], 'path' => $row['path'], 'url' => $row['url'], 'size' => $row['size'], 'sha' => $row['sha256'], 'mime' => $row['mime'], 'by' => $user['id'], 'at' => $now]);
                Experiences::touchExperience($experience);
            });
        } catch (Throwable $error) {
            self::deleteFile($store, $path);
            throw $error;
        }
        return $row;
    }

    /**
     * PUT /editor/experiences/{id}/assets/{assetId}/file[?fit=<use>] – the new file as the raw body (`X-File-Name` optional, the
     * kind must stay) → { asset, relinked, converted }: a new version at a new path; every use in the experience's rows now names
     * it. A picture goes under the image rule as an upload does.
     */
    public static function replace(string $experienceId, string $assetId): never
    {
        $user = Editor::user();
        $asset = self::row($experienceId, $assetId);
        [$name, $extension, $data] = self::file($asset['name']);
        if (self::KINDS[$extension] !== $asset['kind']) {
            throw new ApiError(400, 'invalid-file', "A {$asset['kind']} asset can only be replaced by a {$asset['kind']} file.");
        }
        [$name, $extension, $data, $converted] = self::image($name, $extension, $data);
        $name = self::useName($experienceId, $name, $extension);
        $store = ContentStore::assets();
        [$width, $height, $duration] = self::dimensions($data, $extension);
        $now = Editor::nowMs();
        // The asset's row locked from reading its version to the new version's rows: a parallel replace waits and takes the
        // next number instead of writing the same path. The file goes first; rows that cannot be written take it with them
        // – inside the transaction, while no other replace can have written that path.
        [$url, $relinked] = Db::transaction(function () use ($experienceId, $assetId, $name, $extension, $data, $width, $height, $duration, $now, $user, $store) {
            Experiences::experienceRow($experienceId, true);
            $current = self::row($experienceId, $assetId, true);
            if (in_array($extension, ['instrument', 'preset'], true) && (string) $current['version'] !== ($_GET['version'] ?? null)) {
                throw new ApiError(409, "$extension-version-conflict", "The $extension changed. Reopen it before editing.");
            }
            if ($extension === 'preset') self::checkPresetTarget($experienceId, $data);
            $version = (int) $current['version'] + 1;
            $path = self::path($experienceId, $assetId, $version, $extension);
            $url = self::url($store, $path);
            $store->put($path, $data, self::MIMES[$extension]);
            try {
                Db::run('UPDATE assets SET name = :name, mime = :mime, size = :size, sha256 = :sha, width = :width, height = :height, duration_ms = :duration, version = :version, path = :path, url = :url, updated_at = :now WHERE id = :id',
                    ['name' => $name, 'mime' => self::MIMES[$extension], 'size' => strlen($data), 'sha' => hash('sha256', $data), 'width' => $width, 'height' => $height, 'duration' => $duration,
                     'version' => $version, 'path' => $path, 'url' => $url, 'now' => $now, 'id' => $assetId]);
                Db::run('INSERT INTO asset_versions (id, asset_id, version, path, url, size, sha256, mime, created_by, created_at) VALUES (:id, :asset, :version, :path, :url, :size, :sha, :mime, :by, :at)',
                    ['id' => Db::uuid(), 'asset' => $assetId, 'version' => $version, 'path' => $path, 'url' => $url, 'size' => strlen($data), 'sha' => hash('sha256', $data), 'mime' => self::MIMES[$extension], 'by' => $user['id'], 'at' => $now]);
                Experiences::touchExperience($experienceId);
                return [$url, self::relink($experienceId, $current['url'], $url, $user)];
            } catch (Throwable $error) {
                self::deleteFile($store, $path);
                throw $error;
            }
        });
        Http::json(200, ['asset' => self::summary(self::row($experienceId, $assetId), count(self::usagesOf($experienceId, ['url' => $url, 'id' => $assetId]))), 'relinked' => $relinked, 'converted' => $converted]);
    }

    /** GET /editor/experiences/{id}/assets/{assetId}/usages → { usages: [{ kind, ref }], asset } (the asset as the list has it) */
    public static function usages(string $experienceId, string $assetId): never
    {
        Editor::user();
        $asset = self::row($experienceId, $assetId);
        $usages = self::usagesOf($experienceId, $asset);
        Http::json(200, ['usages' => $usages, 'asset' => self::summary($asset, count($usages))]);
    }

    /**
     * DELETE /editor/experiences/{id}/assets/{assetId}[?force=1] → 204; 409 `asset-in-use` with the usages unless forced. The rows
     * go in one transaction with a change in the experience's log (kind `asset`, `before` = the asset with its versions – as a
     * removal records the files it takes), so a forced delete that leaves rows naming a missing file is in the history;
     * the stored files of every version go after the commit (a store cannot roll back).
     */
    public static function delete(string $experienceId, string $assetId): never
    {
        $user = Editor::user();
        $asset = self::row($experienceId, $assetId);
        $usages = self::usagesOf($experienceId, $asset);
        if ($usages && ($_GET['force'] ?? '') !== '1') {
            throw new ApiError(409, 'asset-in-use', 'The asset is used – remove the uses first, or force the delete.', ['usages' => $usages]);
        }
        $paths = Db::transaction(static function () use ($experienceId, $assetId, $user): array {
            $asset = self::row($experienceId, $assetId, true);
            $versions = Db::run('SELECT version, path, url FROM asset_versions WHERE asset_id = :id ORDER BY version', ['id' => $assetId])->fetchAll();
            $renditionPaths = Db::run('SELECT r.path FROM sample_renditions r JOIN asset_versions v ON v.id=r.revision_id WHERE v.asset_id=?', [$assetId])->fetchAll(PDO::FETCH_COLUMN);
            Db::run('DELETE FROM asset_versions WHERE asset_id = :id', ['id' => $assetId]);
            Db::run('DELETE FROM assets WHERE id = :id', ['id' => $assetId]);
            // A forced delete takes the surface reference images that showed it (#314) – a change each
            SurfaceReferences::dropUrl($experienceId, (string) $asset['url'], $user);
            Experiences::recordChange($experienceId, $user, 'asset', $assetId, Editor::encode(self::before($asset, $versions)), 'null');
            Experiences::touchExperience($experienceId);
            return array_values(array_unique([...array_column($versions, 'path'), ...$renditionPaths]));
        });
        Removal::deleteStoredFiles($paths);
        Http::json(204, null);
    }

    /**
     * An asset as a change's `before` records it when its row goes (here and in `Removal`): the row's fields and its versions
     * @param array<string, mixed> $asset
     * @param list<array<string, mixed>> $versions rows of asset_versions (version, path, url)
     * @return array<string, mixed>
     */
    public static function before(array $asset, array $versions): array
    {
        return ['id' => $asset['id'], 'name' => $asset['name'], 'kind' => $asset['kind'], 'mime' => $asset['mime'], 'size' => (int) $asset['size'],
            'sha256' => $asset['sha256'], 'url' => $asset['url'], 'version' => (int) $asset['version'],
            'versions' => array_map(static fn(array $v) => ['version' => (int) $v['version'], 'path' => $v['path'], 'url' => $v['url']], $versions)];
    }

    // ── Helpers ──────────────────────────────────────────────────────────────────────────────────

    /** @return array{0: string, 1: string, 2: string} name, extension, bytes */
    private static function file(?string $fallbackName = null): array
    {
        [$name, $extension] = self::fileName($fallbackName);
        if (!isset(self::KINDS[$extension])) {
            $script = in_array($extension, Plugins::EXTENSIONS, true) ? ' A script is a plugin source: POST …/plugins.' : '';
            throw new ApiError(400, 'invalid-file', "\"$name\": unsupported type – one of " . implode(', ', array_keys(self::KINDS)) . ".$script");
        }
        $text = in_array(self::KINDS[$extension], self::TEXT_KINDS, true);
        $data = self::body($text ? self::TEXT_MAX_BYTES : Config::int('ASSET_MAX_BYTES'), $text ? self::TEXT_MAX_BYTES . ' bytes' : 'ASSET_MAX_BYTES');
        if ($text) self::checkText($name, $extension, $data);
        if ($extension === 'instrument') self::instrumentDocument($data);
        if ($extension === 'preset') self::presetDocument($data);
        return [$name, $extension, $data];
    }

    public static function instrumentDocument(string $data): stdClass
    {
        $value = json_decode($data);
        $fail = static fn(string $path, string $message) => throw new ApiError(400, 'invalid-instrument', "instrument.$path: $message");
        if (!$value instanceof stdClass) $fail('definition', 'expected a JSON object');
        if (!is_string($value->name ?? null) || trim($value->name) === '' || mb_strlen($value->name) > 100) $fail('name', 'enter a name of 1–100 characters');
        Logic::check((object) ['rules' => [], 'sound' => $value->graph ?? null], 'experience', 'instrument', 'invalid-instrument');
        $graph = $value->graph;
        $groups = $graph->compounds ?? new stdClass();
        $root = $value->root ?? null;
        $output = $value->output ?? null;
        if (!is_string($root) || !isset($groups->$root)) $fail('root', 'choose a compound inside the graph');
        if (!is_string($output) || !isset($groups->$root->interface->$output)) $fail('output', 'choose an existing public port');
        if (!($value->controls ?? null) instanceof stdClass) $fail('controls', 'expected named public controls');
        $seen = [];
        $visit = static function (string $id, string $path) use (&$visit, &$seen, $groups, $graph, $fail): void {
            if (isset($seen[$id]) || !preg_match('/^[A-Za-z0-9_-]{1,96}$/D', $id)
                || in_array($id, ['page', 'master', 'constructor', 'prototype', '__proto__'], true)) $fail($path, "recursive, repeated or invalid address $id");
            $seen[$id] = true;
            if (isset($groups->$id)) {
                if (isset($graph->modules->$id) || property_exists($groups->$id, 'instrument')) $fail($path, "duplicate address or nested Library instrument $id");
                foreach ($groups->$id->members as $index => $member) $visit($member, "graph.compounds.$id.members[$index]");
            } elseif (!isset($graph->modules->$id) || in_array($graph->modules->$id->module, ['video', 'master'], true)) {
                $fail($path, "unresolved or scene-dependent member $id");
            }
        };
        $visit($root, 'root');
        if (count($seen) !== count(get_object_vars($groups)) + count(get_object_vars($graph->modules))) $fail('graph', 'all members must belong to the root');
        $resolve = static function (mixed $port, string $path) use ($groups, $graph, $fail): stdClass {
            if (!$port instanceof stdClass || !is_string($port->at ?? null) || !is_string($port->item ?? null)) $fail($path, 'expected an internal port');
            while (isset($groups->{$port->at})) {
                $port = $groups->{$port->at}->interface->{$port->item} ?? null;
                if (!$port instanceof stdClass) $fail($path, 'unresolved compound port');
            }
            if (!isset($graph->modules->{$port->at})) $fail($path, 'port must name an internal module');
            return $port;
        };
        foreach ($groups as $id => $group) foreach ($group->interface as $name => $port) $resolve($port, "graph.compounds.$id.interface.$name");
        foreach ($graph->links as $index => $link) {
            $resolve($link->from, "graph.links[$index].from");
            $resolve($link->to, "graph.links[$index].to");
        }
        $targets = [];
        foreach ($value->controls as $id => $control) {
            $at = "controls.$id";
            if (!$control instanceof stdClass || !is_string($control->label ?? null) || trim($control->label) === '' || mb_strlen($control->label) > 100) $fail("$at.label", 'enter a label of 1–100 characters');
            $port = $resolve($groups->$root->interface->$id ?? null, "$at.target");
            $target = $resolve($control->target ?? null, "$at.target");
            if ($port->at !== $target->at || $port->item !== $target->item) $fail("$at.target", 'expected the resolved public inlet');
            $key = json_encode([$target->at, $target->item]);
            if (isset($targets[$key])) $fail("$at.target", 'inlet already has a public identity');
            $targets[$key] = true;
            $spec = $control->spec ?? null;
            if (!$spec instanceof stdClass || ($spec->signal ?? null) !== 'control' || !is_numeric($spec->min ?? null)
                || !is_numeric($spec->max ?? null) || !is_numeric($spec->default ?? null) || $spec->min > $spec->default || $spec->default > $spec->max) {
                $fail("$at.spec", 'expected numeric range and default');
            }
        }
        // #472: further internal event inlets a public event inlet also fires (Sama: filter envelope, LFO reset)
        if (property_exists($value, 'triggerTargets')) {
            if (!$value->triggerTargets instanceof stdClass) $fail('triggerTargets', 'expected event targets by public inlet');
            foreach ($value->triggerTargets as $id => $ports) {
                $at = "triggerTargets.$id";
                $primary = $resolve($groups->$root->interface->$id ?? null, $at);
                if (!is_array($ports) || !$ports) $fail($at, 'expected internal event inlets');
                $seen = [json_encode([$primary->at, $primary->item]) => true];
                foreach ($ports as $index => $port) {
                    if (!$port instanceof stdClass || !is_string($port->at ?? null) || !isset($graph->modules->{$port->at})) $fail("{$at}[$index]", 'expected an internal module port');
                    $target = $resolve($port, "{$at}[$index]");
                    $key = json_encode([$target->at, $target->item]);
                    if (isset($seen[$key])) $fail("{$at}[$index]", 'repeated event inlet');
                    $seen[$key] = true;
                }
            }
        }
        return $value;
    }

    /**
     * The upload under the image rule (#298): a picture is checked against IMAGE_MAX_PIXELS and, where `Images` can, stored
     * as WebP for the use `?fit=` names – name, extension and bytes of what is stored, and whether it was converted.
     * Every other kind passes as it came.
     * @return array{0: string, 1: string, 2: string, 3: bool}
     */
    private static function image(string $name, string $extension, string $data): array
    {
        if (self::KINDS[$extension] !== 'image') return [$name, $extension, $data, false];
        $fit = $_GET['fit'] ?? 'default';
        if (!is_string($fit) || !isset(self::IMAGE_MAX_SIDE[$fit])) {
            throw new ApiError(400, 'invalid-fit', 'fit must be one of ' . implode(', ', array_keys(self::IMAGE_MAX_SIDE)) . '.');
        }
        Images::check($data);
        $result = Images::convert($data, $extension, $fit);
        if ($result === null) return [$name, $extension, $data, false];
        return [self::storedName($name, 'webp'), 'webp', $result['data'], true];
    }

    /**
     * The name an upload is listed under when the request names its use (#298 phase 3, `AssetNames::uploadStem`:
     * `?fit=target&entry=p118-1` → `p118-1_target.webp`, `?fit=reference&scene=s118&surface=surface` → `s118_surface.webp`), else `$name`
     */
    private static function useName(string $experienceId, string $name, string $extension): string
    {
        $fit = $_GET['fit'] ?? 'default';
        $stem = is_string($fit) ? AssetNames::uploadStem($experienceId, $fit) : null;
        return $stem === null ? $name : "$stem.$extension";
    }

    /**
     * The name a stored file is listed under: the upload's name with the stored format's extension (`Dot.png` stored as
     * WebP → `Dot.webp`). A known use names the file instead (#298 phase 3, `useName` – `AssetNames::uploadStem`).
     */
    public static function storedName(string $name, string $extension): string
    {
        $base = pathinfo($name, PATHINFO_FILENAME);
        return ($base === '' ? 'image' : $base) . ".$extension";
    }

    /**
     * The upload's file name (`X-File-Name`, URL-encoded, the base name only) and its extension in lower case
     * @return array{0: string, 1: string}
     */
    public static function fileName(?string $fallbackName = null): array
    {
        $name = trim((string) ($_SERVER['HTTP_X_FILE_NAME'] ?? ''));
        if ($name === '') $name = (string) $fallbackName;
        $name = basename(str_replace('\\', '/', rawurldecode($name)));
        if ($name === '' || $name === '.' || $name === '..') throw new ApiError(400, 'invalid-file', 'Send the file name in X-File-Name.');
        return [$name, strtolower(pathinfo($name, PATHINFO_EXTENSION))];
    }

    /** The upload's raw body: 400 when empty, 413 above `$max` bytes (`$limit` names it in the message) */
    public static function body(int $max, string $limit): string
    {
        if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > $max) throw new ApiError(413, 'body-too-large', "The file is larger than $limit.");
        $data = (string) file_get_contents('php://input');
        if ($data === '') throw new ApiError(400, 'invalid-file', 'The file is empty.');
        if (strlen($data) > $max) throw new ApiError(413, 'body-too-large', "The file is larger than $limit.");
        return $data;
    }

    /**
     * A source file (a shader, a script) is text: sent as text/* (or a type that says nothing, or JavaScript / TypeScript),
     * UTF-8 without NUL bytes – else 400 `invalid-file`. A picture or a video renamed to `.glsl` stops here.
     */
    public static function checkText(string $name, string $extension, string $data): void
    {
        $type = strtolower(trim(explode(';', (string) ($_SERVER['CONTENT_TYPE'] ?? $_SERVER['HTTP_CONTENT_TYPE'] ?? ''))[0]));
        // Windows registers .ts as an MPEG transport stream (video/mp2t, video/vnd.dlna.mpeg-tts), so a browser sends that
        // type for a TypeScript file – the bytes decide below
        $stream = $extension === 'ts' && str_starts_with($type, 'video/') && (str_contains($type, 'mp2t') || str_contains($type, 'mpeg-tts'));
        $textual = str_starts_with($type, 'text/') || in_array($type, self::TEXT_TYPES, true) || $stream || (in_array($extension, ['instrument', 'preset'], true) && $type === 'application/json');
        if (!$textual) throw new ApiError(400, 'invalid-file', "\"$name\" was sent as $type – a source file is text.");
        if (str_contains($data, "\0") || !preg_match('//u', $data)) throw new ApiError(400, 'invalid-file', "\"$name\" is no text file (UTF-8 without binary bytes).");
    }

    private static function path(string $experienceId, string $assetId, int $version, string $extension): string
    {
        return "$experienceId/$assetId/v$version.$extension";
    }

    /** The public URL of a stored file: the CDN's base for the zone, the API's own content route for the local folder */
    private static function url(ContentStore $store, string $path): string
    {
        $configured = rtrim(Config::get('ASSET_BASE_URL'), '/');
        if ($configured !== '') return "$configured/$path";
        if (!$store->isLocal()) return self::cdnRoot() . '/' . self::STORE_ENV . "/$path";
        return Http::apiUrl() . '/content/' . self::STORE_ENV . "/$path";
    }

    /**
     * The public folder of an experience's uploads (`…/assets/<experience>/`, every file of the Library lies below it) – "" where this
     * instance has no public URL for stored files
     */
    public static function folderUrl(string $experienceId): string
    {
        try {
            return self::url(ContentStore::assets(), "$experienceId/");
        } catch (ApiError) {
            return '';
        }
    }

    /**
     * The zone's public root: CONTENT_BASE_URL names this instance's environment (`<root>/<title>/<env>`, #87), the
     * `assets` folder lies at the root (#254) – the Library's uploads are no title's and no environment's
     */
    private static function cdnRoot(): string
    {
        $base = rtrim(Config::get('CONTENT_BASE_URL'), '/');
        $environment = '/' . Config::title() . '/' . Config::env();
        return str_ends_with($base, $environment) ? substr($base, 0, -strlen($environment)) : $base;
    }

    /** @return array{0: ?int, 1: ?int, 2: ?int} width, height (images, videos), duration in ms (videos) */
    private static function dimensions(string $data, string $extension): array
    {
        if (self::KINDS[$extension] === 'video') {
            $video = VideoInfo::read($data, $extension);
            return [$video['width'], $video['height'], $video['durationMs']];
        }
        if (self::KINDS[$extension] !== 'image') return [null, null, null];
        $info = @getimagesizefromstring($data);
        return $info ? [(int) $info[0], (int) $info[1], null] : [null, null, null];
    }

    /**
     * The asset's row, else 404. `$lock` (inside a transaction that changes it) locks it – `Db::forUpdate()`.
     * @return array<string, mixed>
     */
    private static function row(string $experienceId, string $assetId, bool $lock = false): array
    {
        $row = Db::one('SELECT * FROM assets WHERE experience_id = :experience AND id = :id AND status = :status' . ($lock ? Db::forUpdate() : ''),
            ['experience' => $experienceId, 'id' => $assetId, 'status' => 'active']);
        if (!$row) throw new ApiError(404, 'not-found', 'No such asset.');
        return $row;
    }

    /** Takes back a file whose rows could not be written; a file that cannot be deleted is logged, the first error stands */
    private static function deleteFile(ContentStore $store, string $path): void
    {
        try {
            $store->delete($path);
        } catch (Throwable $error) {
            error_log("Assets: the stored file $path stays without its rows – {$error->getMessage()}");
        }
    }

    /**
     * Where the asset's current URL is used in the experience: { kind, ref } per use, in page order – what `AssetNames::usesOf`
     * finds (#298: the one source of truth the Library's count, the delete check, the names and the Library's place share;
     * docs/server.md "What counts as a use"). `$uses` = that function's result when the caller has it already.
     * @param array<string, mixed> $asset
     * @param ?array<string, list<array<string, mixed>>> $uses
     * @return list<array{kind: string, ref: string}>
     */
    public static function usagesOf(string $experienceId, array $asset, ?array $uses = null): array
    {
        $uses ??= AssetNames::usesOf($experienceId);
        return array_map(static fn(array $use) => ['kind' => (string) $use['kind'], 'ref' => (string) $use['ref']], $uses[(string) $asset['url']] ?? []);
    }

    /** Standalone sound modules take their file in src; older samplers keep it in values.sample. */
    private static function relinkModule(stdClass $module, string $from, string $to, array $levels, array $oldLevels): bool
    {
        $direct = ($module->src ?? null) === $from;
        $legacy = ($module->values->sample ?? null) === $from;
        if (!$direct && !$legacy) return false;
        if ($legacy) $module->values->sample = $to;
        if ($direct) $module->src = $to;
        // Retain an explicitly authored manual stack. Replace only levels supplied by this Library revision.
        if (!isset($module->levels)) {
            if ($levels) $module->levels = $levels;
        } else {
            $previous = array_column($oldLevels, 'src', 'level');
            $next = array_column($levels, 'src', 'level');
            $remaining = [];
            foreach ($module->levels as $entry) {
                $level = $entry->level ?? 0;
                if (isset($previous[$level]) && ($entry->src ?? null) === $previous[$level]) {
                    if (!isset($next[$level])) continue;
                    $entry->src = $next[$level];
                }
                $remaining[] = $entry;
            }
            if ($remaining) $module->levels = $remaining;
            else unset($module->levels);
        }
        return true;
    }

    private static function relinkSound(stdClass $document, string $from, string $to, array $levels, array $oldLevels): bool
    {
        $changed = false;
        foreach ($document->logic->sound->modules ?? [] as $module) {
            $changed = self::relinkModule($module, $from, $to, $levels, $oldLevels) || $changed;
        }
        return $changed;
    }

    private static function relinkComponents(mixed $value, string $from, string $to, array $levels, array $oldLevels): void
    {
        if (!$value instanceof stdClass && !is_array($value)) return;
        if ($value instanceof stdClass && ($value->type ?? null) === 'sound' && isset($value->module)) {
            self::relinkModule($value, $from, $to, $levels, $oldLevels);
            return;
        }
        foreach ($value as $child) self::relinkComponents($child, $from, $to, $levels, $oldLevels);
    }

    /** Every row naming `$from` now names `$to` (a change per row); returns how many rows changed */
    private static function relink(string $experienceId, string $from, string $to, array $user): int
    {
        $count = 0;
        $levels = self::sampleLevels($to);
        $oldLevels = self::sampleLevels($from);
        $swap = static function (string $json) use ($from, $to, $levels, $oldLevels): string {
            if (!str_contains($json, Editor::encode($from))) return $json;
            if ($levels || $oldLevels) {
                $document = Editor::decode($json);
                self::relinkComponents($document, $from, $to, $levels, $oldLevels);
                $json = Editor::encode($document);
            }
            return str_replace(Editor::encode($from), Editor::encode($to), $json);
        };
        $experience = Db::one('SELECT experience_json FROM experiences WHERE id = :id' . Db::forUpdate(), ['id' => $experienceId]);
        $decoded = Editor::decode($experience['experience_json'] ?? null);
        if ($decoded instanceof stdClass) {
            $sound = self::relinkSound($decoded, $from, $to, $levels, $oldLevels);
            $environment = false;
            foreach (['worldSrc', 'skySrc'] as $key) {
                if (($decoded->environment->{$key} ?? null) !== $from) continue;
                $decoded->environment->{$key} = $to;
                $environment = true;
            }
            if ($sound || $environment) {
                $json = Editor::encode($decoded);
                Db::run('UPDATE experiences SET experience_json = :experience WHERE id = :id', ['experience' => $json, 'id' => $experienceId]);
                $kind = $sound ? ($environment ? 'experience' : 'logic') : 'environment';
                Experiences::recordChange($experienceId, $user, $kind, $experienceId, $experience['experience_json'], $json);
                $count++;
            }
        }
        foreach (Scenes::rows($experienceId, true) as $row) {
            $scene = Editor::decode($row['data_json']);
            if (!$scene instanceof stdClass || !self::relinkSound($scene, $from, $to, $levels, $oldLevels)) continue;
            $json = Editor::encode($scene);
            Db::run('UPDATE scenes SET data_json = :data WHERE experience_id = :experience AND id = :id', ['data' => $json, 'experience' => $experienceId, 'id' => $row['id']]);
            Experiences::recordChange($experienceId, $user, Scenes::KIND, $row['id'], $row['data_json'], $json);
            $count++;
        }
        foreach (Db::run('SELECT id, image_src, data_json FROM targets WHERE experience_id = :experience', ['experience' => $experienceId])->fetchAll() as $row) {
            $json = $swap($row['data_json']);
            $image = $row['image_src'] === $from ? $to : $row['image_src'];
            // A new version of the printed image makes its recognition data stale (#306): it goes, `osct targets prepare` makes it again
            if ($image !== $row['image_src']) {
                $target = Editor::decode($json);
                if ($target instanceof stdClass && isset($target->recognition)) {
                    unset($target->recognition);
                    $json = Editor::encode($target);
                }
            }
            if ($json === $row['data_json'] && $image === $row['image_src']) continue;
            Db::run('UPDATE targets SET image_src = :image, data_json = :data WHERE experience_id = :experience AND id = :id', ['image' => $image, 'data' => $json, 'experience' => $experienceId, 'id' => $row['id']]);
            Experiences::recordChange($experienceId, $user, 'target', $row['id'], $row['data_json'], $json);
            $count++;
        }
        foreach (Db::run('SELECT ref, data_json FROM entities WHERE experience_id = :experience', ['experience' => $experienceId])->fetchAll() as $row) {
            $json = $swap($row['data_json']);
            if ($json === $row['data_json']) continue;
            Db::run('UPDATE entities SET data_json = :data WHERE experience_id = :experience AND ref = :ref', ['data' => $json, 'experience' => $experienceId, 'ref' => $row['ref']]);
            Experiences::recordChange($experienceId, $user, 'entity', $row['ref'], $row['data_json'], $json);
            $count++;
        }
        foreach (Db::run('SELECT id, data_json FROM entries WHERE experience_id = :experience', ['experience' => $experienceId])->fetchAll() as $row) {
            $json = $swap($row['data_json']);
            if ($json === $row['data_json']) continue;
            Db::run('UPDATE entries SET data_json = :data WHERE experience_id = :experience AND id = :id', ['data' => $json, 'experience' => $experienceId, 'id' => $row['id']]);
            Experiences::recordChange($experienceId, $user, 'entry', $row['id'], $row['data_json'], $json);
            $count++;
        }
        // Plugins name the URL as plain text (no JSON escaping) in any of their files: a shader's new version reaches the code that loads it
        $count += Plugins::replaceText($experienceId, $from, $to, $user);
        if ($count) Experiences::touchExperience($experienceId);
        // Surface reference images (#314) follow with a change each (revertable)
        return $count + SurfaceReferences::relink($experienceId, $from, $to, $user);
    }

    /** @param array<string, mixed> $row */
    private static function summary(array $row, int $usages): array
    {
        $levels = $row['kind'] === 'audio' ? self::sampleLevels($row['url']) : [];
        return [
            ...($levels ? ['levels' => $levels, 'canDownloadOriginal' => Auth::token() === null &&
                Db::value('SELECT o.depositor_id FROM sample_originals o JOIN asset_versions v ON v.id=o.revision_id WHERE v.asset_id=? AND v.version=?',
                    [$row['id'], $row['version']]) === Editor::user()['id']] : []),
            'id' => $row['id'], 'name' => $row['name'], 'kind' => $row['kind'], 'mime' => $row['mime'], 'size' => (int) $row['size'],
            'width' => $row['width'] === null ? null : (int) $row['width'], 'height' => $row['height'] === null ? null : (int) $row['height'],
            'durationMs' => ($row['duration_ms'] ?? null) === null ? null : (int) $row['duration_ms'],
            'version' => (int) $row['version'], 'url' => $row['url'], 'usages' => $usages, 'imported' => false,
            'sha256' => $row['sha256'] === null ? null : (string) $row['sha256'],
            'createdAt' => Editor::iso((int) $row['created_at']), 'updatedAt' => Editor::iso((int) $row['updated_at']),
        ];
    }
}
