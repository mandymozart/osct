import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { OsctApi } from "./api.ts";
import { fail, guard, text } from "./result.ts";
import { assertGameConfiguration, GameConfigurationError } from "../../shared/guards/game-config";
import type { GameConfiguration } from "../../shared/types/game-config";
import { resolvedSoundDestinations } from "../../shared/api/sound-authoring";
import type { SoundData, SoundModuleSpec } from "../../shared/types/sound";
import { PLUGIN_API_VERSION, type PluginData } from "../../shared/types/plugins";

type State = { sound: unknown; revision: string };
type Provider = { id: string; interfaces: Record<string, SoundModuleSpec> | null };
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const fields = { experience: id, scope: z.enum(["experience", "scene"]), scene: id.optional() };
const path = (experience: string, scene?: string) => `/editor/experiences/${experience}${scene ? "/scenes/" + scene : ""}`;
const scopeError = () => fail({ error: { code: "invalid-scope", message: "Supply scene exactly when scope is scene." } });

export function registerSoundTools(server: McpServer, api: OsctApi) {
  server.registerTool("get_sound", {
    description: "Read authored experience.logic.sound or scene.logic.sound with its sound-only revision. Null means absent.",
    inputSchema: z.object(fields), annotations: { readOnlyHint: true },
  }, guard(async ({ experience, scope, scene }) => {
    if ((scope === "scene") !== !!scene) return scopeError();
    return text({ experience, scope, scene, ...await api.call<State>("GET", path(experience, scene) + "/logic/sound") });
  }));
  server.registerTool("put_sound", {
    description: "Replace a complete authored sound graph using the get_sound revision. Explicit null clears sound. On sound-conflict, read again and reconcile. Sibling rules and layout are preserved.",
    inputSchema: z.object({ ...fields, expectedSoundRevision: z.string().min(1), sound: z.record(z.string(), z.unknown()).nullable() }),
    annotations: { readOnlyHint: false },
  }, guard(async ({ experience, scope, scene, expectedSoundRevision, sound }) => {
    if ((scope === "scene") !== !!scene) return scopeError();
    const ownerPath = path(experience, scene);
    if (sound !== null) {
      const base = path(experience);
      const state = await api.call<State & { providers: Provider[]; declared: PluginData[] }>("GET", ownerPath + "/logic/sound?validation=1");
      if (state.revision !== expectedSoundRevision) return fail({ error: { code: "sound-conflict", message: "Sound changed. Read get_sound again." } });
      const manifest = await api.call<{ build: string }>("GET", base + "/draft/latest.json");
      const config = await api.call<GameConfiguration>("GET", base + "/draft/" + manifest.build + "/game.config.json");
      const index = scene ? config.scenes.findIndex(s => s.id === scene) : -1;
      const owner = scene ? config.scenes[index] : config.experience;
      if (!owner) return fail({ error: { code: "not-found", message: "No such scene." } });
      Object.assign(owner, { logic: { ...owner.logic, rules: owner.logic?.rules ?? [], sound } });
      const plugins = [...state.declared];
      for (const provider of state.providers) {
        let plugin = plugins.find(p => p.id === provider.id);
        if (!plugin) {
          plugin = { id: provider.id, src: "/plugins/" + provider.id + "/plugin.js", api: PLUGIN_API_VERSION };
          plugins.push(plugin);
        }
        plugin.registered = { ...plugin.registered, soundModules: provider.interfaces ?? {} };
      }
      const prefix = scene ? `scenes[${index}].logic.sound` : "experience.logic.sound";
      const validate = (resolved?: SoundData) => {
        try {
          assertGameConfiguration({ ...config, plugins });
        } catch (error) {
          if (!(error instanceof GameConfigurationError)) throw error;
          const problems = error.problems.filter(p => p.startsWith(prefix) || p.startsWith("plugins[") && p.includes("soundModules")).flatMap(problem => {
            const match = /\.links\[(\d+)\]\.to: item accepts one link$/.exec(problem);
            if (!match) return [problem];
            // Cardinality is checked after structural validation against the fully resolved graph.
            if (!resolved) return [];
            const { at, item } = resolved.links[Number(match[1])].to;
            return [`${problem} (module ${at}, inlet ${item})`];
          });
          if (problems.length) {
            const provider = problems.some(p => p.includes("unknown sound module") && !p.includes(".at:"));
            return fail({ error: { code: provider ? "sound-provider-unresolved" : "invalid-sound", problems,
              message: provider ? "Check the module type and run its saved plugin to record the current Interface." : problems[0] } });
          }
        }
      };
      const authored = sound as unknown as SoundData;
      const authoredError = validate(authored.compounds ? undefined : authored);
      if (authoredError) return authoredError;
      if (authored.compounds && owner.logic) {
        owner.logic.sound = resolvedSoundDestinations(authored);
        const aliasError = validate(owner.logic.sound);
        if (aliasError) return aliasError;
      }
    }
    return text({ experience, scope, scene, ...await api.call<State>("PUT", ownerPath + (scene ? "" : "/logic"), { expectedSoundRevision, sound }) });
  }));
}
