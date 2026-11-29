<?php
declare(strict_types=1);

/**
 * The data step of content schema 7.0 (#435 – Tilman, 2026-11-29: "major bump please. of course."): a `bus` module's
 * `mute` and `solo` values. A MAJOR only because a 6.x reader's guard refuses them; nothing was renamed or removed, so no
 * JSON is rewritten – a 6.x experience is of 7.0 as it is.
 *
 * - `experiences.content_schema`: a 6.x experience becomes the current schema (the editor reads and writes only 7.x; a
 *   4.x or 5.x one became the current schema in `Migration5` / `Migration6` already).
 *
 * Not here: published versions in the content store – a 7.0 reader reads 6.x versions as they are; a publish after the
 * migration writes a 7.0 version.
 *
 * Idempotent (a second run finds no 6.x schema). `Db::migrate` runs it after `Migration6`.
 */
final class Migration7
{
    /** What the last `run()` reported (`Db::migrate` keeps it for `server/deploy/migrate.php`'s line) */
    public static ?array $last = null;

    /**
     * Takes every 6.x experience to the current schema
     * @return array{schema: int}
     */
    public static function run(): array
    {
        $report = ['schema' => 0];
        if (!Db::hasTable('experiences')) return $report;
        foreach (Db::run('SELECT id, content_schema FROM experiences')->fetchAll() as $row) {
            if (!str_starts_with((string) $row['content_schema'], '6.')) continue;
            Db::run('UPDATE experiences SET content_schema = :schema WHERE id = :id', ['schema' => Editor::CONTENT_SCHEMA, 'id' => (string) $row['id']]);
            $report['schema']++;
        }
        return $report;
    }
}
