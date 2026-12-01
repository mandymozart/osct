import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunResult } from "../stage/stage-types";

/**
 * The Code tab's code on the live stage (#269): a stage that starts gets every stored source by itself – each one's
 * status says whether it runs, saved or with edits, or failed and why; a source that hung the stage is skipped the
 * next time; the pickers name why a type is missing.
 */

/** A plugin of one file (#352) */
const one = (text: string) => [{ name: "index.ts", text }];

const SOURCES: Record<string, string> = {
  lifts: "export const register = api => { api.log('lifts'); };",
  reveal: "export const register = api => { api.log('reveal'); };",
  broken: "export const register = api => { api.log( };",
};

const recordSound = vi.hoisted(() => vi.fn(async () => ({ usages: 0 })));
/** What the fake API saved, by experience and id (a Save is read back by the next read) */
const saved = new Map<string, Array<{ name: string; text: string }>>();
vi.mock("../api", async original => ({
  ...(await original<typeof import("../api")>()),
  recordPluginSound: recordSound,
  listPlugins: async () => ({ plugins: Object.keys(SOURCES).sort().map(id => ({ id, size: 1, fileCount: 1, origin: null, usages: 0, updatedAt: "", updatedBy: null })) }),
  getPlugin: async (experience: string, id: string) => ({ plugin: { id, files: saved.get(`${experience}/${id}`) ?? [{ name: "index.ts", text: SOURCES[id] }], sourceRevision: "saved", size: 1, updatedAt: "", updatedBy: null, origin: null } }),
  putPlugin: async (experience: string, id: string, files: Array<{ name: string; text: string }>) => {
    saved.set(`${experience}/${id}`, files);
    return { plugin: { id, files, size: 1, updatedAt: "", updatedBy: null, origin: null } };
  },
}));

const { plugins, AUTO_LOAD_TIMEOUT_MS } = await import("../plugins.svelte");

/** The stage's side: what each plugin's run answers, and every run and refresh it was asked for */
class FakeStage {
  runs: string[] = [];
  refreshes = 0;
  constructor(private answer: (id: string) => RunResult | "hang" = () => ({ ok: true, types: [] })) {}
  async runPlugin(id: string, _code: string, timeoutMs?: number): Promise<RunResult> {
    this.runs.push(id);
    const answer = this.answer(id);
    if (answer !== "hang") return answer;
    return { ok: false, error: `the stage did not answer within ${Math.round((timeoutMs ?? 0) / 1000)} s` };
  }
  async refresh(): Promise<void> {
    this.refreshes += 1;
  }
  treeOf() { return undefined; }
  overrideOf() { return undefined; }
  async override(): Promise<void> {}
}

let experiences = 0;
/** Every test an experience of its own: the store starts clean for it */
const nextExperience = () => `experience-${++experiences}`;

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("the saved sources load by themselves when the stage starts", () => {
  it("every stored source runs, the scene is built once, the broken one says why", async () => {
    const stage = new FakeStage();
    const version = plugins.version;
    await plugins.autoLoad(nextExperience(), stage);
    // The broken one never reaches the stage: it does not transpile
    expect(stage.runs).toEqual(["lifts", "reveal"]);
    expect(stage.refreshes).toBe(1);
    expect(plugins.version).toBe(version + 1);
    expect(plugins.status.get("lifts")).toEqual({ state: "saved" });
    expect(plugins.status.get("reveal")).toEqual({ state: "saved" });
    expect(plugins.status.get("broken")).toMatchObject({ state: "failed" });
    expect(plugins.failed().map(f => f.id)).toEqual(["broken"]);
    expect(plugins.missingNote()).toBe("not loaded – broken failed");
  });

  it("records a saved project Interface on Run and replays it on the next stage", async () => {
    const experience = nextExperience();
    const project = "reveal";
    const modules = { voiceSidechainCopy1: { description: "Edited project Interface", interface: {} } };
    const stage = new FakeStage(id => ({ ok: true, types: [], soundModules: id === project ? modules : undefined }));
    await plugins.load(experience);
    const files = await plugins.files(experience, project);
    await plugins.run(project, files, stage);
    const expected = [experience, project, "saved", expect.stringMatching(/^[0-9a-f]{64}$/), modules];
    expect(recordSound).toHaveBeenCalledWith(...expected);
    recordSound.mockClear();
    await plugins.autoLoad(experience, stage);
    expect(recordSound).toHaveBeenCalledWith(...expected);
  });

  it("retires the Library record when the next saved run registers no sound types", async () => {
    const id = nextExperience();
    await plugins.load(id);
    plugins.stored = plugins.stored.map(row => ({ ...row, hasSoundRecord: row.id === "reveal" }));
    await plugins.autoLoad(id, new FakeStage());
    expect(recordSound).toHaveBeenCalledWith(id, "reveal", "saved", expect.stringMatching(/^[a-f0-9]{64}$/), {});
    expect(plugins.stored.find(row => row.id === "reveal")?.hasSoundRecord).toBe(false);
  });

  it("records a visual-only saved run as verified empty once, so the factory installer need not wait for it (#387)", async () => {
    const id = nextExperience();
    await plugins.load(id);
    await plugins.autoLoad(id, new FakeStage());
    expect((recordSound.mock.calls as unknown[][]).filter(([experience]) => experience === id).map(([, plugin, , , modules]) => [plugin, modules]))
      .toEqual([["lifts", {}], ["reveal", {}]]);
    expect(plugins.stored.find(row => row.id === "lifts")).toMatchObject({ hasSoundRecord: false, soundRecordCurrent: true });
    recordSound.mockClear();
    await plugins.autoLoad(id, new FakeStage());
    expect(recordSound).not.toHaveBeenCalled();
  });

  it("never runs a factory original of a built-in type on the stage – it only names the built-in (#459)", async () => {
    const id = nextExperience();
    await plugins.load(id);
    plugins.stored = plugins.stored.map(p => p.id === "reveal" ? { ...p, factory: { bundle: "osct", version: "1.0.0", author: null, item: "sampler", label: "Sampler", type: "sampler" } } : p);
    const stage = new FakeStage();
    await plugins.autoLoad(id, stage);
    expect(stage.runs).toEqual(["lifts"]);
    expect(plugins.status.has("reveal")).toBe(false);
    expect(plugins.failed().map(f => f.id)).toEqual(["broken"]);
    expect(await plugins.run("reveal", await plugins.files(id, "reveal"), stage)).toBe(false);
    expect(plugins.runError?.message).toContain("sampler is built in");
    expect(stage.runs).toEqual(["lifts"]);
  });

  it("a source the guard kept off (#340: Don't run) is not run and says why", async () => {
    const id = nextExperience();
    await plugins.load(id);
    plugins.declined.set("reveal", "ben saved it last and you chose Don't run – Run in the Code tab runs it now");
    const stage = new FakeStage();
    await plugins.autoLoad(id, stage);
    expect(stage.runs).toEqual(["lifts"]);
    expect(plugins.status.get("reveal")).toEqual({ state: "skipped", error: "ben saved it last and you chose Don't run – Run in the Code tab runs it now" });
    expect(plugins.failed().map(f => f.id)).toContain("reveal");
    // Another experience starts without that answer
    await plugins.load(nextExperience());
    expect(plugins.declined.size).toBe(0);
  });

  it("checks a factory executable before running even a cached source", async () => {
    const experience = nextExperience();
    await plugins.autoLoad(experience, new FakeStage());
    plugins.stored = plugins.stored.map(p => p.id === "reveal" ? { ...p, factoryCodeHash: "a".repeat(64) } : p);
    const stage = new FakeStage();
    await plugins.autoLoad(experience, stage);
    expect(stage.runs).toEqual(["lifts"]);
    expect(plugins.status.get("reveal")).toMatchObject({ state: "failed", error: expect.stringContaining("factory executable") });
  });

  it("applies the restored revision's trust decision before running and recording it", async () => {
    const experience = nextExperience();
    await plugins.load(experience);
    const stage = new FakeStage(() => ({ ok: true, types: [], soundModules: { restored: { description: "Restored", interface: {} } } }));
    const restored = () => { plugins.stored = plugins.stored.map(p => p.id === "reveal" ? { ...p, updatedAt: "previous" } : p); };
    restored();
    await plugins.afterRevert(experience, stage, async () => new Map([["reveal", "declined"]]));
    expect(stage.runs).toEqual([]);
    expect(plugins.status.get("reveal")).toEqual({ state: "skipped", error: "declined" });
    restored();
    await plugins.afterRevert(experience, stage, async () => new Map());
    expect(stage.runs).toEqual(["reveal"]);
    expect(recordSound).toHaveBeenCalledWith(experience, "reveal", "saved", expect.stringMatching(/^[0-9a-f]{64}$/), { restored: { description: "Restored", interface: {} } });
  });

  it("a run the stage refuses is the source's failure", async () => {
    const stage = new FakeStage(id => (id === "reveal" ? { ok: false, error: "register failed – boom" } : { ok: true, types: [] }));
    await plugins.autoLoad(nextExperience(), stage);
    expect(plugins.status.get("reveal")).toEqual({ state: "failed", error: "register failed – boom" });
    expect(plugins.status.get("lifts")).toEqual({ state: "saved" });
  });

  it("a source the stage does not answer for is skipped at the next open, once", async () => {
    const id = nextExperience();
    await plugins.autoLoad(id, new FakeStage(p => (p === "lifts" ? "hang" : { ok: true, types: [] })));
    expect(plugins.status.get("lifts")).toEqual({ state: "failed", error: `the stage did not answer within ${AUTO_LOAD_TIMEOUT_MS / 1000} s` });
    expect(window.localStorage.getItem(`osct-code-autoload:${id}`)).toBe("lifts");
    // The stage is likely still in it: the rest wait
    expect(plugins.status.get("reveal")).toEqual({ state: "failed", error: "not loaded – the stage stopped answering at lifts" });
    // The page reloaded (it froze): the next start skips it and says why
    const next = new FakeStage();
    await plugins.autoLoad(id, next);
    expect(next.runs).toEqual(["reveal"]);
    expect(plugins.status.get("lifts")).toMatchObject({ state: "skipped" });
    expect(window.localStorage.getItem(`osct-code-autoload:${id}`)).toBeNull();
    // …and the one after that tries it again
    const again = new FakeStage();
    await plugins.autoLoad(id, again);
    expect(again.runs).toEqual(["lifts", "reveal"]);
  });

  it("a page that froze in the middle of a run (the mark left behind) skips that source", async () => {
    const id = nextExperience();
    window.localStorage.setItem(`osct-code-autoload:${id}`, "reveal");
    const stage = new FakeStage();
    await plugins.autoLoad(id, stage);
    expect(stage.runs).toEqual(["lifts"]);
    expect(plugins.status.get("reveal")).toMatchObject({ state: "skipped", error: expect.stringContaining("hung the stage") });
  });
});

describe("a Run and a Save keep the status", () => {
  it("unsaved edits run as edits; the saved text runs as saved; a new stage gets what ran here", async () => {
    const id = nextExperience();
    const stage = new FakeStage();
    await plugins.autoLoad(id, stage);
    const edited = SOURCES.reveal.replace("'reveal'", "'reveal, edited'");
    expect(await plugins.run("reveal", one(edited), stage)).toBe(true);
    expect(plugins.status.get("reveal")).toEqual({ state: "edits" });
    // A new stage (the workspace again): the edits run there again, not the stored text
    const frame = new FakeStage();
    const sources: string[] = [];
    const run = frame.runPlugin.bind(frame);
    frame.runPlugin = async (plugin, code, timeout) => {
      if (plugin === "reveal") sources.push(code);
      return run(plugin, code, timeout);
    };
    await plugins.autoLoad(id, frame);
    expect(sources[0]).toContain("reveal, edited");
    expect(plugins.status.get("reveal")).toEqual({ state: "edits" });
    // Saved, the same text is the saved version
    await plugins.save(id, "reveal", one(edited));
    expect(await plugins.run("reveal", one(edited), stage)).toBe(true);
    expect(plugins.status.get("reveal")).toEqual({ state: "saved" });
  });

  it("a Run that fails marks the source failed (what ran before stays registered)", async () => {
    const id = nextExperience();
    const stage = new FakeStage();
    await plugins.autoLoad(id, stage);
    expect(await plugins.run("lifts", one("export const register = api => {"), stage)).toBe(false);
    expect(plugins.status.get("lifts")).toMatchObject({ state: "failed" });
    expect(plugins.runError?.plugin).toBe("lifts");
    plugins.runError = null;
  });
});

describe("why a type is missing", () => {
  it("loading, failed or nobody's", async () => {
    const stage = new FakeStage();
    const loading = plugins.autoLoad(nextExperience(), stage);
    expect(plugins.missingNote()).toBe("loading the experience's code…");
    await loading;
    plugins.status.clear();
    expect(plugins.missingNote()).toBe("unknown – no plugin registers it");
  });
});

describe("the Publish dialog waits for the stage's first code run (#476)", () => {
  it("on the Landing workspace (no stage) nothing waits: Publish is on at once", async () => {
    const id = nextExperience();
    await plugins.load(id);
    expect(plugins.stored.length).toBeGreaterThan(0);
    expect(plugins.loadingCode).toBe(false);
    await plugins.codeLoaded();
  });

  it("the scene page: is loading from the stage's mount until the auto-load ends, then enables", async () => {
    const id = nextExperience();
    await plugins.load(id);
    // The scene page mounts its stage: the auto-load has not started yet, the saved code has not run
    plugins.expectStage(id);
    expect(plugins.loadingCode).toBe(true);
    let settled = false;
    const waiting = plugins.codeLoaded().then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    const load = plugins.autoLoad(id, new FakeStage());
    expect(plugins.loadingCode).toBe(true);
    await load;
    await waiting;
    expect(settled).toBe(true);
    expect(plugins.loadingCode).toBe(false);
    await plugins.codeLoaded();
  });

  it("Landing: the Publish runs the saved code in this page after the guard, then carries it (no stage needed)", async () => {
    const id = nextExperience();
    await plugins.load(id);
    expect(plugins.needsRunHere(id)).toBe(true);
    const stage = new FakeStage();
    const guard = vi.fn(async () => new Map([["broken", "you chose not to run it"]]));
    await plugins.runHere(id, (plugin, code, timeout) => stage.runPlugin(plugin, code, timeout), guard);
    expect(guard).toHaveBeenCalledOnce();
    expect(stage.runs).toEqual(["lifts", "reveal"]);
    expect(plugins.status.get("broken")).toEqual({ state: "skipped", error: "you chose not to run it" });
    expect(plugins.needsRunHere(id)).toBe(false);
    expect(plugins.loadingCode).toBe(false);
  });

  it("Landing: the code it ran in this page leaves the registry with the page, and the next Publish runs it again", async () => {
    const { installPlugin, installedPlugins, keepPlugin } = await import("@engine/scene/plugins");
    const id = nextExperience();
    await plugins.load(id);
    const run = async (plugin: string): Promise<RunResult> => {
      installPlugin(plugin, { register: () => {} });
      keepPlugin(plugin);
      return { ok: true, types: [] };
    };
    await plugins.runHere(id, run, async () => new Map());
    expect(installedPlugins()).toEqual(expect.arrayContaining(["lifts", "reveal"]));
    const version = plugins.version;
    plugins.leaveRunHere();
    expect(installedPlugins()).toEqual([]);
    expect(plugins.version).toBe(version + 1);
    expect(plugins.needsRunHere(id)).toBe(true);
    // A second leave (nothing ran since) leaves the registry alone
    installPlugin("other", { register: () => {} });
    plugins.leaveRunHere();
    expect(installedPlugins()).toEqual(["other"]);
    plugins.resetRegistry();
  });

  it("a stage that closes empties the registry and the next Publish without a stage runs the code again", async () => {
    const id = nextExperience();
    await plugins.load(id);
    plugins.expectStage(id);
    await plugins.autoLoad(id, new FakeStage());
    expect(plugins.needsRunHere(id)).toBe(false);
    plugins.stageGone(id);
    plugins.resetRegistry();
    expect(plugins.needsRunHere(id)).toBe(true);
  });

  it("the scene page's mounting stage runs it: a Publish there waits instead of running it a second time", async () => {
    const id = nextExperience();
    await plugins.load(id);
    plugins.expectStage(id);
    expect(plugins.needsRunHere(id)).toBe(false);
    const guard = vi.fn(async () => new Map<string, string>());
    const elsewhere = new FakeStage();
    let settled = false;
    const publishing = plugins.runHere(id, (plugin, code) => elsewhere.runPlugin(plugin, code), guard).then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await plugins.autoLoad(id, new FakeStage());
    await publishing;
    expect(guard).not.toHaveBeenCalled();
    expect(elsewhere.runs).toEqual([]);
  });

  it("a scene page that leaves before its auto-load ends the wait (back on Landing, Publish is on)", async () => {
    const id = nextExperience();
    await plugins.load(id);
    plugins.expectStage(id);
    let settled = false;
    const waiting = plugins.codeLoaded().then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    plugins.stageGone(id);
    await waiting;
    expect(settled).toBe(true);
    expect(plugins.loadingCode).toBe(false);
  });

  it("a stage that ran its auto-load is not waited for again when it mounts once more", async () => {
    const id = nextExperience();
    await plugins.load(id);
    plugins.expectStage(id);
    await plugins.autoLoad(id, new FakeStage());
    plugins.expectStage(id);
    expect(plugins.loadingCode).toBe(false);
  });

  it("a failed run ends the wait too – and stays on record for the dialog to say", async () => {
    const id = nextExperience();
    await plugins.load(id);
    plugins.expectStage(id);
    const waiting = plugins.codeLoaded();
    await plugins.autoLoad(id, new FakeStage(run => (run === "reveal" ? { ok: false, error: "boom" } : { ok: true, types: [] })));
    await waiting;
    expect(plugins.loadingCode).toBe(false);
    expect(plugins.failed()).toContainEqual({ id: "reveal", error: "boom" });
  });
});
