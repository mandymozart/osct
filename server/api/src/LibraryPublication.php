<?php
declare(strict_types=1);

/** One locked input generation for browser compilation, publication planning and the release CAS. */
final class LibraryPublication
{
    public static function prepare(string $experience): never
    {
        Editor::user();
        Auth::refuseToken('Publishing');
        $snapshot = Db::transaction(fn(): array => self::snapshot($experience, Config::env()));
        Http::json(200, ['receipt' => $snapshot['id'], 'sources' => array_values($snapshot['sources']), 'closure' => self::closure($snapshot)]);
    }

    /** What the edition will carry, as the Publish dialog lists it: each Library document once, who refers to it, the providers. */
    public static function closure(array $snapshot): array
    {
        $receipt = $snapshot['receipt'];
        $referrers = [];
        foreach ((array) $receipt['edges'] as $path => $key) $referrers[$key][] = (string) $path;
        return [
            'managed' => $snapshot['managed'],
            'documents' => array_map(static function (stdClass $doc) use ($referrers): array {
                $key = LibraryClosure::key($doc->ref) . "@{$doc->version}";
                return ['kind' => $doc->kind, 'ref' => $doc->ref, 'version' => $doc->version, 'name' => (string) ($doc->definition->name ?? ''),
                    'paths' => $referrers[$key] ?? []];
            }, $snapshot['documents']),
            'providers' => array_map(static fn(array $binding): array => ['path' => $binding['path'], 'owner' => $binding['owner'],
                'sourceRevision' => $binding['sourceRevision']], $receipt['providers']),
        ];
    }

    /** Called with the writer transaction open. The release pointer identifies the activation event, even after A→B→A. */
    public static function snapshot(string $experience, string $env): array
    {
        $row = Experiences::experienceRow($experience, true);
        $version = ContentVersion::assemble($experience, true);
        // #459: a factory original of a built-in type is no executable – not compiled, carried or bound
        $builtIn = FactoryPlugins::builtInOriginals($experience);
        $sources = array_diff_key(array_column(Plugins::sources($experience), null, 'id'), $builtIn);
        $texts = array_diff_key(Plugins::texts($experience), $builtIn);
        $closure = new LibraryClosure($experience);
        $library = $closure->close($version['configuration']);
        $managed = (bool) $library['documents'] || LibraryRelease::row($experience, $env) !== null;
        $providers = [];
        if ($managed) {
            $providers = $closure->providers(array_values($sources), $texts, $version['configuration']->plugins ?? []);
            $omitted = array_diff_key($sources, $providers['sources']);
            if ($omitted && isset($version['configuration']->plugins)) {
                $version['configuration']->plugins = array_values(array_filter($version['configuration']->plugins,
                    static fn(stdClass $plugin): bool => !isset($omitted[$plugin->id])));
            }
            $sources = $providers['sources'];
            $texts = array_intersect_key($texts, $sources);
        }
        $receipt = [
            'experience' => $experience,
            'environment' => $env,
            'revision' => (int) $row['closure_revision'],
            // The release pointer is the CAS baseline of a managed edition; a legacy publish keeps its store switch
            'pointer' => $managed ? LibraryRelease::generation($experience, $env) : null,
            'configuration' => $version['hash'],
            'files' => LibraryClosure::hash($version['files']),
            'edges' => $library['edges'],
            'documents' => array_map(static fn(stdClass $doc): array => [
                'kind' => $doc->kind, 'ref' => $doc->ref, 'version' => $doc->version, 'sha256' => $doc->sha256,
            ], $library['documents']),
            'providers' => $providers['bindings'] ?? [],
            'sources' => array_map(static fn(array $source): string => $source['sourceRevision'], $sources),
        ];
        return ['id' => LibraryClosure::hash($receipt), 'receipt' => $receipt, 'sources' => $sources, 'texts' => $texts,
            'providers' => $providers['byPlugin'] ?? [], 'version' => $version, 'managed' => $managed, 'documents' => $library['documents']];
    }

    /**
     * Bind and materialize the compiled inputs before the build hash is computed. Every publish names the receipt GET
     * publish/prepare gave it (#432 slice 2: the editor compiles against that receipt); it must still name this snapshot.
     * The compiled providers are bound to it by their code digest and recorded Interface below, and the activation CAS
     * still refuses any later edit.
     */
    public static function bind(array $snapshot, mixed $receipt, array &$injected): void
    {
        if (!is_string($receipt) || !preg_match('/^[0-9a-f]{64}$/D', $receipt)) {
            throw new ApiError(400, 'missing-publish-receipt', 'receipt must be the receipt of GET …/publish/prepare – prepare the publish first.');
        }
        if ($receipt !== $snapshot['id']) {
            throw new ApiError(409, 'stale-publish-inputs', 'The saved draft or its Library changed. Reopen Publish to prepare it again.');
        }
        if (!$snapshot['managed']) return;
        foreach ($snapshot['providers'] as $id => $bindings) {
            $plugin = $injected[$id] ?? null;
            if (!$plugin) throw new ApiError(409, 'missing-publish-provider', "plugins.$id: no compiled executable was supplied.");
            $declaration = $plugin['declaration'];
            $declaration->sha256 = hash('sha256', $plugin['code']);
            $owners = new stdClass();
            foreach ($bindings as $type => $binding) {
                $spec = $declaration->registered->soundModules->$type ?? null;
                if ($declaration->sha256 !== $binding['codeHash'] || LibraryClosure::hash($spec) !== LibraryClosure::hash($binding['spec'])) {
                    throw new ApiError(409, 'stale-publish-provider', "{$binding['path']}: executable or Interface differs from the prepared receipt.");
                }
                $owners->$type = (object) ['ref' => $binding['owner'], 'sourceRevision' => $binding['sourceRevision']];
            }
            $declaration->soundBindings = $owners;
        }
        foreach ($injected as $plugin) $plugin['declaration']->sha256 ??= hash('sha256', $plugin['code']);
    }
}
