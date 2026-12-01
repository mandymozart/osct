<?php
declare(strict_types=1);

/** Installed identities come from the installer transaction. Transfer metadata identifies ancestry only. */
final class FactoryPlugins
{
    public static function lock(string $experience): void
    {
        Db::value('SELECT id FROM experiences WHERE id = :id' . Db::forUpdate(), ['id' => $experience]);
    }

    private static function originals(string $experience): array
    {
        $rows = Db::run('SELECT o.plugin_id, o.item_id, i.bundle_id, i.version, i.author
            FROM factory_originals o JOIN factory_installs i ON o.experience_id=i.experience_id AND o.bundle_id=i.bundle_id
            WHERE o.experience_id=:e',
            ['e' => $experience])->fetchAll();
        $result = [];
        $packages = [];
        foreach ($rows as $row) {
            $key = $row['bundle_id'] . '/' . $row['version'];
            if (!isset($packages[$key])) {
                $manifest = self::installedManifest($row['bundle_id'], $row['version']);
                $packages[$key] = [$manifest, array_column($manifest->plugins, null, 'id')];
            }
            [$manifest, $items] = $packages[$key];
            $item = $items[$row['item_id']] ?? null;
            if (!$item) throw new ApiError(409, 'factory-ancestor', "Unknown installed factory item $key/$row[item_id].");
            $author = isset($item->provenance) ? ($manifest->provenance->{$item->provenance}->author ?? $row['author']) : $row['author'];
            $result[$row['plugin_id']] = [$item, $row['bundle_id'], $row['version'], $author];
        }
        return $result;
    }

    private static function ancestor(string $bundle, string $version, string $id, ?array $receipt = null): stdClass
    {
        if ($bundle !== 'osct') throw new ApiError(409, 'factory-ancestor', 'Unknown factory bundle.');
        $receipt ??= Db::one('SELECT manifest_json,digest FROM factory_versions WHERE bundle_id=:b AND version=:v', ['b'=>$bundle,'v'=>$version]);
        foreach (self::manifest($bundle,$version,$receipt)->plugins as $item) if ($item->id === $id) return $item;
        throw new ApiError(409, 'factory-ancestor', "Unknown factory item $bundle $version / $id.");
    }

    public static function installedManifest(string $bundle, string $version): stdClass
    {
        $receipt = Db::one('SELECT manifest_json,digest FROM factory_versions WHERE bundle_id=:b AND version=:v', ['b'=>$bundle,'v'=>$version]);
        return self::manifest($bundle, $version, $receipt);
    }

    private static function manifest(string $bundle, string $version, ?array $receipt): stdClass
    {
        $raw = $receipt['manifest_json'] ?? self::packageManifest($receipt['digest'] ?? null);
        $manifest = json_decode($raw);
        if ($manifest->id === $bundle && $manifest->version === $version && (!$receipt || hash('sha256', $raw) === $receipt['digest'])) return $manifest;
        throw new ApiError(409, 'factory-ancestor', "Missing verified factory package $bundle $version.");
    }

    /** Resolve a pre-#421 receipt even when a later package ships in the active slot. */
    public static function packageManifest(?string $digest): string
    {
        $root = __DIR__ . '/factory/osct';
        $current = file_get_contents("$root/manifest.json");
        if ($digest === null || hash('sha256', $current) === $digest) return $current;
        if (preg_match('/^[a-f0-9]{64}$/D', $digest)) {
            $file = __DIR__ . '/factory-history/' . $digest . '.json';
            if (is_file($file)) {
                $raw = file_get_contents($file);
                if ($raw !== false && hash('sha256', $raw) === $digest) return $raw;
            }
        }
        throw new ApiError(409, 'factory-ancestor', 'The pinned historical manifest is unavailable.');
    }

    public static function requireEditable(string $experience, string $id, ?string $path = null): void
    {
        $reserved = Db::value('SELECT item_id FROM factory_originals WHERE experience_id=:e AND plugin_id=:p', ['e'=>$experience,'p'=>$id]) !== null;
        if (!$reserved) {
            // A damaged pre-protection install may already have lost its row. History cannot recreate that ID as a project.
            $installs = Db::run('SELECT i.bundle_id,i.version,v.digest,v.manifest_json FROM factory_installs i JOIN factory_versions v
                ON i.bundle_id=v.bundle_id AND i.version=v.version WHERE i.experience_id=:e',['e'=>$experience])->fetchAll();
            foreach ($installs as $install) {
                $manifest = self::manifest($install['bundle_id'],$install['version'],$install);
                foreach ($manifest->plugins as $item) {
                    if ($item->id === $id && Db::value('SELECT plugin_id FROM factory_originals WHERE experience_id=:e AND bundle_id=:b AND item_id=:id',
                        ['e'=>$experience,'b'=>$install['bundle_id'],'id'=>$id]) === null) $reserved = true;
                }
            }
        }
        if ($reserved) throw new ApiError(409, 'factory-original', 'Clone the installed factory plugin to edit it.', ['plugin'=>$id,'path'=>$path]);
    }

    public static function verifySource(?array $row, stdClass $item): array
    {
        if (!$row || hash('sha256', $row['source']) !== $item->sourceSha256) throw new ApiError(409, 'factory-original-conflict', 'Installed factory source changed.');
        $files = [['name'=>'index.ts','text'=>$row['source']]];
        FactoryInstaller::verifyOriginal($row, $item, $files);
        return $files;
    }

    /** Only an installed original with intact bytes and receipt is eligible for unattended auto-load. */
    public static function verifiedOriginals(string $experience, array $rows): array
    {
        $owned = self::originals($experience);
        $result = [];
        foreach ($rows as $row) {
            if (!isset($owned[$row['id']])) continue;
            [$item, $bundle, $version, $author] = $owned[$row['id']];
            self::verifySource($row,$item);
            $result[$row['id']] = [
                'factoryCodeHash' => $item->codeSha256,
                'factory' => ['bundle' => $bundle, 'version' => $version, 'author' => $item->author ?? $author,
                    'item' => $item->id, 'label' => $item->label, 'type' => $item->type],
            ];
        }
        return $result;
    }

    /** Exact provider receipt for a frozen draft or publication closure. */
    public static function resolveProvider(string $experience, string $bundle, string $itemId, string $type, ?string $version = null): array
    {
        foreach (self::originals($experience) as $id => [$item, $ownerBundle, $installed]) {
            if ($bundle !== $ownerBundle || $itemId !== $item->id) continue;
            if ($item->type !== $type || ($version !== null && $installed !== $version)) {
                throw new ApiError(409, 'factory-provider-binding', "Factory item $bundle/$itemId does not supply $type at the pinned version.");
            }
            $row = Db::one('SELECT * FROM plugins WHERE experience_id=:e AND id=:id', ['e'=>$experience, 'id'=>$id]);
            $files = self::verifySource($row, $item);
            $saved = Plugins::currentRecord($row);
            return [
                'ref' => ['kind' => 'factory', 'bundle' => $bundle, 'item' => $itemId],
                'id' => $id, 'type' => $type, 'bundleVersion' => $installed,
                'sourceSha256' => $item->sourceSha256, 'sourceRevision' => $saved->sourceRevision,
                'codeHash' => $saved->codeHash, 'spec' => $item->spec, 'files' => $files,
            ];
        }
        throw new ApiError(409, 'factory-provider-binding', "Factory provider $bundle/$itemId is not installed.");
    }

    /**
     * Installed originals whose type is a built-in sound module (the 1.0.0 `lfo` and `sampler`, kept byte-for-byte in the
     * package): they only name the built-in – #459 "the factory bundle ships a single sampler, the existing OSCT `sampler`".
     * Never an executable provider: the stage does not run them, a publish does not carry them, a closure never roots them.
     * @return array<string, true> plugin id → true
     */
    public static function builtInOriginals(string $experience): array
    {
        $result = [];
        foreach (self::originals($experience) as $id => [$item]) {
            if (in_array($item->type, Editor::SOUND_MODULE_TYPES, true)) $result[$id] = true;
        }
        return $result;
    }

    public static function checkReport(string $experience, array $row, stdClass $body): bool
    {
        $id = $row['id'];
        $originals = self::originals($experience);
        if (isset($originals[$id])) {
            [$item] = $originals[$id];
            self::verifySource($row, $item);
            $expected = json_decode($row['sound_record_json']);
            if ($body->sourceRevision !== $expected->sourceRevision || $body->codeHash !== $expected->codeHash ||
                !Experiences::sameInterface($body->soundModules, $expected->soundModules)) {
                throw new ApiError(409, 'factory-registration', 'Registration differs from the installed factory executable.');
            }
            return true;
        }
        foreach ($originals as [$item]) {
            if (property_exists($body->soundModules, $item->type)) throw new ApiError(409, 'factory-registration', "The factory owns $item->type.");
        }
        foreach (self::lineages($experience) as $owner => $lineage) {
            if ($owner !== $id && property_exists($body->soundModules, $lineage->projectType)) throw new ApiError(409, 'clone-registration', 'Another project clone owns this registration.');
        }
        return false;
    }

    /** False for a built-in-typed original (`builtInOriginals`): the publish leaves it out instead of carrying it. */
    public static function checkPublish(string $experience, string $id, string $code, stdClass $plugin): bool
    {
        if (isset(self::builtInOriginals($experience)[$id])) return false;
        $row = Db::one('SELECT * FROM plugins WHERE experience_id=:e AND id=:p', ['e'=>$experience,'p'=>$id]);
        self::checkReport($experience, $row, (object) [
            'sourceRevision'=>$plugin->registrationRevision ?? null, 'codeHash'=>hash('sha256', $code),
            'soundModules'=>$plugin->registered->soundModules ?? new stdClass(),
        ]);
        return true;
    }

    private static function lineages(string $experience): array
    {
        $rows = Db::run('SELECT id, factory_lineage_json FROM plugins WHERE experience_id=:e AND factory_lineage_json IS NOT NULL', ['e'=>$experience])->fetchAll(PDO::FETCH_KEY_PAIR);
        return array_map(static fn(string $json) => json_decode($json), $rows);
    }

    public static function makeClone(string $experience, string $original): never
    {
        $user = Editor::user();
        $result = Db::transaction(function () use ($experience, $original, $user) {
            self::lock($experience);
            $originals = self::originals($experience);
            $owned = $originals[$original] ?? null;
            if (!$owned) throw new ApiError(409, 'factory-original-required', 'Select an installed factory original.');
            [$item,$bundle,$version] = $owned;
            $rows = Db::run('SELECT * FROM plugins WHERE experience_id=:e', ['e'=>$experience])->fetchAll();
            $ids = []; $types = [];
            foreach ($rows as $row) {
                $ids[$row['id']] = true;
                if ($row['id'] === $original) $files = self::verifySource($row, $item);
                $record = Plugins::currentRecord($row);
                if (!isset($originals[$row['id']]) && !(($record->soundModules ?? null) instanceof stdClass)) {
                    throw new ApiError(409, 'factory-project-conflict', 'Project registration is pending: ' . $row['id']);
                }
                foreach ((array)($record->soundModules ?? []) as $type => $_) $types[$type] = true;
            }
            foreach (self::lineages($experience) as $lineage) $types[$lineage->projectType] = true;
            $declared = Editor::decode(Db::value('SELECT plugins_json FROM experiences WHERE id=:e',['e'=>$experience]));
            foreach ($declared as $plugin) {
                $ids[$plugin->id] = true;
                $registered = Editor::recorded([$plugin]);
                if ($registered === null) throw new ApiError(409, 'factory-project-conflict', 'Imported registrations are unknown: ' . $plugin->id);
                foreach ($registered['soundModules'] as $type) $types[$type] = true;
            }
            for ($n=1; ; $n++) {
                $id = "$original-copy-$n";
                $type = $item->type . 'Copy' . $n;
                if (!isset($ids[$id]) && !isset($types[$type])) break;
            }
            if (!isset($files)) throw new ApiError(409, 'factory-original-conflict', 'Installed source is missing.');
            $files[0]['text'] = self::rewrite($item, $files[0]['text'], $type);
            Plugins::save($experience,$id,$files,$user);
            $lineage = (object)['bundle'=>$bundle,'version'=>$version,'item'=>$item->id,'originalType'=>$item->type,'sourceSha256'=>$item->sourceSha256,'projectType'=>$type];
            self::saveLineage($experience,$id,$lineage);
            return ['id'=>$id,'lineage'=>$lineage];
        });
        Http::json(201,$result);
    }

    /** Offsets of the direct registration argument in each vetted TypeScript syntax tree, keyed by exact source bytes. */
    public static function rewrite(stdClass $item, string $source, string $type): string
    {
        $positions = [
            'd3309ea48f4f7059b63491b18d9106ca03ed2d651cd75156edd4b0ce18347855'=>1052,
            'cb61641d380c6600a24edf91dff4b1146555b865ef126a52e9c6d8eea726b9ec'=>6280,
            '5f3e7c060280bc2e6605230e68784eb023a60af04ef3f740200a47f8bb2aaaef'=>823,
        ];
        $at = $item->registrationOffset ?? $positions[$item->sourceSha256] ?? null;
        if (!is_int($at) || $at < 1 || hash('sha256',$source) !== $item->sourceSha256 ||
            substr($source,$at - 1,strlen($item->type) + 2) !== '"' . $item->type . '"') {
            throw new ApiError(409,'factory-clone-source','No verified registration rewrite for this source version.');
        }
        return substr_replace($source,$type,$at,strlen($item->type));
    }

    /** Preflight an editable transfer. Exact originals are supplied locally by the installer, including their code. */
    public static function importPlan(string $experience, array $parts, array $sources, array $lineages): array
    {
        $owned = self::originals($experience);
        $types = [];
        foreach ($owned as $id => [$item]) $types[$item->type] = $id;
        $claims = self::lineages($experience);
        foreach ($lineages as $id => $lineage) {
            if (!$lineage instanceof stdClass) throw new ApiError(409,'clone-ancestor','Invalid clone ancestry.');
            $keys = ['bundle','version','item','originalType','sourceSha256','projectType'];
            if (array_diff(array_keys((array)$lineage),$keys)) throw new ApiError(409,'clone-ancestor','Unexpected ancestry fields.');
            foreach ($keys as $key) if (!is_string($lineage->$key ?? null)) throw new ApiError(409,'clone-ancestor','Incomplete clone ancestry.');
            $ancestor = self::ancestor($lineage->bundle,$lineage->version,$lineage->item);
            if ($ancestor->sourceSha256 !== $lineage->sourceSha256 || $ancestor->type !== $lineage->originalType ||
                !preg_match('/-copy-([1-9][0-9]*)$/D',$id,$suffix) || $lineage->projectType !== $ancestor->type . 'Copy' . $suffix[1] ||
                isset($owned[$id]) || $id === $ancestor->id) throw new ApiError(409,'clone-ancestor','Contradictory factory ancestry.');
            $exists = Db::value('SELECT id FROM plugins WHERE experience_id=:e AND id=:id',['e'=>$experience,'id'=>$id]);
            if ($exists !== null && !Experiences::sameInterface($claims[$id] ?? null,$lineage)) throw new ApiError(409,'clone-ancestor','An existing project item has different ancestry.');
            $claims[$id] = $lineage;
        }
        foreach ($claims as $id => $claim) {
            if (isset($types[$claim->projectType]) && $types[$claim->projectType] !== $id) throw new ApiError(409,'clone-registration','Project registration collision.');
            $types[$claim->projectType] = $id;
        }
        if ($lineages) {
            foreach (Db::run('SELECT id,sound_record_json FROM plugins WHERE experience_id=:e',['e'=>$experience])->fetchAll() as $row) {
                $record = json_decode((string)$row['sound_record_json']);
                foreach ((array)($record->soundModules ?? []) as $type => $_) {
                    if (isset($types[$type]) && $types[$type] !== $row['id']) throw new ApiError(409,'clone-registration','A saved project provider already claims this type.');
                }
            }
        }
        foreach ($owned as $id => [$item]) {
            if (!isset($sources[$id])) continue;
            $row = Db::one('SELECT * FROM plugins WHERE experience_id=:e AND id=:id',['e'=>$experience,'id'=>$id]);
            if ($sources[$id] !== self::verifySource($row,$item)) throw new ApiError(409,'factory-original','Imported source differs from installed original: ' . $id);
            unset($sources[$id]);
        }
        $declared = [];
        foreach ($parts['plugins'] as $plugin) {
            if (isset($owned[$plugin->id])) {
                // A compiled URL is not proof of its bytes. Discard it only with a verified local source counterpart.
                $item = $owned[$plugin->id][0];
                if (!Experiences::sameInterface($plugin->registered->soundModules ?? null,(object)[$item->type=>$item->spec]) ||
                    basename(parse_url($plugin->src ?? '',PHP_URL_PATH) ?: '') !== 'plugin-' . substr($item->codeSha256,0,12) . '.js') {
                    throw new ApiError(409,'factory-registration','Imported executable conflicts with an installed original.');
                }
                continue;
            }
            if ($types && !($plugin->registered ?? null) instanceof stdClass) throw new ApiError(409,'factory-registration','Unverified imported registration.');
            foreach ((array)($plugin->registered->soundModules ?? []) as $type => $_) {
                if (isset($types[$type]) && $types[$type] !== $plugin->id) throw new ApiError(409,'factory-registration','Imported declaration shadows a reserved type.');
            }
            if (isset($lineages[$plugin->id])) continue; // Destination compiles and approves its own editable source.
            $declared[] = $plugin;
        }
        $parts['plugins'] = $declared;
        return [$parts,$sources];
    }

    public static function rememberLineage(string $change, ?string $lineage): void
    {
        if ($lineage !== null) Db::run('UPDATE changes SET plugin_lineage_json=:lineage WHERE id=:change',['lineage'=>$lineage,'change'=>$change]);
    }

    public static function restoreLineage(string $experience, string $id, stdClass $lineage): void
    {
        self::saveLineage($experience,$id,$lineage);
        // Restoration is in Reverts' transaction. A claimed type or missing ancestor aborts the entire set.
        $declared = Editor::decode(Db::value('SELECT plugins_json FROM experiences WHERE id=:e',['e'=>$experience]));
        self::importPlan($experience,['plugins'=>$declared],[],[$id=>$lineage]);
    }

    public static function saveLineage(string $experience, string $id, stdClass $lineage): void
    {
        Db::run('UPDATE plugins SET factory_lineage_json=:lineage WHERE experience_id=:e AND id=:p',
            ['lineage'=>Editor::encode($lineage),'e'=>$experience,'p'=>$id]);
    }
}
