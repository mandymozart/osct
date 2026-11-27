"""Local upload worker. stdin is a seekable private file. PCM never leaves libFLAC."""
import ctypes as c
import hashlib
import json
import os
import sys


def validate(library, rate, channels, depth, frames):
    stream = sys.stdin.buffer
    size = os.fstat(stream.fileno()).st_size
    if not (1 <= frames <= 60 * rate and 1 <= rate <= 768000 and
            channels in (1, 2) and depth in (16, 24)):
        return False
    digest = hashlib.file_digest(stream, "sha256").hexdigest()
    stream.seek(0)
    lib = c.CDLL(library)
    ptr, uint, u64 = c.c_void_p, c.c_uint, c.c_uint64

    def function(name, result, *args):
        fn = getattr(lib, "FLAC__stream_decoder_" + name)
        fn.restype, fn.argtypes = result, args
        return fn

    actual = 0
    invalid = False

    @c.CFUNCTYPE(c.c_int, ptr, ptr, c.POINTER(c.c_size_t), ptr)
    def read(_, dest, count, client):
        chunk = stream.read(min(count[0], 65536))
        count[0] = len(chunk)
        if not chunk:
            return 1  # END_OF_STREAM
        c.memmove(dest, chunk, len(chunk))
        return 0

    @c.CFUNCTYPE(c.c_int, ptr, c.POINTER(u64), ptr)
    def tell(_, result, client):
        result[0] = stream.tell()
        return 0

    getters = [function("get_" + field, uint, ptr)
               for field in ("sample_rate", "channels", "bits_per_sample", "blocksize")]

    @c.CFUNCTYPE(c.c_int, ptr, ptr, ptr, ptr)
    def write(decoder, header, buffers, client):
        nonlocal actual, invalid
        observed_rate, observed_channels, bits, block = (get(decoder) for get in getters)
        actual += block
        if (observed_rate, observed_channels, bits) != (rate, channels, depth) or actual > frames:
            invalid = True
        return int(invalid)

    @c.CFUNCTYPE(None, ptr, c.c_int, ptr)
    def error(_, status, client):
        nonlocal invalid
        invalid = True

    decoder = function("new", ptr)()
    if not decoder:
        raise MemoryError()
    try:
        function("set_md5_checking", c.c_int, ptr, c.c_int)(decoder, 1)
        init = function("init_stream", c.c_int, *([ptr] * 10))
        if init(decoder, read, None, tell, None, None, write, None, error, None):
            raise RuntimeError("decoder initialization failed")
        metadata = function("process_until_end_of_metadata", c.c_int, ptr)
        single = function("process_single", c.c_int, ptr)
        state = function("get_state", c.c_int, ptr)
        position = function("get_decode_position", c.c_int, ptr, c.POINTER(u64))
        end = u64()
        if not metadata(decoder) or invalid:
            return False
        while state(decoder) != 4:  # END_OF_STREAM
            before = actual
            if not single(decoder) or invalid:
                return False
            if actual != before and not position(decoder, c.byref(end)):
                raise RuntimeError("decoder did not report a frame boundary")
        verified = function("finish", c.c_int, ptr)(decoder)
        if verified and actual == frames and end.value == size:
            return digest
        return False
    finally:
        function("delete", None, ptr)(decoder)


if __name__ == "__main__":
    if sys.platform.startswith("linux"):
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (256 << 20, 256 << 20))
    result = validate(sys.argv[1], *map(int, sys.argv[2:]))
    print(json.dumps({"version": 1, "digest": result}))
