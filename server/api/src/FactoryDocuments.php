<?php
declare(strict_types=1);

/** Factory Library documents live in the same immutable version receipts as their providers. */
final class FactoryDocuments
{
    /** Check the exact packaged document bytes and all provider and preset references before installation. */
    public static function preflight(stdClass $manifest, string $root, array $plugins): void
    {
        $instruments = $manifest->instruments ?? [];
        $presets = $manifest->presets ?? null;
        if (!is_array($instruments) || !is_array($presets)) throw new RuntimeException('Invalid factory documents.');
        $types = [];
        foreach ($plugins as [$item]) $types[$item->type] = $item->id;
        $documents = [];
        foreach (['instrument' => $instruments, 'preset' => $presets] as $kind => $items) {
            foreach ($items as $item) {
                $id = $item->id ?? '';
                if (!is_string($id) || !preg_match('/^' . Plugins::ID . '$/D', $id) ||
                    isset($documents[$id]) || isset($plugins[$id]) || ($item->kind ?? null) !== $kind ||
                    !is_string($item->label ?? null) || trim($item->label) === '' ||
                    !is_int($item->revision ?? null) || $item->revision < 1 ||
                    ($item->entry ?? null) !== "{$kind}s/$id.json" || !is_string($item->text ?? null) ||
                    !is_array($item->requires ?? null) || hash('sha256', $item->text) !== ($item->sha256 ?? null)) {
                    throw new RuntimeException("Invalid factory $kind: $id.");
                }
                $bytes = file_get_contents("$root/$item->entry");
                if ($bytes === false || $bytes !== $item->text) throw new RuntimeException("Factory document digest mismatch: $item->entry.");
                $value = json_decode($bytes, false, 512, JSON_THROW_ON_ERROR);
                if (!$value instanceof stdClass || ($value->name ?? null) !== $item->label) {
                    throw new RuntimeException("Invalid factory document: $item->entry.");
                }
                $references = [];
                foreach ($item->requires as $ref) {
                    $reference = self::ref($ref);
                    if ($reference === null || isset($references[$reference])) throw new RuntimeException("Invalid factory dependency in $item->entry.");
                    $references[$reference] = true;
                }
                if ($kind === 'instrument') {
                    Assets::instrumentDocument($bytes);
                    if (!(($value->graph->modules ?? null) instanceof stdClass) || !(($value->controls ?? null) instanceof stdClass)) {
                        throw new RuntimeException("Invalid factory graph in $item->entry.");
                    }
                    $expected = [];
                    foreach ($value->graph->modules as $at => $module) {
                        $type = $module->module ?? '';
                        if (isset($types[$type])) {
                            if (self::ref($module->providerRef ?? null) !== $types[$type]) {
                                throw new RuntimeException("Factory provider identity differs at $item->entry.modules.$at.");
                            }
                            $expected[$types[$type]] = true;
                        } elseif ($type !== 'bus') {
                            throw new RuntimeException("Unknown factory provider $type at $item->entry.modules.$at.");
                        }
                    }
                    if (array_diff_key($references, $expected) || array_diff_key($expected, $references)) {
                        throw new RuntimeException("Factory dependencies differ from the graph in $item->entry.");
                    }
                } else {
                    $target = self::ref($item->target ?? null);
                    if ($target === null || array_keys($references) !== [$target] || self::ref($value->instrument ?? null) !== $target ||
                        !isset($documents[$target]) || $documents[$target][0]->kind !== 'instrument' ||
                        !(($value->values ?? null) instanceof stdClass)) {
                        throw new RuntimeException("Invalid factory preset target in $item->entry.");
                    }
                    $controls = $documents[$target][1]->controls;
                    foreach ($value->values as $control => $setting) {
                        $spec = $controls->$control->spec ?? null;
                        if ((!is_int($setting) && !is_float($setting)) || ($spec->signal ?? null) !== 'control' ||
                            $setting < ($spec->min ?? 0) || $setting > ($spec->max ?? 1) ||
                            (($spec->integer ?? false) && floor($setting) !== (float) $setting)) {
                            throw new RuntimeException("Invalid factory preset value at $item->entry.values.$control.");
                        }
                    }
                }
                $documents[$id] = [$item, $value];
            }
        }
    }

    private static function ref(mixed $value): ?string
    {
        return Logic::soundProviderRef($value) && $value->kind === 'factory' ? $value->item : null;
    }

    private static function documents(stdClass $manifest): array
    {
        $items = [];
        foreach (array_merge($manifest->instruments ?? [], $manifest->presets ?? []) as $item) $items[$item->id] = $item;
        return $items;
    }

    public static function verifyUpdate(string $experience, stdClass $previous, stdClass $next): void
    {
        $incoming = self::documents($next);
        foreach (self::documents($previous) as $id => $old) {
            $new = $incoming[$id] ?? null;
            if (!$new) {
                $references = self::references($experience, $previous, $id);
                if ($references) throw new ApiError(409, 'factory-document-in-use', "The update would remove $id.", ['references' => $references]);
                continue;
            }
            if ($old->kind !== $new->kind || $old->revision > $new->revision ||
                ($old->revision === $new->revision && $old->sha256 !== $new->sha256) ||
                self::ref($old->target ?? null) !== self::ref($new->target ?? null)) {
                throw new ApiError(409, 'factory-document-revision', "The update would change an existing identity or revision of $id.");
            }
        }
    }

    /** Follow document dependency edges to pending authored, Library and history roots. */
    public static function references(string $experience, stdClass $manifest, string $id, ?string $type = null): array
    {
        $documents = self::documents($manifest);
        $seen = [$id => true];
        $queue = [$id];
        $paths = Plugins::factoryUses($experience, $id, $type);
        while ($queue) {
            $dependency = array_pop($queue);
            foreach ($documents as $document) {
                if (isset($seen[$document->id])) continue;
                $requires = array_map(static fn($ref) => $ref->item, $document->requires);
                if (!in_array($dependency, $requires, true)) continue;
                $seen[$document->id] = true;
                $queue[] = $document->id;
                $paths = array_merge($paths, Plugins::factoryUses($experience, $document->id));
            }
        }
        // Releases predating frozen closures have no reference inventory that permits safe collection.
        foreach (Db::run('SELECT env, build FROM experience_versions WHERE experience_id=:e', ['e'=>$experience]) as $edition) {
            $paths[] = "edition/$edition[env]/$edition[build]";
        }
        return array_values(array_unique($paths));
    }

    private static function active(string $experience, string $bundle): ?stdClass
    {
        $version = Db::value('SELECT version FROM factory_installs WHERE experience_id=:e AND bundle_id=:b', ['e'=>$experience, 'b'=>$bundle]);
        return $version === null ? null : FactoryPlugins::installedManifest($bundle, $version);
    }

    private static function summary(stdClass $manifest, stdClass $item): array
    {
        return [
            'id' => "factory:$manifest->id:$item->id", 'ref' => ['kind' => 'factory', 'bundle' => $manifest->id, 'item' => $item->id],
            'kind' => $item->kind, 'label' => $item->label, 'version' => $item->revision, 'bundleVersion' => $manifest->version,
            'author' => $manifest->provenance->{$item->provenance}->author ?? $manifest->author,
            'sha256' => $item->sha256, 'requires' => $item->requires,
            ...($item->kind === 'preset' ? ['target' => $item->target] : []),
        ];
    }

    public static function list(string $experience, string $bundle): never
    {
        Editor::user();
        Experiences::exists($experience);
        Http::json(200, ['documents' => self::summaries($experience, $bundle)]);
    }

    public static function summaries(string $experience, string $bundle = 'osct'): array
    {
        $manifest = self::active($experience, $bundle);
        $items = $manifest ? self::documents($manifest) : [];
        return array_values(array_map(fn($item) => self::summary($manifest, $item), $items));
    }

    public static function presetsForInstrument(string $experience, string $bundle, string $item): array
    {
        return array_values(array_filter(self::summaries($experience, $bundle),
            static fn($document) => $document['kind'] === 'preset' && self::ref($document['target']) === $item));
    }

    /** Resolve a pinned definition from immutable, verified receipts. The reader receives frozen publication data. */
    public static function resolve(string $experience, string $bundle, string $id, ?int $revision = null): array
    {
        $manifest = self::active($experience, $bundle);
        $item = $manifest ? self::documents($manifest)[$id] ?? null : null;
        if (!$item) throw new ApiError(404, 'factory-document-not-found', "No installed factory document $bundle/$id.");
        if ($revision !== null && $item->revision !== $revision) {
            $versions = Db::run('SELECT version FROM factory_versions WHERE bundle_id=:b', ['b'=>$bundle])->fetchAll(PDO::FETCH_COLUMN);
            $found = null;
            foreach ($versions as $version) {
                if (version_compare($version, $manifest->version, '>=')) continue;
                $historical = FactoryPlugins::installedManifest($bundle, $version);
                $candidate = self::documents($historical)[$id] ?? null;
                if (($candidate->revision ?? null) !== $revision) continue;
                if ($found && $candidate->sha256 !== $found[1]->sha256) throw new ApiError(409, 'factory-document-revision', "Ambiguous factory document $id revision $revision.");
                if (!$found || version_compare($historical->version, $found[0]->version, '>')) $found = [$historical, $candidate];
            }
            if (!$found) throw new ApiError(404, 'factory-document-revision', "No installed revision $revision of $bundle/$id.");
            [$manifest, $item] = $found;
        }
        if (hash('sha256', $item->text) !== $item->sha256) throw new ApiError(409, 'factory-document-digest', "Stored factory document $id differs from its digest.");
        return self::summary($manifest, $item) + ['definition' => json_decode($item->text, false, 512, JSON_THROW_ON_ERROR)];
    }

    public static function get(string $experience, string $bundle, string $id): never
    {
        Editor::user();
        Experiences::exists($experience);
        $revision = $_GET['version'] ?? null;
        if ($revision !== null && (!is_string($revision) || !preg_match('/^[1-9][0-9]*$/D', $revision) || (string)(int)$revision !== $revision)) {
            throw new ApiError(400, 'factory-document-revision', 'Send a positive document version.');
        }
        Http::json(200, self::resolve($experience, $bundle, $id, $revision === null ? null : (int)$revision));
    }

    public static function instrumentDefinition(string $experience, string $bundle, string $id, int $version): ?stdClass
    {
        try {
            $receipt = self::resolve($experience, $bundle, $id, $version);
        } catch (ApiError $error) {
            if ($error->status === 404) return null;
            throw $error;
        }
        return $receipt['kind'] === 'instrument' ? $receipt['definition'] : null;
    }

    public static function cloneInstrument(string $experience, string $bundle, string $id): never
    {
        $user = Editor::user();
        Experiences::exists($experience);
        $body = Http::bodyObject();
        $version = $body->version ?? null;
        if (!is_int($version) || $version < 1) throw new ApiError(400, 'factory-document-revision', 'Send the instrument version to clone.');
        $document = self::resolve($experience, $bundle, $id);
        if ($document['version'] !== $version) throw new ApiError(409, 'factory-document-revision', 'Reopen the changed instrument before cloning.');
        if ($document['kind'] !== 'instrument') throw new ApiError(409, 'factory-instrument-required', 'Select an instrument to clone.');
        $definition = $document['definition'];
        $definition->name = mb_substr($definition->name, 0, 90) . ' copy';
        $asset = Assets::cloneFactoryInstrument($experience, $definition->name . '.instrument', Editor::encode($definition), $user,
            static function () use ($experience, $bundle, $id, $version, $document): void {
                FactoryPlugins::lock($experience);
                $current = self::resolve($experience, $bundle, $id);
                if ($current['version'] !== $version || $current['sha256'] !== $document['sha256']) {
                    throw new ApiError(409, 'factory-document-revision', 'The factory instrument changed.');
                }
                Experiences::touchExperience($experience);
            });
        Http::json(201, ['asset' => $asset, 'origin' => $document['ref'], 'version' => 1]);
    }
}
