<?php
/**
 * Run with php server/tests/spatial-migration.php. #478: Migration7 rewrites a draft's #458 Spatial Source into the factory
 * bundle's Spatial insert – an inline target tree and a shared entity, the scene's wires through the insert – and a second
 * run changes nothing. Uses a temporary SQLite database.
 */
declare(strict_types=1);

$src = dirname(__DIR__) . '/api/src';
spl_autoload_register(function (string $class) use ($src) { if (is_file("$src/$class.php")) require "$src/$class.php"; });
$db = tempnam(sys_get_temp_dir(), 'osct-spatial-') . '.sqlite';
putenv("OSCT_DB_SQLITE_PATH=$db");
putenv('OSCT_CONFIG_FILE=/nonexistent');
$failed = 0;
function check(bool $ok, string $what): void { global $failed; echo ($ok ? 'ok   ' : 'FAIL ') . "$what\n"; if (!$ok) $failed++; }

try {
    Db::pdo();
    $json = fn ($value) => json_encode($value, JSON_UNESCAPED_SLASHES);
    $sampler = ['type' => 'model', 'assets' => [], 'components' => [['type' => 'sound', 'module' => 'sampler', 'values' => ['sample' => 'claw.mp3']]],
        'children' => [['type' => 'group', 'assets' => [], 'spatialAudio' => ['widthMetres' => 0.4]], ['type' => 'group', 'assets' => [], 'spatialAudio' => []]]];
    Db::run("INSERT INTO experiences (id, title, experience_json, initial_scene, files_json, content_schema, created_at, updated_at) VALUES ('book', 'Book', '{}', 'one', '[]', '7.0', '', '')");
    Db::run("INSERT INTO scenes (experience_id, id, position, label, data_json) VALUES ('book', 'one', 0, 'One', :data)", ['data' => $json(['logic' => ['sound' => ['modules' => ['room' => ['module' => 'bus']], 'links' => [
        ['from' => ['at' => 'claw/0', 'item' => 'out'], 'to' => ['at' => 'room', 'item' => 'in']],
        ['from' => ['at' => 'claw/0', 'item' => 'playhead'], 'to' => ['at' => 'room', 'item' => 'gain']],
        ['from' => ['at' => 'shared', 'item' => 'out'], 'to' => ['at' => 'page', 'item' => 'in']],
    ]]]])]);
    foreach (['a' => 'claw', 'b' => 'shared'] as $entry => $target) {
        Db::run("INSERT INTO entries (experience_id, id, scene_id, position, category, title, data_json) VALUES ('book', :id, 'one', 0, 'text', :id, '{}')", ['id' => $entry]);
    }
    Db::run("INSERT INTO targets (experience_id, id, entry_id, image_src, entity_ref, data_json) VALUES ('book', 'claw', 'a', 'a.jpg', NULL, :data)",
        ['data' => $json(['id' => 'claw', 'entity' => ['type' => 'group', 'assets' => [], 'children' => [$sampler]]])]);
    Db::run("INSERT INTO entities (experience_id, ref, position, type, data_json) VALUES ('book', 'hum', 0, 'model', :data)", ['data' => $json($sampler)]);
    Db::run("INSERT INTO targets (experience_id, id, entry_id, image_src, entity_ref, data_json) VALUES ('book', 'shared', 'b', 'b.jpg', 'hum', :data)",
        ['data' => $json(['id' => 'shared', 'entity' => ['ref' => 'hum']])]);
    // A sampler whose out has no wire (scene two: a graph without it; scene three: no graph at all) – silent in 6.x
    $quietLinks = [['from' => ['at' => 'drone', 'item' => 'out'], 'to' => ['at' => 'page', 'item' => 'in']]];
    Db::run("INSERT INTO scenes (experience_id, id, position, label, data_json) VALUES ('book', 'two', 1, 'Two', :data)", ['data' => $json(['logic' => ['sound' => [
        'modules' => ['drone' => ['module' => 'osc']], 'links' => $quietLinks]]])]);
    Db::run("INSERT INTO scenes (experience_id, id, position, label, data_json) VALUES ('book', 'three', 2, 'Three', '{}')");
    foreach (['c' => ['quiet', 'two'], 'd' => ['bare', 'three']] as $entry => [$target, $scene]) {
        Db::run("INSERT INTO entries (experience_id, id, scene_id, position, category, title, data_json) VALUES ('book', :id, :scene, 0, 'text', :id, '{}')", ['id' => $entry, 'scene' => $scene]);
        Db::run("INSERT INTO targets (experience_id, id, entry_id, image_src, entity_ref, data_json) VALUES ('book', :target, :entry, 'c.jpg', NULL, :data)",
            ['target' => $target, 'entry' => $entry, 'data' => $json(['id' => $target, 'entity' => $sampler])]);
    }

    check(Migration7::spatialInserts() === 4, 'four Spatial Sources became inserts (an inline tree, a shared entity, two with an unwired out)');
    check(json_decode((string) Db::value("SELECT data_json FROM scenes WHERE id = 'two'"), true)['logic']['sound']['links'] === $quietLinks
        && Db::value("SELECT data_json FROM scenes WHERE id = 'three'") === '{}',
        'an unwired sampler out stays unwired: its insert is placed unfed (6.x routed audio only along wires – it was silent, and stays so)');
    $quiet = json_decode((string) Db::value("SELECT data_json FROM targets WHERE id = 'quiet'"), true)['entity'];
    check(($quiet['children'][0]['components'][0]['module'] ?? null) === 'spatial', '… and the insert is still made on its node');
    $inline = json_decode((string) Db::value("SELECT data_json FROM targets WHERE id = 'claw'"), true)['entity']['children'][0];
    $insert = ['type' => 'sound', 'module' => 'spatial', 'providerRef' => ['kind' => 'factory', 'bundle' => 'osct', 'item' => 'spatial'], 'values' => ['width' => 0.4]];
    check($inline['children'][0] === ['type' => 'group', 'assets' => [], 'components' => [$insert]], 'the first group carries the Spatial insert with the same Width');
    check($inline['children'][1] === ['type' => 'group', 'assets' => []], 'a further Spatial Source (it never counted) only loses spatialAudio');
    $shared = json_decode((string) Db::value("SELECT data_json FROM entities WHERE ref = 'hum'"), true);
    check(($shared['children'][0]['components'][0] ?? null) === $insert, 'the shared entity too');
    $links = json_decode((string) Db::value("SELECT data_json FROM scenes WHERE id = 'one'"), true)['logic']['sound']['links'];
    check($links === [
        ['from' => ['at' => 'claw/0.0', 'item' => 'out'], 'to' => ['at' => 'room', 'item' => 'in']],
        ['from' => ['at' => 'claw/0', 'item' => 'playhead'], 'to' => ['at' => 'room', 'item' => 'gain']],
        ['from' => ['at' => 'shared/0', 'item' => 'out'], 'to' => ['at' => 'page', 'item' => 'in']],
        ['from' => ['at' => 'claw/0', 'item' => 'out'], 'to' => ['at' => 'claw/0.0', 'item' => 'in']],
        ['from' => ['at' => 'shared', 'item' => 'out'], 'to' => ['at' => 'shared/0', 'item' => 'in']],
    ], "the sampler's audio wires go through its insert; other wires stay");
    $before = Db::run('SELECT data_json FROM scenes UNION ALL SELECT data_json FROM targets UNION ALL SELECT data_json FROM entities')->fetchAll();
    check(Migration7::spatialInserts() === 0 && Db::run('SELECT data_json FROM scenes UNION ALL SELECT data_json FROM targets UNION ALL SELECT data_json FROM entities')->fetchAll() === $before,
        'migrated twice: the second run changes nothing');
} finally {
    @unlink($db);
}
echo $failed ? "$failed failed\n" : "all passed\n";
exit($failed ? 1 : 0);
