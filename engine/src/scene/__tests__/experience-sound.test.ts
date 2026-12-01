import { afterEach, describe, expect, it, vi } from "vitest";
import type { SoundData, SoundEvent, SoundPort } from "@shared/types/sound";
import { DEFAULT_CUE_GAINS, withDefaultCues } from "../feedback-defaults";
import { bindFeedbackOwner, FeedbackRoutes, routeFeedback, type FeedbackRouteHost } from "../feedback-route";
import { SceneSound, type SoundHost } from "../scene-sound";

/**
 * #428: the experience's sound before the camera – the default cues as in-graph sources, the headless experience graph
 * owned by the experience across AR stages, and cold-tap readiness (option A) with invalidation.
 */

const { graph, unlock } = vi.hoisted(() => ({ graph: vi.fn(), unlock: { next: Promise.resolve(), calls: 0 } }));
vi.mock("../../audio/context", () => ({
  acquireAudio: () => ({ graph, context: { sampleRate: 48000, currentTime: 0 }, running: true, graphReady: true,
    unlock: () => { unlock.calls++; return unlock.next; }, release: () => {}, sample: vi.fn() }),
}));

afterEach(() => {
  graph.mockReset();
  unlock.next = Promise.resolve();
  unlock.calls = 0;
});

const flush = () => new Promise(resolve => setTimeout(resolve));

describe("the default cues in the experience graph (#428)", () => {
  it("adds one sampler per cue at its gain, wired from the cue into the Master, with ids an author cannot use", () => {
    const sound = withDefaultCues(undefined, "/app/");
    for (const [cue, volume] of Object.entries(DEFAULT_CUE_GAINS)) {
      expect(sound.modules[`#ui-${cue}`]).toEqual({ module: "sampler", values: { sample: `/app/assets/sounds/${cue}.wav`, volume: volume * Math.SQRT2, attack: 0, release: 0, length: 4 } });
      expect(sound.links).toContainEqual({ from: { event: `ui.${cue}` }, to: { at: `#ui-${cue}`, item: "trigger" } });
      expect(sound.links).toContainEqual({ from: { at: `#ui-${cue}`, item: "out" }, to: { at: "master", item: "in" } });
    }
    expect(DEFAULT_CUE_GAINS).toEqual({ tick: 0.5, tap: 0.7, found: 0.8, unlock: 0.9 });
    expect(Object.keys(sound.modules).every(id => !/^[a-z][a-zA-Z0-9]*$/.test(id))).toBe(true);
  });

  it("an authored sound wire replaces only its cue's default; a haptic wire replaces none; the author's data stays", () => {
    const authored: SoundData = {
      modules: { mine: { module: "sampler", src: "/a.wav" }, buzz: { module: "haptic" }, lfo: { module: "lfo" } },
      links: [
        { from: { event: "ui.tap" }, to: { at: "mine", item: "trigger" } },
        { from: { event: "ui.found" }, to: { at: "buzz", item: "trigger" } },
        { from: { event: "chime" }, to: { at: "mine", item: "trigger" } },
      ],
    };
    const copy = JSON.parse(JSON.stringify(authored));
    const sound = withDefaultCues(authored, "/");
    expect(sound.modules["#ui-tap"]).toBeUndefined();
    expect(Object.keys(sound.modules).filter(id => id.startsWith("#"))).toEqual(["#ui-tick", "#ui-found", "#ui-unlock"]);
    expect(sound.links.slice(0, 3)).toEqual(authored.links);
    expect(authored).toEqual(copy);
    // The same document gives the same composed graph: an unchanged graph is not rebuilt
    expect(withDefaultCues(authored, "/")).toBe(sound);
    expect(withDefaultCues(undefined, "/")).toBe(withDefaultCues(undefined, "/"));
  });
});

/** A routes host with a controllable unlock */
function routes(options: { enabled?: () => boolean } = {}) {
  const fire = vi.fn();
  const reports: string[] = [];
  let built = false;
  let visit: unknown = "v1";
  const unlocks: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  const host: FeedbackRouteHost = {
    visit: () => visit,
    entityOf: () => undefined,
    found: () => true,
    sceneGraph: () => undefined,
    experienceGraph: () => built ? { fire: () => {} } : undefined,
    authored: source => source.startsWith("ui."),
    unlock: () => new Promise<void>((resolve, reject) => unlocks.push({ resolve: () => { built = true; resolve(); }, reject })),
    enabled: options.enabled,
    report: message => reports.push(message),
  };
  const feedback = new FeedbackRoutes(host);
  feedback.subscribe("ui.tap", fire);
  return { feedback, fire, reports, unlocks, setVisit: (next: unknown) => { visit = next; } };
}

describe("cold-tap readiness, option A (#428)", () => {
  it("keeps each admitted tap during one unlock and starts each once on readiness – one unlock attempt", async () => {
    const { feedback, fire, unlocks } = routes();
    expect(feedback.route("tap", "", { wait: true })).toBe("authored");
    expect(feedback.route("tap", "", { wait: true })).toBe("authored");
    expect(unlocks).toHaveLength(1);
    expect(feedback.waiting).toBe(2);
    expect(fire).not.toHaveBeenCalled();
    unlocks[0].resolve();
    await flush();
    expect(fire).toHaveBeenCalledTimes(2);
    expect(feedback.waiting).toBe(0);
    // Ready: a later tap starts at once
    feedback.route("tap", "", { wait: true });
    expect(fire).toHaveBeenCalledTimes(3);
  });

  it("never queues a cue before the page's trusted gesture", async () => {
    const { feedback, fire, unlocks, reports } = routes();
    expect(feedback.route("tap", "", { wait: false })).toBe("authored");
    expect(unlocks).toHaveLength(0);
    expect(feedback.waiting).toBe(0);
    await flush();
    expect(fire).not.toHaveBeenCalled();
    expect(reports.join(" ")).toMatch(/unavailable: no trusted gesture/);
  });

  it("Sounds off drops the waiting cues; the old completion is fenced from a later attempt", async () => {
    const { feedback, fire, unlocks } = routes();
    feedback.route("tap", "", { wait: true });
    feedback.invalidate("Sounds was switched off");
    expect(feedback.waiting).toBe(0);
    // Sounds on again, a fresh tap: a new attempt
    feedback.route("tap", "", { wait: true });
    expect(unlocks).toHaveLength(2);
    unlocks[0].resolve();
    await flush();
    // The old attempt's completion built the graph but consumes nothing of the new attempt's
    expect(fire).not.toHaveBeenCalled();
    expect(feedback.waiting).toBe(1);
    unlocks[1].resolve();
    await flush();
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it("a failed unlock drops its cues and a later gesture retries", async () => {
    const { feedback, fire, unlocks, reports } = routes();
    feedback.route("tap", "", { wait: true });
    unlocks[0].reject(new Error("NotAllowedError"));
    await flush();
    expect(feedback.waiting).toBe(0);
    expect(reports.join(" ")).toMatch(/1 waiting cue dropped: the audio unlock failed/);
    feedback.route("tap", "", { wait: true });
    unlocks[1].resolve();
    await flush();
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it("drops a waiting cue whose visit ended or whose Sounds switch went off, and plays the rest", async () => {
    let enabled = true;
    const { feedback, fire, unlocks, setVisit, reports } = routes({ enabled: () => enabled });
    feedback.route("tap", "", { wait: true });
    setVisit("v2");
    feedback.route("tap", "", { wait: true });
    unlocks[0].resolve();
    await flush();
    expect(fire).toHaveBeenCalledTimes(1);
    expect(reports.join(" ")).toMatch(/dropped: its visit ended/);
    const second = routes({ enabled: () => enabled });
    second.feedback.route("tap", "", { wait: true });
    enabled = false;
    second.unlocks[0].resolve();
    await flush();
    expect(second.fire).not.toHaveBeenCalled();
  });

  it("a replaced owner's waiting cues are dropped", () => {
    const { feedback } = routes();
    const unbind = bindFeedbackOwner(feedback);
    feedback.route("tap", "", { wait: true });
    const other = bindFeedbackOwner({ route: () => null });
    expect(feedback.waiting).toBe(0);
    other();
    unbind();
  });
});

describe("the experience's headless sound (#428)", () => {
  type Listen = (source: SoundEvent, fire: () => void, prepare?: unknown, sounded?: unknown, to?: SoundPort) => () => void;
  function experience() {
    const built: Array<{ data: SoundData; experience: boolean; fire: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }> = [];
    const subscriptions: string[] = [];
    graph.mockImplementation((data: SoundData, opts: { listen: Listen; nodes?: unknown }) => {
      const instance = { fire: vi.fn(), mute: vi.fn(), hold: vi.fn(), resume: vi.fn(), dispose: vi.fn(), syncPresets: vi.fn(), tick: vi.fn() };
      built.push({ data, experience: !opts.nodes, fire: instance.fire, dispose: instance.dispose });
      // Subscribe the graph's event wires the way applySound does
      for (const link of data.links) {
        if (!("event" in link.from)) continue;
        const target = link.to;
        subscriptions.push(link.from.event);
        opts.listen(link.from, () => instance.fire(target.at, target.item), undefined, undefined, target);
      }
      return instance;
    });
    const base: SoundHost = {
      content: null, view: null, found: new Set(), clockHeld: false, running: false, container: document.body,
      asset: () => undefined, entityOf: () => undefined, passesOf: () => [], soundEnabled: () => true, visit: () => "visit",
    };
    const sound = new SceneSound(base, undefined, { defaultCues: "/" });
    sound.openExperience();
    return { sound, built, subscriptions, base };
  }

  it("binds before any stage: the first tap waits for the unlock and fires the default cue's sampler once", async () => {
    const { sound, built } = experience();
    try {
      expect(routeFeedback("tap", "", { wait: true })).toBe("authored");
      await flush();
      const graphOf = built.filter(item => item.experience);
      expect(graphOf).toHaveLength(1);
      expect(graphOf[0].fire.mock.calls).toEqual([["#ui-tap", "trigger"]]);
      expect(Object.keys(graphOf[0].data.modules)).toEqual(["#ui-tick", "#ui-tap", "#ui-found", "#ui-unlock"]);
    } finally { sound.release(); }
  });

  it("a stage attaches and detaches (scan remount): one experience graph, one subscription per cue, the scene graph closed", async () => {
    const { sound, built, subscriptions } = experience();
    try {
      await sound.unlockSound();
      const stageHost = (sceneId: string): SoundHost => ({
        content: { sceneId, targets: [], anchors: [] } as never, view: null, found: new Set(), clockHeld: false, running: true,
        container: document.body, asset: () => undefined, entityOf: () => undefined, passesOf: () => [], soundEnabled: () => true,
        visit: () => "visit",
      });
      for (const sceneId of ["a", "b", "a"]) {
        const host = stageHost(sceneId);
        const detach = sound.attachHost(host);
        sound.listen(document);
        sound.syncSound(sceneId, { modules: { s: { module: "sampler" } }, links: [] }, undefined);
        expect(sound.attached(host)).toBe(true);
        sound.unlisten(document);
        detach();
        expect(sound.attached(host)).toBe(false);
      }
      expect(built.filter(item => item.experience)).toHaveLength(1);
      expect(subscriptions.filter(event => event === "ui.tap")).toHaveLength(1);
      // Every scene graph was closed on its stage's detach
      expect(built.filter(item => !item.experience).every(item => item.dispose.mock.calls.length === 1)).toBe(true);
      // Still bound after the stages: the cue sounds from the headless graph
      routeFeedback("tap", "", { wait: true });
      expect(built.find(item => item.experience)!.fire.mock.calls).toEqual([["#ui-tap", "trigger"]]);
    } finally { sound.release(); }
  });

  it("a stage torn down after the next one attached leaves the shared sound alone", () => {
    const { sound, base } = experience();
    try {
      const first = { ...base, running: true };
      const second = { ...base, running: true };
      const detachFirst = sound.attachHost(first);
      sound.attachHost(second);
      detachFirst();
      expect(sound.attached(second)).toBe(true);
    } finally { sound.release(); }
  });

  it("retired with the experience: waiting cues dropped, no owner bound, a late completion starts nothing", async () => {
    let release!: () => void;
    unlock.next = new Promise<void>(resolve => { release = resolve; });
    const { sound, built } = experience();
    routeFeedback("tap", "", { wait: true });
    expect(sound.feedback.waiting).toBe(1);
    sound.release();
    expect(sound.feedback.waiting).toBe(0);
    expect(routeFeedback("tap", "", { wait: true })).toBeNull();
    release();
    await flush();
    expect(built.flatMap(item => item.fire.mock.calls)).toEqual([]);
  });
});
