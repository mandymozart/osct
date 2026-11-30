// The plugin author's surface of the engine: what `plugin-api.d.ts` declares (generate.mjs)
// three.js's types under the plugin API's name (API 4.3, #378): `import type { Mesh } from "osct-plugin-api"`.
// The explicit exports below win over the star: `EventListener` is the API's, three's own is not reachable here
export type * from "three";
export type { ComponentApply, ComponentContext, ComponentInstance, LayerDefinition, NodeTypeBuild, NodeTypeContext, NodeTypeInstance, PluginApi, PluginModule, PluginParams } from "../../../engine/src/scene/plugins";
export type { CoreEvents, EventListener, PluginEvents, PluginProgress, PluginScene, PluginVars, ArStateName, VarScope, VarValue } from "../../../engine/src/scene/plugin-runtime";
export type { PassContext, PassFactory, PostPass } from "../../../engine/src/scene/post/registry";
export type { MaterialBuild, MaterialContext, MaterialInstance } from "../../../engine/src/scene/materials";
export type { TextureContext, TextureDraw, TextureInstance } from "../../../engine/src/scene/textures";
export type { Feedback, FeedbackChannel, FeedbackOptions, FeedbackType } from "../../../engine/src/scene/feedback-spec";
export type { ComponentParamSpec, ComponentSpec, MaterialSpec, NodeSrcKind, NodeTypeSpec, PassSpec, TextureSpec, TextureValue, SpecLogic, SpecUses, ParamBuilders, ParamsOf, ActionsOf, EventsOf } from "../../../engine/src/types/index";

export type { SoundFactory } from "../../../engine/src/audio/runtime";
export type { ISpatialAudioRenderer, SpatialAudioHost, SpatialAudioPose, SpatialAudioPoses, SpatialAudioTap } from "../../../engine/src/audio/spatial-audio";
export type { SampleWaveformDisplay, SoundModuleSpec } from "../../../shared/types/sound";
