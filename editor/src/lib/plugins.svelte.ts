import { SvelteMap } from "svelte/reactivity";
import { nodeTypeFailure, pluginNodeTypesOf, resetPlugins, uninstallPlugin } from "@engine/scene/plugins";
import { adoptRecordedSpecs } from "#lib/plugins/recorded.js";
import { getPlugins } from "@engine/content/game-config";
import type { EntityData } from "@engine/types";
import { cloneFactoryPlugin, deletePlugin, errorText, getPlugin, listPlugins, putPlugin, recordPluginSound, replacePluginFile, uploadPlugin, type PluginSource, type PluginSummary } from "./api";
import { library } from "./library.svelte";
import type { CompileError } from "#lib/plugins/compile.js";
import { buildPlugin } from "#lib/plugins/bundle.js";
import { PLUGIN_ENTRY, pluginText, sortPluginFiles, type PluginFile } from "@shared/types/plugins";
import type { PluginOrigin } from "@shared/api/editor";
import type { Stage } from "#lib/stage/stage.svelte.js";
import { NO_ANSWER, type RunResult, type StageLog } from "#lib/stage/stage-types.js";
import { trackUnsaved } from "#lib/unsaved.js";
import { unsavedPlugin } from "#lib/library-code.js";
import { nodeAt, withNode } from "./values";
import { autosave } from "./autosave.svelte";
import { verifiedRepair, type VerifiedRepair } from "@shared/plugins/repairs";
import type { PluginSources, PluginTypeProblem } from "@shared/plugins/type-check";
import { shadowsBuiltInSound } from "#lib/publish-plugins.js";

/** A node made code whose new type has not built yet: it shows as it was until its plugin's code builds it (#199) */
export interface PendingSwitch {
  /** The made plugin */
  plugin: string;
  /** The node type it registers */
  type: string;
  targetId: string;
  /** The node in the target's tree */
  path: number[];
  /** The node's type before – a tree whose node at `path` is no longer of it drops the switch */
  from: string;
  /** The node switched to the new type */
  node: EntityData;
}

/**
 * A stored source on the stage (#269): loading, running as saved, running the Code tab's unsaved edits (a Run), failed
 * (the error – what ran before stays registered), or skipped at the auto-load because it hung the stage the last time
 */
export type SourceStatus =
  | { state: "loading" }
  | { state: "saved" }
  | { state: "edits" }
  | { state: "failed"; error: string }
  | { state: "skipped"; error: string };

/** How long the auto-load waits for one source before it counts as hanging the stage */
export const AUTO_LOAD_TIMEOUT_MS = 10_000;

/** The source whose auto-load has not answered yet, per experience: a page that froze on it skips it at the next open */
const hungKey = (experienceId: string) => `osct-code-autoload:${experienceId}`;
const readHung = (experienceId: string): string | null => {
  try {
    return window.localStorage.getItem(hungKey(experienceId));
  } catch {
    return null;
  }
};
const writeHung = (experienceId: string, id: string | null): void => {
  try {
    if (id) window.localStorage.setItem(hungKey(experienceId), id);
    else window.localStorage.removeItem(hungKey(experienceId));
  } catch {
    // no storage: the way out of a hang is only the timeout
  }
};

/** What a Run needs of the stage: its runner, a refresh and the overrides (a node made code switches through them) */
export type RunStage = Pick<Stage, "runPlugin" | "refresh" | "treeOf" | "overrideOf" | "override">;

/**
 * The type check's verdict on a stored plugin's saved files (#366): its type errors (none: it publishes) and the known
 * repair they call for, checked (`shared/plugins/repairs.ts`) – null when none applies. `key` the files it was given.
 */
export interface PluginVerdict {
  key: string;
  problems: PluginTypeProblem[];
  repair: VerifiedRepair | null;
}

/** How long after a save or the tab's opening the saved plugins are type-checked: a run of saves is checked once */
export const VERDICT_DELAY_MS = 300;

/** The type check of saved plugins: Monaco's worker, loaded with it (the Code tab and Publish load it anyway) */
const typeCheck = async (sources: readonly PluginSources[]): Promise<PluginTypeProblem[]> =>
  sources.length ? (await import("#lib/plugins/monaco.js")).typeCheckPlugins(sources) : [];

/** A verdict in words, for a marker's title: the first errors with their file and line */
export const verdictText = (verdict: PluginVerdict): string =>
  verdict.problems.slice(0, 5).map(p => `${p.file} line ${p.line}: ${p.message}`).join("\n") +
  (verdict.problems.length > 5 ? `\n… and ${verdict.problems.length - 5} more` : "");

/** A plugin's files as one comparable string: the same files in any order are the same (#352) */
export const filesKey = (files: readonly PluginFile[]): string => JSON.stringify(sortPluginFiles(files).map(f => [f.name, f.text]));

/** The error text of a build, with the file and line it names */
export const buildErrorText = (error: CompileError): string =>
  `${error.file && error.file !== PLUGIN_ENTRY ? `${error.file} ` : ""}${error.line !== null ? `line ${error.line}: ` : ""}${error.message}`;

/**
 * The Code tab's open plugin: the plugin open (or a new one being added), its files – one a tab (#352), `active` the one
 * in the editor – and the files as stored. It lives here, not in the tab, so a tab switch loses no edit and the Library
 * marks the script with unsaved edits (#232). Closing a file's tab deletes the file – an unsaved edit like any other.
 */
export class CodeBuffer {
  open = $state<string | null>(null);
  adding = $state(false);
  /** The new plugin's id while it is being added */
  newId = $state("");
  /** The plugin's files, the entry first */
  files = $state<PluginFile[]>([]);
  /** The file in the editor */
  active = $state(PLUGIN_ENTRY);
  /** The files as stored (`filesKey`) – "" for a plugin only the content declares, so Save stores a copy of it */
  saved = $state("");
  /** The files as loaded or last saved: the edits are unsaved while they differ */
  loaded = $state(filesKey([]));
  /** Where a linked plugin comes from (`osct plugin push`), null when it is not linked */
  origin = $state<PluginOrigin | null>(null);

  /** The files as one comparable string */
  get key(): string {
    return filesKey(this.files);
  }

  /** The active file's text */
  get source(): string {
    return this.files.find(f => f.name === this.active)?.text ?? "";
  }

  /** The active file's new text (the editor's change) */
  set source(text: string) {
    this.files = this.files.map(f => (f.name === this.active ? { name: f.name, text } : f));
  }

  get unsaved(): boolean {
    return this.key !== this.loaded;
  }

  /** New files, all as loaded or saved (`saved` = whether they are stored) */
  load(files: readonly PluginFile[], stored: boolean, origin: PluginOrigin | null = null): void {
    this.files = sortPluginFiles(files);
    this.loaded = this.key;
    this.saved = stored ? this.key : "";
    this.origin = origin;
    if (!this.files.some(f => f.name === this.active)) this.active = PLUGIN_ENTRY;
  }

  /** The plugin with unsaved edits, null for none (a new plugin has no id yet) */
  get unsavedId(): string | null {
    return unsavedPlugin(this);
  }

  reset(): void {
    this.open = null;
    this.adding = false;
    this.newId = "";
    this.files = [];
    this.active = PLUGIN_ENTRY;
    this.saved = "";
    this.loaded = filesKey([]);
    this.origin = null;
  }
}

/** How many lines of the experience's code the Code tab keeps */
export const LOG_LINES = 50;
/** How many of the plugins' lines the Log tab keeps */
export const JOURNAL_LINES = 100;

/**
 * The Code tab's plugins (docs/plugins.md "Trying it: the Code tab"): the sources stored for the experience (the
 * API's `plugins`), the plugins the content declares (compiled by the content build, loaded by the engine with the
 * scene), and **Run** – transpile in the browser, then import and install in the stage's registry under the plugin's
 * id – in the editor's page, with its session (#340) –, build the scene again. `version` counts the runs and the
 * registry's changes the stage reports: the Inspector's rows follow the registry through it. A stored source someone else
 * saved last runs by itself only after the guard's prompt (`plugin-guard.svelte.ts`); the ones kept off are `declined`.
 * `logs` are the plugins' lines from the stage (`api.log`, their errors), newest last, for the Code tab; `journal` the
 * same lines for the Log tab.
 * The Library lists the same sources as its scripts (#186): it uploads a script file as a new source, replaces one
 * from a file, and asks the Code tab to open one (`focus`).
 * A Run also reports a node type of the plugin that did not build on the stage (its error, as a Run's), and switches a
 * node made code (`pending`) once its type builds – until then the node keeps its old type on the stage.
 */
async function executableHash(code: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

class Plugins {
  experienceId = $state<string | null>(null);
  /** The sources stored for the experience */
  stored = $state<PluginSummary[]>([]);
  loading = $state(false);
  error = $state<string | null>(null);
  /** Runs so far – a dependency for whoever reads the component registry */
  version = $state(0);
  running = $state(false);
  /** The last Run's error (a transpile error names its line), null after a good run */
  runError = $state<(CompileError & { plugin: string }) | null>(null);
  /** The last good Run: the plugin and the component types it registered */
  lastRun = $state<{ plugin: string; types: string[] } | null>(null);
  /** A plugin the Code tab should open (the Library's *Open in Code*, a node made code that did not build); the tab clears it once open */
  focus = $state<string | null>(null);
  /** A node made code that switches to its type once that builds (#199) */
  pending = $state<PendingSwitch | null>(null);
  /** The Code tab's open source, kept while the tab is closed */
  readonly code = new CodeBuffer();
  /** The plugins' lines from the stage, newest last (at most `LOG_LINES`) */
  logs = $state<StageLog[]>([]);
  /**
   * The plugins the guard keeps off the stage (#340: the person answered *Don't run* to code someone else saved last), by
   * id, with why – the auto-load skips them and the Code tab says so; a Run in the Code tab still runs one
   */
  readonly declined = new SvelteMap<string, string>();
  /** The files run here, by plugin id: what is installed, saved or not */
  private ran = new Map<string, PluginFile[]>();
  /** Each stored source on the stage (#269): loaded by itself, run, failed – the Code tab and the pickers say it */
  readonly status = new SvelteMap<string, SourceStatus>();
  /** The saved sources are being loaded onto a new stage */
  autoLoading = $state(false);
  /** The experience whose stage finished its first auto-load (#476): until then its saved sources have not run */
  autoLoaded = $state<string | null>(null);
  /**
   * The experience whose stage is about to start its auto-load (#476): the scene page marks it when it mounts and clears
   * it when it leaves. Only then does the Publish dialog wait – a workspace without a stage (Landing) runs no code to wait for
   */
  stagePending = $state<string | null>(null);
  /**
   * The experience whose saved code `runHere` ran in this page without a stage (#476: Landing, an experience without scenes):
   * its registrations stay for the Publish until that page leaves (`leaveRunHere`)
   */
  private ranHere: string | null = null;
  /** Whoever waits for the stage's code run to end (`codeLoaded`) */
  private codeWaiters: Array<() => void> = [];
  /** The stored files of each plugin as last read or saved (`filesKey`): a run of the same files runs the saved version */
  private storedText = new Map<string, string>();
  /** The size of each plugin's last bundle (#352: the 256 KB warning), by id */
  readonly bundleSize = new SvelteMap<string, number>();
  /**
   * The type check's verdict on each stored plugin's saved files (#366), by id – known once the Code tab checked it (on its
   * opening, after a save) or a publish did; the Code tab's list and the Library's scripts mark the ones that will not publish
   */
  readonly verdicts = new SvelteMap<string, PluginVerdict>();
  /** The plugins waiting for their check, and the timer that starts it */
  private checking = new Set<string>();
  private checkTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * The same lines for the Log tab's timeline, newest last (at most `JOURNAL_LINES`): not emptied by a Run, only by the
   * Log tab's *clear*
   */
  journal = $state<StageLog[]>([]);

  /** A line from the stage (a plugin's log, its error) */
  addLog(line: StageLog): void {
    this.logs = [...this.logs.slice(-(LOG_LINES - 1)), line];
    this.journal = [...this.journal.slice(-(JOURNAL_LINES - 1)), line];
  }

  /** The Log tab's *clear* (the Code tab's log stays) */
  clearJournal(): void {
    this.journal = [];
  }

  async load(experienceId: string): Promise<void> {
    this.loading = true;
    this.error = null;
    try {
      this.stored = (await listPlugins(experienceId)).plugins;
      if (this.experienceId !== experienceId) {
        this.ran.clear();
        this.status.clear();
        this.storedText.clear();
        this.pending = null;
        this.declined.clear();
        this.verdicts.clear();
        this.checking.clear();
        this.code.reset();
        this.journal = [];
      }
      this.experienceId = experienceId;
    } catch (e) {
      this.error = errorText(e);
    } finally {
      this.loading = false;
    }
  }

  /** The plugins the content declares (compiled by the content build), by id */
  declared(): Array<{ id: string; src: string }> {
    return getPlugins().map(plugin => ({ id: plugin.id, src: plugin.src }));
  }

  /** The saved files being read or read, by experience, plugin and saved version (`savedFiles`) */
  private reading = new Map<string, Promise<PluginFile[]>>();

  /**
   * A stored plugin's saved files, read once per saved version (#340): the auto-load, the Logic view and the Log tab ask
   * for the same plugins – one request each, again only after a new save
   */
  savedFiles(experienceId: string, id: string): Promise<PluginFile[]> {
    const row = this.stored.find(p => p.id === id);
    const key = `${experienceId}|${id}|${row?.updatedAt ?? ""}|${row?.size ?? ""}`;
    let reading = this.reading.get(key);
    if (!reading) {
      reading = this.files(experienceId, id);
      reading.catch(() => this.reading.delete(key));
      this.reading.set(key, reading);
    }
    return reading;
  }

  /** A stored plugin's saved text – its files one after the other (what registers and uses are read from) */
  async savedSource(experienceId: string, id: string): Promise<string> {
    return pluginText(await this.savedFiles(experienceId, id));
  }

  /** A stored plugin's files (and its link), read now */
  async files(experienceId: string, id: string): Promise<PluginFile[]> {
    return (await this.readStored(experienceId, id)).files;
  }

  ranFrom(id: string, files: readonly PluginFile[]): boolean {
    const ran = this.ran.get(id);
    return !!ran && filesKey(ran) === filesKey(files);
  }

  /** A stored plugin as the API answers it: its files and its link */
  async readStored(experienceId: string, id: string): Promise<{ files: PluginFile[]; origin: PluginOrigin | null; sourceRevision?: string }> {
    const { plugin } = await getPlugin(experienceId, id);
    this.storedText.set(id, filesKey(plugin.files));
    return { files: plugin.files, origin: plugin.origin ?? null, sourceRevision: plugin.sourceRevision };
  }

  private async recordRun(experienceId: string, id: string, files: readonly PluginFile[], code: string, ran: Extract<RunResult, { ok: true }>): Promise<void> {
    const names = Object.keys(ran.soundModules ?? {});
    if (this.stateOf(id, files).state !== "saved") return;
    // A saved run that registers no sound is recorded too (verified empty, #387) – it also retires a previous record with
    // sound types; only a run the server already recorded empty for these files is not sent again
    const row = this.stored.find(plugin => plugin.id === id);
    if (!names.length && row?.soundRecordCurrent && !row.hasSoundRecord) return;
    const saved = await this.readStored(experienceId, id);
    if (filesKey(saved.files) !== filesKey(files)) return;
    if (!saved.sourceRevision) throw new Error("The server cannot record sound Interfaces for these files.");
    const hash = await executableHash(code);
    const { usages } = await recordPluginSound(experienceId, id, saved.sourceRevision, hash, ran.soundModules ?? {});
    if (this.experienceId === experienceId) {
      this.stored = this.stored.map(row => row.id === id ? { ...row, usages, soundModules: names, hasSoundRecord: names.length > 0, soundRecordCurrent: true } : row);
    }
  }

  /** A stored plugin's text, read now – its files one after the other */
  async source(experienceId: string, id: string): Promise<string> {
    return pluginText(await this.files(experienceId, id));
  }

  /** Whether a plugin's files are the saved ones (a run of them runs the saved version) */
  private stateOf(id: string, files: readonly PluginFile[]): SourceStatus {
    return this.storedText.get(id) === filesKey(files) ? { state: "saved" } : { state: "edits" };
  }

  /**
   * Why a type the draft names (a look, a component) is not registered (#269), for a picker: the experience's code is still
   * loading, a source failed (it may be the one registering it), or nothing registers it
   */
  missingNote(): string {
    if (this.autoLoading || [...this.status.values()].some(s => s.state === "loading")) return "loading the experience's code…";
    const failed = this.failed();
    if (failed.length) return `not loaded – ${failed.map(f => f.id).join(", ")} failed`;
    return "unknown – no plugin registers it";
  }

  /**
   * The experience's saved code has not finished its first run on the stage (#476): the auto-load is running, a source is
   * loading, or a mounted stage has not started it yet (`expectStage`). Ends with the auto-load (`codeLoaded`), failed
   * sources included, or when the stage's page leaves first (`stageGone`). Without a stage (Landing) nothing waits.
   */
  get loadingCode(): boolean {
    if (this.autoLoading || [...this.status.values()].some(s => s.state === "loading")) return true;
    if (this.autoLoaded === this.experienceId || this.stagePending !== this.experienceId) return false;
    return this.stored.some(row => !shadowsBuiltInSound(row.factory));
  }

  /** A stage for this experience is mounting (#476): its auto-load follows, the Publish dialog waits for it */
  expectStage(experienceId: string): void {
    if (this.autoLoaded !== experienceId) this.stagePending = experienceId;
  }

  /** Whether the experience's saved code has not run in this page and no stage is coming to run it (#476: Landing) */
  needsRunHere(experienceId: string): boolean {
    return this.experienceId === experienceId && !this.loadingCode && this.autoLoaded !== experienceId &&
      this.stagePending !== experienceId && this.stored.some(row => !shadowsBuiltInSound(row.factory));
  }

  /**
   * No stage runs the experience's code (#476: a Publish from the Landing workspace): the saved sources run in this page as a
   * stage's auto-load would – after the guard (#340) said which may – so the publish carries their registrations and
   * sound Interfaces. With a stage mounting or loading, it waits for that one instead.
   */
  async runHere(experienceId: string, run: RunStage["runPlugin"], guard: () => Promise<ReadonlyMap<string, string>>): Promise<void> {
    if (this.loadingCode) return this.codeLoaded();
    if (!this.needsRunHere(experienceId)) return;
    const declined = await guard();
    if (!this.needsRunHere(experienceId)) return this.codeLoaded();
    this.declined.clear();
    declined.forEach((why, id) => this.declined.set(id, why));
    this.ranHere = experienceId;
    await this.autoLoad(experienceId, { runPlugin: run, refresh: async () => {} }, { refresh: false });
  }

  /**
   * The page that ran the saved code without a stage (`runHere`) leaves: its registrations go with it, as a closing stage's
   * do, so the next experience – its stage, its Landing hero – starts with none of this one's types (#476)
   */
  leaveRunHere(): void {
    if (this.ranHere === null) return;
    this.ranHere = null;
    this.resetRegistry();
  }

  /**
   * This page's plugin registry is emptied (a stage closes, a page that ran the code here leaves): the draft's recorded
   * specs stay known, and the saved code counts as not run here any more – the next Publish without a stage runs it again
   */
  resetRegistry(): void {
    resetPlugins();
    adoptRecordedSpecs(getPlugins());
    this.autoLoaded = null;
    this.version += 1;
  }

  /** The stage's page left or failed before its auto-load ran (#476): nothing is coming – whoever waits goes on */
  stageGone(experienceId: string): void {
    if (this.stagePending !== experienceId) return;
    this.stagePending = null;
    if (!this.loadingCode) this.codeWaiters.splice(0).forEach(resolve => resolve());
  }

  /** Resolves when the stage's auto-load ends (at once when the code is not loading) – no polling */
  codeLoaded(): Promise<void> {
    if (!this.loadingCode) return Promise.resolve();
    return new Promise(resolve => this.codeWaiters.push(resolve));
  }

  /** The stored sources that are not on the stage: failed or skipped, with why */
  failed(): Array<{ id: string; error: string }> {
    return [...this.status].flatMap(([id, s]) => (s.state === "failed" || s.state === "skipped" ? [{ id, error: s.error }] : []));
  }

  /**
   * The Code tab's code is part of the live stage (#269): a stage that starts (the workspace opens) gets every stored
   * source the guard did not keep off (`declined`, #340) – before its first scene builds (`refresh: false`: nothing to
   * build again yet) – the text last run here if there is one, else the saved one – transpiled, imported and
   * installed as a Run would, one after the other, then the scene built once. A source that fails keeps what ran
   * before and says why (`status`); one that does not answer in `AUTO_LOAD_TIMEOUT_MS` counts as hanging the stage,
   * and a page that froze on it (the mark stays in the browser) skips it the next time it opens. The Code tab's log
   * and the Run's error stay the Run's.
   */
  async autoLoad(experienceId: string, stage: Pick<RunStage, "runPlugin" | "refresh">, { refresh = true }: { refresh?: boolean } = {}): Promise<void> {
    if (this.autoLoading) return;
    this.autoLoading = true;
    try {
      if (this.experienceId !== experienceId) await this.load(experienceId);
      if (this.experienceId !== experienceId) return;
      const hung = readHung(experienceId);
      let loaded = 0;
      /** The source the stage stopped answering at: the rest wait (the stage is likely still in it) */
      let stuck: string | null = null;
      for (const { id, factoryCodeHash, factory } of this.stored) {
        // A factory original of a built-in type only names the built-in (#459): nothing to run
        if (shadowsBuiltInSound(factory)) continue;
        if (stuck) {
          this.status.set(id, { state: "failed", error: `not loaded – the stage stopped answering at ${stuck}` });
          continue;
        }
        const declined = this.declined.get(id);
        if (declined) {
          this.status.set(id, { state: "skipped", error: declined });
          continue;
        }
        if (id === hung) {
          writeHung(experienceId, null);
          this.status.set(id, { state: "skipped", error: "it hung the stage when it loaded last time – fix it, then Run it" });
          continue;
        }
        this.status.set(id, { state: "loading" });
        try {
          const files = this.ran.get(id) ?? (await this.savedFiles(experienceId, id));
          const result = await buildPlugin(files, id);
          if ("error" in result) {
            this.status.set(id, { state: "failed", error: buildErrorText(result.error) });
            continue;
          }
          if (factoryCodeHash) {
            const actual = await executableHash(result.code);
            if (actual !== factoryCodeHash) throw new Error("Compiled source differs from the installed factory executable.");
          }
          this.bundleSize.set(id, new TextEncoder().encode(result.code).length);
          writeHung(experienceId, id);
          const ran = await stage.runPlugin(id, result.code, AUTO_LOAD_TIMEOUT_MS);
          // A stage that did not answer may still be stuck in it: the mark stays, the next open skips it
          if (!ran.ok && ran.error.startsWith(NO_ANSWER)) stuck = id;
          else writeHung(experienceId, null);
          if (!ran.ok) {
            this.status.set(id, { state: "failed", error: ran.error });
            continue;
          }
          await this.recordRun(experienceId, id, files, result.code, ran);
          this.ran.set(id, files);
          this.status.set(id, this.stateOf(id, files));
          loaded += 1;
        } catch (e) {
          this.status.set(id, { state: "failed", error: errorText(e) });
        }
      }
      if (!loaded) return;
      this.version += 1;
      // Before the first scene (the stage starting, #340): it builds with them – nothing to build again
      if (!refresh) return;
      await stage.refresh();
      // A node type that does not build is the source's failure (its registrations stay)
      for (const { id } of this.stored) {
        const type = pluginNodeTypesOf(id).find(t => nodeTypeFailure(t));
        if (type) this.status.set(id, { state: "failed", error: `${type} did not build on the stage – ${nodeTypeFailure(type)}` });
      }
    } catch (e) {
      console.warn(`[code] the saved sources did not load: ${errorText(e)}`);
    } finally {
      this.autoLoading = false;
      this.autoLoaded = experienceId;
      if (this.stagePending === experienceId) this.stagePending = null;
      const waiting = this.codeWaiters.splice(0);
      for (const resolve of waiting) resolve();
    }
  }

  /**
   * The files of a declared plugin: the content build writes `files.json` (the names) next to the compiled module and
   * copies the files there (#352); a build without it has its `index.ts` only
   */
  async declaredFiles(src: string): Promise<PluginFile[]> {
    const base = src.replace(/plugin\.js(\?.*)?$/, "");
    const text = async (name: string): Promise<string> => {
      const response = await fetch(`${base}${name}`);
      if (!response.ok) throw new Error(`${response.status} ${response.statusText} (${base}${name})`);
      return response.text();
    };
    let names: string[] = [PLUGIN_ENTRY];
    try {
      const response = await fetch(`${base}files.json`);
      const listed = response.ok ? ((await response.json()) as unknown) : null;
      if (Array.isArray(listed) && listed.every(n => typeof n === "string") && listed.includes(PLUGIN_ENTRY)) names = listed;
    } catch {
      // no list: the entry alone
    }
    return sortPluginFiles(await Promise.all(names.map(async name => ({ name, text: await text(name) }))));
  }

  /** The files of a plugin as it runs on the stage: the files last run here, else the stored ones, else the declared one's */
  async filesOf(experienceId: string, id: string): Promise<PluginFile[]> {
    const ran = this.ran.get(id);
    if (ran !== undefined) return ran;
    if (this.experienceId !== experienceId) await this.load(experienceId);
    if (this.stored.some(p => p.id === id)) return this.files(experienceId, id);
    const declared = this.declared().find(p => p.id === id);
    if (declared) return this.declaredFiles(declared.src);
    throw new Error(`the plugin ${id} has no source in this experience`);
  }

  /** Store a plugin's files (all of them: one left out is gone) */
  async save(experienceId: string, id: string, files: readonly PluginFile[], origin?: { folder: string } | null): Promise<PluginSummary> {
    this.error = null;
    try {
      const { plugin } = await putPlugin(experienceId, id, files, origin);
      this.storedText.set(id, filesKey(plugin.files));
      return this.keep(plugin);
    } catch (e) {
      this.error = errorText(e, { code: true });
      throw e;
    }
  }

  /**
   * A file of a stored plugin deleted **as its own saved change** (#352, Tilman: *"the delete is instant. that is dangerous
   * and it is not undoable"*): the stored files without it go to the API – a change in History, so the editor's Undo
   * brings it back –, the Code tab's other unsaved edits stay edits. Returns the stored files now.
   */
  async deleteFile(experienceId: string, id: string, name: string): Promise<{ files: PluginFile[]; saved: boolean }> {
    const stored = await this.files(experienceId, id);
    const rest = stored.filter(f => f.name !== name);
    if (rest.length === stored.length) return { files: stored, saved: false };
    await this.save(experienceId, id, rest);
    return { files: rest, saved: true };
  }

  /**
   * After an undo or a revert (History's `revision`, #352: plugin changes are revertable): the list again; every plugin
   * whose saved version moved is read and run on the stage again, one that is gone leaves the stage; the Code tab's open
   * plugin follows unless it holds unsaved edits.
   */
  async afterRevert(experienceId: string, stage: RunStage | null, check: () => Promise<Map<string, string>>): Promise<void> {
    const before = new Map(this.stored.map(p => [p.id, `${p.updatedAt}|${p.size}|${p.sourceRevision ?? ""}|${p.updatedBy ?? ""}`]));
    await this.load(experienceId);
    const now = new Map(this.stored.map(p => [p.id, `${p.updatedAt}|${p.size}|${p.sourceRevision ?? ""}|${p.updatedBy ?? ""}`]));
    if (stage) {
      const declined = await check();
      this.declined.clear();
      declined.forEach((why, id) => this.declined.set(id, why));
    }
    let changed = false;
    for (const id of before.keys()) {
      if (now.has(id)) continue;
      this.verdicts.delete(id);
      uninstallPlugin(id);
      this.ran.delete(id);
      this.status.delete(id);
      this.storedText.delete(id);
      changed = true;
      if (this.code.open === id && !this.code.unsaved) this.code.reset();
    }
    for (const [id, version] of now) {
      if (before.get(id) === version) continue;
      const { files, origin } = await this.readStored(experienceId, id);
      this.ran.delete(id);
      changed = true;
      if (this.code.open === id && !this.code.unsaved) this.code.load(files, true, origin);
      if (!stage) continue;
      const skipped = this.declined.get(id);
      if (skipped) {
        uninstallPlugin(id);
        this.status.set(id, { state: "skipped", error: skipped });
        continue;
      }
      if (shadowsBuiltInSound(this.stored.find(row => row.id === id)?.factory)) continue;
      const result = await buildPlugin(files, id);
      if ("error" in result) {
        this.status.set(id, { state: "failed", error: buildErrorText(result.error) });
        continue;
      }
      const expected = this.stored.find(row => row.id === id)?.factoryCodeHash;
      if (expected && await executableHash(result.code) !== expected) {
        uninstallPlugin(id);
        this.status.set(id, { state: "failed", error: "Compiled source differs from the installed factory executable." });
        continue;
      }
      const ran = await stage.runPlugin(id, result.code);
      this.status.set(id, ran.ok ? { state: "saved" } : { state: "failed", error: ran.error });
      if (ran.ok) {
        await this.recordRun(experienceId, id, files, result.code, ran);
        this.ran.set(id, files);
      }
    }
    if (!changed) return;
    // A verdict follows the saved files it was given (#366): the moved ones are checked again
    const moved = [...now.keys()].filter(id => before.get(id) !== now.get(id) && this.verdicts.has(id));
    if (moved.length) this.checkSaved(experienceId, moved);
    this.version += 1;
    if (stage) await stage.refresh();
  }

  /** The stored plugins whose saved files the type check refused (#366): they will not publish */
  typeErrorIds(): Set<string> {
    return new Set([...this.verdicts].filter(([, verdict]) => verdict.problems.length).map(([id]) => id));
  }

  /**
   * Type-check stored plugins' saved files (#366) – a moment later (`VERDICT_DELAY_MS`), so a run of saves is checked once;
   * the verdicts land in `verdicts`. No id: every stored plugin (the Code tab's opening). A plugin only the content declares
   * is the content build's to check.
   */
  checkSaved(experienceId: string, ids?: readonly string[]): void {
    for (const id of ids ?? this.stored.map(p => p.id)) this.checking.add(id);
    if (this.checkTimer) clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(() => {
      this.checkTimer = null;
      void this.runChecks(experienceId).catch(e => console.warn(`[code] the type check did not run: ${errorText(e)}`));
    }, VERDICT_DELAY_MS);
  }

  /** The waiting checks, now: the saved files of each, checked together, then each one's known repair checked */
  private async runChecks(experienceId: string): Promise<void> {
    const ids = [...this.checking].filter(id => this.stored.some(p => p.id === id));
    this.checking.clear();
    if (this.experienceId !== experienceId || !ids.length) return;
    const sources = await Promise.all(ids.map(async id => ({ id, files: await this.savedFiles(experienceId, id) })));
    this.remember(sources, await typeCheck(sources));
  }

  /**
   * The verdicts of a type check (the Code tab's, the publish's): each plugin's errors and the known repair they call for,
   * checked again before it is offered
   */
  async remember(sources: readonly PluginSources[], problems: readonly PluginTypeProblem[]): Promise<void> {
    for (const source of sources) {
      const own = problems.filter(p => p.plugin === source.id);
      const repair = own.length ? await verifiedRepair(source, own, typeCheck) : null;
      this.verdicts.set(source.id, { key: filesKey(source.files), problems: own, repair });
    }
  }

  /**
   * **Repair** (#366): a stored plugin's known fault repaired by the person who asks – the repaired files saved as a normal
   * save through the autosaver (a change in History, Undo brings the old files back; the person saves it, so the plugin
   * guard does not ask them about it). Only the files checked: when the saved files changed since, nothing is saved and
   * the plugin is checked again. The Code tab's open plugin follows – its other unsaved edits stay edits. Returns the
   * verdict after the repair.
   */
  async repair(experienceId: string, id: string): Promise<PluginVerdict | null> {
    const verdict = this.verdicts.get(id);
    const repair = verdict?.repair;
    if (!verdict || !repair) return verdict ?? null;
    const stored = await this.files(experienceId, id);
    if (filesKey(stored) !== verdict.key) {
      await this.remember([{ id, files: stored }], await typeCheck([{ id, files: stored }]));
      return this.verdicts.get(id) ?? null;
    }
    const saved = new Promise<PluginSummary>((resolve, reject) => {
      autosave.queue(`plugin:${id}`, async () => {
        try {
          resolve(await this.save(experienceId, id, repair.files));
        } catch (e) {
          reject(e);
          throw e;
        }
      });
    });
    void autosave.flush();
    const summary = await saved;
    if (this.code.open === id) {
      // The open plugin takes the repair: unedited, it is the saved files now; edited, its edits keep the repair too
      const fixed = this.code.files.map(f => (repair.changed.includes(f.name) ? { name: f.name, text: repair.fault.fix(f.text) ?? f.text } : f));
      const wasUnsaved = this.code.unsaved;
      this.code.files = fixed;
      this.code.saved = filesKey(repair.files);
      if (!wasUnsaved) this.code.loaded = this.code.saved;
      this.code.origin = summary.origin ?? null;
    }
    this.verdicts.set(id, { key: filesKey(repair.files), problems: repair.remaining, repair: null });
    return this.verdicts.get(id) ?? null;
  }

  /** A script file as a new source, its id from the file's name (409 plugin-exists when that id is taken) */
  async upload(experienceId: string, file: File): Promise<PluginSummary> {
    return this.keep(await uploadPlugin(experienceId, file));
  }

  /** A script file replaces the source of `id` */
  async replaceFile(experienceId: string, id: string, file: File): Promise<PluginSummary> {
    return this.keep(await replacePluginFile(experienceId, id, file));
  }

  async cloneFactory(experienceId: string, id: string): Promise<string> {
    const clone = await cloneFactoryPlugin(experienceId, id);
    await this.load(experienceId);
    if (this.error) throw new Error(this.error);
    return clone.id;
  }

  /** Remove a source; refused while the draft uses what it registers (409 plugin-in-use with the usages) unless forced */
  async remove(experienceId: string, id: string, force = false): Promise<void> {
    this.error = null;
    await deletePlugin(experienceId, id, force);
    this.stored = this.stored.filter(p => p.id !== id);
    this.status.delete(id);
    this.storedText.delete(id);
    this.bundleSize.delete(id);
    this.verdicts.delete(id);
    void library.refresh();
  }

  /** A saved source into the list (its uses as counted before – a source's text does not change the draft's rows); the
   * Library's shaders count the sources that load them, so their uses are read again */
  private keep(plugin: PluginSource): PluginSummary {
    const usages = this.stored.find(p => p.id === plugin.id)?.usages ?? 0;
    const summary: PluginSummary = {
      id: plugin.id, size: plugin.size, fileCount: plugin.files.length, origin: plugin.origin ?? null, usages, hasSoundRecord: plugin.hasSoundRecord,
      soundRecordCurrent: plugin.soundRecordCurrent, updatedAt: plugin.updatedAt, updatedBy: plugin.updatedBy,
    };
    this.stored = [...this.stored.filter(p => p.id !== plugin.id), summary].sort((a, b) => a.id.localeCompare(b.id));
    void library.refresh();
    return summary;
  }

  /**
   * Run a plugin's files on the stage: bundle (one file: transpile), then import and install it in the stage's registry
   * (replacing the plugin's previous registrations), build the scene again so its effect shows. Returns true when it ran;
   * the error is in `runError` otherwise (its file and line). The log starts anew with every Run.
   */
  async run(id: string, files: readonly PluginFile[], stage: RunStage | null): Promise<boolean> {
    this.running = true;
    this.runError = null;
    this.logs = [];
    try {
      const factory = this.stored.find(row => row.id === id)?.factory;
      if (shadowsBuiltInSound(factory)) {
        this.runError = { plugin: id, message: `${factory?.type} is built in – this factory original only names it, there is nothing to run`, line: null };
        return false;
      }
      const result = await buildPlugin(files, id);
      if ("error" in result) {
        this.runError = { ...result.error, plugin: id };
        this.runFailed(id, buildErrorText(result.error));
        return false;
      }
      this.bundleSize.set(id, new TextEncoder().encode(result.code).length);
      if (!stage) {
        this.runError = { plugin: id, message: "The stage is not running – open a scene to run the code", line: null };
        return false;
      }
      const ran = await stage.runPlugin(id, result.code);
      if (!ran.ok) {
        this.runError = { plugin: id, message: ran.error, line: null };
        this.runFailed(id, ran.error);
        return false;
      }
      if (this.experienceId) await this.recordRun(this.experienceId, id, files, result.code, ran);
      this.ran.set(id, [...files]);
      if (this.stored.some(p => p.id === id)) this.status.set(id, this.stateOf(id, files));
      this.lastRun = { plugin: id, types: ran.types };
      this.version += 1;
      // The scene is built again from the new registrations: a node whose type failed before builds anew
      await stage.refresh();
      return (await this.switchPending(id, stage)) && this.builtOnStage(id);
    } catch (e) {
      this.runError = { plugin: id, message: errorText(e), line: null };
      return false;
    } finally {
      this.running = false;
    }
  }

  /** A Run of a stored source failed: it says so – what ran before stays registered */
  private runFailed(id: string, error: string): void {
    if (this.stored.some(p => p.id === id)) this.status.set(id, { state: "failed", error });
  }

  /**
   * The pending node made code of this plugin takes its new type on the stage – unless the type's build fails: then the
   * node shows as it was, the switch waits for the next Run and the failure is the Run's error. False when it failed.
   */
  private async switchPending(id: string, stage: RunStage): Promise<boolean> {
    const pending = this.pending;
    if (!pending || pending.plugin !== id) return true;
    const tree = stage.treeOf(pending.targetId);
    if (!tree || nodeAt(tree, pending.path)?.type !== pending.from) {
      this.pending = null;
      return true;
    }
    const before = stage.overrideOf(pending.targetId) ?? null;
    // The stage builds the node (the build's failure lands in the registry) before this resolves
    await stage.override(pending.targetId, withNode(tree, pending.path, pending.node));
    const failure = nodeTypeFailure(pending.type);
    if (!failure) {
      this.pending = null;
      return true;
    }
    await stage.override(pending.targetId, before);
    this.runError = { plugin: id, message: `${pending.type} did not build – ${failure}. The node stays a ${pending.from} until it builds: fix the code, Run.`, line: null };
    return false;
  }

  /** The plugin's node types built on the stage; a failed one is the Run's error. False when one failed */
  private builtOnStage(id: string): boolean {
    for (const type of pluginNodeTypesOf(id)) {
      const failure = nodeTypeFailure(type);
      if (failure) {
        this.runError = { plugin: id, message: `${type} did not build on the stage – ${failure}`, line: null };
        return false;
      }
    }
    return true;
  }
}

export const plugins = new Plugins();

// A reload (the new-version bar) would drop the Code tab's edits, whether the tab is open or not
trackUnsaved(() => plugins.code.unsaved);
