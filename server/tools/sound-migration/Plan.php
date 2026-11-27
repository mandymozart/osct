<?php
declare(strict_types=1);

/** Read-only PHP implementation of the source planner. The trusted caller supplies ownership separately. */
final class SoundMigrationPlan
{
    private const CORE = ['macro','stick','video','follower','vca','bus','master'];
    private const JSON = JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE;

    public static function acceptsHistoricalSchema(mixed $schema): bool
    {
        return is_string($schema) && preg_match('/^(?:[1-5]\.\d+|6\.(?:[0-9]|10))$/D',$schema)===1;
    }

    /** Sort object keys by UTF-8 bytes. Serialize binary64 with the same decimal cutoffs as JSON.stringify. */
    public static function stable(mixed $value): string
    {
        if (is_array($value) && array_is_list($value)) {
            return '['.implode(',',array_map([self::class,'stable'],$value)).']';
        }
        if (is_array($value) || is_object($value)) {
            $items=(array)$value;
            ksort($items,SORT_STRING);
            $pairs=[];
            foreach ($items as $key=>$item) $pairs[]=self::stable((string)$key).':'.self::stable($item);
            return '{'.implode(',',$pairs).'}';
        }
        if (is_int($value) && abs($value)>9007199254740991) throw new UnexpectedValueException('Integer exceeds portable precision');
        $text=json_encode($value,self::JSON | JSON_UNESCAPED_LINE_TERMINATORS);
        if (!is_float($value)) return $text;
        if ($value==0) return '0';
        if (!str_contains($text,'e')) return $text;
        [$mantissa,$exponent]=explode('e',$text);
        $exp=(int)$exponent;
        $mantissa=preg_replace('/\.0$/','',$mantissa);
        if ($exp < -6 || $exp >= 21) return $mantissa.'e'.($exp>=0?'+':'').$exp;
        $digits=str_replace(['-','.'],'',$mantissa);
        $point=$exp+1;
        $decimal=$point<=0 ? '0.'.str_repeat('0',-$point).$digits :
            ($point>=strlen($digits) ? str_pad($digits,$point,'0') : substr($digits,0,$point).'.'.substr($digits,$point));
        return ($value<0?'-':'').$decimal;
    }

    private static function segment(string $id): string
    {
        return str_replace(['~','/'], ['~0','~1'], $id);
    }

    private static function entity(mixed $node, string $path, array &$placements): void
    {
        foreach ($node->components ?? [] as $index => $component) {
            if (($component->type ?? null) === 'sound') $placements["$path/components/$index"] = $component;
        }
        foreach ($node->children ?? [] as $index => $child) self::entity($child,"$path/children/$index",$placements);
    }

    private static function modules(mixed $root, string $path, array &$placements): void
    {
        foreach ($root->logic->sound->modules ?? [] as $id => $module) {
            $placements[$path.'/logic/sound/modules/'.self::segment((string)$id)] = $module;
        }
    }

    public static function digestFiles(array $files): stdClass
    {
        $texts = [];
        foreach ($files as $file) {
            if (!is_string($file->name ?? null) || !is_string($file->text ?? null) || isset($texts[$file->name])) {
                throw new UnexpectedValueException('Invalid or duplicate plugin file');
            }
            $texts[$file->name] = $file->text;
        }
        ksort($texts,SORT_STRING);
        $framed = ''; $raw = []; $entryDigest = null;
        foreach ($texts as $name => $text) {
            $raw[$name] = hash('sha256',$text);
            $lf = str_replace("\r\n","\n",$text);
            if ($name === 'index.ts') $entryDigest = hash('sha256',$lf);
            $framed .= pack('N',strlen($name)).$name.pack('N',strlen($lf)).$lf;
        }
        return (object)['raw'=>(object)$raw,'canonical'=>hash('sha256',$framed),'entryLfSha256'=>$entryDigest];
    }

    public static function run(stdClass $book, ?stdClass $proof = null): array
    {
        $places = []; $files = [];
        self::modules($book->experience,'/experience',$places);
        foreach ($book->scenes ?? [] as $row) self::modules($row,'/scenes/'.self::segment($row->id),$places);
        foreach ($book->entries ?? [] as $row) self::entity($row->target->entity ?? null,'/entries/'.self::segment($row->id).'/target/entity',$places);
        foreach ($book->entities ?? [] as $id => $entity) self::entity($entity,'/entities/'.self::segment((string)$id),$places);
        foreach ($book->sources ?? [] as $source) {
            if (isset($files[$source->id])) throw new UnexpectedValueException('Duplicate source ID');
            $files[$source->id] = self::digestFiles($source->files);
        }
        ksort($places,SORT_STRING); ksort($files,SORT_STRING);
        $declared = [];
        foreach ($book->plugins ?? [] as $plugin) {
            if (isset($declared[$plugin->id])) throw new UnexpectedValueException('Duplicate declaration ID');
            $declared[$plugin->id] = $plugin;
        }
        ksort($declared,SORT_STRING);
        // An editable export may omit the recorded Interface of a declaration with a saved source.
        // Supplement omissions only from the pinned parent. A conflicting declaration is never replaced.
        foreach ($proof->declarations ?? [] as $parent) {
            $existing = $declared[$parent->id] ?? null;
            if ($existing) {
                foreach (get_object_vars($existing) as $key=>$value) {
                    if (!property_exists($parent,$key) || self::stable($value)!==self::stable($parent->$key)) {
                        throw new UnexpectedValueException('Conflicting parent declaration: '.$parent->id);
                    }
                }
            }
            $declared[$parent->id] = $parent;
        }
        ksort($declared,SORT_STRING);
        $canonical = array_map(static fn($file) => $file->canonical,$files);
        $inventory = (object)['book'=>$book->experience->id,'schema'=>$book->version->schema,
            'placements'=>(object)$places,'sources'=>(object)$canonical,'declarations'=>(object)$declared];
        $pin = hash('sha256',self::stable($inventory));
        $report = ['scope'=>'active-sound-placements','experience'=>$inventory->book,'schema'=>$inventory->schema,'inventorySha256'=>$pin,
            'files'=>(object)$files,'changes'=>[],'conflicts'=>[],'placementCount'=>count($places)];
        if (!self::acceptsHistoricalSchema($inventory->schema)) {
            $report['conflicts'][] = ['path'=>'/version/schema','reason'=>'unsupported-schema'];
            return $report;
        }
        if ($proof && ($proof->inventorySha256 ?? '') !== $pin) {
            $report['conflicts'][] = ['path'=>'/','reason'=>'stale-parent-inventory'];
            return $report;
        }
        $revisions = json_decode(file_get_contents(__DIR__.'/../../../shared/migration/provider-revisions.json'),true,512,JSON_THROW_ON_ERROR);
        foreach ($places as $path => $before) {
            $type = $before->module ?? null;
            $claims = is_string($type) ? ($proof->claims->{$type} ?? []) : [];
            $owners = [];
            foreach ($declared as $id=>$plugin) if (is_string($type) && isset($plugin->registered->soundModules->{$type})) $owners[]=$id;
            try {
                if (is_object($before) && (property_exists($before,'providerRef') || property_exists($before,'compatProfile'))) throw new DomainException('unexpected-candidate-placement');
                if (!$claims && !$owners && in_array($type,self::CORE,true)) continue;
                if (!is_string($type)) throw new DomainException('missing-module-type');
                if (!$claims && count($owners) === 1 && !isset($files[$owners[0]])) throw new DomainException('quarantine-compiled-provider');
                if (count($owners)>1) throw new DomainException('ambiguous-provider');
                if (count($claims) !== 1) throw new DomainException($claims ? 'ambiguous-provider' : 'missing-provider-evidence');
                $after = clone $before;
                [$after->module,$after->providerRef,$short] = self::provider($type,$claims[0],$files,$declared,$proof,$revisions);
                if ($short) $after->compatProfile = 'sampler-v1-4s';
                $report['changes'][] = ['path'=>$path,'before'=>$before,'after'=>$after];
            } catch (DomainException $e) {
                $report['conflicts'][] = ['path'=>$path,'type'=>$type,'reason'=>$e->getMessage()];
            }
        }
        return $report;
    }

    private static function verifyArtifact(mixed $encoded, mixed $digest): void
    {
        $bytes = is_string($encoded) ? base64_decode($encoded,true) : false;
        if ($bytes === false || $bytes === '' || base64_encode($bytes) !== $encoded || hash('sha256',$bytes) !== $digest) {
            throw new DomainException('quarantine-compiled-provider');
        }
    }

    /** Independently bind an imported reader declaration to its verified recovery tuple, even when editable source also exists. */
    public static function recoveredProvider(string $type, stdClass $declaration, stdClass $proof): array
    {
        $catalog=json_decode(file_get_contents(__DIR__.'/../../../shared/migration/provider-revisions.json'),true,512,JSON_THROW_ON_ERROR);
        return self::provider($type,(object)['kind'=>'compiled-only','id'=>$declaration->id],[],[$declaration->id=>$declaration],$proof,$catalog);
    }

    private static function provider(string $type, stdClass $claim, array $files, array $declared, stdClass $proof, array $revisions): array
    {
        $kind = $claim->kind ?? '';
        $id = $claim->id ?? '';
        $spec = $declared[$id]->registered->soundModules->{$type} ?? null;
        foreach ($declared as $other => $plugin) {
            if ($other !== $id && isset($plugin->registered->soundModules->{$type})) throw new DomainException('conflicting-declared-provider');
        }
        if ($kind === 'historical-engine' && in_array($type,['lfo','sampler'],true) && !$id) {
            $item = $type; $short = $type === 'sampler';
        } elseif ($kind === 'factory-source' || $kind === 'project') {
            $source = $files[$id] ?? null;
            if (!$source || $source->canonical !== ($claim->canonical ?? null)) throw new DomainException('source-fingerprint-mismatch');
            if ($kind === 'project') return [$type,(object)['kind'=>'project','id'=>$id],false];
            $revision = $revisions[$claim->sourceSha256 ?? ''] ?? null;
            // Bind the historical digest to the exact current entry. The canonical frame additionally covers every file.
            if (!$revision || $revision['registeredType'] !== $type || count((array)$source->raw)!==1 ||
                $source->entryLfSha256 !== $claim->sourceSha256) throw new DomainException('unverified-factory-revision');
            $item = $revision['item']; $short = $revision['short'];
        } elseif ($kind === 'compiled-only') {
            $origin = $declared[$id]->src ?? null;
            $tuple = $proof->recovery->{$id} ?? null;
            if (isset($files[$id]) || !$origin || !$spec || !$tuple || $tuple->origin !== $origin ||
                $tuple->type !== $type || $tuple->bundle !== 'osct' ||
                hash('sha256', self::stable($spec)) !== $tuple->interfaceSha256) throw new DomainException('quarantine-compiled-provider');
            self::verifyArtifact($proof->executables->{$origin} ?? null,$tuple->executableSha256 ?? null);
            self::verifyArtifact($proof->sourceArtifacts->{$tuple->canonicalArtifactSourceSha256} ?? null,$tuple->canonicalArtifactSourceSha256 ?? null);
            $revision = $revisions[$tuple->canonicalArtifactSourceSha256] ?? null;
            if ($revision && $revision['registeredType'] === $type && $revision['item'] === $tuple->item &&
                is_string($tuple->version ?? null) && $tuple->version !== '') {
                $item = $revision['item']; $short = $revision['short'];
            } else {
                $package=json_decode(file_get_contents(__DIR__.'/../../api/src/factory/osct/manifest.json'),false,512,JSON_THROW_ON_ERROR);
                foreach ($package->plugins as $entry) {
                    if ($package->version === $tuple->version && $entry->id === $tuple->item && $entry->type === $type &&
                        $entry->sourceSha256 === $tuple->canonicalArtifactSourceSha256 && $entry->codeSha256 === $tuple->executableSha256 &&
                        self::stable($entry->spec) === self::stable($spec)) return [$type,(object)['kind'=>'factory','bundle'=>'osct','item'=>$entry->id],false];
                }
                throw new DomainException('quarantine-compiled-provider');
            }
        } else throw new DomainException('unverified-provider');
        return [$item === 'voice-sidechain' ? 'voiceSidechain' : $item,(object)['kind'=>'factory','bundle'=>'osct','item'=>$item],$short];
    }
}
