<?php
declare(strict_types=1);

/** Optional stateless MP3 encoding for PCM already validated by the Library worker. */
final class SampleEncoder
{
    private static function executable(): ?string
    {
        $configured = Config::get('SAMPLE_FFMPEG');
        $path = $configured === '' ? false : realpath($configured);
        return $path && is_file($path) && is_executable($path) && function_exists('proc_open') ? $path : null;
    }

    public static function handle(string $experience, bool $encode): never
    {
        Editor::user();
        Auth::refuseToken('Encoding sample levels');
        Experiences::exists($experience);
        $exe = self::executable();
        $maxBytes = Config::int('ASSET_MAX_BYTES');
        if (!$encode) Http::json(200, ['available' => $exe !== null, 'maxPcmBytes' => $maxBytes]);
        $unavailable = new ApiError(503, 'sample-encoder-unavailable', 'Use the browser sample encoder.');
        if (!$exe) throw $unavailable;
        $rate = filter_input(INPUT_GET, 'rate', FILTER_VALIDATE_INT);
        $channels = filter_input(INPUT_GET, 'channels', FILTER_VALIDATE_INT);
        if (!$rate || $rate < 1 || $rate > 768000 || !in_array($channels, [1, 2], true))
            throw new ApiError(400, 'invalid-sample-pcm');
        $stride = $channels * 4;
        $bytes = Assets::body(min($maxBytes, 60 * $rate * $stride), 'sample PCM limit');
        if (strlen($bytes) % $stride) throw new ApiError(400, 'invalid-sample-pcm');
        $frames = intdiv(strlen($bytes), $stride);
        $input = tmpfile();
        if (!$input) throw $unavailable;
        try {
            if (fwrite($input, $bytes) !== strlen($bytes)) throw $unavailable;
            unset($bytes);
            $levels = [];
            foreach ([64, 128, 192] as $level) {
                $output = tmpfile();
                if (!$output) throw $unavailable;
                $process = null;
                try {
                    rewind($input);
                    $args = [$exe, '-nostdin', '-v', 'error', '-f', 'f32le', '-ar', (string)$rate, '-ac', (string)$channels,
                        '-i', 'pipe:0', '-ar', '44100', '-c:a', 'libmp3lame', '-threads', '1', '-b:a', $level.'k',
                        '-write_xing', '0', '-id3v2_version', '0', '-f', 'mp3', 'pipe:1'];
                    $process = @proc_open($args, [$input, $output, ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w']], $pipes, null, null, ['bypass_shell' => true]);
                    if (!is_resource($process)) throw $unavailable;
                    $deadline = hrtime(true) + 10000000000;
                    while (($status = proc_get_status($process))['running']) {
                        if (hrtime(true) >= $deadline) throw $unavailable;
                        usleep(10000);
                    }
                    if ($status['exitcode'] !== 0) throw $unavailable;
                    rewind($output);
                    $mp3 = stream_get_contents($output);
                    try {
                        SampleDelivery::verify($mp3, $level, $channels, $frames, $rate);
                    } catch (ApiError $error) {
                        throw $unavailable;
                    }
                    $levels[] = ['level' => $level, 'bytes' => base64_encode($mp3)];
                } finally {
                    if (is_resource($process)) {
                        if (proc_get_status($process)['running']) proc_terminate($process, 9);
                        proc_close($process);
                    }
                    fclose($output);
                }
            }
        } finally {
            fclose($input);
        }
        Http::json(200, ['levels' => $levels]);
    }
}
