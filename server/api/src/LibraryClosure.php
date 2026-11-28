<?php
declare(strict_types=1);

/** Resolves the authoring Library once, at the edition boundary. Scene graphs keep their placement addresses. */
final class LibraryClosure
{
    private array $documents = [];
    private array $edges = [];
    private array $modules = [];
    private array $instrumentModules = [];

    public function __construct(private readonly string $experience) {}

    public static function hash(mixed $value): string
    {
        return hash('sha256', Editor::encode(self::canonical($value)));
    }

    private static function canonical(mixed $value): mixed
    {
        if ($value instanceof stdClass) {
            $fields = get_object_vars($value);
            ksort($fields, SORT_STRING);
            return (object) array_map(self::canonical(...), $fields);
        }
        if (!is_array($value)) return $value;
        return array_is_list($value) ? array_map(self::canonical(...), $value) : self::canonical((object) $value);
    }

    private static function fail(string $path, string $message): never
    {
        throw new ApiError(409, 'invalid-library-closure', "$path: $message");
    }

    public static function key(stdClass $ref): string
    {
        return $ref->kind === 'project' ? "project:{$ref->id}" : "factory:{$ref->bundle}:{$ref->item}";
    }

    private function document(stdClass $ref, int $revision, string $kind, string $path): stdClass
    {
        $key = self::key($ref) . "@$revision";
        $this->edges[$path] = $key;
        if (!isset($this->documents[$key])) {
            try {
                $doc = $ref->kind === 'project'
                    ? Assets::libraryDocument($this->experience, $ref->id, $kind, $revision)
                    : (method_exists(FactoryDocuments::class, 'resolve') ? FactoryDocuments::resolve($this->experience, $ref->bundle, $ref->item, $revision) : null);
                if ($doc === null || ($doc['kind'] ?? null) !== $kind) self::fail($path, "missing $kind $key");
            } catch (ApiError $error) {
                self::fail($path, "$kind $key: " . $error->getMessage());
            }
            $this->documents[$key] = (object) ['ref' => $ref, 'kind' => $kind, 'version' => $revision, 'sha256' => $doc['sha256'], 'definition' => $doc['definition']];
        }
        $doc = $this->documents[$key];
        if ($doc->kind !== $kind) self::fail($path, "expected $kind, found {$doc->kind} $key");
        return $doc;
    }

    private static function compatible(mixed $value, stdClass $spec): bool
    {
        return (is_int($value) || is_float($value)) && is_finite($value)
            && $value >= ($spec->min ?? 0) && $value <= ($spec->max ?? 1)
            && (!($spec->integer ?? false) || floor($value) === (float) $value);
    }

    private function preset(stdClass $pin, stdClass $instrument, string $path): void
    {
        $preset = $this->document($pin->ref, $pin->version, 'preset', $path);
        if (self::key($preset->definition->instrument) !== self::key($instrument->ref)) {
            self::fail($path, 'preset belongs to a different instrument');
        }
        foreach ($preset->definition->values as $id => $value) {
            $spec = $instrument->definition->controls->$id->spec ?? null;
            if ($spec instanceof stdClass && self::compatible($value, $spec)) continue;
            self::fail("$path.values.$id", 'value is incompatible with the pinned control');
        }
    }

    /** Verify the saved projection against its pinned portable graph, independent of editor-generated addresses. */
    private function placement(stdClass $sound, string $at, stdClass $binding, stdClass $doc, string $path): void
    {
        $definition = $doc->definition;
        if (($binding->sha256 ?? $doc->sha256) !== $doc->sha256) self::fail("$path.sha256", 'the definition digest changed');
        if ($binding->name !== $definition->name || $binding->output !== $definition->output) self::fail($path, 'the placement identity or output differs from the pinned definition');
        $binding->sha256 = $doc->sha256;
        $binding->ref = $doc->ref;
        $expected = new stdClass();
        $overrides = [];
        foreach ($definition->controls as $id => $control) {
            $expected->$id = (object) ['label' => $control->label, 'default' => $control->spec->default];
            $overrides[$control->target->at][$control->target->item] = true;
            if (isset($binding->values->$id) && !self::compatible($binding->values->$id, $control->spec)) {
                self::fail("$path.values.$id", 'value is incompatible with the pinned control');
            }
        }
        if (self::hash($binding->controls) !== self::hash($expected)) self::fail("$path.controls", 'controls differ from the pinned definition');
        foreach ($binding->values ?? [] as $id => $_) if (!isset($expected->$id)) self::fail("$path.values.$id", 'unknown pinned control');
        $map = [];
        $visit = function (string $local, string $placed) use (&$visit, &$map, $sound, $definition, $overrides, $path): void {
            if (isset($map[$local]) || in_array($placed, $map, true)) self::fail($path, "duplicate projected member $placed");
            $map[$local] = $placed;
            $group = $definition->graph->compounds->$local ?? null;
            if ($group) {
                $copy = $sound->compounds->$placed ?? null;
                if (!$copy || count($group->members) !== count($copy->members)) self::fail($path, "members differ at $placed");
                foreach ($group->members as $index => $child) $visit($child, $copy->members[$index]);
                return;
            }
            $module = $sound->modules->$placed ?? null;
            if (!$module) self::fail($path, "missing projected module $placed");
            $strip = static function (stdClass $source, array $controls): stdClass {
                $copy = clone $source;
                $values = array_diff_key((array) ($copy->values ?? []), $controls);
                if ($values) $copy->values = (object) $values;
                else unset($copy->values);
                return $copy;
            };
            $original = $definition->graph->modules->$local;
            if (self::hash($strip($module, $overrides[$local] ?? [])) !== self::hash($strip($original, $overrides[$local] ?? []))) {
                self::fail($path, "projected module $placed differs from the pinned graph");
            }
            $this->instrumentModules[spl_object_id($module)] = true;
        };
        $visit($definition->root, $at);
        $port = static fn(stdClass $port): stdClass => (object) [...get_object_vars($port), 'at' => $map[$port->at]];
        foreach ($definition->graph->compounds as $local => $group) {
            $expected = (object) array_map($port, get_object_vars($group->interface));
            $projected = $sound->compounds->{$map[$local]};
            if (self::hash($expected) !== self::hash($projected->interface)) self::fail($path, "projected interface differs at {$map[$local]}");
        }
        $internal = array_fill_keys(array_values($map), true);
        $expected = array_map(static fn(stdClass $link): string => self::hash((object) [
            ...get_object_vars($link), 'from' => $port($link->from), 'to' => $port($link->to),
        ]), $definition->graph->links);
        $actual = [];
        foreach ($sound->links as $link) {
            if (isset($internal[$link->from->at ?? ''], $internal[$link->to->at])) $actual[] = self::hash($link);
        }
        sort($expected);
        sort($actual);
        if ($expected !== $actual) self::fail($path, 'internal links differ from the pinned graph');
    }

    private function rules(mixed $node, array $scopes, string $path): void
    {
        if (!is_array($node) && !$node instanceof stdClass) return;
        foreach ($node as $key => $value) {
            $at = is_int($key) ? "${path}[$key]" : "$path.$key";
            if (($key === '@preset' || $key === 'preset') && $value instanceof stdClass && isset($value->at) && property_exists($value, 'preset')) {
                $instrument = $scopes[$value->at] ?? null;
                if (!$instrument) self::fail($at, "unknown instrument placement {$value->at}");
                if ($value->preset !== null) $this->preset($value->preset, $instrument, $at);
            } else $this->rules($value, $scopes, $at);
        }
    }

    /** Strip scope-local copies, resolve every persisted selection, and add the one experience catalog. */
    public function close(stdClass $config): array
    {
        $holders = ['experience' => $config->experience];
        foreach ($config->scenes as $index => $scene) $holders["scenes.$index"] = $scene;
        $scopes = [];
        foreach ($holders as $where => $holder) {
            $scope = [];
            $sound = $holder->logic->sound ?? null;
            if ($sound instanceof stdClass) {
                unset($sound->presets, $sound->instruments);
                foreach ($sound->compounds ?? [] as $at => $group) {
                    $binding = $group->instrument ?? null;
                    if (!$binding) continue;
                    $path = "$where.logic.sound.compounds.$at.instrument";
                    $ref = $binding->ref ?? (object) ['kind' => 'project', 'id' => $binding->id];
                    $instrument = $this->document($ref, $binding->revision, 'instrument', $path);
                    $scope[$at] = $instrument;
                    $this->placement($sound, $at, $binding, $instrument, $path);
                    if (isset($binding->preset)) $this->preset($binding->preset, $instrument, "$path.preset");
                    foreach ($binding->presetChoices ?? [] as $slot => $pin) if ($pin !== null) {
                        $this->preset($pin, $instrument, "$path.presetChoices.$slot");
                    }
                    foreach ($sound->links as $link) if ($link->to->at === $at && $link->to->item === '@preset') {
                        $this->dynamicPresets($instrument, "$path.presetChoices");
                        break;
                    }
                }
                foreach ($sound->modules ?? [] as $id => $module) $this->modules["$where.logic.sound.modules.$id"] = $module;
            }
            $scopes[$where] = $scope;
            $this->rules($holder->logic->rules ?? [], $scope + ($scopes['experience'] ?? []), "$where.logic.rules");
        }
        $sceneScopes = [];
        foreach ($config->scenes as $index => $scene) $sceneScopes[$scene->id] = $scopes["scenes.$index"] + ($scopes['experience'] ?? []);
        $entityScopes = [];
        foreach ($config->entries as $entry) {
            $scope = $sceneScopes[$entry->scene] ?? ($scopes['experience'] ?? []);
            $this->rules($entry, $scope, "entries.{$entry->id}");
            if (is_string($entry->entity ?? null)) $entityScopes[$entry->entity][] = $scope;
        }
        foreach ($config->entities as $id => $entity) {
            foreach ($entityScopes[$id] ?? [$scopes['experience'] ?? []] as $scope) $this->rules($entity, $scope, "entities.$id");
            $this->componentModules($entity, "entities.$id");
        }
        ksort($this->documents, SORT_STRING);
        ksort($this->edges, SORT_STRING);
        if ($this->documents) {
            $sound = ($config->experience->logic ??= (object) ['rules' => []])->sound ??= (object) ['modules' => new stdClass(), 'links' => []];
            $sound->instruments = array_values(array_filter($this->documents, static fn(stdClass $doc): bool => $doc->kind === 'instrument'));
            $sound->presets = array_values(array_filter($this->documents, static fn(stdClass $doc): bool => $doc->kind === 'preset'));
        }
        return ['edges' => (object) $this->edges, 'documents' => array_values($this->documents)];
    }

    private function componentModules(mixed $node, string $path): void
    {
        if (!is_array($node) && !$node instanceof stdClass) return;
        if ($node instanceof stdClass && ($node->type ?? null) === 'sound' && is_string($node->module ?? null)) $this->modules[$path] = $node;
        foreach ($node as $id => $child) $this->componentModules($child, "$path.$id");
    }

    /** Build the generation's single binding for each executable sound registration. */
    public function providers(array $sources, array $texts, array $declared): array
    {
        $inventory = [];
        $bindings = [];
        $roots = [];
        $types = [];
        $originals = method_exists(FactoryPlugins::class, 'verifiedOriginals')
            ? FactoryPlugins::verifiedOriginals($this->experience, Db::run('SELECT * FROM plugins WHERE experience_id = :experience',
                ['experience' => $this->experience])->fetchAll()) : [];
        foreach ($this->modules as $module) $types[$module->module] = true;
        foreach ($sources as $source) {
            $id = $source['id'];
            $record = Plugins::soundRecord($this->experience, $id);
            $registrations = Plugins::registers($texts[$id]);
            $sound = get_object_vars($record->soundModules ?? new stdClass());
            $possibleSound = $sound || !empty($registrations['soundModules']);
            unset($registrations['soundModules']);
            $independent = (bool) array_filter($registrations);
            // Preserve existing non-sound plugins, including those with dynamic registrations.
            if (!$possibleSound || $independent || array_intersect_key($sound, $types)
                || array_intersect(array_keys($types), Plugins::registers($texts[$id])['soundModules'] ?? [])) $roots[$id] = $source;
            if (!isset($roots[$id])) continue;
            foreach ($sound as $type => $spec) {
                $factory = $originals[$id]['factory'] ?? null;
                $owner = (object) ['kind' => 'project', 'id' => $id];
                $path = "plugins.$id.soundModules.$type";
                if ($factory) {
                    $owner = (object) ['kind' => 'factory', 'bundle' => $factory['bundle'], 'item' => $factory['item'] ?? $id];
                    $resolved = FactoryPlugins::resolveProvider($this->experience, $owner->bundle, $owner->item, $type);
                    if ($record->sourceRevision !== $resolved['sourceRevision'] || $record->codeHash !== $resolved['codeHash']) {
                        self::fail($path, 'factory executable revision differs from its installed receipt');
                    }
                }
                if (in_array($type, Editor::SOUND_MODULE_TYPES, true)) self::fail($path, "$type is reserved by the built-in registry");
                if (isset($bindings[$type])) self::fail($path, "$type also belongs to {$bindings[$type]['path']}");
                $bindings[$type] = ['path' => $path, 'id' => $id, 'owner' => $owner, 'sourceRevision' => $record->sourceRevision,
                    'codeHash' => $record->codeHash, 'spec' => $spec];
                $inventory[$id][$type] = $bindings[$type];
            }
        }
        foreach ($declared as $plugin) {
            if (isset($roots[$plugin->id])) continue;
            foreach ($plugin->registered->soundModules ?? [] as $type => $_) {
                $path = "plugins.{$plugin->id}.soundModules.$type";
                if (isset($bindings[$type])) self::fail($path, "$type also belongs to {$bindings[$type]['path']}");
                if (in_array($type, Editor::SOUND_MODULE_TYPES, true)) self::fail($path, "$type is reserved by the built-in registry");
                self::fail($path, 'executable sound registration has no verified saved provider');
            }
        }
        foreach ($this->modules as $path => $module) {
            $type = $module->module;
            $binding = $bindings[$type] ?? null;
            if (in_array($type, Editor::SOUND_MODULE_TYPES, true)) {
                if (isset($module->providerRef)) self::fail("$path.providerRef", "$type is built in");
                continue;
            }
            if (!$binding) self::fail("$path.module", "missing verified provider for $type");
            if (isset($module->providerRef) && self::hash($binding['owner']) !== self::hash($module->providerRef)) {
                self::fail("$path.providerRef", "$type belongs to {$binding['path']}");
            }
            if (isset($module->providerRevision) && $module->providerRevision !== $binding['sourceRevision']) {
                self::fail("$path.providerRevision", "revision conflicts with {$binding['path']}");
            }
            if (isset($this->instrumentModules[spl_object_id($module)])) $module->providerRef = $binding['owner'];
        }
        ksort($bindings, SORT_STRING);
        return ['sources' => $roots, 'bindings' => $bindings, 'byPlugin' => $inventory];
    }

    private function dynamicPresets(stdClass $instrument, string $path): void
    {
        $project = Assets::projectPresets($this->experience);
        $factory = $instrument->ref->kind === 'factory' && method_exists(FactoryDocuments::class, 'presetsForInstrument')
            ? array_map(
                fn(array $item): stdClass => json_decode(Editor::encode(FactoryDocuments::resolve($this->experience, $instrument->ref->bundle, $item['id'], $item['revision'] ?? $item['version']))),
                FactoryDocuments::presetsForInstrument($this->experience, $instrument->ref->bundle, $instrument->ref->item),
            ) : [];
        foreach ([...$project, ...$factory] as $doc) {
            if (self::key($doc->definition->instrument) !== self::key($instrument->ref)) continue;
            $key = self::key($doc->ref) . '@' . $doc->version;
            foreach ($doc->definition->values as $id => $setting) {
                $spec = $instrument->definition->controls->$id->spec ?? null;
                if (!$spec instanceof stdClass || !self::compatible($setting, $spec)) continue 2;
            }
            $this->preset($doc, $instrument, "$path.$key");
        }
    }
}
