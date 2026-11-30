<?php
declare(strict_types=1);

/** Validate a conditional graph replacement while its owner and provider inventory are locked. */
final class SoundAuthoring
{
    private array $specs;
    private array $claims = [];
    private array $nodes = [];
    private array $modules = ['master' => 'master', 'page' => 'bus'];
    private array $parameters = [];
    private array $plugins;
    private stdClass $groups;

    public static function check(string $experience, ?string $scene, stdClass $sound): void
    {
        $guard = new self();
        $guard->specs = (array) Editor::decode(file_get_contents(__DIR__ . '/sound-interfaces.json'));
        // Lock the parent (new claimants require its FK) and current rows (source edits and receipts).
        $owner = Experiences::experienceRow($experience, true);
        $editable = Plugins::soundAuthoringProviders($experience, true);
        $guard->plugins = Editor::decode($owner['plugins_json'] ?? '[]') ?? [];
        $shadow = array_column($editable, 'id');
        foreach ($guard->plugins as $plugin) {
            if (!in_array($plugin->id, $shadow, true)) {
                foreach (($plugin->registered->soundModules ?? []) as $type => $spec) $guard->claims[$type][] = $spec;
            }
        }
        foreach ($editable as $provider) {
            foreach (($provider['interfaces'] ?? []) as $type => $spec) $guard->claims[$type][] = $spec;
            if ($provider['interfaces'] === null) foreach ($provider['previousTypes'] as $type) $guard->claims[$type][] = null;
        }
        $params = ['experience' => $experience];
        $where = '';
        if ($scene !== null) {
            $where = ' AND e.scene_id = :scene';
            $params['scene'] = $scene;
        }
        $entities = [];
        foreach (Db::run('SELECT ref, data_json FROM entities WHERE experience_id = :experience', ['experience' => $experience])->fetchAll() as $row) {
            $entities[$row['ref']] = $row['data_json'];
        }
        foreach (Db::run('SELECT t.data_json FROM targets t JOIN entries e ON e.experience_id = t.experience_id AND e.id = t.entry_id WHERE t.experience_id = :experience' . $where, $params)->fetchAll() as $row) {
            $target = Editor::decode($row['data_json']);
            $entity = $target->entity ?? null;
            if (isset($entity->ref)) $entity = Editor::decode($entities[$entity->ref] ?? null);
            if ($entity instanceof stdClass) $guard->node($target->id, $entity, '');
        }
        if ($scene === null) $guard->parameters = []; // Node plugin knobs are addressed in their scene.
        $passes = Editor::decode($owner['experience_json'])->passes ?? [];
        if ($scene !== null) {
            $data = Db::value('SELECT data_json FROM scenes WHERE experience_id = :experience AND id = :scene', $params);
            $passes = Editor::decode($data)->passes ?? $passes;
        }
        $counts = [];
        foreach ($passes as $pass) {
            $n = $counts[$pass->type] ?? 0;
            $counts[$pass->type] = $n + 1;
            $guard->inputs("pass:$pass->type:$n@params", 'passes', $pass->type, '');
        }
        $guard->graph($sound);
    }

    private static function invalid(string $path, string $reason): never
    {
        throw new ApiError(400, 'invalid-sound', "$path: $reason");
    }

    private function spec(string $type, string $path): stdClass
    {
        $claims = $this->claims[$type] ?? [];
        if (isset($this->specs[$type])) $claims[] = $this->specs[$type];
        if (count($claims) !== 1 || !$claims[0] instanceof stdClass) {
            throw new ApiError(409, 'sound-provider-unresolved', "$path: module $type requires one current provider Interface. Check competing declarations and Run the saved plugin.");
        }
        return $claims[0];
    }

    private function inputs(string $address, string $kind, string $type, string $prefix): void
    {
        foreach ($this->plugins as $plugin) {
            foreach (($plugin->registered->{$kind}->{$type}->params ?? []) as $key => $param) {
                if (($param->kind ?? '') === 'number' && isset($param->min, $param->max, $param->default)) {
                    $this->parameters[$address][$prefix . $key] = (object) ['signal' => 'control'];
                }
            }
        }
    }

    private function node(string $target, stdClass $node, string $indices): void
    {
        $address = $target . ($indices === '' ? '' : '/' . $indices);
        $this->nodes[$address] = true;
        $this->inputs($address . '@params', 'nodeTypes', $node->type ?? '', '');
        foreach (($node->components ?? []) as $part) {
            if (($part->type ?? '') === 'sound') $this->modules[$address] ??= $part->module;
            if (isset($part->type)) $this->inputs($address . '@params', 'components', $part->type, $part->type . '.');
        }
        if (isset($node->material->type)) $this->inputs($address . '@params', 'materials', $node->material->type, $node->material->type . '.');
        foreach (($node->children ?? []) as $i => $child) $this->node($target, $child, $indices === '' ? (string) $i : "$indices.$i");
    }

    private function port(stdClass $port, string $path, ?string $direction, ?stdClass &$resolved = null): stdClass
    {
        // A placed Library instrument's preset selector (#431): its own control inlet, one cable (Logic::check holds the rest)
        if ($port->item === '@preset' && isset($this->groups->{$port->at}->instrument) && $direction !== 'out') {
            $resolved = $port;
            return (object) ['signal' => 'control', 'direction' => 'in', 'integer' => true, 'accepts' => 'one'];
        }
        while (isset($this->groups->{$port->at})) {
            $port = $this->groups->{$port->at}->interface->{$port->item} ?? null;
            if (!$port) self::invalid($path, 'Unknown compound port.');
        }
        $resolved = $port;
        if (isset($this->parameters[$port->at])) {
            $item = $this->parameters[$port->at][$port->item] ?? null;
        } else {
            $type = $this->modules[$port->at] ?? null;
            if ($type === null) self::invalid("$path.at", "Unknown sound address $port->at.");
            $item = $this->spec($type, "$path.at")->interface->{$port->item} ?? null;
        }
        if (!$item || ($direction !== null && ($item->direction ?? 'in') !== $direction)) {
            self::invalid("$path.item", "Unknown or wrong-direction port $port->item on $port->at.");
        }
        return $item;
    }

    private function graph(stdClass $sound): void
    {
        $this->groups = $sound->compounds ?? new stdClass();
        foreach ($sound->modules as $address => $module) {
            $path = "logic.sound.modules.$address";
            // The reserved `master` address may hold the master module itself (#446, 7.0: its gain and ceiling)
            $master = $address === 'master' && $module->module === 'master';
            if (isset($this->nodes[$address]) || (isset($this->modules[$address]) && !$master)) self::invalid($path, 'Duplicate or reserved address.');
            $this->modules[$address] = $module->module;
            $spec = $this->spec($module->module, "$path.module");
            if (isset($module->src) && (($spec->src ?? '') !== 'audio' || !is_string($module->src) || $module->src === '')) self::invalid("$path.src", 'Expected a declared audio asset.');
            foreach (($module->values ?? []) as $key => $value) {
                $item = $spec->interface->{$key} ?? null;
                $field = $spec->fields->{$key} ?? null;
                if ((($key === 'sample' && ($spec->src ?? '') === 'audio') || ($field->kind ?? '') === 'audio') && is_string($value) && $value !== '') continue;
                if (($field->kind ?? '') === 'toggle' && is_bool($value)) continue;
                // A numeric field (#441: a convolver's IR length, a reverb's size) within its declared range
                if (($field->kind ?? '') === 'number' && (is_int($value) || is_float($value)) && $value >= ($field->min ?? INF) && $value <= ($field->max ?? -INF)) continue;
                if (($field->kind ?? '') === 'choice' && in_array($value, $field->options ?? [], true)) continue;
                // A haptic's vibration pattern (#443): the whole-string grammar of shared/types/vibration-pattern.ts
                if (($field->kind ?? '') === 'vibrationPattern') {
                    if (Haptics::validPattern($value)) continue;
                    self::invalid("$path.values.$key", 'Invalid vibration pattern.');
                }
                if (($item->signal ?? '') !== 'control' || ($item->direction ?? 'in') !== 'in' || !(is_int($value) || is_float($value))
                    || $value < ($item->min ?? -INF) || $value > ($item->max ?? INF)) self::invalid("$path.values.$key", 'Unknown setting or value outside its saved Interface.');
            }
        }
        foreach ($this->groups as $id => $group) {
            $path = "logic.sound.compounds.$id";
            if (isset($this->modules[$id]) || $id === '') self::invalid($path, 'Duplicate or empty compound id.');
            foreach ($group->members as $member) if (!isset($this->groups->{$member}) && !isset($this->modules[$member])) self::invalid("$path.members", "Unknown member $member.");
            foreach ($group->interface as $alias => $binding) $this->port($binding, "$path.interface.$alias", null);
        }
        $used = [];
        foreach ($sound->links as $i => $link) {
            $path = "logic.sound.links[$i]";
            if (isset($link->from->event)) {
                if (isset($link->from->at) && !isset($this->nodes[$link->from->at])) self::invalid("$path.from.at", 'Unknown event node.');
                $signal = 'event';
            } else $signal = $this->port($link->from, "$path.from", 'out')->signal;
            $target = $this->port($link->to, "$path.to", 'in', $destination);
            if ($target->signal !== $signal) self::invalid($path, 'Signals must match.');
            foreach (['range', 'depth', 'curve'] as $key) if (property_exists($link, $key) && $signal !== 'control') self::invalid("$path.$key", 'Only control cables accept modulation.');
            $destinationKey = Editor::encode([$destination->at, $destination->item]);
            if (($target->accepts ?? '') === 'one' && isset($used[$destinationKey])) self::invalid("$path.to", "Module $destination->at inlet $destination->item accepts only one cable.");
            $used[$destinationKey] = true;
        }
        foreach (Haptics::ambiguous($sound) as $source) self::invalid('logic.sound.links', "$source has more than one haptic wire – one replaces the cue's vibration.");
    }
}
