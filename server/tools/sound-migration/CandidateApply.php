<?php
declare(strict_types=1);
require_once __DIR__.'/Book.php';
require_once __DIR__.'/Plan.php';

/** Explicit shadow-instance API. The harness supplies a dedicated connection; never uses the app's configured DB. */
final class CandidateApply
{
    private const SCHEMA = 'candidate-387'; // Disposable marker. The release schema is undecided.
    private bool $sqlite;

    public function __construct(private PDO $db, private string $dir, private string $package, private string $actor, private int $stamp, string $shadowNonce)
    {
        if (!preg_match('/^[a-f0-9]{32}$/D',$shadowNonce) || $db->query('SELECT nonce FROM candidate_387_marker')->fetchColumn()!==$shadowNonce) {
            throw new RuntimeException('Disposable shadow marker mismatch');
        }
        $this->sqlite=$db->getAttribute(PDO::ATTR_DRIVER_NAME)==='sqlite';
    }

    private function fileRevision(array $files): string
    {
        usort($files,static fn($a,$b)=>[$a->name!=='index.ts',$a->name]<=>[$b->name!=='index.ts',$b->name]);
        return hash('sha256',json_encode($files,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE));
    }

    private function query(string $sql, array $args=[]): PDOStatement
    {
        $q=$this->db->prepare($sql);
        $q->execute($args);
        return $q;
    }

    private function tables(): array
    {
        $sql=$this->sqlite ? "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
            : "SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() ORDER BY table_name";
        $tables=$this->query($sql)->fetchAll(PDO::FETCH_COLUMN);
        foreach ($tables as $name) if (!preg_match('/^[a-z][a-z0-9_]*$/D',$name)) throw new RuntimeException('Unexpected table name');
        return $tables;
    }

    private function fenced(callable $work): mixed
    {
        $tables=$this->tables();
        if ($this->sqlite) $this->db->exec('BEGIN IMMEDIATE');
        else {
            if ($this->query("SELECT count(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND engine<>'InnoDB'")->fetchColumn()>0) {
                throw new RuntimeException('Shadow apply requires transactional InnoDB tables');
            }
            // Table WRITE locks drain older transactions and unconditionally block ordinary SQL writers, including inserts.
            $this->db->exec('SET autocommit=0');
            $this->db->exec('LOCK TABLES '.implode(', ',array_map(static fn($name)=>"`$name` WRITE",$tables)));
        }
        try {
            if ($tables!==$this->tables()) throw new RuntimeException('Table membership changed while fencing');
            $result=$work();
            $this->db->exec('COMMIT');
            return $result;
        } catch(Throwable $e) {
            $this->db->exec('ROLLBACK');
            throw $e;
        } finally {
            if (!$this->sqlite) {
                $this->db->exec('UNLOCK TABLES');
                $this->db->exec('SET autocommit=1');
            }
        }
    }

    private function state(): string
    {
        // Hash each table as a multiset: additions, removals, edits, receipts, ownership, history and untouched books.
        $state=[];
        foreach ($this->tables() as $table) {
            if ($table==='candidate_387_runs') continue; // The journal binds its own plan and resulting root.
            $rows=[];
            foreach ($this->query("SELECT * FROM `$table`") as $row) $rows[]=hash('sha256',serialize($row));
            sort($rows,SORT_STRING);
            $columns=$this->sqlite ? $this->query("PRAGMA table_info(`$table`)")->fetchAll() : $this->query("SHOW COLUMNS FROM `$table`")->fetchAll();
            $state[$table]=hash('sha256',serialize($columns).implode('',$rows));
        }
        return hash('sha256',SoundMigrationPlan::stable((object)$state));
    }

    private function blob(string $digest): string
    {
        if (!preg_match('/^[a-f0-9]{64}$/D',$digest)) throw new RuntimeException('Invalid artifact key');
        $path=$this->dir.'/'.$digest;
        $bytes=is_file($path) ? file_get_contents($path) : false;
        if ($bytes===false || !hash_equals($digest,hash('sha256',$bytes))) throw new RuntimeException('Missing or corrupt pinned artifact');
        return $bytes;
    }

    private function artifacts(): array
    {
        $pin=json_decode($this->blob($this->package),false,512,JSON_THROW_ON_ERROR);
        $raw=$this->blob($pin->manifest);
        $shipped=file_get_contents(__DIR__.'/../../api/src/factory/osct/manifest.json');
        if ($raw!==$shipped) throw new RuntimeException('Pinned bundle differs from candidate package');
        $manifest=json_decode($raw,false,512,JSON_THROW_ON_ERROR);
        if (count($manifest->plugins)!==count($pin->items) || !$pin->compiler || !$pin->pluginApi || !$pin->revision) throw new RuntimeException('Incomplete candidate receipt');
        $items=[];
        foreach ($manifest->plugins as $i=>$item) {
            $p=$pin->items[$i]; $source=$this->blob($item->sourceSha256);
            $this->blob($item->codeSha256);
            $files=[['name'=>'index.ts','text'=>$source]];
            $json=static fn($value)=>json_encode($value,JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);
            $receipt=['sourceRevision'=>hash('sha256',$json($files)),'codeHash'=>$item->codeSha256,'soundModules'=>(object)[$item->type=>$item->spec]];
            if ($p->id!==$item->id || $p->type!==$item->type || $p->source!==$item->sourceSha256 || $p->code!==$item->codeSha256 ||
                $p->interface!==hash('sha256',$json($item->spec)) || SoundMigrationPlan::stable($p->receipt)!==SoundMigrationPlan::stable((object)$receipt)) {
                throw new RuntimeException('Candidate registration receipt mismatch');
            }
            $items[$item->id]=['type'=>$item->type,'source'=>$source,'receipt'=>$json($receipt)];
        }
        return [$manifest,$raw,$items,$pin->historical];
    }

    private function planLocked(stdClass $proofs): array
    {
        [$bundle,$raw,$items,$historical]=$this->artifacts();
        $inputs=hash('sha256',SoundMigrationPlan::stable((object)['proofs'=>$proofs,'package'=>$this->package,'actor'=>$this->actor,'timestamp'=>$this->stamp,'schema'=>self::SCHEMA]));
        $state=$this->state();
        $journal=$this->query('SELECT * FROM candidate_387_runs WHERE slot=1')->fetch();
        if ($journal) {
            if ($inputs!==$journal['inputs_hash'] || $state!==$journal['post_root'] ||
                $journal['plan_hash']!==hash('sha256',$journal['plan_json'])) throw new RuntimeException('Completed shadow differs from pinned run');
            $saved=json_decode($journal['plan_json'],false,512,JSON_THROW_ON_ERROR);
            foreach ($saved->books as $book) foreach ((array)$book->attestations as $digest) {
                $receipt=json_decode($this->blob($digest),false,512,JSON_THROW_ON_ERROR);
                $this->blob($receipt->codeHash);
            }
            return [$saved,true];
        }
        $books=[];$blocked=[];
        $ids=$this->query('SELECT id FROM experiences ORDER BY id')->fetchAll(PDO::FETCH_COLUMN);
        foreach ($ids as $id) {
            $book=candidateBook($this->db,$id);
            $proof=$proofs->{$id} ?? null;
            $report=SoundMigrationPlan::run($book,$proof);
            $conflicts=$report['conflicts'];
            $owned=$this->query('SELECT item_id,plugin_id FROM factory_originals WHERE experience_id=? AND bundle_id=?',[$id,$bundle->id])->fetchAll(PDO::FETCH_KEY_PAIR);
            $install=$this->query('SELECT version FROM factory_installs WHERE experience_id=? AND bundle_id=?',[$id,$bundle->id])->fetchColumn();
            if ($install!==false && ($install!==$bundle->version || ($owned!=array_combine(array_keys($items),array_keys($items))))) $conflicts[]=['reason'=>'existing-install-mismatch'];
            $editableFactorySpecs=[]; $shortProfile=[]; $retire=[]; $removeDeclarations=[]; $projectTypes=[]; $attestations=[]; $projectReceipts=[];
            foreach ($book->sources as $plugin) {
                $pid=$plugin->id;
                if (isset($owned[$pid]) && $owned[$pid]===$pid && isset($items[$pid])) {
                    $shortProfile[$pid]=false;
                    $editableFactorySpecs[$pid]=json_decode($items[$pid]['receipt'])->soundModules->{$items[$pid]['type']};
                    $row=$this->query('SELECT source,files_json,sound_record_json FROM plugins WHERE experience_id=? AND id=?',[$id,$pid])->fetch();
                    if ($row['source']!==$items[$pid]['source'] || !in_array($row['files_json'],[null,'[]'],true) ||
                        $row['sound_record_json']!==$items[$pid]['receipt']) $conflicts[]=['id'=>$pid,'reason'=>'installed-original-drift'];
                    continue;
                }
                // A historical original may occupy today's canonical document ID. Require the verified historical
                // source claim on this inventory, its exact canonical file set, and an allowlisted source revision.
                $digest=SoundMigrationPlan::digestFiles($plugin->files);
                $catalog=json_decode(file_get_contents(__DIR__.'/../../../shared/migration/provider-revisions.json'));
                $revision=$catalog->{$digest->entryLfSha256} ?? null;
                $claims=$revision ? ($proof->claims->{$revision->registeredType} ?? []) : [];
                if (count($claims)===1 && ($claims[0]->kind ?? null)==='factory-source' && $claims[0]->id===$pid &&
                    $claims[0]->canonical===$digest->canonical && $claims[0]->sourceSha256===$digest->entryLfSha256 &&
                    count($plugin->files)===1 && $revision->item===$pid && isset($items[$pid])) {
                    $lineage=$this->query('SELECT factory_lineage_json FROM plugins WHERE experience_id=? AND id=?',[$id,$pid])->fetchColumn();
                    if ($lineage!==null) $conflicts[]=['id'=>$pid,'reason'=>'conflicting-clone-ancestry'];
                    $shortProfile[$pid]=$revision->short;
                    $editableFactorySpecs[$pid]=$historical->{$digest->entryLfSha256}->spec ?? null;
                    if (!$editableFactorySpecs[$pid]) $conflicts[]=['id'=>$pid,'reason'=>'missing-historical-interface'];
                    $retire[]=$pid;continue;
                }
                if (isset($items[$pid])) { $conflicts[]=['id'=>$pid,'reason'=>'reserved-project-id'];continue; }
                $project=$proof->projectRuns->{$pid} ?? null;
                if (!$project || $project->canonical!==$digest->canonical) { $conflicts[]=['id'=>$pid,'reason'=>'pending-project-registration'];continue; }
                // Only independently prepared, pinned project reports are accepted, including positive empty runs.
                $attested=json_decode($this->blob($project->receiptArtifact),false,512,JSON_THROW_ON_ERROR);
                $this->blob($attested->codeHash);
                if ($attested->id!==$pid || $attested->canonical!==$digest->canonical || $attested->sourceRevision!==$this->fileRevision($plugin->files) || $attested->candidatePackage!==$this->package ||
                    !$attested->soundModules instanceof stdClass || array_intersect(array_keys((array)$attested->soundModules),array_column($items,'type'))) {
                    $conflicts[]=['id'=>$pid,'reason'=>'project-receipt-conflict'];
                    continue;
                }
                $attestations['source/'.$pid]=$project->receiptArtifact;
                $projectReceipts[$pid]=(array)$attested->soundModules
                    ? (object)['sourceRevision'=>$attested->sourceRevision,'codeHash'=>$attested->codeHash,'soundModules'=>$attested->soundModules]
                    : null;
                foreach ((array)$attested->soundModules as $type=>$_) {
                    if (isset($projectTypes[$type])) $conflicts[]=['id'=>$pid,'reason'=>'duplicate-project-type'];
                    $projectTypes[$type]=$pid;
                }
            }
            foreach ($book->plugins as $decl) {
                $sound=$decl->registered->soundModules ?? null;
                $types=is_object($sound) ? array_keys((array)$sound) : [];
                if (count($types)===1 && isset($proof->recovery->{$decl->id})) {
                    try {
                        [, $ref, $readerShort]=SoundMigrationPlan::recoveredProvider($types[0],$decl,$proof);
                        $recovered=$ref->item;
                        if (isset($items[$recovered])) {
                            // A sound-only recovery must not retire unrelated components, node types, passes or materials.
                            foreach ($decl->registered as $category=>$registrations) {
                                if ($category!=='soundModules' && (array)$registrations) throw new DomainException('mixed-reader-provider');
                            }
                            if (isset($editableFactorySpecs[$recovered]) &&
                                ($shortProfile[$recovered]!==$readerShort || SoundMigrationPlan::stable($editableFactorySpecs[$recovered])!==SoundMigrationPlan::stable($sound->{$types[0]}))) {
                                throw new DomainException('editable-reader-interface-conflict');
                            }
                            $removeDeclarations[]=$decl->id;
                            continue;
                        }
                    } catch (DomainException $e) {
                        $conflicts[]=['id'=>$decl->id,'reason'=>$e->getMessage()];
                        continue;
                    }
                }
                $reader=$proof->readerRuns->{$decl->id} ?? null;
                if ($reader && !isset($items[$decl->id]) && !in_array($decl->id,$retire,true)) {
                    $run=json_decode($this->blob($reader->receiptArtifact),false,512,JSON_THROW_ON_ERROR);
                    $bytes=$this->blob($run->codeHash);
                    if ($run->id===$decl->id && $run->origin===$decl->src && $run->candidatePackage===$this->package &&
                        $run->soundModules instanceof stdClass && $reader->origin===$decl->src && $reader->codeHash===hash('sha256',$bytes) &&
                        ($sound===null || SoundMigrationPlan::stable($run->soundModules)===SoundMigrationPlan::stable($sound))) {
                        $collision=false;
                        foreach ((array)$run->soundModules as $type=>$_) {
                            if (in_array($type,array_column($items,'type'),true) || (isset($projectTypes[$type]) && $projectTypes[$type]!==$decl->id)) $collision=true;
                            $projectTypes[$type]=$decl->id;
                        }
                        if (!$collision) {
                            $attestations['reader/'.$decl->id]=$reader->receiptArtifact;
                            continue;
                        }
                    }
                }
                // Source and reader inventories can have the same ID and different executables. A declaration alone
                // never attests to its executable. Leave unverified reader providers on the old app/database pair.
                $conflicts[]=['id'=>$decl->id,'reason'=>'unresolved-reader-registration'];
            }
            foreach ($report['changes'] as $change) {
                $ref=$change['after']->providerRef;
                if ($ref->kind==='project' && !isset($projectReceipts[$ref->id]->soundModules->{$change['after']->module})) {
                    $conflicts[]=['path'=>$change['path'],'reason'=>'placement-project-receipt-mismatch'];
                }
            }
            if ($conflicts) $blocked[$id]=$conflicts;
            $books[$id]=(object)['oldSchema'=>$book->version->schema,'changes'=>$report['changes'],'replace'=>$retire,'attestations'=>(object)$attestations,'projectReceipts'=>(object)$projectReceipts,'removeDeclarations'=>$removeDeclarations,'installed'=>$install!==false];
        }
        return [(object)['inputs'=>$inputs,'before'=>$state,'schema'=>self::SCHEMA,'package'=>$this->package,'books'=>(object)$books,'blocked'=>(object)$blocked],false];
    }

    public function plan(stdClass $proofs): stdClass
    {
        return $this->fenced(fn()=>$this->planLocked($proofs)[0]);
    }
    /** Apply only changes to the placement identity; retain the row's raw media paths and every unrelated property. */
    private function rewrite(string $id, stdClass $change): void
    {
        $parts=array_map(static fn($s)=>str_replace(['~1','~0'],['/','~'],$s),explode('/',substr($change->path,1)));
        $scope=array_shift($parts);
        if ($scope==='experience') {
            [$table,$column,$where,$args]=['experiences','experience_json','id=?',[$id]];
        } else {
            $key=array_shift($parts);
            [$table,$column,$where,$args]=match($scope) {
                'entries'=>['targets','data_json','experience_id=? AND entry_id=?',[$id,$key]],
                'entities'=>['entities','data_json','experience_id=? AND ref=?',[$id,$key]],
                'scenes'=>['scenes','data_json','experience_id=? AND id=?',[$id,$key]],
                default=>throw new RuntimeException('Unknown placement scope')
            };
            if ($scope==='entries' && array_shift($parts)!=='target') throw new RuntimeException('Unknown entry path');
        }
        $raw=$this->query("SELECT $column FROM $table WHERE $where",$args)->fetchColumn();
        if ($raw===false) throw new RuntimeException('Missing planned row');
        $root=json_decode($raw,false,512,JSON_THROW_ON_ERROR);
        $node=&$root;
        foreach ($parts as $key) {
            if (is_array($node) && ctype_digit($key) && array_key_exists((int)$key,$node)) $node=&$node[(int)$key];
            elseif (is_object($node) && property_exists($node,$key)) $node=&$node->$key;
            else throw new RuntimeException('Missing planned path');
        }
        if (($node->module ?? null)!==$change->before->module || property_exists($node,'providerRef')) throw new RuntimeException('Placement changed');
        $node->module=$change->after->module;
        $node->providerRef=$change->after->providerRef;
        if (isset($change->after->compatProfile)) $node->compatProfile=$change->after->compatProfile;
        $json=json_encode($root,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);
        $this->query("UPDATE $table SET $column=? WHERE $where",[$json,...$args]);
    }

    public function apply(stdClass $expected, stdClass $proofs, ?callable $checkpoint=null): string
    {
        return $this->fenced(function() use($expected,$proofs,$checkpoint) {
            [$actual,$completed]=$this->planLocked($proofs);
            $plan=SoundMigrationPlan::stable($actual);
            if ($plan!==SoundMigrationPlan::stable($expected)) throw new RuntimeException('Stale plan; replan the shadow');
            if ((array)$actual->blocked) throw new RuntimeException('Unresolved shadow inventory');
            if ($completed) return 'already-applied';
            [$bundle,$raw,$items,$historical]=$this->artifacts();
            if (!$this->query('SELECT id FROM users WHERE id=?',[$this->actor])->fetchColumn()) throw new RuntimeException('Unknown shadow installer');
            $checkpoint && $checkpoint('fenced');
            $version=$this->query('SELECT digest,manifest_json FROM factory_versions WHERE bundle_id=? AND version=?',[$bundle->id,$bundle->version])->fetch();
            if (!$version) $this->query('INSERT INTO factory_versions(bundle_id,version,digest,manifest_json) VALUES(?,?,?,?)',
                [$bundle->id,$bundle->version,hash('sha256',$raw),$raw]);
            elseif ($version['digest']!==hash('sha256',$raw) || $version['manifest_json']!==$raw) throw new RuntimeException('Version digest collision');
            foreach ($actual->books as $id=>$book) {
                if (!$book->installed) {
                    $this->query('INSERT INTO factory_installs(experience_id,bundle_id,version,author) VALUES(?,?,?,?)',[$id,$bundle->id,$bundle->version,$bundle->author]);
                    foreach ($items as $pid=>$item) {
                        if (in_array($pid,$book->replace,true)) {
                            $this->query('UPDATE plugins SET source=?,files_json=NULL,origin_json=NULL,updated_by=?,updated_at=?,sound_record_json=? WHERE experience_id=? AND id=?',
                                [$item['source'],$this->actor,$this->stamp,$item['receipt'],$id,$pid]);
                        } else {
                            $this->query('INSERT INTO plugins(experience_id,id,source,created_by,updated_by,created_at,updated_at,sound_record_json) VALUES(?,?,?,?,?,?,?,?)',
                                [$id,$pid,$item['source'],$this->actor,$this->actor,$this->stamp,$this->stamp,$item['receipt']]);
                        }
                        $this->query('INSERT INTO factory_originals(experience_id,bundle_id,item_id,plugin_id) VALUES(?,?,?,?)',[$id,$bundle->id,$pid,$pid]);
                    }
                }
                foreach ($book->projectReceipts as $pid=>$receipt) {
                    $next=$receipt===null ? null : json_encode($receipt,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE);
                    $stored=$this->query('SELECT sound_record_json FROM plugins WHERE experience_id=? AND id=?',[$id,$pid])->fetchColumn();
                    if ($stored!==$next) $this->query('UPDATE plugins SET sound_record_json=? WHERE experience_id=? AND id=?',[$next,$id,$pid]);
                }
                $checkpoint && $checkpoint('after-providers');
                foreach ($book->changes as $change) $this->rewrite($id,(object)$change);
                if ($book->removeDeclarations) {
                    $json=$this->query('SELECT plugins_json FROM experiences WHERE id=?',[$id])->fetchColumn();
                    $kept=array_values(array_filter(json_decode($json,false,512,JSON_THROW_ON_ERROR),static fn($p)=>!in_array($p->id,$book->removeDeclarations,true)));
                    $this->query('UPDATE experiences SET plugins_json=? WHERE id=?',[json_encode($kept,JSON_THROW_ON_ERROR|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE),$id]);
                }
                $checkpoint && $checkpoint('before-schema');
                $this->query('UPDATE experiences SET content_schema=?,updated_at=? WHERE id=?',[self::SCHEMA,gmdate('Y-m-d H:i:s',intdiv($this->stamp,1000)),$id]);
                $changeId=substr(hash('sha256',$actual->inputs.':'.$id),0,32);
                $this->query('INSERT INTO changes(id,experience_id,user_id,kind,ref,before_json,after_json,created_at) VALUES(?,?,?,?,?,?,?,?)',
                    [$changeId,$id,$this->actor,'migration','sound-candidate',json_encode($book->oldSchema),json_encode(self::SCHEMA),$this->stamp]);
            }
            $this->query('INSERT INTO candidate_387_runs(slot,inputs_hash,post_root,plan_hash,plan_json) VALUES(1,?,?,?,?)',
                [$actual->inputs,$this->state(),hash('sha256',$plan),$plan]);
            $checkpoint && $checkpoint('before-commit');
            return 'applied';
        });
    }
}
