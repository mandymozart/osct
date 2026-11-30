<?php
declare(strict_types=1);

/** Explicit installation boundary for a validated server package. Activation is part of the content migration. */
final class FactoryInstaller
{
    private function __construct() {}

    public static function packageReceipt(): array
    {
        $raw = FactoryPlugins::packageManifest(null);
        $manifest = json_decode($raw, false, 512, JSON_THROW_ON_ERROR);
        return ['bundle' => $manifest->id, 'version' => $manifest->version, 'sha256' => hash('sha256', $raw)];
    }

    /**
     * `POST /editor/experiences/{experience}/factory/osct/install` (#478): installs the server's factory bundle into the
     * experience, or with `{ "update": true }` updates an older installed version to it – migrated content and the
     * Spatial insert need 1.4.0. Optional `expected` (`{ bundle, version, sha256 }`, `GET` answers it) pins the package.
     * Answers the installed receipt; installing the same version again changes nothing.
     */
    public static function route(string $experience): never
    {
        Editor::user();
        Experiences::exists($experience);
        $body = Http::bodyObject();
        $update = $body->update ?? false;
        if (!is_bool($update)) throw new ApiError(400, 'invalid-factory-install', 'update must be true or false.');
        $expected = null;
        if (property_exists($body, 'expected')) {
            if (!$body->expected instanceof stdClass) throw new ApiError(400, 'invalid-factory-install', 'expected must be { bundle, version, sha256 }.');
            $expected = (array) $body->expected;
        }
        self::install($experience, $update, $expected);
        $installed = Db::one('SELECT version, author FROM factory_installs WHERE experience_id = :experience AND bundle_id = :bundle',
            ['experience' => $experience, 'bundle' => 'osct']);
        Http::json(200, ['package' => self::packageReceipt(), 'installed' => $installed]);
    }

    /** `GET …/factory/osct/install`: the server's package and the experience's installed version (null: not installed) */
    public static function status(string $experience): never
    {
        Editor::user();
        Experiences::exists($experience);
        $installed = Db::one('SELECT version, author FROM factory_installs WHERE experience_id = :experience AND bundle_id = :bundle',
            ['experience' => $experience, 'bundle' => 'osct']) ?: null;
        Http::json(200, ['package' => self::packageReceipt(), 'installed' => $installed]);
    }

    public static function install(string $experience, bool $update = false, ?array $expectedPackage = null): void
    {
        $user = Editor::user();
        $root = __DIR__ . '/factory/osct';
        $raw = file_get_contents("$root/manifest.json");
        if ($raw === false) throw new RuntimeException('Factory manifest missing.');
        $manifest = json_decode($raw, false, 512, JSON_THROW_ON_ERROR);
        if ($manifest->id !== 'osct' || !preg_match('/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/D', $manifest->version)
            || !$manifest->plugins) throw new RuntimeException('Invalid factory bundle.');
        $digest = hash('sha256', $raw);
        if ($expectedPackage !== null &&
            (($expectedPackage['bundle'] ?? null) !== $manifest->id || ($expectedPackage['version'] ?? null) !== $manifest->version ||
                ($expectedPackage['sha256'] ?? null) !== $digest)) {
            throw new ApiError(409, 'factory-package-changed', 'The package differs from the prepared factory receipt.');
        }
        $items = [];
        $types = [];
        foreach ($manifest->plugins as $item) {
            if (!preg_match('/^' . Plugins::ID . '$/D', $item->id) || $item->entry !== "plugins/$item->id/index.ts"
                || $item->kind !== 'plugin' || !preg_match('/^[a-z][a-zA-Z0-9]*$/D', $item->type)
                || !preg_match('/^[a-f0-9]{64}$/D', $item->codeSha256) || !(($item->spec->interface ?? null) instanceof stdClass)
                || isset($items[$item->id]) || isset($types[$item->type])) throw new RuntimeException('Invalid factory item.');
            $source = file_get_contents("$root/$item->entry");
            if ($source === false || hash('sha256', $source) !== $item->sourceSha256) throw new RuntimeException('Factory source digest mismatch.');
            if (isset($item->registrationOffset)) FactoryPlugins::rewrite($item, $source, $item->type);
            [, $files] = Plugins::checkSource((object) ['id' => $item->id, 'source' => $source], $item->entry);
            $items[$item->id] = [$item, $files];
            $types[$item->type] = true;
        }
        FactoryDocuments::preflight($manifest, $root, $items);

        Db::transaction(function () use ($experience, $manifest, $raw, $digest, $items, $types, $user, $update) {
            $scope = ['experience' => $experience, 'bundle' => $manifest->id];
            $lock = Db::forUpdate();
            $book = Db::one('SELECT plugins_json FROM experiences WHERE id = :experience' . $lock, ['experience' => $experience]);
            if (!$book) {
                throw new ApiError(404, 'not-found', 'No such experience.');
            }
            $version = ['bundle' => $manifest->id, 'version' => $manifest->version];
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
            $previous = $installed ? FactoryPlugins::installedManifest($manifest->id, $installed['version']) : null;
            if ($previous !== null) FactoryDocuments::verifyUpdate($experience, $previous, $manifest);
            $previousItems = [];
            foreach ($previous->plugins ?? [] as $item) $previousItems[$item->id] = $item;
            if (array_diff_key($previousItems, $owned) || array_diff_key($owned, $previousItems)) {
                throw new ApiError(409, 'factory-inventory-conflict', 'Installed originals differ from their recorded inventory.');
            }
            foreach ($previousItems as $id => $previousItem) {
                if (isset($items[$id]) && $items[$id][0]->type !== $previousItem->type) {
                    throw new ApiError(409, 'factory-inventory-conflict', "The update would change the identity of $id.");
                }
            }
            $removed = array_diff_key($owned, $items);
            foreach ($previousItems as $id => $before) {
                $after = $items[$id][0] ?? null;
                if ($after && $after->sourceSha256 === $before->sourceSha256 && $after->codeSha256 === $before->codeSha256 &&
                    Experiences::sameInterface($after->spec, $before->spec)) continue;
                $references = FactoryDocuments::references($experience, $previous, $id, $before->type);
                if ($references) {
                    throw new ApiError(409, 'factory-plugin-in-use', "The update would change the pinned provider $id.", ['references' => $references]);
                }
            }
            $ownedByPlugin = array_flip($owned);
            $localIds = $ownedByPlugin + array_diff_key($items, $owned);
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
            $found = [];
            foreach ($rows as $row) {
                $id = $row['id'];
                if (isset($ownedByPlugin[$id])) {
                    $item = $previousItems[$ownedByPlugin[$id]];
                    FactoryPlugins::verifySource($row, $item);
                    $found[$id] = true;
                    continue;
                }
                $record = Plugins::soundRecord($experience, $id);
                if (isset($localIds[$id]) || !(($record->soundModules ?? null) instanceof stdClass)
                    || array_intersect_key(get_object_vars($record->soundModules), $types)) {
                    throw new ApiError(409, 'factory-project-conflict', 'Project plugin ID or registrations conflict with the bundle or are pending: ' . $id);
                }
            }
            if (array_diff_key($ownedByPlugin, $found)) throw new ApiError(409, 'factory-original-conflict', 'An installed original is missing.');
            if ($verify) return;
            foreach ($removed as $id => $plugin) {
                Db::run('DELETE FROM factory_originals WHERE experience_id=:experience AND bundle_id=:bundle AND item_id=:item', $scope + ['item'=>$id]);
                Db::run('DELETE FROM plugins WHERE experience_id=:experience AND id=:id', ['experience'=>$experience, 'id'=>$plugin]);
            }
            $receipt = $scope + ['version' => $manifest->version, 'author' => $manifest->author];
            if ($installed) Db::run('UPDATE factory_installs SET version = :version, author = :author WHERE experience_id = :experience AND bundle_id = :bundle', $receipt);
            else Db::run('INSERT INTO factory_installs (experience_id, bundle_id, version, author) VALUES (:experience, :bundle, :version, :author)', $receipt);
            foreach ($items as $id => [$item, $files]) {
                $plugin = $owned[$id] ?? $id;
                Plugins::saveInstalled(new self(), $experience, $plugin, $files, $user);
                Db::run('UPDATE plugins SET sound_record_json = :record WHERE experience_id = :experience AND id = :plugin',
                    ['record' => self::receipt($item, $files), 'experience' => $experience, 'plugin' => $plugin]);
                if (!isset($owned[$id])) Db::run('INSERT INTO factory_originals (experience_id, bundle_id, item_id, plugin_id) VALUES (:experience, :bundle, :item, :plugin)', $scope + ['item' => $id, 'plugin' => $plugin]);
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
