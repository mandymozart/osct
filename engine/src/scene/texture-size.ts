import type { TextureSize } from "@shared/types/textures";
import type { TextureQuality } from "../types/graphics";

/*
 * The wanted map size by the reader's texture quality (#260) – without three.js, so the reader's first code (its
 * preloader) can ask without loading the AR chunk's three.js (#477). The maps themselves: `./model-textures`.
 */

/** What the device tells about itself, for `auto` (all optional: browsers differ) */
export interface DeviceHints {
  /** GB of RAM, rounded by the browser (`navigator.deviceMemory`, Chromium) */
  memory?: number;
  /** The reader asked the browser to save data */
  saveData?: boolean;
  /** `navigator.connection.effectiveType` */
  connection?: string;
  /** The largest texture the graphics card takes (px) */
  maxTextureSize?: number;
  /** A phone (#300): a touch screen whose shorter side is under 600 CSS px, or the browser says it is a mobile */
  phone?: boolean;
}

/** Shorter screen side (CSS px) below which a touch screen counts as a phone – a 7" tablet has 600 */
const PHONE_SCREEN = 600;

/** Whether this is a phone (`DeviceHints.phone`); undefined outside a browser */
export const isPhone = (): boolean | undefined => {
  if (typeof window === "undefined") return undefined;
  const mobile = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const shorter = Math.min(window.screen?.width ?? Infinity, window.screen?.height ?? Infinity);
  return mobile === true || (coarse && shorter < PHONE_SCREEN);
};

export const deviceHints = (maxTextureSize?: number): DeviceHints => {
  const nav = (typeof navigator === "undefined" ? {} : navigator) as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  return { memory: nav.deviceMemory, saveData: nav.connection?.saveData, connection: nav.connection?.effectiveType, maxTextureSize, phone: isPhone() };
};

/**
 * The map size (px) a quality asks for on this device. `auto`: 512 on a data-saving or slow (2g / 3g) connection,
 * 1024 on a phone (any memory – a card-sized object in AR, a quarter of the bytes and graphics memory, #300) or a device
 * with up to 4 GB, else 2048 – 4096 only when the reader chooses it (an uncompressed 4K map takes about 85 MB of
 * graphics memory). A size the reader chose stays theirs. Never above what the graphics card takes.
 */
export function wantedTextureSize(quality: TextureQuality | undefined, device: DeviceHints = {}): TextureSize {
  const auto = (): TextureSize => {
    if (device.saveData || /(^|-)(2g|3g)$/.test(device.connection ?? "")) return 512;
    if (device.phone || (device.memory !== undefined && device.memory <= 4)) return 1024;
    return 2048;
  };
  const wanted = quality === undefined || quality === "auto" ? auto() : quality;
  const limit = device.maxTextureSize ?? Infinity;
  return ([4096, 2048, 1024, 512] as const).find(size => size <= wanted && size <= limit) ?? 512;
}
