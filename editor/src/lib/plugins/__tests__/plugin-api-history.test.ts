import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PLUGIN_API_DEPRECATED, PLUGIN_API_HISTORY, PLUGIN_API_VERSION } from "@shared/types/plugins";
import { members } from "../../../../tools/docs-reference/plugin-api.mjs";

const guide = fs.readFileSync(path.resolve(__dirname, "../../../../../docs/plugins.md"), "utf8").replace(/\r\n/g, "\n");

/** The rows of docs/plugins.md "Deprecated": the member in the first cell's backticks, the version in the second */
const deprecatedInGuide = (): { member: string; since: string }[] => {
  const section = /\n## Deprecated\n([\s\S]*?)\n## /.exec(guide)?.[1] ?? "";
  return section
    .split("\n")
    .filter(line => line.startsWith("|") && !/^\|\s*(Deprecated|---)/.test(line))
    .map(line => line.split("|").map(cell => cell.trim()))
    .filter(([, first]) => /`[^`]+`/.test(first))
    .map(([, first, since]) => ({ member: /`([^`]+)`/.exec(first)![1], since }));
};

/**
 * RULES #41: every member of the plugin API says since when it is there, and what is deprecated is flagged in the
 * types, recorded in `PLUGIN_API_DEPRECATED` and listed in the guide – the three never drift apart
 */
describe("the plugin API's history", () => {
  const listed = members();
  const versions = PLUGIN_API_HISTORY.map(entry => entry.version);

  it("has every version once, newest first, the newest the API's", () => {
    expect(versions[0]).toBe(PLUGIN_API_VERSION);
    expect(new Set(versions).size).toBe(versions.length);
    const number = (v: string) => v.split(".").map(Number).reduce((major, minor) => major * 1000 + minor);
    expect([...versions].sort((a, b) => number(b) - number(a))).toEqual(versions);
    for (const entry of PLUGIN_API_HISTORY) if (entry.version.endsWith(".0") && entry.version !== "1.0") expect(entry.breaking, entry.version).toBeTruthy();
  });

  it("tags every member of the reference with @since a version of the history", () => {
    expect(listed.length).toBeGreaterThan(150);
    const untagged = listed.filter(member => !member.since).map(member => member.key);
    expect(untagged, "members without @since X.Y – add it in the engine's source, then npm run plugin-api").toEqual([]);
    const unknown = listed.filter(member => member.since && !versions.includes(member.since)).map(member => `${member.key} @since ${member.since}`);
    expect(unknown, "@since names a version PLUGIN_API_HISTORY does not have").toEqual([]);
  });

  it("lists every @deprecated member in PLUGIN_API_DEPRECATED and in docs/plugins.md \"Deprecated\"", () => {
    const tagged = listed.filter(member => member.deprecated !== null).map(member => member.key).sort();
    expect(PLUGIN_API_DEPRECATED.map(d => d.member).sort(), "PLUGIN_API_DEPRECATED and the @deprecated tags").toEqual(tagged);
    for (const d of PLUGIN_API_DEPRECATED) expect(versions, `${d.member} deprecated since`).toContain(d.since);
    const rows = deprecatedInGuide();
    expect(rows.map(row => `${row.member} ${row.since}`).sort(), "docs/plugins.md \"Deprecated\"").toEqual(PLUGIN_API_DEPRECATED.map(d => `${d.member} ${d.since}`).sort());
  });
});
