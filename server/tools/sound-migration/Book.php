<?php
declare(strict_types=1);

/** Read the active projection on the caller's transaction and connection. */
function candidateBook(PDO $db, string $id): stdClass
{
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
    foreach ($rows('SELECT entry_id,data_json FROM targets WHERE experience_id=?') as $r) {
        if (isset($targets[$r['entry_id']])) throw new UnexpectedValueException('Multiple targets share one entry; cannot identify the planned row');
        $targets[$r['entry_id']]=$decode($r['data_json']);
    }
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
    return $book;
}
