<?php
declare(strict_types=1);

/**
 * The data step of content schema 7.1 (#302): the configuration's optional `variants` (other encodings of its files – the
 * KTX2 file per level for WebGL). Additive, so no JSON is rewritten: an experience of 7.0 is of 7.1 as it is.
 *
 * - `experiences.content_schema`: an older 7.x experience becomes the current schema, so drafts and publishes say 7.1
 *   from the deploy on (`ContentVersion::assemble()` writes the stored value).
 *
 * Not here: published versions in the content store – a 7.1 reader reads 7.0 versions as they are.
 *
 * Idempotent (a second run finds no older 7.x schema). `Db::migrate` runs it after `Migration7`.
 */
final class Migration7_1
{
    /** What the last `run()` reported (`Db::migrate` keeps it for `server/deploy/migrate.php`'s line) */
    public static ?array $last = null;

    /**
     * Takes every experience of the current MAJOR below the current MINOR to the current schema
     * @return array{schema: int}
     */
    public static function run(): array
    {
        $report = ['schema' => 0];
        if (!Db::hasTable('experiences')) return $report;
        [$major, $minor] = array_map('intval', explode('.', Editor::CONTENT_SCHEMA));
        foreach (Db::run('SELECT id, content_schema FROM experiences')->fetchAll() as $row) {
            if (!preg_match('/^(\d+)\.(\d+)$/', (string) $row['content_schema'], $match)) continue;
            if ((int) $match[1] !== $major || (int) $match[2] >= $minor) continue;
            Db::run('UPDATE experiences SET content_schema = :schema WHERE id = :id', ['schema' => Editor::CONTENT_SCHEMA, 'id' => (string) $row['id']]);
            $report['schema']++;
        }
        return $report;
    }
}
