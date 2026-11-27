<?php
declare(strict_types=1);
// Test driver only: use a fresh harness database and a per-run nonce. Never load deployment connection settings.
require __DIR__.'/../../../server/tools/sound-migration/CandidateApply.php';
require_once __DIR__.'/../../../server/api/src/Http.php';
spl_autoload_register(static function($class){require __DIR__."/../../../server/api/src/$class.php";});
try {
    [$self,$driver,$scratch,$cmd]=$argv;
    $scratch=realpath($scratch);
    if (!$scratch || dirname($scratch)!==realpath(sys_get_temp_dir()) || !str_starts_with(basename($scratch),'osct387-shadow-')) throw new RuntimeException('Expected dedicated test directory');
    $nonce=file_get_contents($scratch.'/nonce');
    if (!preg_match('/^[a-f0-9]{32}$/D',$nonce)) throw new RuntimeException('Invalid shadow nonce');
    if ($driver==='sqlite') {
        $file=$scratch.'/shadow.sqlite';
        if (str_replace('\\','/',$file)!==str_replace('\\','/',getenv('OSCT_DB_SQLITE_PATH'))) throw new RuntimeException('Wrong fixture path');
        $db=new PDO('sqlite:'.$file);
        $db->exec('PRAGMA foreign_keys=ON');
        $db->exec('PRAGMA busy_timeout=8000');
    } elseif ($driver==='mysql') {
        $port=(int)getenv('OSCT_DB_PORT');
        $name='candidate_387_'.$nonce;
        if ($port<1024 || $port===3306 || getenv('OSCT_DB_NAME')!==$name || getenv('OSCT_DB_HOST')!=='127.0.0.1') throw new RuntimeException('Expected disposable loopback service');
        $db=new PDO("mysql:host=127.0.0.1;port=$port;dbname=$name;charset=utf8mb4",getenv('OSCT_DB_USER'),getenv('OSCT_DB_PASS'));
    } else throw new RuntimeException('Unknown fixture driver');
    $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE,PDO::FETCH_ASSOC);
    $db->setAttribute(PDO::ATTR_ERRMODE,PDO::ERRMODE_EXCEPTION);
    $db->setAttribute(PDO::ATTR_EMULATE_PREPARES,false);
    $query=static function($sql,$args=[])use($db){$q=$db->prepare($sql);$q->execute($args);return $q;};
    if ($cmd==='bootstrap') {
        $count=$db->query($driver==='sqlite'?"SELECT count(*) FROM sqlite_master WHERE type='table'":"SELECT count(*) FROM information_schema.tables WHERE table_schema=database()")->fetchColumn();
        if ($count) throw new RuntimeException('Bootstrap requires an empty database');
        // Use actual schema migrations against the verified isolated connection.
        $slot=new ReflectionProperty(Db::class,'pdo');$slot->setValue(null,$db);Db::migrate();
        $db->exec('CREATE TABLE candidate_387_marker (nonce CHAR(32) PRIMARY KEY)');
        $query('INSERT INTO candidate_387_marker VALUES(?)',[$nonce]);
        $db->exec('CREATE TABLE candidate_387_runs(slot INTEGER PRIMARY KEY,inputs_hash CHAR(64),post_root CHAR(64),plan_hash CHAR(64),plan_json TEXT)');
        exit;
    }
    if ($db->query('SELECT nonce FROM candidate_387_marker')->fetchColumn()!==$nonce) throw new RuntimeException('Not this test shadow');
    $actor='38700000-0000-4000-8000-000000000001';
    $ts=1795737600000;
    $load=static fn($name)=>json_decode(file_get_contents("$scratch/$name.json"),false,512,JSON_THROW_ON_ERROR);
    if ($cmd==='load') {
        // Populate from the explicitly selected copy only. Foreign auth identities were removed from #387's redacted fixture.
        $db->exec($driver==='sqlite'?'PRAGMA foreign_keys=OFF':'SET FOREIGN_KEY_CHECKS=0');
        foreach ($load('seed') as $table=>$rows) {
            if (!preg_match('/^[a-z][a-z0-9_]*$/D',$table)) throw new RuntimeException('Invalid fixture table');
            foreach ($rows as $row) {
                $cols=array_keys((array)$row);
                foreach ($cols as $col) if (!preg_match('/^[a-z][a-z0-9_]*$/D',$col)) throw new RuntimeException('Invalid fixture column');
                $query("INSERT INTO `$table` (`".implode('`,`',$cols)."`) VALUES(".implode(',',array_fill(0,count($cols),'?')).')',array_values((array)$row));
            }
        }
        exit;
    }
    if ($cmd==='historical-logic') {
        $id=$argv[4];
        (new ReflectionProperty(Db::class,'pdo'))->setValue(null,$db);
        $experience=json_decode($query('SELECT experience_json FROM experiences WHERE id=?',[$id])->fetchColumn());
        $logic=$experience->logic;
        $logic->sound->modules->voice->values->length=1.8;
        (new ReflectionMethod(Experiences::class,'storeLogic'))->invoke(null,$id,$logic,['id'=>$actor]);
        exit;
    }
    if ($cmd==='restore-row') {
        $id=$argv[4];
        (new ReflectionProperty(Db::class,'pdo'))->setValue(null,$db);
        $db->beginTransaction();
        $row=$query('SELECT * FROM changes WHERE experience_id=? AND id=?',[$id,$argv[5]])->fetch();
        $transient=$load('transient-row');
        $row['before_json']=$transient->before_json;
        $row['after_json']=$transient->after_json;
        $state=[];
        if ($row['kind']==='logic') {
            $current=Experiences::experienceRow($id,true,true);
            if ($current['content_schema']!=='candidate-387') throw new RuntimeException('Expected disposable candidate schema');
            $state['experience']=Editor::decode($current['experience_json']);
        }
        $result=(new ReflectionMethod(Reverts::class,'plan'))->invoke(null,$id,[$row],[$row],['id'=>$actor],true,$state);
        $db->commit();
        echo json_encode($result,JSON_THROW_ON_ERROR);exit;
    }
    if ($cmd==='archive-fixture') {
        $book=candidateBook($db,$argv[4]); $sources=$book->sources; unset($book->sources);
        $book->initialScene='stage';
        echo SoundMigrationPlan::stable((object)['format'=>'osct-export','formatVersion'=>2,'experience'=>$argv[4],
            'configuration'=>$book,'sources'=>$sources,'files'=>new stdClass(),'assetsBase'=>getenv('OSCT_TEST_MEDIA_BASE')]);
        exit;
    }
    if ($cmd==='parent') {
        $book=candidateBook($db,$argv[4]);
        $plan=SoundMigrationPlan::run($book);
        echo SoundMigrationPlan::stable((object)['inventorySha256'=>$plan['inventorySha256'],'declarations'=>$book->plugins]);exit;
    }
    if ($cmd==='ahead') {
        $db->beginTransaction();
        $query("UPDATE scenes SET label='drained writer' WHERE experience_id='resolved' AND id='stage'");
        file_put_contents($scratch.'/ahead','1');
        for($i=0;$i<200 && !is_file($scratch.'/drain');$i++)usleep(50000);
        if (!is_file($scratch.'/drain')) throw new RuntimeException('Writer handshake timed out');
        $db->commit();exit;
    }
    if ($cmd==='writer') {
        $query("UPDATE scenes SET label='other writer' WHERE experience_id='resolved' AND id='stage'");
        echo 'written';exit;
    }
    if ($cmd==='version-fixture') {
        $query("UPDATE experiences SET content_schema=? WHERE id='resolved'",[$argv[4]]);
        exit;
    }
    if ($cmd==='source-fixture') {
        $query("UPDATE plugins SET source=? WHERE experience_id='resolved' AND id=?",[file_get_contents($scratch.'/source.ts'),$argv[4]]);
        exit;
    }
    if ($cmd==='reader-fixture') {
        $query("UPDATE experiences SET plugins_json=? WHERE id='resolved'",[file_get_contents($scratch.'/reader.json') ?: null]);
        exit;
    }
    if ($cmd==='mutation') {
        $commands=[
            'add'=>"INSERT INTO scenes(experience_id,id,position,label,data_json) VALUES('resolved','added',1,'New','{}')",
            'remove'=>"DELETE FROM scenes WHERE experience_id='resolved' AND id='added'",
            'edit'=>"UPDATE scenes SET label='Changed' WHERE experience_id='resolved' AND id='stage'",
            'reset'=>"UPDATE scenes SET label='Stage' WHERE experience_id='resolved' AND id='stage'",
            'receipt'=>"UPDATE plugins SET sound_record_json='{}' WHERE experience_id='resolved' AND id='sampler'",
            'unreceipt'=>"UPDATE plugins SET sound_record_json=NULL WHERE experience_id='resolved' AND id='sampler'",
        ];
        $db->exec($commands[$argv[4]]);exit;
    }
    if ($cmd==='dump') {
        $tables=$db->query($driver==='sqlite'?"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name":"SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() ORDER BY table_name")->fetchAll(PDO::FETCH_COLUMN);
        $data=[];
        foreach ($tables as $table) {
            $rows=$db->query("SELECT * FROM `$table`")->fetchAll(PDO::FETCH_OBJ);
            usort($rows,static fn($a,$b)=>strcmp(SoundMigrationPlan::stable($a),SoundMigrationPlan::stable($b)));
            $data[$table]=$rows;
        }
        echo SoundMigrationPlan::stable((object)$data);exit;
    }
    $apply=new CandidateApply($db,$scratch.'/artifacts',trim(file_get_contents($scratch.'/package')),$actor,$ts,$nonce);
    $proofs=$load('proofs');
    if ($cmd==='plan') {echo SoundMigrationPlan::stable($apply->plan($proofs));exit;}
    if ($cmd!=='apply') throw new RuntimeException('Unknown command');
    $checkpoint=static function($stage) use($argv,$scratch) {
        if (($argv[4] ?? '')===$stage) throw new RuntimeException('Injected failure '.$stage);
        if (($argv[4] ?? '')==='hold' && $stage==='fenced') {
            file_put_contents($scratch.'/locked','1');
            for($i=0;$i<200 && !is_file($scratch.'/release');$i++)usleep(50000);
            if (!is_file($scratch.'/release')) throw new RuntimeException('Fence handshake timed out');
        }
    };
    echo $apply->apply($load('plan'),$proofs,$checkpoint);
} catch(Throwable $e){fwrite(STDERR,$e->getMessage()."\n");exit(2);}
