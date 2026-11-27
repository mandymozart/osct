<?php
/** Two independent database sessions drive a conditional HTTP save on either side of a provider commit. */
function soundRaces(string $scope, string $path, string $revision, array $graph, string $editor, array $settings): void
{
    global $root, $tmp, $mysql;
    static $server;
    $ready = "$tmp/sound-validated";
    $release = "$tmp/sound-release";
    if (!$server) {
        // Instrument only a private copy. Pause after the production validator and before its transaction commits.
        $source = str_replace('__DIR__', var_export("$root/api/src", true), file_get_contents("$root/api/src/SoundAuthoring.php"));
        $needle = '$guard->graph($sound);';
        if (substr_count($source, $needle) !== 1) throw new RuntimeException('Sound validation checkpoint moved');
        $barrier = 'if (isset($_SERVER["HTTP_X_TEST_BARRIER"])) { touch(' . var_export($ready, true)
            . '); $until = microtime(true)+8; while (!is_file(' . var_export($release, true)
            . ')) { clearstatcache(); if (microtime(true)>$until) throw new RuntimeException("barrier expired"); usleep(10000); }}';
        file_put_contents("$tmp/SoundAuthoring.php", str_replace($needle, "$needle\n$barrier", $source));
        $router = str_replace('__DIR__', var_export("$root/api", true), file_get_contents("$root/api/index.php"));
        $router = str_replace('require ' . var_export("$root/api", true) . ' . "/src/$class.php";',
            'require $class === "SoundAuthoring" ? ' . var_export("$tmp/SoundAuthoring.php", true) . ' : ' . var_export("$root/api/src", true) . ' . "/$class.php";', $router);
        file_put_contents("$tmp/sound-router.php", $router);
        $server = startApi($settings, "$tmp/sound-router.php");
    }
    $send = static function (bool $barrier) use ($server, $path, $revision, $graph, $editor) {
        $port = parse_url($server, PHP_URL_PORT);
        $stream = fsockopen('127.0.0.1', $port);
        stream_set_timeout($stream, 12);
        $body = json_encode(['expectedSoundRevision' => $revision, 'sound' => $graph]);
        $headers = $barrier ? "X-Test-Barrier: 1\r\n" : '';
        fwrite($stream, "PUT /api$path HTTP/1.1\r\nHost: localhost:$port\r\nAuthorization: Bearer $editor\r\nOrigin: http://localhost:5173\r\nContent-Type: application/json\r\n" . $headers . "Content-Length: " . strlen($body) . "\r\nConnection: close\r\n\r\n$body");
        return $stream;
    };
    $db = connect('test');
    if ($mysql) $db->exec('SET innodb_lock_wait_timeout=1');
    else $db->exec('PRAGMA busy_timeout=200');
    $row = $db->query("SELECT * FROM plugins WHERE experience_id='sound-proof' AND id='sample'")->fetch(PDO::FETCH_ASSOC);
    foreach (['source edit', 'rival insert'] as $change) {
        $mutate = static function () use ($row, $db, $change) {
            if ($change === 'source edit') {
                $db->prepare("UPDATE plugins SET source=? WHERE experience_id='sound-proof' AND id='sample'")->execute([$row['source'] . "\n// edited"]);
            } else {
                $copy = array_replace($row, ['id' => 'rival']);
                $columns = implode(',', array_keys($copy));
                $values = implode(',', array_fill(0, count($copy), '?'));
                $db->prepare("INSERT INTO plugins ($columns) VALUES ($values)")->execute(array_values($copy));
            }
        };
        @unlink($release);
        @unlink($ready);
        $request = $send(true);
        try {
            $until = microtime(true) + 6;
            while (!is_file($ready) && microtime(true) < $until) { clearstatcache(); usleep(10000); }
            if (!is_file($ready)) throw new RuntimeException("$scope did not reach validation checkpoint");
            $blocked = false;
            try { $mutate(); } catch (PDOException $error) {
                $blocked = str_contains($error->getMessage(), 'locked') || str_contains($error->getMessage(), 'Lock wait timeout');
                if (!$blocked) throw $error;
            }
            check($blocked, "$scope validated graph holds $change through commit");
        } finally { touch($release); }
        check(str_contains(fgets($request), ' 200 '), "$scope sound commits first");
        fclose($request);
        $db->beginTransaction();
        $mutate();
        $request = $send(false);
        usleep(100000);
        $db->commit();
        $response = stream_get_contents($request);
        fclose($request);
        check(str_contains($response, ' 409 ') && str_contains($response, 'sound-provider-unresolved'), "$scope $change commits first and graph refuses");
        if ($change === 'source edit') $db->prepare("UPDATE plugins SET source=? WHERE experience_id='sound-proof' AND id='sample'")->execute([$row['source']]);
        else $db->exec("DELETE FROM plugins WHERE experience_id='sound-proof' AND id='rival'");
    }
}
