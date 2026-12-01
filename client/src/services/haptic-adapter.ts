/** A declined native request is final. Switch fallback is eligible only on the originating trusted click stack. */
export function actuateHaptic(
  pattern: number | number[],
  native: ((pattern: number | number[]) => boolean) | undefined,
  fallback?: () => void,
): void {
  try {
    if (native) native(pattern);
    else fallback?.();
  } catch {
    // An unavailable actuator consumes the request.
  }
}

export function dispatchAuthoredHaptic(
  pattern: number[] | null,
  enabled: boolean,
  activated: boolean,
  event: Event | undefined,
  native: ((pattern: number | number[]) => boolean) | undefined,
  fallback: () => void,
): void {
  if (!pattern || !enabled || !activated) return;
  const trustedClick = event?.isTrusted && event.type === "click" && event.eventPhase !== Event.NONE;
  actuateHaptic(pattern, native, trustedClick ? fallback : undefined);
}
