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
        $parts = $input['parts'] ?? null;
        if (!is_array($parts) || count($parts) !== 4) throw new ApiError(400, 'invalid-sample-parts', 'Declare the original and all three levels.');
        foreach (['original', 64, 128, 192] as $slot) {
            $part = $parts[$slot] ?? null;
            if (!is_int($part['size'] ?? null) || $part['size'] < 1 || !is_string($part['sha256'] ?? null)
                || !preg_match('/^[a-f0-9]{64}$/D', $part['sha256'])) {
                throw new ApiError(400, 'invalid-sample-parts', "Missing size or SHA-256 for $slot.");
            }
        }
        $id = Db::uuid();
        Db::transaction(static function () {
            $expired = Db::run('SELECT * FROM sample_imports WHERE expires_at < ?' . Db::forUpdate(), [time()])->fetchAll();
            foreach ($expired as $attempt) {
                self::discardObjects($attempt);
                Db::run('DELETE FROM sample_imports WHERE id=?', [$attempt['id']]);
            }
        });
        Db::run('INSERT INTO sample_imports (id, experience_id, depositor_id, asset_id, expected_version, filename, source_frames, source_rate, channels, expires_at, parts_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [$id, $experience, $person, $asset ?? Db::uuid(), $expected, $name, $frames, $rate, $channels, time() + 3600, Editor::encode($parts)]);
        Http::json(201, ['id' => $id]);
    }

    private static function attempt(string $experience, string $id, string $person, bool $lock): array
    {
        $row = Db::one('SELECT * FROM sample_imports WHERE experience_id = ? AND id = ? AND depositor_id = ? AND expires_at >= ?' .
            ($lock && !Db::isSqlite() ? ' FOR UPDATE' : ''), [$experience, $id, $person, time()]);
        if (!$row) throw new ApiError(404, 'sample-import-unavailable', 'Sample import unavailable.');
        return $row;
    }

    private static function verifyPart(array $attempt, string $slot, string $bytes): void
    {
        $expected = json_decode($attempt['parts_json'] ?? '{}', true)[$slot] ?? null;
        if (!$expected || strlen($bytes) !== $expected['size'] || hash('sha256', $bytes) !== $expected['sha256']) {
            throw new ApiError(409, 'sample-part-conflict', "The bytes for $slot differ from this import's declaration.");
        }
    }

    public static function part(string $experience, string $id, string $slot): never
    {
        $person = self::person();
        $attempt = self::attempt($experience, $id, $person, false);
        $max = $slot === 'original' ? Config::int('ASSET_MAX_BYTES') : 1500000;
        $bytes = Assets::body($max, "$max bytes");
        self::verifyPart($attempt, $slot, $bytes);
        $receipt = null;
        if ($slot === 'original') $receipt = SampleDelivery::verifySource($bytes, $attempt);
        else SampleDelivery::verify($bytes, (int)$slot, (int)$attempt['channels'], (int)$attempt['source_frames'], (int)$attempt['source_rate']);
        Db::transaction(static function () use ($experience, $id, $person, $slot, $bytes, $receipt) {
            if (self::attempt($experience, $id, $person, true)['result_json'] !== null) throw new ApiError(409, 'sample-import-complete', 'The sample was already installed.');
            if ($slot === 'original') Db::run('UPDATE sample_imports SET original_receipt_json = ? WHERE id = ?', [$receipt === null ? null : Editor::encode($receipt), $id]);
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
        $store = ContentStore::assets();
        try {
            $result = Db::transaction(static function () use ($experience, $id, $person, $store) {
                $attempt = self::attempt($experience, $id, $person, true);
                if ($attempt['result_json'] !== null) return json_decode($attempt['result_json'], true, 512, JSON_THROW_ON_ERROR);
                $parts = [];
                foreach (['original', '64', '128', '192'] as $slot) {
                    $rows = Db::run('SELECT payload FROM sample_import_chunks WHERE attempt_id = ? AND slot = ? ORDER BY sequence_no', [$id, $slot]);
                    $bytes = '';
                    while (($chunk = $rows->fetchColumn()) !== false) $bytes .= $chunk;
                    if ($bytes === '') throw new ApiError(409, 'incomplete-sample-import', "Missing sample part: $slot.");
                    self::verifyPart($attempt, $slot, $bytes);
                    $parts[$slot] = $bytes;
                }
                $result = Assets::installSample($attempt, $parts, $store, self::originalReceipt($attempt, $parts['original']));
                Db::run('DELETE FROM sample_import_chunks WHERE attempt_id = ?', [$id]);
                Db::run('UPDATE sample_imports SET result_json = ? WHERE id = ?', [Editor::encode($result), $id]);
                return $result;
            });
        } catch (Throwable $error) {
            // A commit acknowledgement can be lost. Re-enter on a fresh connection and
            // serialize against a retry before touching the deterministic revision paths.
            Db::reconnect();
            $result = Db::transaction(static function () use ($experience, $id, $person, $error) {
                $attempt = self::attempt($experience, $id, $person, true);
                if ($attempt['result_json'] !== null) return json_decode($attempt['result_json'], true, 512, JSON_THROW_ON_ERROR);
                self::discardObjects($attempt);
                throw $error;
            });
        }
        Http::json(200, $result);
    }

    /**
     * The FLAC receipt bound to these exact bytes: the one made when the part arrived if it names this digest and the
     * current validator, else the check runs again here – before anything is promoted (#437)
     */
    private static function originalReceipt(array $attempt, string $original): ?array
    {
        if (strtolower(pathinfo($attempt['filename'], PATHINFO_EXTENSION)) !== 'flac') return null;
        $receipt = json_decode((string) ($attempt['original_receipt_json'] ?? ''), true);
        if (is_array($receipt) && ($receipt['validator'] ?? null) === FlacStrict::VERSION
            && hash_equals((string) ($receipt['sha256'] ?? ''), hash('sha256', $original))) return $receipt;
        return SampleDelivery::verifySource($original, $attempt);
    }

    private static function discardObjects(array $attempt): void
    {
        if ($attempt['result_json'] !== null) return;
        $store = ContentStore::assets();
        foreach ([64, 128, 192] as $level) {
            $path = "{$attempt['experience_id']}/{$attempt['asset_id']}/{$attempt['id']}/$level.mp3";
            if ($store->exists($path)) $store->delete($path);
        }
    }

    public static function cancel(string $experience, string $id): never
    {
        $person = self::person();
        Db::transaction(static function () use ($id, $experience, $person) {
            $attempt = self::attempt($experience, $id, $person, true);
            self::discardObjects($attempt);
            if ($attempt['result_json'] === null) Db::run('DELETE FROM sample_imports WHERE id=?', [$id]);
        });
        Http::json(204, null);
    }
}
