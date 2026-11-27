<?php
declare(strict_types=1);

/** Run the provisioned reference decoder outside the database transaction. */
final class FlacOriginal
{
    public static function check(string $bytes, int $rate, int $channels, int $depth, int $frames): void
    {
        $unavailable = new ApiError(503, 'sample-validator-unavailable', 'Local FLAC validation is unavailable. Retry this upload.');
        $python = realpath(Config::get('FLAC_PYTHON'));
        $library = realpath(Config::get('FLAC_LIBRARY'));
        if (!$python || !is_file($python) || !$library || !is_file($library) || !function_exists('proc_open')) throw $unavailable;
        // Bound concurrent decodes across the PHP workers of this host.
        $slot = null;
        for ($i = 0; $i < 2; $i++) {
            $lock = @fopen(sys_get_temp_dir() . "/osct-flac-slot-$i.lock", 'c');
            if (!$lock) throw $unavailable;
            if (flock($lock, LOCK_EX | LOCK_NB)) { $slot = $lock; break; }
            fclose($lock);
        }
        if (!$slot) throw $unavailable;
        $input = $output = $process = null;
        try {
            $input = tmpfile();
            $output = tmpfile();
            if (!$input || !$output || fwrite($input, $bytes) !== strlen($bytes) || !rewind($input)) throw $unavailable;
            $cmd = [$python, '-I', __DIR__ . '/validate-flac.py', $library, (string)$rate, (string)$channels, (string)$depth, (string)$frames];
            $process = @proc_open($cmd, [$input, $output, ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'w']], $pipes, null, null, ['bypass_shell' => true]);
            if (!is_resource($process)) throw $unavailable;
            $deadline = hrtime(true) + 15000000000;
            do {
                $status = proc_get_status($process);
                if (!$status['running']) break;
                if (hrtime(true) >= $deadline) throw $unavailable;
                usleep(10000);
            } while (true);
            rewind($output);
            $report = json_decode((string)fread($output, 256), true);
            if ($status['exitcode'] !== 0 || ($report['version'] ?? null) !== 1) throw $unavailable;
            if (($report['digest'] ?? null) === false) throw new ApiError(400, 'invalid-sample-original', 'FLAC frames failed verification.');
            if (($report['digest'] ?? null) !== hash('sha256', $bytes)) throw $unavailable;
        } finally {
            if (is_resource($process)) {
                if (proc_get_status($process)['running']) proc_terminate($process, 9);
                proc_close($process);
            }
            if (is_resource($input)) fclose($input);
            if (is_resource($output)) fclose($output);
            fclose($slot);
        }
    }
}
