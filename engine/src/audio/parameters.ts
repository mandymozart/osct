export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const smooth = (param: AudioParam, value: number, context: AudioContext) =>
  param.setTargetAtTime(value, context.currentTime, .02);
