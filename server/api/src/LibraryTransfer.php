<?php
declare(strict_types=1);

/**
 * The editable transfer of Library documents (#432, amendment §3): the draft's export file carries the frozen closure of
 * its saved draft – each referenced instrument and preset revision once, with its stored bytes and digest – from the same
 * locked read as the configuration. An import into an experience that does not exist yet recreates those documents as
 * new Library assets and remaps every pin to them in one pass (asset id and revision), inside the import's transaction;
 * the closure of the imported draft is then checked there, so a missing reference refuses the whole import with its path.
 */
final class LibraryTransfer
{
    /** The export file's `library` from a snapshot (`LibraryPublication::snapshot`) taken in the export's transaction. */
    public static function exported(array $snapshot): array
    {
        return [
            'receipt' => $snapshot['id'],
            'revision' => $snapshot['receipt']['revision'],
            'documents' => array_map(static fn(stdClass $doc): array => [
                'kind' => $doc->kind, 'ref' => $doc->ref, 'version' => $doc->version, 'sha256' => $doc->sha256,
                'name' => (string) ($doc->definition->name ?? $doc->kind), 'text' => $doc->bytes,
            ], array_values(array_filter($snapshot['documents'], static fn(stdClass $doc): bool => is_string($doc->bytes)))),
        ];
    }

    /**
     * An import body's `library`: each document checked (kind, project reference, revision, digest of its bytes, a valid
     * document of its kind) → the plan: one new asset per source asset, its referenced revisions renumbered from 1 in order.
     * @return array{ids: array<string, string>, versions: array<string, int>, assets: list<array{id: string, kind: string, name: string, texts: list<string>}>}
     */
    public static function plan(mixed $library): array
    {
        if (!$library instanceof stdClass) throw new ApiError(400, 'invalid-library', 'library must be an object (an export file\'s).');
        $documents = $library->documents ?? null;
        if (!is_array($documents)) throw new ApiError(400, 'invalid-library', 'library.documents must be a list.');
        $byAsset = [];
        foreach ($documents as $i => $doc) {
            $path = "library.documents[$i]";
            if (!$doc instanceof stdClass || !in_array($doc->kind ?? null, ['instrument', 'preset'], true)
                || !($doc->ref ?? null) instanceof stdClass || ($doc->ref->kind ?? null) !== 'project' || !is_string($doc->ref->id ?? null)
                || !is_int($doc->version ?? null) || $doc->version < 1 || !is_string($doc->text ?? null) || !is_string($doc->sha256 ?? null)) {
                throw new ApiError(400, 'invalid-library', "$path: expected { kind, ref: { kind: project, id }, version, sha256, text }.");
            }
            if (!hash_equals($doc->sha256, hash('sha256', $doc->text))) throw new ApiError(400, 'invalid-library', "$path: the bytes differ from their digest.");
            Assets::checkDocument($doc->kind, $doc->text, $path);
            $old = $doc->ref->id;
            if (isset($byAsset[$old]) && $byAsset[$old]['kind'] !== $doc->kind) throw new ApiError(400, 'invalid-library', "$path: $old is both an instrument and a preset.");
            $byAsset[$old]['kind'] = $doc->kind;
            $byAsset[$old]['name'] = is_string($doc->name ?? null) && $doc->name !== '' ? $doc->name : $doc->kind;
            $byAsset[$old]['versions'][$doc->version] = $doc->text;
        }
        $plan = ['ids' => [], 'versions' => [], 'assets' => []];
        foreach ($byAsset as $old => $asset) {
            ksort($asset['versions']);
            $plan['ids'][$old] = Db::uuid();
            $n = 0;
            foreach (array_keys($asset['versions']) as $version) $plan['versions']["$old@$version"] = ++$n;
            $plan['assets'][] = ['id' => $plan['ids'][$old], 'kind' => $asset['kind'], 'name' => $asset['name'], 'texts' => array_values($asset['versions'])];
        }
        // Instruments before the presets that name them (a preset is checked against its instrument as it is stored)
        usort($plan['assets'], static fn(array $a, array $b): int => ($a['kind'] === 'preset') <=> ($b['kind'] === 'preset'));
        // A preset names its instrument: the stored bytes follow the remap (instruments keep their bytes and digest)
        foreach ($plan['assets'] as &$asset) {
            if ($asset['kind'] !== 'preset') continue;
            $asset['texts'] = array_map(static function (string $text) use ($plan): string {
                $document = json_decode($text, false, 512, JSON_THROW_ON_ERROR);
                self::remap($document, $plan);
                return Editor::encode($document);
            }, $asset['texts']);
        }
        unset($asset);
        return $plan;
    }

    /**
     * Rewrite every project Library reference in place: a pin `{ ref, version }` and a placement `{ id, revision, ref? }`
     * take their renumbered revision (looked up by the source id first), then every `{ kind: project, id }` of a
     * transferred asset its new id. References to other assets stay as they are – the closure check names them.
     */
    public static function remap(mixed &$node, array $plan): void
    {
        if (is_array($node)) {
            foreach ($node as &$child) self::remap($child, $plan);
            unset($child);
            return;
        }
        if (!$node instanceof stdClass) return;
        $ref = $node->ref ?? null;
        if ($ref instanceof stdClass && ($ref->kind ?? null) === 'project' && is_string($ref->id ?? null) && is_int($node->version ?? null)) {
            $node->version = $plan['versions']["{$ref->id}@{$node->version}"] ?? $node->version;
        }
        if (is_string($node->id ?? null) && is_int($node->revision ?? null) && isset($plan['ids'][$node->id])) {
            $node->revision = $plan['versions']["{$node->id}@{$node->revision}"] ?? $node->revision;
            $node->id = $plan['ids'][$node->id];
        }
        foreach (get_object_vars($node) as $key => $value) {
            if (!is_array($value) && !$value instanceof stdClass) continue;
            self::remap($value, $plan);
            $node->$key = $value;
        }
        if (($node->kind ?? null) === 'project' && is_string($node->id ?? null) && isset($plan['ids'][$node->id]) && !isset($node->revision)) {
            $node->id = $plan['ids'][$node->id];
        }
    }

    /**
     * Inside the import's transaction, after its rows: the planned assets with their revisions, then the closure of the
     * imported draft. Files written are listed in `$written` so the caller removes them when the transaction fails.
     * @return list<array{path: string, message: string}> provider problems the next publish will refuse (a sound plugin
     *         that has not run here yet) – the documents themselves must close, else the import fails with the path
     */
    public static function import(string $experienceId, array $plan, array $user, array &$written): array
    {
        foreach ($plan['assets'] as $asset) Assets::importDocument($experienceId, $asset, $user, $written);
        $configuration = ContentVersion::assemble($experienceId, true)['configuration'];
        $closure = new LibraryClosure($experienceId);
        $library = $closure->close($configuration);
        if (!$library['documents']) return [];
        try {
            $closure->providers(array_values(Plugins::sources($experienceId)), Plugins::texts($experienceId), $configuration->plugins ?? []);
        } catch (ApiError $error) {
            return [['path' => (string) ($error->details['path'] ?? ''), 'message' => $error->getMessage()]];
        }
        return [];
    }
}
