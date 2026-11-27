<?php
declare(strict_types=1);
require __DIR__.'/Plan.php';
require __DIR__.'/Book.php';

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
    $book = candidateBook($db,$id);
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
