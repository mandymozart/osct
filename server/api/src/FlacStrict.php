<?php
declare(strict_types=1);

/**
 * The strict FLAC admission check on the upload host (#437 – Tilman 2026-11-29: it runs on the upload host itself).
 * Pure PHP, no decoder or helper: the exact staged bytes are walked to their last byte – a complete metadata chain
 * (STREAMINFO first), then frame after frame: sync, header fields against STREAMINFO, the header CRC-8, every subframe
 * decoded (constant, verbatim, fixed, LPC with Rice residuals), the zero padding and the frame CRC-16 – and the stream
 * must end right after a complete frame. A decoder that reads ahead can drop a partial last frame without an error; this
 * pass cannot: a frame that does not end exactly where its CRC-16 holds is refused. It counts the samples per channel,
 * compares a non-zero declared total and checks the STREAMINFO MD5 of the decoded PCM when one is present.
 * The receipt (`validate`) carries the server's SHA-256 of the bytes and `VERSION`, so a stored original names what
 * proved it (issue comment 7223835857).
 */
final class FlacStrict
{
    public const VERSION = 'osct-flac-strict/1';

    /** Leading zero bits of a byte (8 for 0) */
    private static array $leading = [];

    private string $d;
    private int $length;
    private int $bit = 0;

    private function __construct(string $bytes)
    {
        $this->d = $bytes;
        $this->length = strlen($bytes);
        if (!self::$leading) {
            self::$leading[0] = 8;
            for ($b = 1; $b < 256; $b++) {
                $n = 0;
                for ($m = 128; ($b & $m) === 0; $m >>= 1) $n++;
                self::$leading[$b] = $n;
            }
        }
    }

    private static function invalid(string $why): never
    {
        throw new ApiError(400, 'invalid-sample-original', "The FLAC original is incomplete or malformed: $why.");
    }

    /**
     * The receipt of a FLAC stream that passed: { rate, channels, depth, frames (samples per channel), declaredFrames
     * (0 = unknown), md5 ('verified' | 'absent'), sha256, validator }. Refuses (400 invalid-sample-original) otherwise.
     * `$maxFrames` bounds the work before any decoding (the Library's 60 s at the declared rate).
     */
    public static function validate(string $bytes, int $maxSeconds = 60): array
    {
        $r = new self($bytes);
        return $r->run($maxSeconds);
    }

    private function run(int $maxSeconds): array
    {
        $d = $this->d;
        if ($this->length < 42 || substr($d, 0, 4) !== 'fLaC') self::invalid('no FLAC signature');
        // The metadata chain: STREAMINFO first, every block complete, the last flag before the first frame
        $at = 4;
        $first = true;
        $info = null;
        while (true) {
            if ($at + 4 > $this->length) self::invalid('truncated metadata');
            $head = ord($d[$at]);
            $type = $head & 127;
            $size = (ord($d[$at + 1]) << 16) | (ord($d[$at + 2]) << 8) | ord($d[$at + 3]);
            if ($type === 127 || ($first !== ($type === 0)) || ($type === 0 && $size !== 34)) self::invalid('metadata chain');
            if ($at + 4 + $size > $this->length) self::invalid('truncated metadata block');
            if ($first) $info = substr($d, $at + 4, 34);
            $first = false;
            $at += 4 + $size;
            if ($head & 128) break;
        }
        $clock = unpack('N', substr($info, 10, 4))[1];
        $rate = $clock >> 12;
        $channels = (($clock >> 9) & 7) + 1;
        $depth = (($clock >> 4) & 31) + 1;
        $declared = ($clock & 15) * 4294967296 + unpack('N', substr($info, 14, 4))[1];
        $md5 = substr($info, 18, 16);
        $minBlock = unpack('n', substr($info, 0, 2))[1];
        $maxBlock = unpack('n', substr($info, 2, 2))[1];
        if ($rate < 1 || $rate > 655350) self::invalid('sample rate');
        if ($channels > 2 || !in_array($depth, [16, 24], true)) self::invalid('export a mono or stereo 16- or 24-bit FLAC');
        if ($minBlock < 16 || $maxBlock < $minBlock) self::invalid('block sizes');
        if ($declared > $rate * $maxSeconds) self::invalid("longer than $maxSeconds seconds");
        if ($at >= $this->length) self::invalid('no audio frame');

        $checkMd5 = $md5 !== str_repeat("\0", 16);
        $hash = $checkMd5 ? hash_init('md5') : null;
        $frames = 0;
        $index = 0;
        $fixed = null;
        while ($at < $this->length) {
            [$at, $block, $pcm, $variable, $number] = $this->frame($at, $rate, $channels, $depth, $hash !== null);
            // Frame numbering: a fixed-blocksize stream counts frames, a variable one counts samples
            $fixed ??= !$variable;
            if ($fixed === $variable || $number !== ($variable ? $frames : $index)) self::invalid('frame numbering');
            if ($block > $maxBlock || ($block < $minBlock && $at < $this->length)) self::invalid('block size outside STREAMINFO');
            $frames += $block;
            $index++;
            if ($frames > $rate * $maxSeconds) self::invalid("longer than $maxSeconds seconds");
            if ($hash !== null) hash_update($hash, $pcm);
        }
        if ($at !== $this->length) self::invalid('bytes after the last frame');
        if ($declared !== 0 && $declared !== $frames) self::invalid('the declared total disagrees with the frames');
        if ($hash !== null && hash_final($hash, true) !== $md5) self::invalid('the STREAMINFO MD5 disagrees with the decoded audio');
        return ['rate' => $rate, 'channels' => $channels, 'depth' => $depth, 'frames' => $frames, 'declaredFrames' => $declared,
            'md5' => $checkMd5 ? 'verified' : 'absent', 'sha256' => hash('sha256', $this->d), 'validator' => self::VERSION];
    }

    private static function crc8(string $d, int $from, int $to): int
    {
        $crc = 0;
        for ($i = $from; $i < $to; $i++) {
            $crc ^= ord($d[$i]);
            for ($k = 0; $k < 8; $k++) $crc = ($crc & 128) ? (($crc << 1) ^ 0x07) & 255 : ($crc << 1) & 255;
        }
        return $crc;
    }

    private static array $crc16 = [];

    private static function crc16(string $d, int $from, int $to): int
    {
        if (!self::$crc16) {
            for ($i = 0; $i < 256; $i++) {
                $c = $i << 8;
                for ($k = 0; $k < 8; $k++) $c = ($c & 0x8000) ? (($c << 1) ^ 0x8005) & 0xFFFF : ($c << 1) & 0xFFFF;
                self::$crc16[$i] = $c;
            }
        }
        $crc = 0;
        $table = self::$crc16;
        for ($i = $from; $i < $to; $i++) $crc = (($crc << 8) & 0xFFFF) ^ $table[(($crc >> 8) ^ ord($d[$i])) & 255];
        return $crc;
    }

    /** @return array{int, int, string, bool, int} next byte, block size, interleaved PCM (when wanted), variable, number */
    private function frame(int $at, int $rate, int $channels, int $depth, bool $wantPcm): array
    {
        $d = $this->d;
        if ($at + 6 > $this->length) self::invalid('truncated frame header');
        $b1 = ord($d[$at + 1]);
        if (ord($d[$at]) !== 0xFF || ($b1 & 0xFE) !== 0xF8) self::invalid('lost frame sync');
        $variable = ($b1 & 1) === 1;
        $b2 = ord($d[$at + 2]);
        $b3 = ord($d[$at + 3]);
        $blockCode = $b2 >> 4;
        $rateCode = $b2 & 15;
        $assignment = $b3 >> 4;
        $sizeCode = ($b3 >> 1) & 7;
        if ($blockCode === 0 || $rateCode === 15 || ($b3 & 1) || $sizeCode === 3 || $assignment > 10) self::invalid('reserved frame header value');
        // The coded frame / sample number (UTF-8 style, up to 7 bytes)
        $p = $at + 4;
        $lead = ord($d[$p++]);
        if ($lead < 0x80) $number = $lead;
        else {
            $more = self::$leading[(~$lead) & 255];
            if ($more < 2 || $more > 7 || ($more === 7 && !$variable)) self::invalid('frame number');
            $number = $more === 7 ? 0 : $lead & ((1 << (7 - $more)) - 1);
            for ($k = 1; $k < $more; $k++) {
                if ($p >= $this->length) self::invalid('truncated frame header');
                $c = ord($d[$p++]);
                if (($c & 0xC0) !== 0x80) self::invalid('frame number');
                $number = ($number << 6) | ($c & 63);
            }
        }
        $block = match (true) {
            $blockCode === 1 => 192,
            $blockCode <= 5 => 576 << ($blockCode - 2),
            $blockCode === 6 => -1,
            $blockCode === 7 => -2,
            default => 256 << ($blockCode - 8),
        };
        // The optional block size and sample rate bytes, then the CRC-8: all inside the file before any is read (#437)
        $extra = ($block === -1 ? 1 : ($block === -2 ? 2 : 0)) + ($rateCode === 12 ? 1 : ($rateCode >= 13 ? 2 : 0));
        if ($p + $extra + 1 > $this->length) self::invalid('truncated frame header');
        if ($block === -1) $block = ord($d[$p++]) + 1;
        elseif ($block === -2) { $block = ((ord($d[$p]) << 8) | ord($d[$p + 1])) + 1; $p += 2; }
        $frameRate = match ($rateCode) {
            0 => $rate, 1 => 88200, 2 => 176400, 3 => 192000, 4 => 8000, 5 => 16000, 6 => 22050, 7 => 24000,
            8 => 32000, 9 => 44100, 10 => 48000, 11 => 96000,
            12 => ord($d[$p++]) * 1000,
            13 => (ord($d[$p++]) << 8) | ord($d[$p++]),
            default => ((ord($d[$p++]) << 8) | ord($d[$p++])) * 10,
        };
        $frameDepth = [0 => $depth, 1 => 8, 2 => 12, 4 => 16, 5 => 20, 6 => 24, 7 => 32][$sizeCode];
        $frameChannels = $assignment < 8 ? $assignment + 1 : 2;
        if ($frameRate !== $rate || $frameDepth !== $depth || $frameChannels !== $channels) self::invalid('frame disagrees with STREAMINFO');
        if (self::crc8($d, $at, $p) !== ord($d[$p])) self::invalid('frame header CRC');
        $this->bit = ($p + 1) * 8;
        $samples = [];
        for ($c = 0; $c < $channels; $c++) {
            $side = ($assignment === 8 && $c === 1) || ($assignment === 9 && $c === 0) || ($assignment === 10 && $c === 1);
            $samples[$c] = $this->subframe($block, $depth + ($side ? 1 : 0));
        }
        // Zero padding to the byte, then the CRC-16 of the whole frame, and nothing of a next frame read ahead
        $pad = (8 - ($this->bit & 7)) & 7;
        if ($pad && $this->bits($pad) !== 0) self::invalid('frame padding');
        $end = $this->bit >> 3;
        if ($end + 2 > $this->length) self::invalid('the last frame is cut');
        if (self::crc16($d, $at, $end) !== ((ord($d[$end]) << 8) | ord($d[$end + 1]))) self::invalid('frame CRC');
        $pcm = '';
        if ($wantPcm) $pcm = self::interleave($samples, $assignment, $block, $depth);
        return [$end + 2, $block, $pcm, $variable, $number];
    }

    private static function interleave(array $s, int $assignment, int $block, int $depth): string
    {
        if ($assignment === 8) { $l = $s[0]; $r = []; for ($i = 0; $i < $block; $i++) $r[$i] = $l[$i] - $s[1][$i]; $s = [$l, $r]; }
        elseif ($assignment === 9) { $r = $s[1]; $l = []; for ($i = 0; $i < $block; $i++) $l[$i] = $s[0][$i] + $r[$i]; $s = [$l, $r]; }
        elseif ($assignment === 10) {
            $l = $r = [];
            for ($i = 0; $i < $block; $i++) {
                $side = $s[1][$i];
                $mid = ($s[0][$i] << 1) | ($side & 1);
                $l[$i] = ($mid + $side) >> 1;
                $r[$i] = ($mid - $side) >> 1;
            }
            $s = [$l, $r];
        }
        $channels = count($s);
        $out = [];
        if ($depth === 16) {
            for ($i = 0; $i < $block; $i++) for ($c = 0; $c < $channels; $c++) $out[] = $s[$c][$i] & 0xFFFF;
            return pack('v*', ...$out);
        }
        for ($i = 0; $i < $block; $i++) for ($c = 0; $c < $channels; $c++) {
            $v = $s[$c][$i] & 0xFFFFFF;
            $out[] = chr($v & 255) . chr(($v >> 8) & 255) . chr($v >> 16);
        }
        return implode('', $out);
    }

    private function bits(int $n): int
    {
        $v = 0;
        $d = $this->d;
        while ($n > 0) {
            $byte = $this->bit >> 3;
            if ($byte >= $this->length) self::invalid('the last frame is cut');
            $off = $this->bit & 7;
            $avail = 8 - $off;
            $take = $n < $avail ? $n : $avail;
            $v = ($v << $take) | ((ord($d[$byte]) >> ($avail - $take)) & ((1 << $take) - 1));
            $this->bit += $take;
            $n -= $take;
        }
        return $v;
    }

    private function signed(int $n): int
    {
        if ($n === 0) return 0;
        $v = $this->bits($n);
        return $v >= (1 << ($n - 1)) ? $v - (1 << $n) : $v;
    }

    private function unary(): int
    {
        $q = 0;
        $d = $this->d;
        $leading = self::$leading;
        while (true) {
            $byte = $this->bit >> 3;
            if ($byte >= $this->length) self::invalid('the last frame is cut');
            $off = $this->bit & 7;
            $b = (ord($d[$byte]) << $off) & 255;
            if ($b === 0) { $q += 8 - $off; $this->bit += 8 - $off; continue; }
            $z = $leading[$b];
            $q += $z;
            $this->bit += $z + 1;
            return $q;
        }
    }

    /** @return int[] the subframe's samples */
    private function subframe(int $block, int $width): array
    {
        if ($this->bits(1) !== 0) self::invalid('subframe padding');
        $type = $this->bits(6);
        $wasted = 0;
        if ($this->bits(1)) $wasted = $this->unary() + 1;
        $width -= $wasted;
        if ($width < 1) self::invalid('wasted bits');
        if ($type === 0) {
            $s = array_fill(0, $block, $this->signed($width));
        } elseif ($type === 1) {
            $s = [];
            for ($i = 0; $i < $block; $i++) $s[$i] = $this->signed($width);
        } elseif ($type >= 8 && $type <= 12) {
            $order = $type - 8;
            if ($order > $block) self::invalid('predictor order');
            $s = [];
            for ($i = 0; $i < $order; $i++) $s[$i] = $this->signed($width);
            $res = $this->residual($block, $order);
            for ($i = $order; $i < $block; $i++) {
                $e = $res[$i - $order];
                $s[$i] = match ($order) {
                    0 => $e,
                    1 => $e + $s[$i - 1],
                    2 => $e + 2 * $s[$i - 1] - $s[$i - 2],
                    3 => $e + 3 * $s[$i - 1] - 3 * $s[$i - 2] + $s[$i - 3],
                    default => $e + 4 * $s[$i - 1] - 6 * $s[$i - 2] + 4 * $s[$i - 3] - $s[$i - 4],
                };
            }
        } elseif ($type >= 32) {
            $order = $type - 31;
            if ($order > $block) self::invalid('predictor order');
            $s = [];
            for ($i = 0; $i < $order; $i++) $s[$i] = $this->signed($width);
            $precision = $this->bits(4) + 1;
            if ($precision === 16) self::invalid('LPC precision');
            $shift = $this->signed(5);
            if ($shift < 0) self::invalid('LPC shift');
            $coef = [];
            for ($j = 0; $j < $order; $j++) $coef[$j] = $this->signed($precision);
            $res = $this->residual($block, $order);
            for ($i = $order; $i < $block; $i++) {
                $sum = 0;
                for ($j = 0; $j < $order; $j++) $sum += $coef[$j] * $s[$i - 1 - $j];
                $s[$i] = $res[$i - $order] + ($sum >> $shift);
            }
        } else {
            self::invalid('reserved subframe type');
        }
        if ($wasted) foreach ($s as $i => $v) $s[$i] = $v << $wasted;
        return $s;
    }

    /** @return int[] the residual after the warm-up samples */
    private function residual(int $block, int $order): array
    {
        $method = $this->bits(2);
        if ($method > 1) self::invalid('residual coding method');
        $partitionOrder = $this->bits(4);
        $partitions = 1 << $partitionOrder;
        if ($block % $partitions !== 0) self::invalid('partition order');
        $per = intdiv($block, $partitions);
        if ($per < $order) self::invalid('partition order');
        $paramBits = $method === 0 ? 4 : 5;
        $escape = (1 << $paramBits) - 1;
        $out = [];
        $d = $this->d;
        $leading = self::$leading;
        $length = $this->length;
        for ($p = 0; $p < $partitions; $p++) {
            $count = $per - ($p === 0 ? $order : 0);
            $k = $this->bits($paramBits);
            if ($k === $escape) {
                $raw = $this->bits(5);
                for ($i = 0; $i < $count; $i++) $out[] = $this->signed($raw);
                continue;
            }
            // The hot loop: unary quotient and k low bits, inlined on a local bit position
            $bit = $this->bit;
            for ($i = 0; $i < $count; $i++) {
                $q = 0;
                while (true) {
                    $byte = $bit >> 3;
                    if ($byte >= $length) { $this->bit = $bit; self::invalid('the last frame is cut'); }
                    $off = $bit & 7;
                    $b = (ord($d[$byte]) << $off) & 255;
                    if ($b === 0) { $q += 8 - $off; $bit += 8 - $off; continue; }
                    $z = $leading[$b];
                    $q += $z;
                    $bit += $z + 1;
                    break;
                }
                $low = 0;
                $n = $k;
                while ($n > 0) {
                    $byte = $bit >> 3;
                    if ($byte >= $length) { $this->bit = $bit; self::invalid('the last frame is cut'); }
                    $off = $bit & 7;
                    $avail = 8 - $off;
                    $take = $n < $avail ? $n : $avail;
                    $low = ($low << $take) | ((ord($d[$byte]) >> ($avail - $take)) & ((1 << $take) - 1));
                    $bit += $take;
                    $n -= $take;
                }
                $u = ($q << $k) | $low;
                $out[] = ($u >> 1) ^ -($u & 1);
            }
            $this->bit = $bit;
        }
        return $out;
    }
}
