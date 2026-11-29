import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";

export const donorRevision = "093670e787f51124aed2fd28092d275edfaca9e4";
const donorFile = "theme/sama/assets/js/motion.js";
const donorCheckout = process.env.SAMA_DONOR_CHECKOUT ?? "C:/Development/samarecordings";
const source = execFileSync("git", ["show", `${donorRevision}:${donorFile}`], {
  cwd: donorCheckout,
  encoding: "utf8",
});

function section(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error("Cannot locate pinned donor section " + start);
  return source.slice(from, to);
}

const defaults = section("var DEF = ", "var saved = ");
const ranges = section("var RANGE = ", "function norm(");

export const golden = new Function(defaults + ranges + "return { ...DEF, ranges: RANGE };")();

const goldenFile = new URL("donor-defaults.json", import.meta.url);
const expected = JSON.stringify({ revision: donorRevision, file: donorFile, ...golden }, null, 2) + "\n";

export async function checkGolden() {
  const existing = await readFile(goldenFile, "utf8");
  if (existing.replaceAll("\r\n", "\n") !== expected) {
    throw new Error("Golden defaults diverge from " + donorRevision);
  }
}

if (process.argv.includes("--snapshot")) await writeFile(goldenFile, expected);

// Keep the original DSP and continuous wind code in the reference path.
export const dryReference = [
  "function donor(ctx, destination, id, override) {",
  defaults,
  "var SND = DEF, noiseBuf, winds = {}, on = true;",
  "if (override) SND.presets[id] = override;",
  "var out = destination, bus = () => out, awake = () => {}, timers = [];",
  "var setTimeout = (callback, ms) => { const timer = { callback, time: ctx.currentTime + ms / 1000 }; timers.push(timer); return timer; };",
  "var clearTimeout = timer => { if (timer) timer.cancelled = true; };",
  section("function noise()", "var irs = "),
  section("function env(", "var LIVE = "),
  section("var SYNTHS = ", "// A sample preset"),
  section("var plucks = ", "// The volume of each event"),
  section("var gustAt = ", "// Awake while sound plays"),
  "return {",
  "  trigger: () => SYNTHS[SND.presets[id].synth](SND.presets[id].p, ctx.currentTime, out),",
  "  wind: level => wind(id, level, 1),",
  "  retire: () => timers.filter(timer => !timer.cancelled && timer.time <= ctx.currentTime).forEach(timer => { timer.cancelled = true; timer.callback(); }),",
  "};",
  "}",
].join("\n");
