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
        Http::json(200, ['receipt' => $snapshot['id'], 'sources' => array_values($snapshot['sources'])]);
    }

    /** Called with the writer transaction open. The release pointer identifies the activation event, even after A→B→A. */
    public static function snapshot(string $experience, string $env): array
    {
        $row = Experiences::experienceRow($experience, true);
        $version = ContentVersion::assemble($experience, true);
        $sources = array_column(Plugins::sources($experience), null, 'id');
        $texts = Plugins::texts($experience);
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
            'providers' => $providers['byPlugin'] ?? [], 'version' => $version, 'managed' => $managed];
    }

    /**
     * Bind and materialize the compiled inputs before the build hash is computed. A receipt from GET publish/prepare must
     * still name this snapshot; without one (today's editor) the compiled providers are bound to the snapshot by their
     * code digest and recorded Interface below, and the activation CAS still refuses any later edit.
     */
    public static function bind(array $snapshot, mixed $receipt, array &$injected): void
    {
        if ($receipt !== null && $receipt !== $snapshot['id']) {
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
