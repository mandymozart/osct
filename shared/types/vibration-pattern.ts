/** Parse an authored field once when loading its placement. Only omission supplies the default. */
export function vibrationPattern(values: Readonly<Record<string, unknown>> = {}): number[] | null {
  if (!Object.prototype.hasOwnProperty.call(values, "pattern")) return [10];
  const text = values.pattern;
  if (typeof text !== "string" || text.length > 59 || /[^0-9,]/.test(text)) return null;
  const tokens = text.split(",");
  if (tokens.length > 15 || tokens.length % 2 !== 1) return null;
  const pattern: number[] = [];
  let total = 0;
  for (const token of tokens) {
    if (!/^[1-9][0-9]{0,2}$/.test(token)) return null;
    const ms = Number(token);
    total += ms;
    if (ms > 500 || total > 2000) return null;
    pattern.push(ms);
  }
  return pattern;
}
