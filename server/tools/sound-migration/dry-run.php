<?php
declare(strict_types=1);
require __DIR__.'/Plan.php';

function readJson(string $name): stdClass
{
    $raw = $name === '-' ? stream_get_contents(STDIN) : file_get_contents($name);
    return json_decode($raw, false, 512, JSON_THROW_ON_ERROR);
}

function databaseBook(string $filename, string $id): stdClass
{
    $path = realpath($filename);
    if ($path === false || !is_file($path)) throw new InvalidArgumentException('Missing database copy');
    // SQLite URI mode prevents creation and writes. Do not bootstrap the normal API or call Db::migrate.
    $uri = str_replace(['%','?','#'],['%25','%3F','%23'],str_replace('\\','/',$path));
    $db = new PDO('sqlite:file:'.$uri.'?mode=ro',null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
    $db->exec('PRAGMA query_only=ON');
    $db->beginTransaction();
    $rows = static function(string $sql) use ($db,$id): array {
        $query = $db->prepare($sql);
        $query->execute([$id]);
        return $query->fetchAll(PDO::FETCH_ASSOC);
    };
    $decode = static fn($value) => json_decode($value,false,512,JSON_THROW_ON_ERROR);
    $root = $rows('SELECT experience_json,content_schema,plugins_json,assets_base FROM experiences WHERE id=?')[0] ?? null;
    if (!$root) throw new InvalidArgumentException('Experience missing from database');
    $book = (object)['experience'=>$decode($root['experience_json']),'version'=>(object)['schema'=>$root['content_schema']],
        'plugins'=>$decode($root['plugins_json'] ?? '[]'),'scenes'=>[],'entries'=>[],'entities'=>new stdClass(),'sources'=>[]];
    $targets=[];
    foreach ($rows('SELECT entry_id,data_json FROM targets WHERE experience_id=?') as $r) $targets[$r['entry_id']]=$decode($r['data_json']);
    foreach (['scenes','entries'] as $table) {
        foreach ($rows("SELECT id,data_json FROM $table WHERE experience_id=? ORDER BY id") as $r) {
            $node=$decode($r['data_json']);
            $node->id=$r['id'];
            if ($table==='entries' && isset($targets[$node->id])) {
                $node->target=$targets[$node->id];
                unset($targets[$node->id]);
            }
            $book->{$table}[]=$node;
        }
    }
    if ($targets) throw new UnexpectedValueException('Unattached targets require review');
    foreach ($rows('SELECT ref,data_json FROM entities WHERE experience_id=?') as $r) $book->entities->{$r['ref']}=$decode($r['data_json']);
    foreach ($rows('SELECT id,source,files_json FROM plugins WHERE experience_id=?') as $r) {
        $book->sources[]=(object)['id'=>$r['id'],'files'=>[(object)['name'=>'index.ts','text'=>$r['source']],...$decode($r['files_json'] ?? '[]')]];
    }
    // Match the export's absolute /assets/content/ references without touching saved source text.
    $base=rtrim((string)$root['assets_base'],'/');
    $absolutize = static function (&$value) use (&$absolutize,$base) {
        if (is_string($value) && str_starts_with($value,'/assets/content/')) $value=$base.$value;
        elseif (is_array($value) || is_object($value)) foreach ($value as &$child) $absolutize($child);
    };
    if ($base !== '') foreach (['experience','scenes','entries','entities','plugins'] as $key) $absolutize($book->$key);
    $db->rollBack();
    return $book;
}

try {
    $mode = $argv[1] ?? '';
    if ($mode === 'db' || $mode === 'parent') {
        $book = databaseBook($argv[2],$argv[3]);
        if ($mode === 'parent') {
            $plan=SoundMigrationPlan::run($book);
            echo SoundMigrationPlan::stable((object)['inventorySha256'=>$plan['inventorySha256'],'declarations'=>$book->plugins]),"\n";
            exit(0);
        }
        $sidecar = $argv[4] ?? null;
    } elseif ($mode === 'source') {
        $input = readJson($argv[2]);
        $book = $input->configuration ?? $input;
        if (isset($input->configuration)) $book->sources = $input->sources ?? [];
        $sidecar = $argv[3] ?? null;
    } else throw new InvalidArgumentException('Expected db COPY ID [PROOF] or source FILE|- [PROOF]');
    $report = SoundMigrationPlan::run($book,$sidecar ? readJson($sidecar) : null);
    $report['status'] = $report['conflicts'] ? 'blocked' : 'ready';
    echo SoundMigrationPlan::stable((object)$report),"\n";
    exit($report['conflicts'] ? 2 : 0);
} catch (Throwable $e) { fwrite(STDERR,$e->getMessage()."\n"); exit(1); }
