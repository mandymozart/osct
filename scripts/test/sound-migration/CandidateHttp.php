<?php
declare(strict_types=1);

/** Loaded only by the disposable candidate HTTP server. Release API sources do not load this file. */
final class CandidateHttp
{
    /** Consume only the historical document covered by the independently prepared transformation. */
    public static function historicalImport(string $id, stdClass $body): stdClass
    {
        if (!SoundMigrationPlan::acceptsHistoricalSchema($body->configuration->version->schema ?? null)) {
            throw new ApiError(409,'unsupported-schema','This version cannot enter the historical migration.');
        }
        $pin=json_decode(file_get_contents(getenv('CANDIDATE_IMPORT')),false,512,JSON_THROW_ON_ERROR);
        $controls=[];
        foreach (['create','confirm'] as $field) {
            if (property_exists($body,$field)) { $controls[$field]=$body->$field; unset($body->$field); }
        }
        if ($id!==$pin->historical->experience || Reverts::canon($body)!==Reverts::canon($pin->historical)) {
            throw new ApiError(409,'historical-evidence','The historical import differs from the approved revision.');
        }
        foreach ($controls as $field=>$value) $pin->normalized->$field=$value;
        return $pin->normalized;
    }

    public static function history(array $row): array
    {
        $pins=json_decode(file_get_contents(getenv('CANDIDATE_HISTORY')),true,512,JSON_THROW_ON_ERROR);
        $pin=$pins[$row['id']] ?? null;
        if (!$pin) throw new ApiError(409,'history-conflict','This historical change has no candidate approval.');
        foreach (['before_json','after_json'] as $side) {
            if ($row['experience_id']!==$pin['book'] || $row['kind']!=='logic' ||
                hash('sha256',$row[$side])!==$pin['hashes'][$side]) throw new ApiError(409,'history-conflict','Historical evidence changed.');
            $row[$side]=$pin['transient'][$side];
        }
        return $row;
    }

    public static function check(string $book, stdClass $config, array $compiled): void
    {
        $check=static function ($p) use ($book,$compiled) {
            $type=$p->module;
            if (!isset($p->providerRef) && in_array($type,['macro','stick','video','follower','vca','bus','master'],true)) return;
            $ref=$p->providerRef ?? null;
            $factory=($ref->kind ?? '')==='factory';
            $id=$factory ? Db::value('SELECT plugin_id FROM factory_originals WHERE experience_id=:b AND bundle_id=:bundle AND item_id=:item',
                ['b'=>$book,'bundle'=>$ref->bundle ?? '', 'item'=>$ref->item ?? '']) : ($ref->id ?? null);
            $record=$id ? Plugins::soundRecord($book,$id) : null;
            if (!$factory && (($ref->kind ?? '')!=='project' || ($id && Db::value('SELECT item_id FROM factory_originals WHERE experience_id=:b AND plugin_id=:p',['b'=>$book,'p'=>$id])))) $record=null;
            if (!$record || !isset($compiled[$id],$record->soundModules->{$type}) ||
                $record->codeHash!==hash('sha256',$compiled[$id]['code'])) throw new ApiError(409,'candidate-provider','Missing or stale resolved provider.');
        };
        foreach ([$config->experience,...$config->scenes] as $scope) foreach ($scope->logic->sound->modules ?? [] as $module) $check($module);
        $node=static function($n) use (&$node,$check) {
            foreach ($n->components ?? [] as $c) if (($c->type ?? null)==='sound') $check($c);
            foreach ($n->children ?? [] as $child) $node($child);
        };
        foreach ($config->entities ?? [] as $n) $node($n);
        foreach ($config->entries as $entry) $node($entry->target->entity ?? null);
    }
}
