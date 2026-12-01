<?php
declare(strict_types=1);

/** The reader and the editor use the same committed release record for managed editions. */
final class LibraryRelease
{
    public static function row(string $experience, string $env): ?array
    {
        return Db::one('SELECT * FROM experience_releases WHERE experience_id = :experience AND env = :env',
            ['experience' => $experience, 'env' => $env]);
    }

    private static function edition(string $experience, string $env, string $build): ?array
    {
        $stored = Db::value('SELECT receipt_json FROM library_editions WHERE experience_id = :experience AND env = :env AND build = :build',
            ['experience' => $experience, 'env' => $env, 'build' => $build]);
        return $stored === null ? null : json_decode((string) $stored, true, 512, JSON_THROW_ON_ERROR);
    }

    /** Legacy releases can be the CAS baseline on the first managed publish. */
    public static function generation(string $experience, string $env): ?string
    {
        $row = self::row($experience, $env);
        if ($row) return $row['generation'];
        $latest = ContentStore::for($env, $experience)->get('latest.json');
        return $latest === null ? null : hash('sha256', $latest);
    }

    /** Map validated public paths onto committed files. Hidden staging paths have no content route. */
    public static function delivery(string $experience, string $env, string $path): ?array
    {
        if ($path === 'latest.json' || $path === 'versions.json') {
            $row = self::row($experience, $env);
            return $row === null ? null : ['bytes' => $row[$path === 'latest.json' ? 'manifest_json' : 'index_json']];
        }
        if (!preg_match('#^([0-9a-f]{12})/(.+)$#D', $path, $match)) return null;
        $edition = self::edition($experience, $env, $match[1]);
        if (!$edition) return null;
        $sha256 = $edition['files'][$match[2]] ?? null;
        if (!$sha256) return ['bytes' => null];
        $staged = ContentStore::for($env, $experience)->get(self::stagePath($edition['stage']) . '/' . $match[2]);
        if ($staged === null || !hash_equals($sha256, hash('sha256', $staged))) {
            throw new ApiError(502, 'edition-integrity', 'The committed edition file failed its digest check.');
        }
        return ['bytes' => $staged];
    }

    public static function stagePath(string $stage): string
    {
        return "_library/$stage";
    }

    public static function activate(string $experience, string $env, array $version, string $at, ?array $prepared): void
    {
        Db::transaction(function () use ($experience, $env, $version, $at, $prepared): void {
            $row = Experiences::experienceRow($experience, true, true);
            if ($prepared && ((int) $row['closure_revision'] !== $prepared['receipt']['revision']
                || self::generation($experience, $env) !== $prepared['receipt']['pointer'])) {
                throw new ApiError(409, 'stale-publish-inputs', 'The saved draft or active release changed while this edition was being prepared.');
            }
            $store = ContentStore::for($env, $experience);
            $release = self::row($experience, $env);
            $existing = self::edition($experience, $env, $version['build']);
            if ($existing && $existing['hash'] !== $version['hash']) {
                throw new ApiError(409, 'edition-collision', "Build {$version['build']} already names another edition.");
            }
            if ($prepared && !$existing) {
                $existing = $prepared + ['hash' => $version['hash']];
                Db::run('INSERT INTO library_editions (experience_id, env, build, receipt_json) VALUES (:experience, :env, :build, :receipt)',
                    ['experience' => $experience, 'env' => $env, 'build' => $version['build'], 'receipt' => Editor::encode($existing)]);
            }
            $rawIndex = $release['index_json'] ?? $store->get('versions.json');
            $index = $rawIndex === null ? [] : json_decode($rawIndex, true);
            if (!is_array($index)) throw new ApiError(502, 'content-store-failed', 'The existing edition index is unreadable.');
            $data = ['experience' => $experience, 'env' => $env, 'generation' => Db::uuid(),
                'index' => Editor::encode(ContentStore::activate($index, $version, $at, $prepared !== null, $experience), true),
                'manifest' => Editor::encode(ContentVersion::manifest($version, $at, $experience), true)];
            $sql = $release
                ? 'UPDATE experience_releases SET generation = :generation, index_json = :index, manifest_json = :manifest WHERE experience_id = :experience AND env = :env'
                : 'INSERT INTO experience_releases (experience_id, env, generation, index_json, manifest_json) VALUES (:experience, :env, :generation, :index, :manifest)';
            Db::run($sql, $data);
        });
    }
}
