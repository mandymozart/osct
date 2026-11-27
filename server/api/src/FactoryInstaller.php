<?php
declare(strict_types=1);

/** Explicit installation boundary for a validated server package. Activation is part of the content migration. */
final class FactoryInstaller
{
    private function __construct() {}

    public static function install(string $experience, bool $update = false): void
    {
        $user = Editor::user();
        $root = __DIR__ . '/factory/osct';
        $raw = file_get_contents("$root/manifest.json");
        if ($raw === false) throw new RuntimeException('Factory manifest missing.');
        $manifest = json_decode($raw, false, 512, JSON_THROW_ON_ERROR);
        if ($manifest->id !== 'osct' || !preg_match('/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/D', $manifest->version)
            || $manifest->presets !== [] || !$manifest->plugins) throw new RuntimeException('Invalid factory bundle.');
        $items = [];
        $types = [];
        foreach ($manifest->plugins as $item) {
            if (!preg_match('/^' . Plugins::ID . '$/D', $item->id) || $item->entry !== "plugins/$item->id/index.ts"
                || $item->kind !== 'plugin' || !preg_match('/^[a-z][a-zA-Z0-9]*$/D', $item->type)
                || !preg_match('/^[a-f0-9]{64}$/D', $item->codeSha256) || !(($item->spec->interface ?? null) instanceof stdClass)
                || isset($items[$item->id]) || isset($types[$item->type])) throw new RuntimeException('Invalid factory item.');
            $source = file_get_contents("$root/$item->entry");
            if ($source === false || hash('sha256', $source) !== $item->sourceSha256) throw new RuntimeException('Factory source digest mismatch.');
            [, $files] = Plugins::checkSource((object) ['id' => $item->id, 'source' => $source], $item->entry);
            $items[$item->id] = [$item, $files];
            $types[$item->type] = true;
        }

        Db::transaction(function () use ($experience, $manifest, $raw, $items, $types, $user, $update) {
            $scope = ['experience' => $experience, 'bundle' => $manifest->id];
            $lock = Db::forUpdate();
            $book = Db::one('SELECT plugins_json FROM experiences WHERE id = :experience' . $lock, ['experience' => $experience]);
            if (!$book) {
                throw new ApiError(404, 'not-found', 'No such experience.');
            }
            $version = ['bundle' => $manifest->id, 'version' => $manifest->version];
            $digest = hash('sha256', $raw);
            $insert = 'INSERT INTO factory_versions (bundle_id, version, digest, manifest_json) VALUES (:bundle, :version, :digest, :manifest)';
            Db::run($insert . (Db::isSqlite() ? ' ON CONFLICT (bundle_id, version) DO NOTHING' : ' ON DUPLICATE KEY UPDATE digest = factory_versions.digest'), $version + ['digest' => $digest, 'manifest' => $raw]);
            if (Db::value('SELECT digest FROM factory_versions WHERE bundle_id = :bundle AND version = :version' . $lock, $version) !== $digest) {
                throw new ApiError(409, 'factory-version-conflict', 'The package changed under an existing bundle version.');
            }
            foreach (Db::run('SELECT version,digest FROM factory_versions WHERE bundle_id=:bundle AND manifest_json IS NULL' . $lock, ['bundle'=>$manifest->id])->fetchAll() as $old) {
                $bytes = FactoryPlugins::packageManifest($old['digest']);
                Db::run('UPDATE factory_versions SET manifest_json=:raw WHERE bundle_id=:bundle AND version=:version AND manifest_json IS NULL',
                    ['raw'=>$bytes,'bundle'=>$manifest->id,'version'=>$old['version']]);
            }
            $installed = Db::one('SELECT version FROM factory_installs WHERE experience_id = :experience AND bundle_id = :bundle' . $lock, $scope);
            if ($installed && $installed['version'] !== $manifest->version && (!$update || version_compare($manifest->version, $installed['version'], '<='))) {
                throw new ApiError(409, 'factory-update-required', 'Choose an explicit update to a newer bundle version.');
            }
            $owned = Db::run('SELECT item_id, plugin_id FROM factory_originals WHERE experience_id = :experience AND bundle_id = :bundle' . $lock, $scope)->fetchAll(PDO::FETCH_KEY_PAIR);
            if ($installed && (array_diff_key($items, $owned) || array_diff_key($owned, $items))) {
                throw new ApiError(409, 'factory-inventory-conflict', 'Installed factory originals differ from the product inventory.');
            }
            $ownedByPlugin = array_flip($owned);
            $localIds = $installed ? $ownedByPlugin : $items;
            // A draft can run a saved source while a reader still uses the imported declaration of the same ID.
            // Inspect both inventories before a factory original could shadow either provider.
            foreach (Editor::decode($book['plugins_json']) as $plugin) {
                $registered = Editor::recorded([$plugin]);
                if (isset($localIds[$plugin->id]) || $registered === null || array_intersect($registered['soundModules'], array_keys($types))) {
                    throw new ApiError(409, 'factory-project-conflict', 'Imported plugin ID or registrations conflict with the bundle or are unknown: ' . $plugin->id);
                }
            }
            $rows = Db::run('SELECT * FROM plugins WHERE experience_id = :experience' . $lock, ['experience' => $experience])->fetchAll();
            $verify = $installed && $installed['version'] === $manifest->version;
            foreach ($rows as $row) {
                $id = $row['id'];
                if (isset($ownedByPlugin[$id])) {
                    if ($verify) {
                        [$item, $files] = $items[$ownedByPlugin[$id]];
                        self::verifyOriginal($row, $item, $files);
                    }
                    continue;
                }
                $record = Plugins::soundRecord($experience, $id);
                if (isset($localIds[$id]) || !(($record->soundModules ?? null) instanceof stdClass)
                    || array_intersect_key(get_object_vars($record->soundModules), $types)) {
                    throw new ApiError(409, 'factory-project-conflict', 'Project plugin ID or registrations conflict with the bundle or are pending: ' . $id);
                }
            }
            if ($verify) return;
            $receipt = $scope + ['version' => $manifest->version, 'author' => $manifest->author];
            if ($installed) Db::run('UPDATE factory_installs SET version = :version, author = :author WHERE experience_id = :experience AND bundle_id = :bundle', $receipt);
            else Db::run('INSERT INTO factory_installs (experience_id, bundle_id, version, author) VALUES (:experience, :bundle, :version, :author)', $receipt);
            foreach ($items as $id => [$item, $files]) {
                $plugin = $owned[$id] ?? $id;
                Plugins::saveInstalled(new self(), $experience, $plugin, $files, $user);
                Db::run('UPDATE plugins SET sound_record_json = :record WHERE experience_id = :experience AND id = :plugin',
                    ['record' => self::receipt($item, $files), 'experience' => $experience, 'plugin' => $plugin]);
                if (!$installed) Db::run('INSERT INTO factory_originals (experience_id, bundle_id, item_id, plugin_id) VALUES (:experience, :bundle, :item, :plugin)', $scope + ['item' => $id, 'plugin' => $plugin]);
            }
        });
    }

    private static function receipt(stdClass $item, array $files): string
    {
        return Editor::encode([
            'sourceRevision' => hash('sha256', Plugins::filesKey($files)),
            'codeHash' => $item->codeSha256,
            'soundModules' => (object) [$item->type => $item->spec],
        ]);
    }

    public static function verifyOriginal(array $row, stdClass $item, array $files): void
    {
        // Each validated factory entry currently consists of precisely one index.ts file.
        if ($row['source'] !== $files[0]['text'] || ($row['files_json'] !== null && $row['files_json'] !== '[]')
            || $row['sound_record_json'] !== self::receipt($item, $files)) {
            throw new ApiError(409, 'factory-original-conflict', 'Factory original differs from the installed package: ' . $row['id']);
        }
    }
}
