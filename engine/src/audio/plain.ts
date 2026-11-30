/**
 * A structured-cloneable copy of `value` for an AudioWorkletNode's processorOptions or a port message: plain objects,
 * arrays and primitives only. The editor hands the engine its draft, whose objects are Svelte `$state` proxies, and a
 * proxy cannot be cloned – the worklet constructor throws DataCloneError and the whole graph is lost. Functions and
 * symbols are dropped, the way JSON would; numbers (NaN, Infinity) and `undefined` stay as they are.
 */
export function plain<T>(value: T): T {
  if (value === null || typeof value !== "object") return typeof value === "function" || typeof value === "symbol" ? undefined as T : value;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value;
  if (Array.isArray(value)) return Array.from(value, item => plain(item)) as T;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const item = (value as Record<string, unknown>)[key];
    if (typeof item !== "function" && typeof item !== "symbol") copy[key] = plain(item);
  }
  return copy as T;
}
