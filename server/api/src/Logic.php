<?php
declare(strict_types=1);

/**
 * Rules without code as the API takes them (content schema 5.0, #334 – shared/types/behaviour.ts, logic.ts, address.ts):
 * a node's `behaviour` component, a scene's `logic` (`PUT …/scenes/{sid}`), the experience's `logic`
 * (`PUT …/logic`) and an imported configuration's. The checks are the **shapes**: a rule `{ on, when?, do }` with a text
 * `on` (empty is allowed – the editor leaves it empty while an author rewires; the Logic view lists it), a text `when`
 * (the object form of 2.19–4.x is refused: since 5.0 a condition is an expression – the expression's own syntax is the
 * TypeScript guard's and the editor's job), one known verb per action, a `goto` to `scene:<id>`, and in a scene's or the
 * experience's rules a node named by address (`target:<targetId>/<node name>`) and no node event. A `canvas` is
 * `{ groups?, notes?, folds?, exposed?, positions? }` – authoring data the draft and the export carry and a publish leaves out
 * (`ContentVersion::assemble`).
 */
final class Logic
{
    /** shared/types/behaviour.ts `BEHAVIOUR_ACTIONS` */
    public const ACTIONS = ['play', 'pause', 'stop', 'show', 'hide', 'set', 'emit', 'goto', '@preset', 'sound'];
    /** A rule's `sound` address (schema 7.0, #438): a module or placement of the scene's or the experience's graph */
    public const SOUND_ADDRESS = '^(scene|experience):\S+$';
    /** `BEHAVIOUR_NODE_ACTIONS`: the verbs that act on a node */
    public const NODE_ACTIONS = ['play', 'pause', 'stop', 'show', 'hide'];
    /** `BEHAVIOUR_NODE_EVENTS`: a node's own events – a node's rules only */
    public const NODE_EVENTS = ['found', 'lost', 'tap', 'unlocked'];
    /** `RULE_HOMES` */
    public const HOMES = ['entity', 'scene', 'experience'];
    /** shared/types/variables.ts `VARIABLE_TYPES` */
    public const VARIABLE_TYPES = ['number', 'integer', 'boolean', 'string'];
    /** shared/types/behaviour.ts `BEHAVIOUR_SCOPES` */
    public const SCOPES = ['scene', 'stage', 'session', 'experience'];
    /** shared/types/address.ts: a goto's address, a node's address */
    public const GOTO_ADDRESS = '^scene:[A-Za-z0-9_-]{1,64}$';
    public const NODE_ADDRESS = '^target:[A-Za-z0-9_-]{1,64}(/.*)?$';

    private static function documentRef(mixed $ref): bool
    {
        $key = static fn(mixed $value): bool => is_string($value) && (bool) preg_match('/^[A-Za-z0-9_-]{1,96}$/D', $value);
        if (!$ref instanceof stdClass) return false;
        return match ($ref->kind ?? null) {
            'project' => count(get_object_vars($ref)) === 2 && $key($ref->id ?? null),
            'factory' => count(get_object_vars($ref)) === 3 && $key($ref->bundle ?? null) && $key($ref->item ?? null),
            default => false,
        };
    }

    private static function presetRef(mixed $pin): bool
    {
        return $pin instanceof stdClass && self::documentRef($pin->ref ?? null) && is_int($pin->version ?? null) && $pin->version > 0;
    }

    private static function presetKey(stdClass $pin): string
    {
        $ref = $pin->ref;
        $id = $ref->kind === 'project' ? "project:$ref->id" : "factory:$ref->bundle:$ref->item";
        return "$id@$pin->version";
    }

    /** Check the authored projection against pinned project bytes while the experience is locked. */
    public static function checkDraftPresets(string $experienceId, stdClass $logic): void
    {
        $graph = $logic->sound ?? null;
        $groups = $graph->compounds ?? new stdClass();
        $known = [];
        foreach ($graph->presets ?? [] as $doc) {
            $key = self::presetKey($doc);
            if ($doc->ref->kind === 'project') {
                $source = Assets::readPreset($experienceId, $doc->ref->id, $doc->version);
                if ($source['definition'] != $doc->definition) {
                    throw new ApiError(409, 'preset-digest-conflict', "Preset $key differs from its Library revision.");
                }
            }
            $known[$key] = $doc->definition;
        }
        $check = static function (string $at, ?stdClass $pin) use ($groups, $known): void {
            $binding = $groups->$at->instrument ?? null;
            if ($binding === null) throw new ApiError(400, 'invalid-preset', "$at is not a placed Library instrument in this graph.");
            if ($pin === null) return;
            $key = self::presetKey($pin);
            $preset = $known[$key] ?? null;
            if ($preset === null) throw new ApiError(400, 'invalid-preset', "$at: missing preset $key.");
            $instrument = $binding->ref ?? (object) ['kind' => 'project', 'id' => $binding->id];
            if ($preset->instrument != $instrument) {
                throw new ApiError(400, 'invalid-preset', "$at: preset $preset->name ($key) belongs to a different instrument.");
            }
        };
        foreach ($groups as $at => $group) {
            $binding = $group->instrument ?? null;
            if (isset($binding->preset)) $check((string) $at, $binding->preset);
            foreach ($binding->presetChoices ?? [] as $pin) {
                if ($pin !== null) $check((string) $at, $pin);
            }
        }
        foreach ($logic->rules as $rule) {
            foreach (is_array($rule->do) ? $rule->do : [$rule->do] as $action) {
                $recall = is_object($action) ? ($action->{'@preset'} ?? null) : null;
                if ($recall instanceof stdClass) $check($recall->at, $recall->preset);
            }
        }
    }

    public static function checkPresetDocument(mixed $doc, string $path, string $code): void
    {
        if (!$doc instanceof stdClass || count(get_object_vars($doc)) !== 3 ||
            !is_string($doc->name ?? null) || trim($doc->name) === '' || mb_strlen($doc->name) > 100 ||
            !self::documentRef($doc->instrument ?? null) || !($doc->values ?? null) instanceof stdClass) {
            throw new ApiError(400, $code, "$path: expected a name, a Library instrument reference and values keyed by control ID.");
        }
        foreach ($doc->values as $id => $value) {
            if ((string) $id === '' || (!is_int($value) && !is_float($value)) || !is_finite((float) $value)) {
                throw new ApiError(400, $code, "$path.values.$id: expected a finite control value.");
            }
        }
    }

    /**
     * A scene's or the experience's `logic` → itself; 400 `$code` naming the first problem
     */
    /**
     * @param array<string, string>|Closure(): array<string, string> $placed the placed nodes' sound modules by address
     *   (`placedSoundModules`) – an Assign route's phase may come from a placed LFO; none known (an instrument) refuses it
     */
    public static function check(mixed $value, string $home, string $path = 'logic', string $code = 'invalid-logic', array|Closure $placed = []): stdClass
    {
        $fail = static fn(string $message) => throw new ApiError(400, $code, $message);
        if (!$value instanceof stdClass) $fail("$path must be { rules, canvas? }.");
        foreach (array_keys(get_object_vars($value)) as $key) {
            if (!in_array($key, ['rules', 'canvas', 'sound'], true)) $fail("$path.$key: unknown field of logic (rules, canvas, sound).");
        }
        self::rules($value->rules ?? null, $home, "$path.rules", $code);
        if (property_exists($value, 'sound')) self::sound($value->sound, "$path.sound", $code, $placed);
        if (property_exists($value, 'canvas')) self::canvas($value->canvas, "$path.canvas", $code);
        return $value;
    }

    /** Only authored sound contributes to the optimistic revision. */
    public static function soundState(stdClass $owner): array
    {
        $sound = $owner->logic->sound ?? null;
        return ['sound' => $sound, 'revision' => hash('sha256', Editor::encode(self::canonicalSound($sound)))];
    }

    /** Sort object properties recursively; JSON lists retain their order and empty objects remain objects. */
    private static function canonicalSound(mixed $value): mixed
    {
        if (is_array($value)) return array_map(self::canonicalSound(...), $value);
        if (!$value instanceof stdClass) return $value;
        $properties = get_object_vars($value);
        ksort($properties, SORT_STRING);
        return (object) array_map(self::canonicalSound(...), $properties);
    }

    public static function replaceSound(stdClass $owner, stdClass $body, string $experienceId, ?string $sceneId = null): bool
    {
        if (!property_exists($body, 'sound') || !is_string($body->expectedSoundRevision ?? null)
            || array_diff(array_keys(get_object_vars($body)), ['sound', 'expectedSoundRevision'])) {
            throw new ApiError(400, 'invalid-sound', 'Send only sound (graph or null) and expectedSoundRevision.');
        }
        $revision = self::soundState($owner)['revision'];
        if (!hash_equals($revision, $body->expectedSoundRevision)) {
            throw new ApiError(409, 'sound-conflict', 'Sound changed. Read get_sound again before replacing it.');
        }
        self::editableSound($owner->logic->sound ?? null);
        self::editableSound($body->sound);
        if ($body->sound === null) {
            if (isset($owner->logic)) unset($owner->logic->sound);
        } else {
            $owner->logic ??= (object) ['rules' => []];
            $owner->logic->sound = $body->sound;
        }
        if (isset($owner->logic)) self::check($owner->logic, $sceneId === null ? 'experience' : 'scene', placed: static fn() => self::placedSoundModulesOf($experienceId, $sceneId));
        if ($body->sound !== null) SoundAuthoring::check($experienceId, $sceneId, $body->sound);
        return $revision !== self::soundState($owner)['revision'];
    }

    /** A complete replacement must never erase a field that this writer cannot interpret. */
    private static function editableSound(mixed $sound): void
    {
        $keys = static function (mixed $object, array $allowed, string $at): void {
            if (!$object instanceof stdClass) return;
            foreach (array_keys(get_object_vars($object)) as $key) {
                if (!in_array($key, $allowed, true)) throw new ApiError(400, 'unsupported-sound-field', "$at.$key: update the authoring tool to edit this graph.");
            }
        };
        // The 7.0 graph (#373 round 7): pinned preset projections, a bus's stable id (6.18), a provider reference (6.15)
        // and a Library placement's instrument binding (6.12 ff.) travel through unchanged – Logic::check validates them
        $keys($sound, ['modules', 'links', 'compounds', 'presets'], 'logic.sound');
        foreach ((array) ($sound->modules ?? []) as $id => $module) {
            $keys($module, ['id', 'module', 'values', 'src', 'levels', 'providerRef', 'videoPlacement'], "logic.sound.modules.$id");
        }
        foreach ((array) ($sound->links ?? []) as $i => $link) {
            $at = "logic.sound.links[$i]";
            $keys($link, ['from', 'to', 'depth', 'curve', 'range', 'assign', 'phase', 'offset'], $at);
            $keys($link->from ?? null, isset($link->from->event) ? ['event', 'at'] : ['at', 'item'], "$at.from");
            $keys($link->to ?? null, ['at', 'item'], "$at.to");
        }
        foreach ((array) ($sound->compounds ?? []) as $id => $group) {
            $keys($group, ['members', 'interface', 'instrument'], "logic.sound.compounds.$id");
            foreach ((array) ($group->interface ?? []) as $name => $binding) {
                $keys($binding, ['at', 'item'], "logic.sound.compounds.$id.interface.$name");
            }
        }
    }

    /**
     * Each placed node's sound module by address, as shared/guards/game-config.ts collectSoundNodes reads it (#444/#445):
     * a node's first sound component, its children at `<target>/<i.j>`
     * @param iterable<array{0: string, 1: mixed}> $targets [target id, its entity]
     * @return array<string, string>
     */
    public static function placedSoundModules(iterable $targets): array
    {
        $modules = [];
        $walk = static function (mixed $node, string $address) use (&$walk, &$modules): void {
            if (!$node instanceof stdClass) return;
            foreach (is_array($node->components ?? null) ? $node->components : [] as $part) {
                if ($part instanceof stdClass && ($part->type ?? null) === 'sound') {
                    if (is_string($part->module ?? null)) $modules[$address] = $part->module;
                    break;
                }
            }
            $prefix = str_contains($address, '/') ? "$address." : "$address/";
            foreach (is_array($node->children ?? null) ? $node->children : [] as $i => $child) $walk($child, $prefix . $i);
        };
        foreach ($targets as [$target, $entity]) $walk($entity, $target);
        return $modules;
    }

    /** The stored draft's placed sound modules (`placedSoundModules`): the scene's targets, or every target for the experience */
    public static function placedSoundModulesOf(string $experienceId, ?string $sceneId): array
    {
        $entities = [];
        foreach (Db::run('SELECT ref, data_json FROM entities WHERE experience_id = :experience', ['experience' => $experienceId])->fetchAll() as $row) {
            $entities[$row['ref']] = $row['data_json'];
        }
        $params = ['experience' => $experienceId];
        $where = '';
        if ($sceneId !== null) {
            $where = ' AND e.scene_id = :scene';
            $params['scene'] = $sceneId;
        }
        $targets = [];
        foreach (Db::run('SELECT t.data_json FROM targets t JOIN entries e ON e.experience_id = t.experience_id AND e.id = t.entry_id WHERE t.experience_id = :experience' . $where, $params)->fetchAll() as $row) {
            $target = Editor::decode($row['data_json']);
            $entity = $target->entity ?? null;
            if (isset($entity->ref)) $entity = Editor::decode($entities[$entity->ref] ?? null);
            if (is_string($target->id ?? null)) $targets[] = [$target->id, $entity];
        }
        return self::placedSoundModules($targets);
    }

    private static function sound(mixed $value, string $path, string $code, array|Closure $placed = []): void
    {
        $fail = static fn(string $message) => throw new ApiError(400, $code, $message);
        $text = static fn(mixed $value): bool => is_string($value) && $value !== '';
        $port = static fn(mixed $value): bool => $value instanceof stdClass && $text($value->at ?? null) && $text($value->item ?? null);
        if (!$value instanceof stdClass || !($value->modules ?? null) instanceof stdClass || !is_array($value->links ?? null)) {
            $fail("$path must be { modules, links }.");
        }
        $graph = $value;
        if (property_exists($value, 'presets')) {
            if (!is_array($value->presets)) $fail("$path.presets: expected pinned preset documents.");
            $seen = [];
            foreach ($value->presets as $i => $document) {
                if (!self::presetRef($document)) $fail("$path.presets[$i]: expected a preset identity and version.");
                $key = self::presetKey($document);
                if (isset($seen[$key])) $fail("$path.presets[$i]: duplicate preset $key.");
                $seen[$key] = true;
                self::checkPresetDocument($document->definition ?? null, "$path.presets[$i].definition", $code);
            }
        }
        $busIds = [];
        foreach (get_object_vars($value->modules) as $id => $module) {
            if ((string) $id === '' || !$module instanceof stdClass || !$text($module->module ?? null) ||
                (property_exists($module, 'values') && !$module->values instanceof stdClass)) {
                $fail("$path.modules.$id must be { module, values? }.");
            }
            // The graph's own Master (#446, schema 7.0): the reserved address holds the master module only – its gain and
            // the output limiter's ceiling (shared/types/sound.ts SOUND_MODULES.master)
            if ((string) $id === 'master') {
                if ($module->module !== 'master') $fail("$path.modules.master: the reserved address holds the master module only.");
                foreach (get_object_vars($module->values ?? new stdClass()) as $key => $setting) {
                    [$low, $high] = match ($key) { 'gain' => [0, 1], 'ceiling' => [-24, 0], default => [null, null] };
                    if ($low === null || !(is_int($setting) || is_float($setting)) || $setting < $low || $setting > $high) {
                        $fail("$path.modules.master.values.$key: expected gain 0 … 1 or ceiling −24 … 0 dB.");
                    }
                }
            }
            // A bus's values (schema 7.0, #435) as shared/types/sound.ts SOUND_MODULES.bus and soundModuleProblems take them:
            // mute and solo switches, gain 0 … 1 and pan −1 … 1 – nothing else
            if ($module->module === 'bus') {
                foreach (get_object_vars($module->values ?? new stdClass()) as $key => $setting) {
                    $ok = match ((string) $key) {
                        'mute', 'solo' => is_bool($setting),
                        'gain' => (is_int($setting) || is_float($setting)) && $setting >= 0 && $setting <= 1,
                        'pan' => (is_int($setting) || is_float($setting)) && $setting >= -1 && $setting <= 1,
                        default => false,
                    };
                    if (!$ok) $fail("$path.modules.$id.values.$key: expected mute or solo true / false, gain 0 … 1 or pan −1 … 1.");
                }
            }
            // The sampler's loop toggle (schema 7.0, #438): true / false, as SOUND_MODULES.sampler's field takes it
            if ($module->module === 'sampler' && isset($module->values) && property_exists($module->values, 'loop') && !is_bool($module->values->loop)) {
                $fail("$path.modules.$id.values.loop: expected true / false.");
            }
            if (property_exists($module, 'providerRef') && !self::soundProviderRef($module->providerRef)) {
                $fail("$path.modules.$id.providerRef: expected a factory item or project plugin identity.");
            }
            // A bus's stable identity (schema 6.18, #435): a bus module only, unique within the graph
            if (property_exists($module, 'id')) {
                if (($module->module ?? null) !== 'bus' || !is_string($module->id) || !preg_match('/^[A-Za-z][A-Za-z0-9_-]{0,63}$/', $module->id)) {
                    $fail("$path.modules.$id.id: expected a bus identity (a bus module only).");
                }
                if (isset($busIds[$module->id])) $fail("$path.modules.$id.id: another bus of this graph has the identity \"{$module->id}\".");
                $busIds[$module->id] = true;
            }
            self::sampleLevels($module, "$path.modules.$id", $code);
        }
        if (property_exists($value, 'compounds')) {
            if (!$value->compounds instanceof stdClass) $fail("$path.compounds must contain named modules.");
            $owners = [];
            foreach ($value->compounds as $id => $group) {
                if (!is_object($group) || !is_array($group->members ?? null) || !$group->members ||
                    !(($group->interface ?? null) instanceof stdClass)) $fail("$path.compounds.$id requires members and interface.");
                foreach ($group->members as $member) {
                    if (!$text($member) || isset($owners[$member]) || in_array($member, ['page', 'master'], true)) {
                        $fail("$path.compounds.$id has an invalid or repeated member.");
                    }
                    $owners[$member] = $id;
                }
                foreach ($group->interface as $alias => $binding) {
                    if ($alias === '' || !$port($binding) || !in_array($binding->at, $group->members, true)) {
                        $fail("$path.compounds.$id.interface.$alias must name a member port.");
                    }
                }
                if (property_exists($group, 'instrument')) {
                    $at = "$path.compounds.$id.instrument";
                    $instrument = $group->instrument;
                    if (!$instrument instanceof stdClass || !$text($instrument->id ?? null) || !$text($instrument->name ?? null)
                        || !is_int($instrument->revision ?? null) || $instrument->revision < 1 || !$text($instrument->output ?? null)
                        || !isset($group->interface->{$instrument->output}) || !($instrument->controls ?? null) instanceof stdClass) {
                        $fail("$at: expected a Library identity, revision, output and controls.");
                    }
                    if (property_exists($instrument, 'sha256') && (!is_string($instrument->sha256) || !preg_match('/^[0-9a-f]{64}$/D', $instrument->sha256))) {
                        $fail("$at.sha256: expected a definition digest.");
                    }
                    if (property_exists($instrument, 'ref') && (!self::soundProviderRef($instrument->ref) ||
                        $instrument->ref->kind !== 'factory' || $instrument->id !== "factory:{$instrument->ref->bundle}:{$instrument->ref->item}" ||
                        !isset($instrument->sha256))) {
                        $fail("$at.ref: expected the pinned factory document identity.");
                    }
                    $number = static fn(mixed $value): bool => (is_int($value) || is_float($value)) && is_finite((float) $value);
                    foreach ($instrument->controls as $key => $control) {
                        if (!isset($group->interface->$key) || !$control instanceof stdClass || !$text($control->label ?? null) || !$number($control->default ?? null)) {
                            $fail("$at.controls.$key: expected an existing public port, label and numeric default.");
                        }
                    }
                    if (property_exists($instrument, 'values')) {
                        if (!$instrument->values instanceof stdClass) $fail("$at.values: expected control values.");
                        foreach ($instrument->values as $key => $value) {
                            if (!isset($instrument->controls->$key) || !$number($value)) $fail("$at.values.$key: expected a number for a public control.");
                        }
                    }
                    if (property_exists($instrument, 'ref') && !self::documentRef($instrument->ref)) {
                        $fail("$at.ref: expected a Library instrument reference.");
                    }
                    if (property_exists($instrument, 'preset') && !self::presetRef($instrument->preset)) {
                        $fail("$at.preset: expected a preset identity and version.");
                    }
                    if (property_exists($instrument, 'presetChoices')) {
                        if (!is_array($instrument->presetChoices)) $fail("$at.presetChoices: expected numbered preset slots.");
                        foreach ($instrument->presetChoices as $i => $pin) {
                            if ($pin !== null && !self::presetRef($pin)) $fail("$at.presetChoices[$i]: expected a preset identity and version.");
                        }
                    }
                    if (property_exists($instrument, 'triggerTargets')) {
                        if (!$instrument->triggerTargets instanceof stdClass) $fail("$at.triggerTargets: expected event targets by public inlet.");
                        foreach ($instrument->triggerTargets as $key => $ports) {
                            if (!isset($group->interface->$key) || !is_array($ports) || !$ports) $fail("$at.triggerTargets.$key: expected internal event inlets for a public port.");
                            foreach ($ports as $i => $target) {
                                if (!$port($target)) $fail("$at.triggerTargets.{$key}[$i]: expected { at, item }.");
                            }
                        }
                    }
                }
            }
            foreach ($value->compounds as $id => $_) {
                $seen = [];
                while (isset($owners[$id])) {
                    if (isset($seen[$id])) $fail("$path.compounds has cyclic membership.");
                    $seen[$id] = true;
                    $id = $owners[$id];
                }
            }
        }
        $selectors = [];
        $routeIds = [];
        $routePairs = [];
        // A port through nested compound interfaces to its module port (shared/types/sound.ts resolveSoundPort)
        $resolve = static function (mixed $end) use ($graph): ?stdClass {
            $compounds = ($graph->compounds ?? null) instanceof stdClass ? $graph->compounds : new stdClass();
            $seen = [];
            while ($end instanceof stdClass && is_string($end->at ?? null) && isset($compounds->{$end->at})) {
                if (isset($seen[$end->at])) return null;
                $seen[$end->at] = true;
                $group = $compounds->{$end->at};
                $next = $group->interface->{$end->item ?? ''} ?? null;
                if (!$next instanceof stdClass || !in_array($next->at ?? null, $group->members ?? [], true)) return null;
                $end = $next;
            }
            return $end instanceof stdClass && is_string($end->at ?? null) && is_string($end->item ?? null) ? $end : null;
        };
        foreach ($value->links as $i => $link) {
            $at = "{$path}.links[$i]";
            $from = $link->from ?? null;
            $event = $from instanceof stdClass && $text($from->event ?? null) &&
                (!property_exists($from, 'at') || $text($from->at));
            if (!$link instanceof stdClass || (!$port($from) && !$event) || !$port($link->to ?? null)) {
                $fail("$at must have a source port or event and a destination port.");
            }
            if ($link->to->item === '@preset') {
                $placed = $link->to->at;
                if ($event || !isset($value->compounds->$placed->instrument) || isset($selectors[$placed])) {
                    $fail("$at: @preset requires one control link to a placed Library instrument.");
                }
                $selectors[$placed] = true;
            }
            if (property_exists($link, 'range') && (!is_array($link->range) || count($link->range) !== 2 ||
                count(array_filter($link->range, static fn($v) => is_int($v) || is_float($v))) !== 2)) {
                $fail("$at.range requires two numeric endpoints.");
            }
            if (property_exists($link, 'curve') && !in_array($link->curve, ['linear', 'ease-in', 'ease-out'], true)) {
                $fail("$at.curve is unknown.");
            }
            if (property_exists($link, 'depth') && ((!is_float($link->depth) && !is_int($link->depth)) || abs($link->depth) > 1)) {
                $fail("$at.depth must be a number from -1 to 1.");
            }
            // An Assign route (schema 7.0, #444/#445) as shared/types/sound.ts soundProblems takes it: an immutable route ID
            // unique in the graph, a control port to a control port, no range or curve, one route per resolved port pair,
            // phase 0 … 1 (non-zero only from a built-in sine, square or saw LFO) and offset −1 … 1 on Assign routes only
            $number = static fn(mixed $v): bool => (is_int($v) || is_float($v)) && is_finite((float) $v);
            $assign = property_exists($link, 'assign');
            if ($assign) {
                if (!is_string($link->assign) || !preg_match('/^[A-Za-z0-9_-]{1,64}$/D', $link->assign)) $fail("$at.assign: expected a route ID.");
                if (isset($routeIds[$link->assign])) $fail("$at.assign: another Assign route has the ID \"{$link->assign}\".");
                $routeIds[$link->assign] = true;
                if ($event) $fail("$at.assign: an Assign route goes from a control outlet to a control inlet.");
                if (property_exists($link, 'range') || property_exists($link, 'curve')) $fail("$at.assign: an Assign route has no range or curve.");
                $source = $resolve($from);
                $leaf = $resolve($link->to);
                if ($source && $leaf) {
                    $pair = json_encode([$source->at, $source->item, $leaf->at, $leaf->item]);
                    if (isset($routePairs[$pair])) $fail("$at.assign: another Assign route joins the same outlet and inlet.");
                    $routePairs[$pair] = true;
                }
            }
            if (property_exists($link, 'phase')) {
                if (!$assign || !$number($link->phase) || $link->phase < 0 || $link->phase > 1) $fail("$at.phase: expected an Assign route's phase from 0 to 1.");
                // As assignPhaseSupported: the graph's own module, else a placed node's sound module (`$placed`), else
                // unknown – refused; checked when both ends resolve, as soundProblems does
                if ($link->phase != 0 && isset($source, $leaf)) {
                    $module = $graph->modules->{$source->at} ?? null;
                    if (!$module instanceof stdClass) {
                        if ($placed instanceof Closure) $placed = $placed();
                        $name = $source->at === 'master' ? 'master' : ($source->at === 'page' ? 'bus' : ($placed[$source->at] ?? null));
                        $module = $name === null ? null : (object) ['module' => $name];
                    }
                    if (!$module instanceof stdClass || !(($module->module ?? null) === 'lfo' && !property_exists($module, 'providerRef')
                        && $source->item === 'out' && ($module->values->wave ?? null) !== 'random')) {
                        $fail("$at.phase: only a sine, square or saw LFO has a phase to shift.");
                    }
                }
            }
            if (property_exists($link, 'offset') && (!$assign || !$number($link->offset) || abs($link->offset) > 1)) {
                $fail("$at.offset: expected an Assign route's offset from -1 to 1.");
            }
            unset($source, $leaf);
        }
    }

    public static function soundProviderRef(mixed $value): bool
    {
        if (!$value instanceof stdClass) return false;
        $pluginId = static fn(mixed $id): bool => is_string($id) && preg_match('/^' . Plugins::ID . '$/D', $id) === 1;
        return match ($value->kind ?? null) {
            'factory' => count(get_object_vars($value)) === 3 && ($value->bundle ?? null) === 'osct' && $pluginId($value->item ?? null),
            'project' => count(get_object_vars($value)) === 2 && $pluginId($value->id ?? null),
            default => false,
        };
    }

    /** A list of rules of a home (`entity`, `scene`, `experience`); 400 `$code` naming the first problem */
    public static function rules(mixed $rules, string $home, string $path, string $code): void
    {
        $fail = static fn(string $message) => throw new ApiError(400, $code, $message);
        if (!is_array($rules)) $fail("$path must be a list of rules { on, when?, do }.");
        $own = $home === 'entity';
        foreach ($rules as $i => $rule) {
            $at = "{$path}[$i]";
            if (!$rule instanceof stdClass) $fail("$at must be a rule { on, when?, do }.");
            foreach (array_keys(get_object_vars($rule)) as $key) {
                if (!in_array($key, ['on', 'when', 'do'], true)) $fail("$at.$key: unknown field of a rule (on, when, do).");
            }
            if (!is_string($rule->on ?? null)) $fail("$at.on must be an event's name.");
            if (!$own && in_array($rule->on, self::NODE_EVENTS, true)) {
                $fail("$at.on: $rule->on is a node's own event – a $home's rule listens to the bus (a scene event or a core event such as targetFound).");
            }
            if (property_exists($rule, 'when') && !is_string($rule->when)) {
                $fail("$at.when must be an expression (hasKey && tries > 2) – the object form is gone since content schema 5.0.");
            }
            if (!property_exists($rule, 'do')) $fail("$at.do: a rule needs an action or a list of actions.");
            $actions = is_array($rule->do) ? $rule->do : [$rule->do];
            foreach ($actions as $j => $action) self::action($action, $own, $home, is_array($rule->do) ? "$at.do[$j]" : "$at.do", $code);
        }
    }

    private static function action(mixed $action, bool $own, string $home, string $at, string $code): void
    {
        $fail = static fn(string $message) => throw new ApiError(400, $code, $message);
        if (is_string($action)) {
            if (!in_array($action, self::NODE_ACTIONS, true)) $fail("$at: \"$action\" is no action (" . implode(', ', self::NODE_ACTIONS) . ' or { verb: … }).');
            if (!$own) $fail("$at: $action alone acts on the rule's own node – a $home's rule names one: { $action: target:<targetId>/<node name> }.");
            return;
        }
        if (!$action instanceof stdClass) $fail("$at must be an action { " . implode(' | ', self::ACTIONS) . ': … }.');
        $verbs = array_values(array_intersect(array_keys(get_object_vars($action)), self::ACTIONS));
        if (count($verbs) !== 1) $fail("$at: an action has one of " . implode(', ', self::ACTIONS) . '.');
        $verb = $verbs[0];
        $value = $action->$verb;
        if ($verb === '@preset') {
            if ($own || count(get_object_vars($action)) !== 1 || !$value instanceof stdClass ||
                count(get_object_vars($value)) !== 2 || !is_string($value->at ?? null) || trim($value->at) === '' ||
                !property_exists($value, 'preset') || ($value->preset !== null && !self::presetRef($value->preset))) {
                $fail("$at.@preset: a scene or experience rule names a placed instrument and a preset identity and version, or null for own values.");
            }
            return;
        }
        if ($verb === 'sound') {
            $ops = $value instanceof stdClass ? get_object_vars($value) : [];
            $op = array_key_first($ops);
            if ($own || count(get_object_vars($action)) !== 1 || count($ops) !== 1 || !in_array($op, ['play', 'stop'], true) ||
                !is_string($ops[$op]) || !preg_match('#' . self::SOUND_ADDRESS . '#', trim($ops[$op]))) {
                $fail("$at.sound: a scene or experience rule plays or stops one sound by address – { play: scene:<key> } or { stop: experience:<key> }.");
            }
            return;
        }
        if ($verb === 'set') {
            // A value is an expression (content schema 5.0, B2): its source as text, or a bare number or true / false; null deletes
            if (!$value instanceof stdClass || get_object_vars($value) === []) $fail("$at.set must be { variable: value, … }.");
            foreach (get_object_vars($value) as $name => $v) {
                if (!preg_match('/^[a-z][a-zA-Z0-9]{0,39}$/', (string) $name)) $fail("$at.set.$name: not a variable name (camelCase letters and digits).");
                if ($v !== null && !is_string($v) && !is_bool($v) && !is_int($v) && !is_float($v)) $fail("$at.set.$name must be an expression, a number, true / false or null.");
            }
            if (property_exists($action, 'scope') && !in_array($action->scope, self::SCOPES, true)) $fail("$at.scope must be one of " . implode(', ', self::SCOPES) . '.');
            return;
        }
        if ($verb === 'goto') {
            if (!is_string($value) || !preg_match('#' . self::GOTO_ADDRESS . '#', trim($value))) $fail("$at.goto must be an address scene:<id>.");
            return;
        }
        if (in_array($verb, self::NODE_ACTIONS, true)) {
            $node = $verb === 'play' ? ($action->node ?? null) : $value;
            if ($verb === 'play' && !is_string($value)) $fail("$at.play must be a clip's name (empty = the node's own clip).");
            if ($own) {
                if ($node !== null && $node !== true && !is_string($node)) $fail("$at: a node is named by its name in the subtree.");
            } elseif (!is_string($node) || !preg_match('#' . self::NODE_ADDRESS . '#s', trim($node))) {
                $fail("$at: a $home's rule names a node by address target:<targetId>/<node name>.");
            }
        }
    }

    /**
     * The experience's typed variables (content schema 5.0, B7, shared/types/variables.ts): name → `{ type, scope?, default? }`,
     * a default of the type (an integer where a number is asked is fine); 400 `$code`
     */
    public static function variables(mixed $value, string $path = 'variables', string $code = 'invalid-variables'): stdClass
    {
        $fail = static fn(string $message) => throw new ApiError(400, $code, $message);
        if (!$value instanceof stdClass) $fail("$path must be { name: { type, scope?, default? }, … }.");
        foreach (get_object_vars($value) as $name => $declaration) {
            $at = "$path.$name";
            if (!preg_match('/^[a-z][a-zA-Z0-9]{0,39}$/', (string) $name)) $fail("$at: not a variable name (camelCase letters and digits).");
            if (!$declaration instanceof stdClass) $fail("$at must be { type, scope?, default? }.");
            foreach (array_keys(get_object_vars($declaration)) as $key) {
                if (!in_array($key, ['type', 'scope', 'default'], true)) $fail("$at.$key: unknown field of a variable (type, scope, default).");
            }
            $type = $declaration->type ?? null;
            if (!in_array($type, self::VARIABLE_TYPES, true)) $fail("$at.type must be one of " . implode(', ', self::VARIABLE_TYPES) . '.');
            if (property_exists($declaration, 'scope') && !in_array($declaration->scope, self::SCOPES, true)) $fail("$at.scope must be one of " . implode(', ', self::SCOPES) . '.');
            if (property_exists($declaration, 'default')) {
                $d = $declaration->default;
                $fits = match ($type) {
                    'boolean' => is_bool($d), 'string' => is_string($d), 'integer' => is_int($d),
                    default => is_int($d) || (is_float($d) && is_finite($d)),
                };
                if (!$fits) $fail("$at.default must be a value of type $type.");
            }
        }
        return $value;
    }

    /**
     * A canvas `{ groups?, notes?, folds?, exposed?, positions? }` (`exposed`: box id → port ids, schema 5.1; `positions`: box
     * id → `{ x, y }`, a group's `colour` `#rrggbb` and `folded`, schema 5.2; a note's `author`, `box` and `view`, schema 5.3);
     * 400 `$code`
     */
    public static function canvas(mixed $canvas, string $path, string $code): void
    {
        $fail = static fn(string $message) => throw new ApiError(400, $code, $message);
        if (!$canvas instanceof stdClass) $fail("$path must be { groups?, notes?, folds?, exposed?, positions? }.");
        foreach (get_object_vars($canvas) as $key => $list) {
            if (!in_array($key, ['groups', 'notes', 'folds', 'exposed', 'positions', 'faces'], true)) $fail("$path.$key: unknown field of a canvas (groups, notes, folds, exposed, positions).");
            if ($key === 'faces') {
                if (!$list instanceof stdClass) $fail("$path.faces must be an object.");
                foreach (get_object_vars($list) as $faces) {
                    if (!$faces instanceof stdClass) $fail("$path.faces: expected card faces.");
                    foreach (get_object_vars($faces) as $kind => $entries) {
                        if (!in_array($kind, ['node', 'inspector'], true) || !$entries instanceof stdClass) $fail("$path.faces: invalid face.");
                        foreach (get_object_vars($entries) as $patch) {
                            if (!$patch instanceof stdClass || (isset($patch->control) && !in_array($patch->control, ['none','knob','scrub','button','pills','toggle','wave','scope','level','steps'], true)) ||
                                (isset($patch->port) && !is_bool($patch->port)) || (isset($patch->order) && !is_numeric($patch->order)) ||
                                (isset($patch->section) && !is_string($patch->section))) $fail("$path.faces: invalid face item.");
                        }
                    }
                }
                continue;
            }
            if ($key === 'positions') {
                if (!$list instanceof stdClass) $fail("$path.positions must be { <box id>: { x, y } }.");
                $number = static fn($v) => is_int($v) || (is_float($v) && is_finite($v));
                foreach (get_object_vars($list) as $box => $point) {
                    $ok = (string) $box !== '' && $point instanceof stdClass && $number($point->x ?? null) && $number($point->y ?? null);
                    if (!$ok) $fail("$path.positions.$box must be { x, y }.");
                }
                continue;
            }
            if ($key === 'exposed') {
                if (!$list instanceof stdClass) $fail("$path.exposed must be { <box id>: [port ids] }.");
                foreach (get_object_vars($list) as $box => $ports) {
                    $ok = (string) $box !== '' && is_array($ports) && array_filter($ports, static fn($p) => !is_string($p) || $p === '') === [];
                    if (!$ok) $fail("$path.exposed.$box must be a list of port ids.");
                }
                continue;
            }
            if (!is_array($list)) $fail("$path.$key must be a list.");
            foreach ($list as $i => $item) {
                $ok = match ($key) {
                    'groups' => $item instanceof stdClass && is_string($item->id ?? null) && $item->id !== '' && is_string($item->label ?? null)
                        && is_array($item->members ?? null) && array_filter($item->members, static fn($m) => !is_string($m)) === []
                        && (!property_exists($item, 'colour') || (is_string($item->colour) && preg_match('/^#[0-9a-fA-F]{6}$/', $item->colour) === 1))
                        && (!property_exists($item, 'folded') || is_bool($item->folded)),
                    'notes' => $item instanceof stdClass && is_string($item->id ?? null) && $item->id !== '' && is_string($item->text ?? null)
                        && (is_int($item->x ?? null) || is_float($item->x ?? null)) && (is_int($item->y ?? null) || is_float($item->y ?? null))
                        && array_diff(array_keys(get_object_vars($item)), ['id', 'text', 'x', 'y', 'author', 'box', 'view']) === []
                        && array_filter(['author', 'box', 'view'], static fn($k) => property_exists($item, $k) && (!is_string($item->$k) || $item->$k === '')) === [],
                    default => is_string($item) && $item !== '',
                };
                if (!$ok) $fail("{$path}.{$key}[$i] must be " . ['groups' => '{ id, label, members, colour?: #rrggbb, folded?: true | false }', 'notes' => '{ id, text, x, y, author?, box?, view? }', 'folds' => 'a node id'][$key] . '.');
            }
        }
    }

    /** A sound component's `levels` (#437): the media levels of its fallback audio source; 400 `$code` */
    private static function sampleLevels(stdClass $module, string $at, string $code): void
    {
        if (!property_exists($module, 'levels')) return;
        $fallback = $module->src ?? $module->values->sample ?? null;
        if (!is_string($fallback) || $fallback === '') throw new ApiError(400, $code, "$at.levels needs a fallback audio source.");
        $module->levels = Editor::mediaLevels($module->levels, 'audio', "$at.levels", $code);
    }

    /**
     * The components of a node checked (`Editor::entity` calls it per node): a sound component's levels, a find cue's
     * `replaces` (#439: "found" on a sound component only, as shared/types/sound.ts componentProblems), a behaviour's
     * rules; 400 `$code`
     */
    public static function components(mixed $components, string $path, string $code = 'invalid-entity'): void
    {
        if (!is_array($components)) return;
        foreach ($components as $i => $component) {
            if ($component instanceof stdClass && property_exists($component, 'replaces') && (($component->type ?? null) !== 'sound' || $component->replaces !== 'found')) {
                throw new ApiError(400, $code, "{$path}[$i].replaces: expected \"found\" on a node's sound component.");
            }
            if ($component instanceof stdClass && ($component->type ?? null) === 'sound') self::sampleLevels($component, "{$path}[$i]", $code);
            if ($component instanceof stdClass && ($component->type ?? null) === 'behaviour' && property_exists($component, 'rules')) {
                self::rules($component->rules, 'entity', "{$path}[$i].rules", $code);
            }
        }
    }

    /** A scene's or the experience's object without its logic's canvas (in place) – a reader's configuration never carries it */
    public static function withoutCanvas(mixed $holder): void
    {
        if ($holder instanceof stdClass && ($holder->logic ?? null) instanceof stdClass) unset($holder->logic->canvas);
    }
}
