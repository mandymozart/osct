/**
 * GPU bytes of a texture by its GL internal format (#302 step 7): block-compressed formats by 4 × 4 block, anything else
 * as RGBA8 (4 B per pixel). WebGL has no memory query – this is format × size per level, what the driver must at least
 * hold. Pure, so `scripts/test/perf-kinds.test.ts` tests it; `textures.ts` (the bench page) uses it.
 */

/** Bytes per 4 × 4 block by GL internal format; absent = not block-compressed */
export const BLOCK_BYTES: Readonly<Record<number, number>> = {
  0x83f0: 8, 0x83f1: 8, 0x8c4c: 8, 0x8c4d: 8, // BC1 (S3TC DXT1, RGB / RGBA, sRGB)
  0x83f3: 16, 0x8c4f: 16, // BC3 (DXT5, sRGB)
  0x8e8c: 16, 0x8e8d: 16, // BC7 (BPTC, sRGB)
  0x8d64: 8, // ETC1
  0x9274: 8, 0x9275: 8, // ETC2 RGB8 (sRGB)
  0x9278: 16, 0x9279: 16, // ETC2 RGBA8 (sRGB)
  0x93b0: 16, 0x93d0: 16, // ASTC 4 × 4 (sRGB)
};

/** Bytes of `levels` mip levels of a `width` × `height` texture in `format` */
export const gpuBytes = (format: number, width: number, height: number, levels = 1): number => {
  let bytes = 0;
  for (let l = 0, w = width, h = height; l < levels; l++, w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
    const block = BLOCK_BYTES[format];
    bytes += block ? Math.ceil(w / 4) * Math.ceil(h / 4) * block : w * h * 4;
  }
  return bytes;
};

/** The full mip chain's length of a `width` × `height` texture */
export const mipLevels = (width: number, height: number): number => Math.floor(Math.log2(Math.max(width, height))) + 1;
