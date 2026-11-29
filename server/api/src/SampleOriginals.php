<?php
declare(strict_types=1);

/** Private lossless bytes are separate from the reader/CDN content store. */
final class SampleOriginals
{
    /** Called inside the delivery finalization transaction, after source format validation. */
    public static function retain(string $revisionId, string $filename, string $bytes, ?array $receipt = null): void
    {
        $user = Editor::user();
        Auth::refuseToken('Depositing a sample original');
        $extension = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
        if (strlen($filename) > 255 || preg_match('~[\x00-\x1f\x7f/\\\\]~', $filename) ||
            !preg_match('//u', $filename) || !in_array($extension, ['wav', 'aif', 'aiff', 'aifc', 'flac'], true) || $bytes === '') {
            throw new ApiError(400, 'invalid-sample-original', 'Expected a non-empty lossless sample.');
        }
        if ($extension === 'flac' && ($receipt === null || !hash_equals((string) ($receipt['sha256'] ?? ''), hash('sha256', $bytes)))) {
            throw new ApiError(400, 'invalid-sample-original', 'A FLAC original needs the strict receipt of these exact bytes.');
        }
        Db::transaction(static function () use ($revisionId, $user, $filename, $extension, $bytes, $receipt) {
            self::store($revisionId, $user['id'], $filename, $extension, $bytes, $receipt);
        });
    }

    private static function store(string $revisionId, string $depositor, string $filename, string $extension, string $bytes, ?array $receipt): void
    {
        $revision = Db::one('SELECT created_by FROM asset_versions WHERE id = :id', ['id' => $revisionId]);
        if (!$revision || $revision['created_by'] !== $depositor) {
            throw new ApiError(404, 'sample-original-unavailable', 'Sample original unavailable.');
        }
        Db::run('INSERT INTO sample_originals (revision_id, depositor_id, filename, extension, size, sha256, receipt_json)
            VALUES (:revision, :person, :filename, :ext, :size, :digest, :receipt)', [
            'revision' => $revisionId, 'person' => $depositor, 'filename' => $filename, 'ext' => $extension,
            'size' => strlen($bytes), 'digest' => hash('sha256', $bytes), 'receipt' => $receipt === null ? null : Editor::encode($receipt),
        ]);
        // Bound each individual DB packet independently of the recording length.
        $insert = Db::pdo()->prepare('INSERT INTO sample_original_chunks (revision_id, sequence_no, payload) VALUES (?, ?, ?)');
        $chunkSize = 262144;
        for ($offset = 0, $seq = 0; $offset < strlen($bytes); $offset += $chunkSize, $seq++) {
            $insert->bindValue(1, $revisionId);
            $insert->bindValue(2, $seq, PDO::PARAM_INT);
            $insert->bindValue(3, substr($bytes, $offset, $chunkSize), PDO::PARAM_LOB);
            $insert->execute();
        }
    }

    public static function download(string $experienceId, string $assetId, int $version): never
    {
        header('Cache-Control: private, no-store');
        $user = Editor::user();
        Auth::refuseToken('Downloading a sample original');
        $source = Db::one('SELECT o.revision_id, o.filename, o.extension, o.size, o.sha256 FROM sample_originals o
            JOIN asset_versions v ON v.id = o.revision_id JOIN assets a ON a.id = v.asset_id
            WHERE a.experience_id = :experience AND a.id = :asset AND v.version = :version AND o.depositor_id = :person',
            ['experience' => $experienceId, 'asset' => $assetId, 'version' => $version, 'person' => $user['id']]);
        if (!$source) throw new ApiError(404, 'sample-original-unavailable', 'Sample original unavailable.');
        $rows = Db::run('SELECT payload FROM sample_original_chunks WHERE revision_id = :revision ORDER BY sequence_no',
            ['revision' => $source['revision_id']]);
        header('Content-Type: application/octet-stream');
        header('X-Content-Type-Options: nosniff');
        $fallback = 'sample-v' . $version . '.' . $source['extension'];
        header("Content-Disposition: attachment; filename=\"$fallback\"; filename*=UTF-8''" . rawurlencode($source['filename']));
        header('Content-Digest: sha-256=:' . base64_encode(hex2bin($source['sha256'])) . ':');
        header('Content-Length: ' . $source['size']);
        while (($payload = $rows->fetchColumn()) !== false) echo $payload;
        exit;
    }
}
