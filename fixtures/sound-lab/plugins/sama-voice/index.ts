import type { PluginApi } from "osct-plugin-api";
import { voiceFactory, voiceSpec } from "./runtime";

export function register(api: PluginApi) {
  api.registerSoundModule("samaVoice", voiceSpec(), voiceFactory());
}
