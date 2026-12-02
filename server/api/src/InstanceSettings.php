<?php
declare(strict_types=1);

/**
 * The instance's own settings (table `instance_settings`, one row per name) – for now its default experience (#484):
 * the experience the reader and the desktop landing open at `/` (an address that names no experience, no source and
 * no experience this browser opened last). An admin sets it in the editor (an experience's sheet, docs/admin.md); there
 * is no built-in fallback – without one, `/` says that no default is set.
 *
 *   GET /instance                     → { defaultExperience: id | null } – public, the reader asks at start
 *   PUT /admin/default-experience     { experience: id | null } → { defaultExperience } – admins (Admin::actor), never
 *                                       an AI connection's token
 *
 * Deleting the experience that is the default clears it (`forget`).
 */
final class InstanceSettings
{
    public const DEFAULT_EXPERIENCE = 'default_experience';

    /** A setting's value, null when it is not set */
    public static function get(string $name): ?string
    {
        $value = Db::value('SELECT value FROM instance_settings WHERE name = :name', ['name' => $name]);
        return is_string($value) && $value !== '' ? $value : null;
    }

    /** Stores a setting (null = not set) with who set it and when */
    public static function set(string $name, ?string $value, string $by): void
    {
        $params = ['name' => $name, 'value' => $value, 'at' => Db::now(), 'by' => $by];
        Db::run('INSERT INTO instance_settings (name, value, updated_at, updated_by) VALUES (:name, :value, :at, :by) '
            . (Db::isSqlite()
                ? 'ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by'
                : 'ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)'),
            $params);
    }

    /** The default experience – only while that experience exists on this instance; null = none set */
    public static function defaultExperience(): ?string
    {
        $id = self::get(self::DEFAULT_EXPERIENCE);
        if ($id === null) return null;
        return Db::value('SELECT id FROM experiences WHERE id = :id', ['id' => $id]) !== null ? $id : null;
    }

    /** GET /instance → { defaultExperience } */
    public static function instance(): never
    {
        header('Cache-Control: no-cache');
        Http::json(200, ['defaultExperience' => self::defaultExperience()]);
    }

    /**
     * PUT /admin/default-experience { experience: id | null } → { defaultExperience }: an experience of this instance
     * (404 not-found otherwise), or null to set none
     */
    public static function putDefaultExperience(): never
    {
        $actor = Admin::actor();
        $body = Http::body();
        if (!array_key_exists('experience', $body)) throw new ApiError(400, 'invalid-experience', 'Name the experience (experience: id, or null for none).');
        $experience = $body['experience'];
        if ($experience !== null) {
            if (!is_string($experience) || !preg_match('/^' . Editor::ID . '$/', $experience)) throw new ApiError(400, 'invalid-experience', 'experience must be an experience id or null.');
            if (Db::value('SELECT id FROM experiences WHERE id = :id', ['id' => $experience]) === null) throw new ApiError(404, 'not-found', 'No such experience.');
        }
        self::set(self::DEFAULT_EXPERIENCE, $experience, Admin::by($actor));
        Http::json(200, ['defaultExperience' => self::defaultExperience()]);
    }

    /** An experience is deleted: when it was the default, the instance has none */
    public static function forget(string $experienceId): void
    {
        Db::run('UPDATE instance_settings SET value = NULL WHERE name = :name AND value = :experience',
            ['name' => self::DEFAULT_EXPERIENCE, 'experience' => $experienceId]);
    }
}
