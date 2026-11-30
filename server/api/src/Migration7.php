<?php
declare(strict_types=1);

/**
 * The data step of content schema 7.0 (#435 – Tilman, 2026-11-29: "major bump please. of course."): a `bus` module's
 * `mute` and `solo` values. A MAJOR only because a 6.x reader's guard refuses them; nothing was renamed or removed, so no
 * JSON is rewritten – a 6.x experience is of 7.0 as it is.
 *
 * - `experiences.content_schema`: a 6.x experience becomes the current schema (the editor reads and writes only 7.x; a
 *   4.x or 5.x one became the current schema in `Migration5` / `Migration6` already).
 *
 * Not here: published versions in the content store – a 7.0 reader reads 6.x versions as they are; a publish after the
 * migration writes a 7.0 version.
 *
 * - #478 (inside the unreleased 7.0): #458's Spatial Source – a group with `spatialAudio` placed directly inside a node that
 *   runs a sound module – becomes the factory bundle's Spatial insert: the group carries the `spatial` sound module with
 *   the same Width (`values.width` = `widthMetres`), and in each scene that places the target the module's audio wires
 *   go through it (`out` → Spatial `in`, Spatial `out` → where `out` went). Same renderer, same Width, same pose. Only the
 *   first Spatial Source of a node counted before; any further one loses its `spatialAudio`. The insert needs the
 *   factory bundle 1.4.0 installed in the experience (`FactoryInstaller`, an explicit update). A module whose `out` had
 *   no wire stays without one: 6.x routed audio only along authored wires (no default output) and its Spatial Source only
 *   tapped wired outs, so that source was silent – its insert is placed unfed and is silent as well, as the editor's
 *   `placeSpatial` leaves it; wiring the out now would make a 6.x draft sound that never did (#478 review).
 *
 * Idempotent (a second run finds no 6.x schema and no `spatialAudio`). `Db::migrate` runs it after `Migration6`.
 */
final class Migration7
{
    /** What the last `run()` reported (`Db::migrate` keeps it for `server/deploy/migrate.php`'s line) */
    public static ?array $last = null;

    /**
     * Takes every 6.x experience to the current schema
     * @return array{schema: int, spatial: int}
     */
    public static function run(): array
    {
        $report = ['schema' => 0, 'spatial' => 0];
        if (!Db::hasTable('experiences')) return $report;
        $report['spatial'] = self::spatialInserts();
        foreach (Db::run('SELECT id, content_schema FROM experiences')->fetchAll() as $row) {
            if (!str_starts_with((string) $row['content_schema'], '6.')) continue;
            Db::run('UPDATE experiences SET content_schema = :schema WHERE id = :id', ['schema' => Editor::CONTENT_SCHEMA, 'id' => (string) $row['id']]);
            $report['schema']++;
        }
        return $report;
    }

    /** #478: every draft's Spatial Source becomes a Spatial insert; the number of inserts made */
    public static function spatialInserts(): int
    {
        if (!Db::hasTable('targets') || !Db::hasTable('entities') || !Db::hasTable('scenes') || !Db::hasTable('entries')) return 0;
        $made = 0;
        $rows = Db::run("SELECT experience_id, ref, data_json FROM entities WHERE data_json LIKE :marker ESCAPE '!'", ['marker' => Db::contains('spatialAudio')])->fetchAll();
        $targets = Db::run("SELECT t.experience_id, t.id, t.entity_ref, t.data_json, e.scene_id FROM targets t JOIN entries e ON e.experience_id = t.experience_id AND e.id = t.entry_id")->fetchAll();
        if (!$rows && !array_filter($targets, fn ($row) => str_contains((string) $row['data_json'], 'spatialAudio'))) return 0;
        Db::transaction(function () use ($rows, $targets, &$made) {
            /** @var array<string, list<array{0: string, 1: string}>> experience → [node path, Spatial path] per shared entity ref */
            $shared = [];
            foreach ($rows as $row) {
                $entity = Editor::decode($row['data_json']);
                $moves = [];
                self::rewrite($entity, [], $moves);
                if (!$moves) {
                    Db::run('UPDATE entities SET data_json = :data WHERE experience_id = :experience AND ref = :ref', ['data' => Editor::encode($entity), 'experience' => $row['experience_id'], 'ref' => $row['ref']]);
                    continue;
                }
                $shared[$row['experience_id'] . "\n" . $row['ref']] = $moves;
                Db::run('UPDATE entities SET data_json = :data WHERE experience_id = :experience AND ref = :ref', ['data' => Editor::encode($entity), 'experience' => $row['experience_id'], 'ref' => $row['ref']]);
            }
            $scenes = [];
            foreach ($targets as $row) {
                $target = Editor::decode($row['data_json']);
                $moves = [];
                if (($target->entity ?? null) instanceof stdClass && !isset($target->entity->ref)) {
                    if (!str_contains((string) $row['data_json'], 'spatialAudio')) continue;
                    self::rewrite($target->entity, [], $moves);
                    Db::run('UPDATE targets SET data_json = :data WHERE experience_id = :experience AND id = :id', ['data' => Editor::encode($target), 'experience' => $row['experience_id'], 'id' => $row['id']]);
                } elseif ($row['entity_ref'] !== null) {
                    $moves = $shared[$row['experience_id'] . "\n" . $row['entity_ref']] ?? [];
                }
                if (!$moves || $row['scene_id'] === null) continue;
                $made += count($moves);
                foreach ($moves as $move) $scenes[$row['experience_id'] . "\n" . $row['scene_id']][] = [$row['id'], ...$move];
            }
            foreach ($scenes as $key => $inserts) {
                [$experience, $scene] = explode("\n", $key, 2);
                $json = Db::value('SELECT data_json FROM scenes WHERE experience_id = :experience AND id = :id', ['experience' => $experience, 'id' => $scene]);
                if (!is_string($json)) continue;
                $data = Editor::decode($json);
                $links = $data->logic->sound->links ?? null;
                if (!is_array($links)) continue;
                foreach ($inserts as [$target, $node, $spatial]) {
                    $from = $node === '' ? $target : "$target/$node";
                    $to = "$target/$spatial";
                    $through = false;
                    foreach ($links as $link) {
                        if (($link->from->at ?? null) === $from && ($link->from->item ?? null) === 'out') {
                            $link->from = (object) ['at' => $to, 'item' => 'out'];
                            $through = true;
                        }
                    }
                    if ($through) $links[] = (object) ['from' => (object) ['at' => $from, 'item' => 'out'], 'to' => (object) ['at' => $to, 'item' => 'in']];
                }
                $data->logic->sound->links = $links;
                Db::run('UPDATE scenes SET data_json = :data WHERE experience_id = :experience AND id = :id', ['data' => Editor::encode($data), 'experience' => $experience, 'id' => $scene]);
            }
        });
        return $made;
    }

    /**
     * Rewrites a node tree in place: the first Spatial Source group directly inside a node with a sound module carries the
     * Spatial insert; `$moves` collects [node path, Spatial path] (dot-joined child indices, '' for the root)
     * @param list<int> $path
     * @param list<array{0: string, 1: string}> $moves
     */
    private static function rewrite(stdClass $node, array $path, array &$moves): void
    {
        $sounding = false;
        foreach ($node->components ?? [] as $component) if (($component->type ?? null) === 'sound') $sounding = true;
        $placed = false;
        foreach ($node->children ?? [] as $i => $child) {
            if (!$child instanceof stdClass) continue;
            if (property_exists($child, 'spatialAudio')) {
                $width = $child->spatialAudio->widthMetres ?? 0;
                unset($child->spatialAudio);
                $free = !array_filter($child->components ?? [], fn ($component) => ($component->type ?? null) === 'sound');
                if ($sounding && !$placed && $free && ($child->type ?? null) === 'group') {
                    $placed = true;
                    $child->components = [...($child->components ?? []), (object) [
                        'type' => 'sound', 'module' => 'spatial',
                        'providerRef' => (object) ['kind' => 'factory', 'bundle' => 'osct', 'item' => 'spatial'],
                        'values' => (object) ['width' => is_int($width) || is_float($width) ? max(0, $width) : 0],
                    ]];
                    $moves[] = [implode('.', $path), implode('.', [...$path, $i])];
                }
            }
            self::rewrite($child, [...$path, $i], $moves);
        }
    }
}
