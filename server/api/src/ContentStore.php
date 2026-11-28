<?php
declare(strict_types=1);

/**
 * Where published content versions go – the store layout of docs/content-cdn.md (shared/api/content-store.ts, #87):
 * every experience has a store of its own in each environment, its root `<title>/<env>/<experience>` on the storage
 * zone (`<env>/<experience>` in the directory store – one instance, one title), and in it
 * `<build>/game.config.json`, `files.json` and the landing's `landing.json` (#355 – never overwritten), `versions.json` (every version and when it was
 * current) and `latest.json` (the current one, written last). Two stores behind one interface: the directory
 * CONTENT_STORE_DIR, served by `GET /content/{env}/{experience}/{path}` (development, a host without the CDN), and
 * bunny.net's Storage API – the zone the osct CLI syncs to, with the same paths and headers, so the reader cannot tell
 * who published. A connected CDN has priority: with CONTENT_STORE `bunny` every environment goes there except `local`,
 * which always stays in the directory (a developer's machine). The title is the instance's (`Config::title()`).
 * The Library's uploads are a store of their own (`assets()`): `assets/<experience>/…` at the zone root, no title.
 * An instance publishes to its own environment only (ENV, `Config::env()`); `local` exists only where ENV is local.
 */
final class ContentStore
{
    /** The environments every instance knows (what is live there shows in the editor) – plus its own, `environments()` */
    public const ENVIRONMENTS = ['staging', 'production'];

    /**
     * An environment's name – the one rule of the instance's ENV, a publish's env, the content route, the osct CLI and the
     * MCP server (shared/api/rules.ts `ENV_NAME`): lower-case letters, digits and -, a letter first, at most 32
     */
    public const ENV = '[a-z][a-z0-9-]{0,31}';
    public const ENV_NAME = '/^' . self::ENV . '$/';

    /** The editor's line wherever the directory store is the publish target (#183) */
    public const SERVER_WARNING = 'No CDN connected – the published content is stored and served by this server only. Readers load from here without edge caching; heavy media goes through this server. Back up the content store.';

    /** A version folder name: the first 12 hex digits of the content hash (content-manifest.ts `CONTENT_BUILD`) */
    public const BUILD = '/^[0-9a-f]{12}$/';

    /** The files below an experience's store in an environment that the local store serves (nothing else, no other folders) */
    private const SERVED = '#^' . Editor::ID . '/(latest\.json|versions\.json|[0-9a-f]{12}/(game\.config|files|landing)\.json)$#';
    /** A Code tab plugin a publish put into a version (#78): JavaScript, loaded cross-origin by the reader */
    private const SERVED_PLUGIN = '#^' . Editor::ID . '/[0-9a-f]{12}/assets/content/plugins/[a-z][a-z0-9-]{0,39}/plugin-[0-9a-f]{12}\.js$#';
    private const SERVED_LIBRARY_MEDIA = '#^' . Editor::ID . '/[0-9a-f]{12}/assets/content/library/[0-9a-f]{64}\.([a-z0-9]{2,5})$#';
    /** The assets' files (Assets.php): `<experience>/<asset>/v<n>.<ext>` under the `assets` environment – any experience id (`Editor::ID`) */
    private const SERVED_ASSET = '#^' . Editor::ID . '/[0-9a-f-]{36}/v\d+\.([a-z0-9]{2,5})$#';

    /** `$root`: the store's folder below the zone or the directory – every path of put/get/delete/exists is below it */
    private function __construct(private readonly string $kind, private readonly string $root,
        private readonly ?string $experience = null, private readonly ?string $env = null)
    {
    }

    /** An experience's store in an environment: `<title>/<env>/<experience>` on the storage zone, `<env>/<experience>` in the directory */
    public static function for(string $env, string $experienceId): self
    {
        if (!preg_match(self::ENV_NAME, $env)) throw new ApiError(400, 'invalid-env', "\"$env\" is no environment name.");
        if (!preg_match('/^' . Editor::ID . '$/', $experienceId)) throw new ApiError(400, 'invalid-id', "\"$experienceId\" is no experience id.");
        $bunny = $env !== 'local' && Config::get('CONTENT_STORE') === 'bunny';
        return new self($bunny ? 'bunny' : 'local', $bunny ? Config::title() . "/$env/$experienceId" : "$env/$experienceId", $experienceId, $env);
    }

    /** The Library's uploads (Assets::STORE_ENV): `assets/<experience>/<asset>/v<n>.<ext>` at the zone root (no title) or in the directory */
    public static function assets(): self
    {
        return new self(Config::get('CONTENT_STORE') === 'bunny' ? 'bunny' : 'local', Assets::STORE_ENV);
    }

    public function isLocal(): bool
    {
        return $this->kind === 'local';
    }

    /**
     * This instance's environments, its own first: staging and production, and its own when it is another one – `local`
     * on a developer's machine (ENV=local), a white-label instance's name. `local` never appears elsewhere.
     * @return list<string>
     */
    public static function environments(): array
    {
        $own = Config::env();
        return in_array($own, self::ENVIRONMENTS, true) ? [$own, ...array_values(array_diff(self::ENVIRONMENTS, [$own]))] : [$own, ...self::ENVIRONMENTS];
    }

    /**
     * What the editor shows per environment (GET /editor/environments): its backend – `cdn` (the storage zone) or
     * `server` (the directory store, served by this API) –, whether this instance publishes there (its own environment
     * only), where readers load it – the environment base, an experience's store is `<url>/<experience>` – and the
     * warning wherever the directory store is the publish target
     * @return list<array{env: string, store: string, publish: bool, url: ?string, warning: ?string}>
     */
    public static function describe(): array
    {
        $own = Config::env();
        $list = [];
        foreach (self::environments() as $env) {
            $local = $env === 'local' || Config::get('CONTENT_STORE') !== 'bunny';
            $publish = $env === $own;
            $cdn = rtrim(Config::get('CONTENT_BASE_URL'), '/');
            $list[] = [
                'env' => $env,
                'store' => $local ? 'server' : 'cdn',
                'publish' => $publish,
                'url' => $local ? Http::apiUrl() . "/content/$env" : ($publish && $cdn !== '' ? $cdn : null),
                'warning' => $publish && $local ? self::SERVER_WARNING : null,
            ];
        }
        return $list;
    }

    /** Writes a file below the store (folders are created; a write is complete or absent, never half) */
    public function put(string $path, string $data, string $mime = 'application/json'): void
    {
        if ($this->kind === 'bunny') {
            $this->request('PUT', $path, $data, [201], [], $mime);
            return;
        }
        $file = self::dir() . "/{$this->root}/$path";
        $folder = dirname($file);
        if (!is_dir($folder) && !@mkdir($folder, 0775, true) && !is_dir($folder)) {
            throw new ApiError(502, 'content-store-failed', "The content store folder $folder cannot be created.");
        }
        $temp = "$file." . bin2hex(random_bytes(4)) . '.tmp';
        if (@file_put_contents($temp, $data) !== strlen($data) || (is_file($file) && !@unlink($file)) || !@rename($temp, $file)) {
            @unlink($temp);
            throw new ApiError(502, 'content-store-failed', "The content store cannot write $this->root/$path.");
        }
    }

    /**
     * Writes several files below the store (#345): on the storage zone `$concurrency` uploads at a time over one curl
     * multi handle (its connections are kept for the next call – no TLS handshake per file), where curl is missing one
     * after another; a file the zone did not take is tried once more on its own (`put`), and that failure is the call's.
     * In the directory one after another. Order is not kept: what must come last is written by a later call.
     * @param list<array{0: string, 1: string, 2: string}> $files [path, data, mime]
     */
    public function putMany(array $files, int $concurrency = 8): void
    {
        if ($this->kind !== 'bunny' || !function_exists('curl_multi_init') || count($files) < 2) {
            foreach ($files as [$path, $data, $mime]) $this->put($path, $data, $mime);
            return;
        }
        self::$multi ??= curl_multi_init();
        $multi = self::$multi;
        $queue = $files;
        $running = [];
        $failed = [];
        $add = function () use (&$queue, &$running, $multi): void {
            [$path, $data, $mime] = array_shift($queue);
            $handle = curl_init($this->url($path));
            curl_setopt_array($handle, [
                CURLOPT_CUSTOMREQUEST => 'PUT', CURLOPT_POSTFIELDS => $data, CURLOPT_RETURNTRANSFER => true,
                CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_TIMEOUT => 60,
                CURLOPT_HTTPHEADER => ['AccessKey: ' . Config::get('BUNNY_STORAGE_PASSWORD'), "Content-Type: $mime",
                    'Checksum: ' . strtoupper(hash('sha256', $data)), 'Expect:'],
            ]);
            curl_multi_add_handle($multi, $handle);
            $running[(int) $handle] = [$handle, [$path, $data, $mime]];
        };
        while ($queue && count($running) < max(1, $concurrency)) $add();
        while ($running) {
            curl_multi_exec($multi, $active);
            while ($info = curl_multi_info_read($multi)) {
                $handle = $info['handle'];
                [, $file] = $running[(int) $handle];
                $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
                if ($info['result'] !== CURLE_OK || $status !== 201) {
                    error_log("[osct] content store: PUT {$this->root}/{$file[0]} answered " . ($status ?: curl_error($handle)) . ' – trying again');
                    $failed[] = $file;
                }
                curl_multi_remove_handle($multi, $handle);
                curl_close($handle);
                unset($running[(int) $handle]);
                if ($queue) $add();
            }
            if ($running && $active) curl_multi_select($multi, 1.0);
        }
        foreach ($failed as [$path, $data, $mime]) $this->put($path, $data, $mime);
    }

    /** The storage zone's multi handle, kept for the request: its connections serve every `putMany` */
    private static ?CurlMultiHandle $multi = null;

    /**
     * Every file below a folder of the store, path below the folder → sha256 (lower case) – one listing per folder on the
     * storage zone (its listing carries each file's checksum), so a publish learns what is there without a request per
     * file. A folder that is not there: [].
     * @return array<string, string>
     */
    public function checksums(string $folder): array
    {
        $folder = trim($folder, '/');
        $found = [];
        if ($this->kind !== 'bunny') {
            $base = self::dir() . "/{$this->root}/$folder";
            if (!is_dir($base)) return [];
            $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($base, FilesystemIterator::SKIP_DOTS));
            foreach ($files as $file) {
                if (!$file->isFile() || str_ends_with($file->getFilename(), '.tmp')) continue;
                $relative = str_replace('\\', '/', substr($file->getPathname(), strlen($base) + 1));
                $found[$relative] = (string) hash_file('sha256', $file->getPathname());
            }
            ksort($found);
            return $found;
        }
        $walk = function (string $below) use (&$walk, &$found, $folder): void {
            [$status, $body] = $this->request('GET', ($folder === '' ? '' : "$folder/") . ($below === '' ? '' : "$below/"), null, [200, 404], ['Accept: application/json']);
            if ($status === 404) return;
            $list = json_decode($body, true);
            if (!is_array($list)) return;
            foreach ($list as $item) {
                if (!is_array($item) || !is_string($item['ObjectName'] ?? null)) continue;
                $path = ($below === '' ? '' : "$below/") . $item['ObjectName'];
                if (!empty($item['IsDirectory'])) $walk($path);
                elseif (is_string($item['Checksum'] ?? null)) $found[$path] = strtolower($item['Checksum']);
            }
        };
        $walk('');
        ksort($found);
        return $found;
    }

    /** A file below the store, null when there is none */
    public function get(string $path): ?string
    {
        if ($this->experience !== null) {
            $delivery = LibraryRelease::delivery($this->experience, $this->env, $path);
            if ($delivery !== null) return $delivery['bytes'];
        }
        if ($this->kind === 'bunny') {
            [$status, $body] = $this->request('GET', $path, null, [200, 404]);
            return $status === 404 ? null : $body;
        }
        $file = self::dir() . "/{$this->root}/$path";
        return is_file($file) ? (string) file_get_contents($file) : null;
    }

    /** Removes a file below the store (none = fine) */
    public function delete(string $path): void
    {
        if ($this->kind === 'bunny') {
            $this->request('DELETE', $path, null, [200, 404]);
            return;
        }
        $file = self::dir() . "/{$this->root}/$path";
        if (is_file($file)) @unlink($file);
    }

    public function exists(string $path): bool
    {
        if ($this->kind === 'bunny') {
            // The Storage API has no HEAD; a ranged GET keeps it cheap
            [$status] = $this->request('GET', $path, null, [200, 206, 404], ['Range: bytes=0-0']);
            return $status !== 404;
        }
        return is_file(self::dir() . "/{$this->root}/$path");
    }

    /**
     * What this store serves, after latest.json: null when nothing is published here; `experience` = the experience its
     * manifest names (null when it cannot be told: an unreadable manifest, a version without its configuration – a
     * manifest without `experience` was written before it existed, its version's game.config.json `experience.id` tells)
     * @return array{experience: ?string, build: ?string, since: ?string}|null
     */
    public function live(): ?array
    {
        $raw = $this->get('latest.json');
        if ($raw === null) return null;
        $manifest = json_decode($raw, true);
        $build = is_array($manifest) && is_string($manifest['build'] ?? null) && preg_match(self::BUILD, $manifest['build']) ? $manifest['build'] : null;
        if ($build === null) return ['experience' => null, 'build' => null, 'since' => null];
        $experience = is_string($manifest['experience'] ?? null) ? $manifest['experience'] : null;
        if ($experience === null) {
            $configuration = json_decode((string) $this->get("$build/game.config.json"), true);
            $id = is_array($configuration) && is_array($configuration['experience'] ?? null) ? ($configuration['experience']['id'] ?? null) : null;
            $experience = is_string($id) ? $id : null;
        }
        return ['experience' => $experience, 'build' => $build, 'since' => is_string($manifest['activatedAt'] ?? null) ? $manifest['activatedAt'] : null];
    }

    /**
     * GET /content/{env}/{experience}/{path} – a json file of an experience's local store, an asset of the Library
     * (`/content/assets/{experience}/…`), or a plugin a publish put into a version (#78). Public, like the CDN:
     * latest.json and versions.json are revalidated, a version folder's files never change.
     */
    public static function serve(string $env, string $path): never
    {
        $isAssets = $env === Assets::STORE_ENV;
        $asset = $isAssets && preg_match(self::SERVED_ASSET, $path, $match) ? strtolower($match[1]) : null;
        if ($asset === null && !$isAssets && preg_match(self::SERVED_PLUGIN, $path)) $asset = 'js';
        if ($asset === null && !$isAssets && preg_match(self::SERVED_LIBRARY_MEDIA, $path, $match)) $asset = $match[1];
        if ($asset === null && ($isAssets || !preg_match(self::SERVED, $path))) throw new ApiError(404, 'not-found', 'Unknown endpoint.');
        $file = self::dir() . "/$env/$path";
        $delivery = null;
        if (!$isAssets) {
            [$experience, $publicPath] = explode('/', $path, 2);
            $delivery = LibraryRelease::delivery($experience, $env, $publicPath);
        }
        if ($delivery === null ? !is_file($file) : $delivery['bytes'] === null) throw new ApiError(404, 'not-found', 'No such content file.');
        http_response_code(200);
        header('Content-Type: ' . match (true) {
            $asset === 'js' => 'text/javascript; charset=utf-8',
            $asset !== null => Assets::MIMES[$asset] ?? 'application/octet-stream',
            default => 'application/json; charset=utf-8',
        });
        header('Cache-Control: ' . (preg_match('#/(latest|versions)\.json$#', $path) ? 'no-cache' : 'public, max-age=31536000, immutable'));
        header('Content-Length: ' . (string) ($delivery === null ? filesize($file) : strlen($delivery['bytes'])));
        // Media are loaded cross-origin by the reader's engine (video textures, models): any origin may read them
        if ($asset !== null) header('Access-Control-Allow-Origin: *');
        if ($delivery === null) readfile($file);
        else echo $delivery['bytes'];
        exit;
    }

    /**
     * versions.json after `version` (build, hash, schema) became current at `now`: the previous current version is
     * retired, this build's entry is appended or updated – the osct CLI's bookkeeping (content-sync.ts `activate`),
     * so `osct content purge` reads what the editor publishes.
     * The entry records the experience (`experience`).
     * @param array<int, mixed> $versions
     * @param array{build: string, hash: string, schema: string} $version
     * @return array<int, array<string, mixed>>
     */
    public static function activate(array $versions, array $version, string $now, bool $uploadedNow, string $experienceId): array
    {
        $existing = null;
        $result = [];
        foreach ($versions as $entry) {
            if (!is_array($entry)) continue;
            if (($entry['build'] ?? null) === $version['build']) {
                $existing = $entry;
                continue;
            }
            if (($entry['retiredAt'] ?? null) === null) $entry['retiredAt'] = $now;
            $result[] = $entry;
        }
        $result[] = [
            'build' => $version['build'],
            'hash' => $version['hash'],
            'schema' => $version['schema'],
            'version' => Version::APP,
            'uploadedAt' => $uploadedNow || !$existing ? $now : $existing['uploadedAt'],
            'activatedAt' => $existing && ($existing['retiredAt'] ?? null) === null ? $existing['activatedAt'] : $now,
            'retiredAt' => null,
            'experience' => $experienceId,
        ];
        usort($result, fn(array $a, array $b) => strcmp((string) ($a['activatedAt'] ?? ''), (string) ($b['activatedAt'] ?? '')));
        return $result;
    }

    /** The directory store's folder: the content store (Paths – CONTENT_STORE_DIR, content-store/ by default) */
    public static function dir(): string
    {
        return rtrim(Paths::contentStore(), '/');
    }

    /**
     * One call to the Storage API: `{method} https://{endpoint}/{zone}/{root}/{path}` with the zone's access key;
     * uploads carry the checksum the server verifies. Any other answer than `$ok` → 502 content-store-failed.
     * @param int[] $ok
     * @param string[] $headers
     * @return array{0: int, 1: string}
     */
    private function request(string $method, string $path, ?string $body, array $ok, array $headers = [], string $mime = 'application/json'): array
    {
        $url = $this->url($path);
        $headers[] = 'AccessKey: ' . Config::get('BUNNY_STORAGE_PASSWORD');
        if ($body !== null) {
            $headers[] = "Content-Type: $mime";
            $headers[] = 'Checksum: ' . strtoupper(hash('sha256', $body));
        }
        $context = stream_context_create(['http' => [
            'method' => $method, 'header' => implode("\r\n", $headers), 'content' => $body ?? '',
            'timeout' => 30, 'ignore_errors' => true,
        ]]);
        $response = @file_get_contents($url, false, $context);
        $status = isset($http_response_header[0]) && preg_match('#^HTTP/\S+\s(\d{3})#', $http_response_header[0], $match) ? (int) $match[1] : 0;
        if ($response === false || !in_array($status, $ok, true)) {
            error_log("[osct] content store: $method $url answered " . ($status ?: 'nothing') . ($response ? ' ' . substr($response, 0, 200) : ''));
            throw new ApiError(502, 'content-store-failed', "The content store answered " . ($status ?: 'nothing') . " for $method $this->root/$path.");
        }
        return [$status, $response];
    }

    private function url(string $path): string
    {
        $zone = Config::get('BUNNY_STORAGE_ZONE');
        if ($zone === '' || Config::get('BUNNY_STORAGE_PASSWORD') === '') {
            throw new ApiError(500, 'content-store-unconfigured', 'BUNNY_STORAGE_ZONE / BUNNY_STORAGE_PASSWORD are not set.');
        }
        $endpoint = rtrim(Config::get('BUNNY_STORAGE_ENDPOINT'), '/');
        $origin = preg_match('#^https?://#', $endpoint) ? $endpoint : "https://$endpoint";
        $segments = array_map('rawurlencode', explode('/', "{$this->root}/$path"));
        return "$origin/" . rawurlencode($zone) . '/' . implode('/', $segments);
    }
}
