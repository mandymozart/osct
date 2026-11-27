<?php
declare(strict_types=1);

/** Verify the worker's untagged MPEG-1 Layer III delivery before it can become a Library revision. */
final class SampleDelivery
{
    /** Check the lossless container against the worker's measured source clock. */
    public static function verifySource(string $bytes, array $attempt): void
    {
        $invalid = new ApiError(400, 'invalid-sample-original', 'The lossless source header disagrees with the decoded sample.');
        $ext = strtolower(pathinfo($attempt['filename'], PATHINFO_EXTENSION));
        $rate = $channels = $frames = 0;
        if ($ext === 'flac') {
            if (strlen($bytes) < 43 || substr($bytes, 0, 4) !== 'fLaC' || (ord($bytes[4]) & 127) !== 0 ||
                substr($bytes, 5, 3) !== chr(0) . chr(0) . chr(34)) throw $invalid;
            $clock = unpack('N', substr($bytes, 18, 4))[1];
            $rate = $clock >> 12;
            $channels = (($clock >> 9) & 7) + 1;
            $frames = ($clock & 15) * 4294967296 + unpack('N', substr($bytes, 22, 4))[1];
            if (!$frames) $frames = (int)$attempt['source_frames']; // FLAC permits an unspecified total.
        } else {
            $wave = $ext === 'wav';
            if (strlen($bytes) < 12 || substr($bytes, 0, 4) !== ($wave ? 'RIFF' : 'FORM') ||
                !in_array(substr($bytes, 8, 4), $wave ? ['WAVE'] : ['AIFF','AIFC'], true)) throw $invalid;
            $integer = static fn(string $data, int $offset, int $len) =>
                unpack($len === 4 ? ($wave ? 'V' : 'N') : ($wave ? 'v' : 'n'), substr($data, $offset, $len))[1];
            $end = $integer($bytes, 4, 4) + 8;
            if ($end > strlen($bytes)) throw $invalid;
            $stride = $payload = 0;
            for ($i = 12; $i + 8 <= $end;) {
                $kind = substr($bytes, $i, 4);
                $size = $integer($bytes, $i + 4, 4);
                $i += 8;
                if ($i + $size > $end) throw $invalid;
                if ($wave && $kind === 'fmt ' && $size >= 16) {
                    $channels = $integer($bytes, $i + 2, 2);
                    $rate = $integer($bytes, $i + 4, 4);
                    $stride = $integer($bytes, $i + 12, 2);
                } elseif ($wave && $kind === 'data') {
                    $payload = $size;
                } elseif (!$wave && $kind === 'COMM' && $size >= 18) {
                    $channels = $integer($bytes, $i, 2);
                    $frames = $integer($bytes, $i + 2, 4);
                    $mantissa = $integer($bytes, $i + 10, 4) + $integer($bytes, $i + 14, 4) / 4294967296;
                    $rate = $mantissa * 2 ** ($integer($bytes, $i + 8, 2) - 16383 - 31);
                    $stride = $channels * (int)ceil($integer($bytes, $i + 6, 2) / 8);
                } elseif (!$wave && $kind === 'SSND' && $size >= 8) {
                    $payload = $size - 8 - $integer($bytes, $i, 4);
                }
                $i += $size + ($size % 2);
            }
            if ($stride < 1 || $payload < 1 || $payload % $stride !== 0) throw $invalid;
            if ($wave) $frames = intdiv($payload, $stride);
            elseif ($frames * $stride > $payload) throw $invalid;
        }
        if ($rate != $attempt['source_rate'] || $frames != $attempt['source_frames'] || $channels != $attempt['channels']) throw $invalid;
    }

    public static function verify(string $bytes, int $level, int $channels, int $sourceFrames, int $sourceRate): void
    {
        $indices = [64 => 5, 128 => 9, 192 => 11];
        if (!isset($indices[$level]) || !in_array($channels, [1, 2], true) || $sourceRate <= 0 ||
            $sourceFrames <= 0 || $sourceFrames > 60 * $sourceRate) {
            throw new ApiError(400, 'invalid-sample-delivery', 'Invalid sample level, channel count or source duration.');
        }
        $size = strlen($bytes);
        $offset = 0;
        $frames = 0;
        while ($offset < $size) {
            if ($size - $offset < 4 || ord($bytes[$offset]) !== 255 || (ord($bytes[$offset + 1]) & 254) !== 250) {
                throw new ApiError(400, 'invalid-sample-delivery', "Invalid MP3 frame at byte $offset.");
            }
            $format = ord($bytes[$offset + 2]);
            $mono = (ord($bytes[$offset + 3]) >> 6) === 3;
            if (($format >> 4) !== $indices[$level] || ($format & 12) !== 0 || $mono !== ($channels === 1)) {
                throw new ApiError(400, 'invalid-sample-delivery', "Unexpected bitrate, rate or channel count at byte $offset.");
            }
            $offset += intdiv(144000 * $level, 44100) + (($format >> 1) & 1);
            $frames++;
        }
        // LAME adds encoder delay and pads to a complete 1152-sample MPEG frame.
        $padding = $frames * 1152 - (int) round($sourceFrames * 44100 / $sourceRate);
        if ($offset !== $size || $frames === 0 || $padding < 0 || $padding > 2304) {
            throw new ApiError(400, 'invalid-sample-delivery', 'The MP3 delivery is truncated or its duration differs from the source.');
        }
    }
}
