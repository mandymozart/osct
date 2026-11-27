<?php
declare(strict_types=1);

/** Private staging for a single Library create or version-conditional replacement. */
final class SampleImports
{
    private static function person(): string
    {
        $user = Editor::user();
        Auth::refuseToken('Importing a sample original');
        return $user['id'];
    }

    public static function begin(string $experience): never
    {
        $person = self::person();
        Experiences::exists($experience);
        $input = Http::body();
        $name = $input['filename'] ?? null;
        $rate = $input['rate'] ?? null;
        $frames = $input['frames'] ?? null;
        $channels = $input['channels'] ?? null;
        $expected = $input['expectedVersion'] ?? 0;
        $asset = $input['assetId'] ?? null;
        if (!is_string($name) || strlen($name) > 255 || basename(str_replace('\\', '/', $name)) !== $name ||
            preg_match('/[[:cntrl:]]/', $name) || !preg_match('/\.(wav|aiff?|aifc|flac)$/iD', $name) ||
            !is_int($rate) || $rate < 1 || $rate > 768000 || !is_int($frames) || $frames < 1 || $frames > 60 * $rate ||
            !in_array($channels, [1, 2], true) || !is_int($expected) ||
            ($asset === null ? $expected !== 0 : !is_string($asset) || $expected < 1)) {
            throw new ApiError(400, 'invalid-sample-import', 'Expected a named lossless mono or stereo source of at most 60 seconds and a valid destination version.');
        }
        if ($asset !== null) Assets::checkSampleDestination($experience, $asset, $expected);
        $id = Db::uuid();
        Db::run('DELETE FROM sample_imports WHERE expires_at < :now', ['now' => time()]);
        Db::run('INSERT INTO sample_imports (id, experience_id, depositor_id, asset_id, expected_version, filename, source_frames, source_rate, channels, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [$id, $experience, $person, $asset ?? Db::uuid(), $expected, $name, $frames, $rate, $channels, time() + 3600]);
        Http::json(201, ['id' => $id]);
    }

    private static function attempt(string $experience, string $id, string $person, bool $lock): array
    {
        $row = Db::one('SELECT * FROM sample_imports WHERE experience_id = ? AND id = ? AND depositor_id = ? AND expires_at >= ?' .
            ($lock && !Db::isSqlite() ? ' FOR UPDATE' : ''), [$experience, $id, $person, time()]);
        if (!$row) throw new ApiError(404, 'sample-import-unavailable', 'Sample import unavailable.');
        return $row;
    }

    public static function part(string $experience, string $id, string $slot): never
    {
        $person = self::person();
        $attempt = self::attempt($experience, $id, $person, false);
        $max = $slot === 'original' ? Config::int('ASSET_MAX_BYTES') : 1500000;
        $bytes = Assets::body($max, "$max bytes");
        if ($slot === 'original') SampleDelivery::verifySource($bytes, $attempt);
        else SampleDelivery::verify($bytes, (int)$slot, (int)$attempt['channels'], (int)$attempt['source_frames'], (int)$attempt['source_rate']);
        Db::transaction(static function () use ($experience, $id, $person, $slot, $bytes) {
            if (self::attempt($experience, $id, $person, true)['result_json'] !== null) throw new ApiError(409, 'sample-import-complete', 'The sample was already installed.');
            Db::run('DELETE FROM sample_import_chunks WHERE attempt_id = ? AND slot = ?', [$id, $slot]);
            $insert = Db::pdo()->prepare('INSERT INTO sample_import_chunks (attempt_id, slot, sequence_no, payload) VALUES (?, ?, ?, ?)');
            for ($offset = 0; $offset < strlen($bytes); $offset += 262144) {
                $insert->bindValue(1, $id);
                $insert->bindValue(2, $slot);
                $insert->bindValue(3, intdiv($offset, 262144), PDO::PARAM_INT);
                $insert->bindValue(4, substr($bytes, $offset, 262144), PDO::PARAM_LOB);
                $insert->execute();
            }
        });
        Http::json(204, null);
    }

    public static function finish(string $experience, string $id): never
    {
        $person = self::person();
        $written = [];
        $store = ContentStore::assets();
        try {
            $result = Db::transaction(static function () use ($experience, $id, $person, $store, &$written) {
                $attempt = self::attempt($experience, $id, $person, true);
                if ($attempt['result_json'] !== null) return json_decode($attempt['result_json'], true, 512, JSON_THROW_ON_ERROR);
                $parts = [];
                foreach (['original', '64', '128', '192'] as $slot) {
                    $rows = Db::run('SELECT payload FROM sample_import_chunks WHERE attempt_id = ? AND slot = ? ORDER BY sequence_no', [$id, $slot]);
                    $bytes = '';
                    while (($chunk = $rows->fetchColumn()) !== false) $bytes .= $chunk;
                    if ($bytes === '') throw new ApiError(409, 'incomplete-sample-import', "Missing sample part: $slot.");
                    $parts[$slot] = $bytes;
                }
                $result = Assets::installSample($attempt, $parts, $store, $written);
                Db::run('DELETE FROM sample_import_chunks WHERE attempt_id = ?', [$id]);
                Db::run('UPDATE sample_imports SET result_json = ? WHERE id = ?', [Editor::encode($result), $id]);
                return $result;
            });
        } catch (Throwable $error) {
            foreach ($written as $path) $store->delete($path);
            throw $error;
        }
        Http::json(200, $result);
    }

    public static function cancel(string $experience, string $id): never
    {
        $person = self::person();
        Db::run('DELETE FROM sample_imports WHERE id = ? AND experience_id = ? AND depositor_id = ?', [$id,$experience,$person]);
        Http::json(204, null);
    }
}
