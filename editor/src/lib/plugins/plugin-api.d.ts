// The OSCT plugin API – generated from engine/src/scene/plugins.ts by editor/tools/plugin-api/generate.mjs.
// Do not edit: `npm run plugin-api` in editor/ writes it again. A plugin imports it as types only:
//   import type { PluginApi } from "osct-plugin-api";

import * as THREE from 'three';
import { AnimationClip, Group, Material, Object3D, PerspectiveCamera, Texture, Vector2, VideoTexture } from 'three';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/** Channel-preserving sampler output after the voices have been summed and before authored pan. */
export interface SpatialAudioTap {
	readonly output: AudioNode;
	/** Original decoded channel count. Two channels are in L/R order. */
	readonly channelCount: number;
}
/** Right-handed scene world pose. Orientation maps local axes into world axes. */
export interface SpatialAudioPose {
	readonly positionMetres: readonly [
		x: number,
		y: number,
		z: number
	];
	readonly orientation: readonly [
		x: number,
		y: number,
		z: number,
		w: number
	];
}
export interface SpatialAudioPoses {
	readonly source: SpatialAudioPose;
	/** Three.js camera convention: local forward is -Z and local up is +Y. */
	readonly listener: SpatialAudioPose;
}
export interface ISpatialAudioRenderer {
	/** Return to the selected sampler's existing audio connections (for Claw, Duck then Page). */
	readonly output: AudioNode;
	/** Null while the source or listener pose is unavailable. */
	updatePoses(poses: SpatialAudioPoses | null): void;
	/** Release any connection from the sampler tap and any renderer-owned nodes. */
	dispose(): void;
}
/**
 * What the host hands a sound module whose spec declares `spatial` and that is placed on a scene node (#478): the engine's
 * measured Claw renderer (#424–#427) and the poses it renders at – the module drives the renderer, it never brings one
 * of its own. One host per placed module: its Width and the experience's one output mode (#446) reach every renderer
 * it made. The node the module is placed on is the source; the active camera is the listener.
 * @since 4.7
 */
export interface SpatialAudioHost {
	/** A renderer for a mono or stereo tap: a sampler's channel-preserving tap (#424), or the module's own input as one source */
	createRenderer(tap: SpatialAudioTap): ISpatialAudioRenderer;
	/** The distance between a stereo tap's L and R emitters, metres (a mono tap is one point and ignores it) */
	setWidthMetres(widthMetres: number): void;
	/** The world poses of the node the module is placed on and of the listener now; null while the node's target is not found */
	readPoses(): SpatialAudioPoses | null;
}
interface MediaLevelData {
	level: number;
	src: string;
}
declare enum EntryCategory {
	Glossary = "glossary",
	Video = "video",
	Text = "text",
	Link = "link"
}
declare const FILTERS: {
	readonly chromaKey: {
		readonly description: "Makes one color of the video transparent \u2013 a colored background (neon green is safest) or pure black/white.";
		readonly params: {
			readonly color: {
				readonly kind: "color";
				readonly default: "#00ff00";
				readonly label: "key color";
				readonly description: "Key color (#rrggbb) that becomes transparent.";
			};
			readonly mode: {
				readonly kind: "choice";
				readonly options: readonly [
					"auto",
					"chroma",
					"luma"
				];
				readonly default: "auto";
				readonly label: "compare by";
				readonly description: string;
			};
			readonly threshold: {
				readonly kind: "number";
				readonly default: 0.3;
				readonly lumaDefault: 0.06;
				readonly min: 0;
				readonly max: 1;
				readonly label: "threshold";
				readonly description: "How close to the key color a pixel must be to disappear. Higher = more is removed.";
			};
			readonly softness: {
				readonly kind: "number";
				readonly default: 0.08;
				readonly lumaDefault: 0.1;
				readonly min: 0.001;
				readonly max: 1;
				readonly label: "soft edge";
				readonly description: "Width of the soft edge between transparent and visible. Higher = softer, more see-through edges.";
			};
			readonly spill: {
				readonly kind: "number";
				readonly default: 0.1;
				readonly min: 0.001;
				readonly max: 1;
				readonly label: "spill";
				readonly description: "Removes the key color's tint on edges (chroma only). Higher = more grey on edges.";
			};
			readonly opacity: {
				readonly kind: "number";
				readonly default: 1;
				readonly min: 0;
				readonly max: 1;
				readonly label: "opacity";
				readonly description: "Opacity of the whole video after keying. 1 = fully visible.";
			};
		};
	};
};
type FilterType = keyof typeof FILTERS;
interface FilterData {
	type: FilterType;
	[param: string]: string | number;
}
declare const MOMENTS: readonly [
	"reveal",
	"found",
	"lost"
];
type Moment = (typeof MOMENTS)[number];
interface AppearanceSpec extends SpecLogic {
	/** @since 1.8 */
	description: string;
	/** @since 1.8 */
	params: Record<string, ComponentParamSpec>;
}
/**
 * A parameter of a spec (a component's, a material layer's, a pass's, a light's, a plugin node type's, a material's, a
 * procedural texture's): its kind with default and range, a `description` (the editor's help) and an optional `label`
 * (schema 2.15, plugin API 1.3) – the few words the editor's row shows. Without a label the row shows the name split
 * into words (`paramLabel`). A `texture` (schema 2.17, plugin API 1.4) takes a picture: a file (a Library image or
 * video, a file of the content) or a procedural texture a plugin registers (`registerTexture`) – its value is a
 * `TextureValue` (below); the engine hands the plugin's code a three.js texture. A `model` (schema 2.28, plugin API
 * 1.7) takes a model file: a Library model's URL or a `/assets/content/…` path (in the content's YAML a `.glb` / `.gltf`
 * next to the node, which the content build resolves to its path), `""` = none – its value is that string, and the
 * plugin's code loads it with `api.loadModel(value)`.
 *
 * A number's `min` and `max` are **hard** limits: the guard and the editor refuse a value outside them, the engine keeps the
 * value it had (a warning). Schema 5.1 (#334, plugin API 3.1): its optional `slider` `[lo, hi]` is the **soft** range – the
 * span the editor's control offers first, inside min … max – and `integer: true` takes whole numbers only (min, max and
 * default whole too). The plugin API's builders (`api.p`, `./spec-builders.ts`) write these objects.
 * @since 1.1
 */
export type ComponentParamSpec = ParamText & ({
	kind: "color";
	default: string;
} | {
	kind: "number"; /** The Inspector control it asks for (plugin API 4.4, #386) */
	ui?: "scrub" | "knob" | "slider";
	default: number;
	min: number;
	max: number;
	step?: number;
	unit?: string;
	slider?: readonly [
		number,
		number
	];
	integer?: boolean;
} | {
	kind: "choice";
	options: readonly string[];
	default: string;
} | {
	kind: "boolean";
	default: boolean;
} | {
	kind: "string";
	default: string;
} | {
	kind: "texture";
	default: string;
} | {
	kind: "model";
	default: string;
});
/**
 * A texture parameter's value (schema 2.17): `""` = none; a procedural texture's type (`caustics` – camelCase, what a
 * plugin registers with `registerTexture`, with its defaults); `{ type, …parameters }` = a procedural texture with other
 * values; any other string = a file (a Library file's URL or a `/assets/content/…` path – in the content's YAML a file
 * next to the node, which the content build resolves to its path).
 */
export type TextureValue = string | {
	type: string;
	[param: string]: unknown;
};
interface ParamText {
	/**
	 * The few words the editor's row shows (schema 2.15, plugin API 1.3), e.g. `"speed"` for `degreesPerSecond` – 1 to
	 * 24 characters (`PARAM_LABEL_MAX`). Without one the row shows the name split into words ("degrees per second").
	 */
	label?: string;
	/** What the parameter does – the row's help in the editor's Info view */
	description: string;
}
/**
 * What a spec says beyond its parameters (schema 5.1, #334, plugin API 3.1) – what the editor's Logic view draws as ports:
 * - `actions`: the rule verbs it answers on its node (`play`, `pause`, `stop`, `show`, `hide` – `SPEC_ACTIONS`): a rule's
 *   `play: <node>` reaches the component's `onAction("play")` beside the node's own clip;
 * - `events`: the scene events it emits (`ended`) – through its context's `emit`, on the bus by name;
 * - `uses`: what its code listens to, emits, reads and sets of the bus and the variables, by name – the Logic view joins it to
 *   the rules (it reads the plugin's source only for a plugin that declares nothing).
 * The names are camelCase; an action is one of the node verbs, an event never a core event. An older app ignores the fields.
 * @since 3.1
 */
export interface SpecLogic {
	/** @since 3.1 */
	actions?: readonly string[];
	/** @since 3.1 */
	events?: readonly string[];
	/** @since 3.1 */
	uses?: SpecUses;
}
/** A spec's bus use: event names it listens to and emits, variable names it reads and sets @since 3.1 */
export interface SpecUses {
	/** @since 4.0 */
	listens?: readonly string[];
	/** @since 3.1 */
	emits?: readonly string[];
	/** @since 3.1 */
	reads?: readonly string[];
	/** @since 3.1 */
	sets?: readonly string[];
}
/** @since 1.0 */
export interface ComponentSpec extends SpecLogic {
	/** @since 1.0 */
	description: string;
	/** The node types it applies to (none = every type) – built-in types or a plugin's (`registerNodeType`) @since 1.0 */
	nodeTypes?: readonly NodeType[];
	/** @since 1.0 */
	params: Record<string, ComponentParamSpec>;
}
interface ComponentData {
	type: string;
	[param: string]: unknown;
}
declare const LIGHT_KINDS: readonly [
	"point",
	"spot",
	"directional"
];
type LightKind = (typeof LIGHT_KINDS)[number];
interface LightData {
	kind?: LightKind;
	color?: string;
	intensity?: number;
	distance?: number;
	decay?: number;
	angle?: number;
	penumbra?: number;
}
declare const TEXTURE_SIZES: readonly [
	512,
	1024,
	2048,
	4096
];
type TextureSize = (typeof TEXTURE_SIZES)[number];
interface TextureSizeData {
	size: TextureSize;
	src: string;
}
interface TextureSetData {
	material?: string;
	/** At least one, each size once, smallest first */
	sizes: TextureSizeData[];
}
/** Schema 5.1: `actions`, `events`, `uses` (`SpecLogic`) as a component's @since 1.1 */
export interface PassSpec extends SpecLogic {
	/** @since 1.1 */
	description: string;
	/** @since 1.1 */
	params: Record<string, ComponentParamSpec>;
}
interface PassData {
	type: string;
	/** Optional (schema 2.22, #233): `false` switches the pass off – it keeps its place and values, the chain skips it */
	enabled?: boolean;
	[param: string]: unknown;
}
/** Schema 5.1: `actions`, `events`, `uses` (`SpecLogic`) as a component's @since 1.4 */
export interface MaterialSpec extends SpecLogic {
	/** @since 1.4 */
	description: string;
	/** The node types it applies to (none = every node with meshes) – built-in types or a plugin's @since 1.4 */
	nodeTypes?: readonly string[];
	/** Its parameters, set in the node's `material.params` @since 1.4 */
	params: Record<string, ComponentParamSpec>;
}
/** @since 1.4 */
export interface TextureSpec extends SpecLogic {
	/** @since 1.4 */
	description: string;
	/** Its parameters, set in a texture value `{ type, …parameters }` (a plain type takes the defaults) @since 1.4 */
	params: Record<string, ComponentParamSpec>;
}
interface MaterialData {
	type: string;
	params?: Record<string, unknown>;
}
type LibraryDocumentRef = {
	kind: "project";
	id: string;
} | {
	kind: "factory";
	bundle: string;
	item: string;
};
interface SoundPresetRef {
	ref: LibraryDocumentRef;
	version: number;
}
interface InstrumentPresetDefinition {
	name: string;
	instrument: LibraryDocumentRef;
	values: Record<string, number>;
}
interface SoundPresetDocument extends SoundPresetRef {
	definition: InstrumentPresetDefinition;
}
declare const BEHAVIOUR_SCOPES: readonly [
	"scene",
	"stage",
	"session",
	"experience"
];
type BehaviourScope = (typeof BEHAVIOUR_SCOPES)[number];
type BehaviourValue = string | number | boolean;
interface LogicCanvas {
	faces?: Record<string, {
		node?: FacePatch;
		inspector?: FacePatch;
	}>;
	groups?: LogicCanvasGroup[];
	notes?: LogicCanvasNote[];
	folds?: string[];
	exposed?: Record<string, string[]>;
	positions?: Record<string, LogicCanvasPoint>;
}
interface LogicCanvasPoint {
	x: number;
	y: number;
}
interface LogicCanvasGroup {
	id: string;
	label: string;
	members: string[];
	colour?: string;
	folded?: boolean;
}
interface LogicCanvasNote {
	id: string;
	text: string;
	x: number;
	y: number;
	author?: string;
	box?: string;
	view?: string;
}
interface LogicData {
	/** Rules in the content's form (`./behaviour.ts`): `{ on, when?, do }` – read them with `logicRules` */
	rules: Record<string, unknown>[];
	/** Authoring data of the editor's Logic view – never in a reader's configuration */
	canvas?: LogicCanvas;
	/** The sound modules and links that play with this logic */
	sound?: SoundData;
}
interface ParamTextOptions {
	/** @since 3.1 */
	description: string;
	/** @since 3.1 */
	label?: string;
}
interface NumberOptions extends ParamTextOptions {
	/** The hard limits: a value outside is refused @since 3.1 */
	min: number;
	/** @since 3.1 */
	max: number;
	/** Default: `min` @since 3.1 */
	default?: number;
	/** @since 3.1 */
	step?: number;
	/** @since 3.1 */
	unit?: string;
	/** The soft range `[lo, hi]` the editor's control offers, inside min … max @since 3.1 */
	slider?: readonly [
		number,
		number
	];
}
type NumberParam = Extract<ComponentParamSpec, {
	kind: "number";
}>;
type BooleanParam = Extract<ComponentParamSpec, {
	kind: "boolean";
}>;
type StringParam = Extract<ComponentParamSpec, {
	kind: "string";
}>;
type ColorParam = Extract<ComponentParamSpec, {
	kind: "color";
}>;
type TextureParam = Extract<ComponentParamSpec, {
	kind: "texture";
}>;
type ModelParam = Extract<ComponentParamSpec, {
	kind: "model";
}>;
type ChoiceParam<O extends readonly string[]> = ParamText & {
	kind: "choice";
	options: O;
	default: O[number];
};
type FileKind = "image" | "video" | "model";
declare const PARAM_BUILDERS: {
	/** A number with hard limits `min` … `max`, an optional soft `slider` range, step and unit @since 3.1 */
	number: (options: NumberOptions) => NumberParam;
	/** A whole number (`integer: true`, step 1 unless given): min, max and default whole too @since 3.1 */
	integer: (options: NumberOptions) => NumberParam;
	/** True or false (default false) @since 3.1 */
	boolean: (options: ParamTextOptions & {
		default?: boolean;
	}) => BooleanParam;
	/** A text (default "") @since 3.1 */
	string: (options: ParamTextOptions & {
		default?: string;
	}) => StringParam;
	/**
	 * One of the options (default the first); pass them `as const` or inline, and the handler sees their union
	 * @since 3.1
	 */
	choice: <const O extends readonly [
		string,
		...string[]
	]>(options: O, more: ParamTextOptions & {
		default?: O[number];
	}) => ChoiceParam<O>;
	/** A colour `#rrggbb` (default white) @since 3.1 */
	color: (options: ParamTextOptions & {
		default?: string;
	}) => ColorParam;
	/** A picture: a Library image or video, a content file or a procedural texture (default "" = none) @since 3.1 */
	texture: (options: ParamTextOptions & {
		default?: string;
	}) => TextureParam;
	/** A model file (default "" = none) – load it with `api.loadModel(value)` @since 3.1 */
	model: (options: ParamTextOptions & {
		default?: string;
	}) => ModelParam;
	/** A file: `model` → a model parameter, `image` / `video` → a texture parameter @since 3.1 */
	file: <K extends FileKind>(kind: K, options: ParamTextOptions & {
		default?: string;
	}) => K extends "model" ? ModelParam : TextureParam;
};
export type ParamBuilders = typeof PARAM_BUILDERS;
type ParamValueOf<P, Tex = unknown> = P extends {
	kind: "number";
} ? number : P extends {
	kind: "boolean";
} ? boolean : P extends {
	kind: "choice";
	options: readonly (infer O)[];
} ? (string extends O ? string : O) : P extends {
	kind: "texture";
} ? Tex : string;
/**
 * A handler's `params` for a spec: one typed field per parameter – and still indexable by any name (`params[name]` is
 * `unknown`), so code written against `Record<string, unknown>` keeps compiling. A spec typed only as `ComponentSpec` (its
 * parameter names unknown) gives `Record<string, unknown>`, as before the builders.
 */
export type ParamsOf<S, Tex = unknown> = S extends {
	params: infer P;
} ? string extends keyof P ? Record<string, unknown> : {
	-readonly [K in keyof P]: ParamValueOf<P[K], Tex>;
} & Record<string, unknown> : Record<string, unknown>;
type ItemsOf<L> = L extends readonly (infer A)[] ? A & string : never;
/** The literal union of a spec's declared `actions` (never without any) */
export type ActionsOf<S> = S extends {
	actions?: infer L;
} ? ItemsOf<L> : never;
/** The literal union of a spec's declared `events` (never without any) */
export type EventsOf<S> = S extends {
	events?: infer L;
} ? ItemsOf<L> : never;
declare const ENTITY_TYPES: readonly [
	"group",
	"model",
	"video",
	"image",
	"text",
	"light"
];
type EntityType = (typeof ENTITY_TYPES)[number];
type NodeType = EntityType | (string & {});
declare const ASSET_TYPES: readonly [
	"glb",
	"gltf",
	"video",
	"image",
	"audio"
];
type AssetType = (typeof ASSET_TYPES)[number];
interface SurfacePlace {
	x: number;
	y: number;
	z: number;
	rx: number;
	ry: number;
	rz: number;
}
interface SurfaceData {
	/** Unique within its scene; an entry names it (`EntryData.surface`), a target's place too (`TargetPlace.surface`) */
	id: string;
	/** Optional: what is printed on it (`186–187`, `Cover`) – free text, never arithmetic */
	label?: string;
	widthMm: number;
	heightMm: number;
	/** Where it lies in the scene (`SurfacePlace`) */
	place: SurfacePlace;
}
interface SceneData {
	/** Stable and invisible: links (`/scene/<id>`), progress and entries name it */
	id: string;
	/** What the reader's switcher and lists show for it – free text (`186–187`, `Cover`, `Studio wall`) */
	label: string;
	/** Optional: the id of the group the scene belongs to (`GameConfiguration.groups`) */
	group?: string;
	/** Its physical areas, in order – at least one */
	surfaces: SurfaceData[];
	/** Optional (schema 2.5): the post-processing passes over this scene's rendered image, in order; replaces the experience's (`[]` = none) */
	passes?: PassData[];
	/** Optional (schema 5.0, #334): the scene's rules – live while the scene is open (`./logic.ts`); its canvas never reaches a reader */
	logic?: LogicData;
}
interface AssetData {
	id: string;
	assetType: AssetType;
	src: string;
	/** Optional (schema 2.27), a model file only (glb / gltf): its maps in several sizes */
	textures?: TextureSetData[];
	/**
	 * Optional (schema 4.3, #331), an image, video or audio file only: the medium in several quality levels (image px,
	 * video height, audio kbps – `MEDIA_LEVELS`); `src` stays the file an older app loads
	 */
	levels?: MediaLevelData[];
}
interface EntityData {
	/** Optional, unique within the tree: the editor's selection */
	id?: string;
	/**
	 * Optional (schema 2.12): the node's name for the people who make the book – the editor's tree shows it; a behaviour's
	 * action names a node of its subtree by it (schema 2.19)
	 */
	name?: string;
	/** A built-in type (ENTITY_TYPES) or a plugin's (schema 2.13) */
	type: NodeType;
	/** The node's own files (a model, a video, an image); empty for `group`, `text` and `light` (a plugin's type: its spec's `src`) */
	assets: AssetData[];
	/** Placement: position / rotation / scale (see ./placement.ts); a plugin node type's parameters (schema 2.13, `./node-types.ts`) */
	params?: Record<string, unknown>;
	filters?: FilterData[];
	/**
	 * Components applied to this node (schema 2.2 – `componentSpec`): the built-in `animation` on a model and `behaviour`
	 * (schema 2.19, rules without code – `./behaviour.ts`), a plugin's component or material layer (schema 2.4)
	 */
	components?: ComponentData[];
	/**
	 * Optional (schema 2.17): a material a plugin registered (`registerMaterial`) that replaces the material of the node's
	 * meshes – its type and values (`./materials.ts`); the node's material layers still add on top
	 */
	material?: MaterialData;
	/** Child nodes, placed relative to this one */
	children?: EntityData[];
	/** `text` nodes: the line shown; `{{entry.title}}` and `{{experience.title}}` are replaced */
	text?: string;
	/** `text` nodes: the colour, `#rrggbb` (default white) */
	color?: string;
	/** `light` nodes (schema 2.6 – `LIGHT_PARAMS`): kind, colour, intensity, …; every value optional */
	light?: LightData;
}
interface EntityRefData {
	ref: string;
}
interface TargetPlace {
	/** The surface it lies on, by id (`SurfaceData.id`) – required when the scene has several */
	surface?: string;
	x: number;
	y: number;
	width: number;
	height?: number;
}
interface TargetData {
	id: string;
	imageSrc: string;
	entity?: EntityData | EntityRefData;
	/** Optional: where it is printed (`TargetPlace`) – targets made in the editor carry it */
	place?: TargetPlace;
	/**
	 * Optional (schema 2.26): `false` = switched off (#249) – the target keeps its values and its entry in the content, the
	 * reader leaves both out (no image target, no entry in the list, not counted); none or `true` = in the experience
	 */
	enabled?: boolean;
	/**
	 * Optional (schema 4.1, #306): the image tracker's recognition data, made ahead from `imageSrc` (`osct targets prepare`)
	 * – none = the reader makes it from `imageSrc` when the scene opens. The API drops it whenever `imageSrc` changes.
	 */
	recognition?: TargetRecognitionData;
	/**
	 * Optional (schema 4.2, #306): `true` = this target always uses its printed image, even when the experience says
	 * `recognition: "prepared"` – the target keeps its `recognition`; none or `false` = the experience decides
	 */
	recognitionOff?: boolean;
}
interface TargetRecognitionData {
	/** The grey 480 × 640 frame (a Library file) */
	imageSrc: string;
	/** Width and height in px of the printed image it was made from */
	width: number;
	height: number;
}
interface EntryData {
	id: string;
	category: EntryCategory;
	title: string;
	/** The id of the entry's scene (`SceneData.id`) – where the reader finds it */
	scene: string;
	/** Optional: the id of one of its scene's `surfaces` the entry lies on – only when the scene has several */
	surface?: string;
	/**
	 * The text (schema 2.23: Markdown – paragraphs, *emphasis*, **strong**, [links](https://…) – with the experience's
	 * variables in braces, `{hasKey}`; `../text/entry-text.ts` renders it). Plain text reads as before.
	 */
	body: string;
	author?: string;
	image?: string;
	/** Optional (schema 4.3, #331), with `image` only: the picture in several sizes (longest side 512 / 1024 / 2048 px) */
	imageLevels?: MediaLevelData[];
	/** Optional (schema 2.34, #289): the line under the picture ("Image: … by …"), plain text */
	caption?: string;
	media?: string;
	tags: string[];
	target?: TargetData;
}
declare const NODE_SRC_KINDS: readonly [
	"none",
	"glb",
	"video",
	"image",
	"audio"
];
export type NodeSrcKind = (typeof NODE_SRC_KINDS)[number];
/**
 * A node type's spec; schema 5.1 adds `actions`, `events` and `uses` (`SpecLogic`, the Logic view's ports)
 * @since 1.2
 */
export interface NodeTypeSpec extends SpecLogic {
	/** @since 1.2 */
	description: string;
	/** The file its `src` takes (default `none`: the node has no file) @since 1.2 */
	src?: NodeSrcKind;
	/**
	 * Its parameters, set in the node's `params` (never `position`, `rotation` or `scale` – the placement's)
	 * @since 1.2
	 */
	params: Record<string, ComponentParamSpec>;
}
type SoundSignal = "control" | "audio" | "event";
interface InterfaceItem {
	signal: SoundSignal;
	direction?: "in" | "out";
	min?: number;
	max?: number;
	default?: number;
	unit?: string;
	integer?: boolean;
	/** Another inlet supplies the default until this inlet is set or wired. */
	defaultFrom?: string;
	accepts?: "one" | "many";
	/** How a link without a range moves this control (#472). `linear` (the default) adds depth × signal × the range;
	 * `octaves` multiplies the value by 2^(depth × signal × log2(max / min) / 2), so a full-depth bipolar signal spans
	 * the whole range from its geometric middle. Needs `min` > 0. Links with a range stay in the control's units. */
	modulation?: "linear" | "octaves";
}
declare const FACE_CONTROLS: readonly [
	"none",
	"knob",
	"scrub",
	"button",
	"pills",
	"toggle",
	"wave",
	"scope",
	"level",
	"steps"
];
type FaceControl = typeof FACE_CONTROLS[number];
interface FaceItem {
	control: FaceControl;
	port: boolean;
	order: number;
	section?: string;
}
type FacePatch = Record<string, Partial<FaceItem>>;
/** A read-only editor view over the registered audio source. Bindings name the module's control inlets.
 * start is normalized, length/attack/release are seconds, and pitch is in semitones.
 * playhead and reverse name runtime readings: file position (0..1, absent while idle) and direction (0/1). */
export interface SampleWaveformDisplay {
	kind: "sampleWaveform";
	source: "src";
	start?: string;
	length?: string;
	attack?: string;
	release?: string;
	pitch?: string;
	playhead?: string;
	reverse?: string;
}
export interface SoundModuleSpec extends Pick<NodeTypeSpec, "src"> {
	description: string;
	label?: string;
	displays?: Record<string, SampleWaveformDisplay>;
	fields?: Record<string, {
		kind: "audio" | "toggle" | "choice" | "vibrationPattern";
		label: string;
		options?: string[];
	} | {
		kind: "number";
		label: string;
		min: number;
		max: number;
		default: number;
	}>;
	interface: Record<string, InterfaceItem>;
	/**
	 * Optional (schema 7.0, #478): the module renders its audio inlet `in` spatially at the scene node it is placed on – the
	 * host hands its factory `spatial` (the engine's renderer and the node's pose) and a sampler wired straight into `in`
	 * gives it its channel-preserving tap. The Mix and the map treat its address as a spatial source. Needs an audio `in`.
	 */
	spatial?: true;
	/**
	 * The public event inlets a rule or a plugin's `sound.play` / `sound.stop` fire directly (#438): an address names the
	 * module, never a port. Without it the module cannot be played or stopped by address.
	 * @since 4.6
	 */
	transport?: Partial<Record<"play" | "stop", string>>;
}
interface VideoPlacement {
	scene: string;
	target: string;
	nodeId: string;
}
type SoundProviderRef = {
	kind: "factory";
	bundle: "osct";
	item: string;
} | {
	kind: "project";
	id: string;
};
interface SoundModuleData {
	/**
	 * A `bus` module's stable identity (schema 6.18, #435, reserved with #387): written once when the bus is made, kept when
	 * the module's key (its name) changes, never reused. The host addresses the bus by it (`soundBusIdentities`); a bus
	 * without one is addressed by its key, as before.
	 */
	id?: string;
	levels?: MediaLevelData[];
	videoPlacement?: VideoPlacement;
	src?: string;
	module: string;
	providerRef?: SoundProviderRef;
	values?: Record<string, number | string | boolean>;
}
interface SoundPort {
	at: string;
	item: string;
}
interface SoundEvent {
	event: string;
	at?: string;
}
interface SoundLink {
	from: SoundPort | SoundEvent;
	to: SoundPort;
	/** Signed, −1 … 1 (default 1). */
	depth?: number;
	/** Destination units at the low and high ends of the source control. Not on an Assign route. */
	range?: [
		number,
		number
	];
	/** Not on an Assign route. */
	curve?: "linear" | "ease-in" | "ease-out";
	/**
	 * An Assign route (schema 7.0, #444/#445): its immutable ID, unique within the graph (`ASSIGN_ROUTE_PATTERN`). Edits,
	 * selection and deletion address a route by it. An Assign route goes from a control outlet to a control inlet, has no
	 * `range` or `curve`, and one (resolved source outlet, resolved destination inlet) pair has at most one Assign route; an
	 * ordinary link between the same ports stays a separate link. Contribution = depth × source sample at the route's
	 * phase + offset, in the inlet's units (`modulatedValue`).
	 */
	assign?: string;
	/** Assign only: turns added to the source's phase, 0 … 1 (default 0). Non-zero only from a built-in sine, square or saw LFO. */
	phase?: number;
	/** Assign only: normalised signed offset added after depth, −1 … 1 (default 0). */
	offset?: number;
}
interface SoundCompound {
	members: string[];
	interface: Record<string, SoundPort>;
	instrument?: SoundInstrumentBinding;
}
interface SoundInstrumentBinding {
	id: string;
	revision: number;
	sha256?: string;
	name: string;
	output: string;
	controls: Record<string, {
		label: string;
		default: number;
	}>;
	values?: Record<string, number>;
	/** Older placements use their project asset ID as the reference. A factory original's `id` is `factory:<bundle>:<item>` (#459). */
	ref?: LibraryDocumentRef;
	preset?: SoundPresetRef;
	/** Slot 0 is own values. Array entries are slots 1 onward; null keeps a retired slot reserved. */
	presetChoices?: Array<SoundPresetRef | null>;
	/** Further event inlets inside the placement that a public event inlet also fires, by public item (#472).
	 * The ports name the placement's own modules. The engine fires modulation sources first, then re-evaluates the
	 * placement's modulation, then the other targets and last the inlet the public item resolves to. */
	triggerTargets?: Record<string, SoundPort[]>;
}
interface SoundData {
	compounds?: Record<string, SoundCompound>;
	modules: Record<string, SoundModuleData>;
	links: SoundLink[];
	/** Pinned preset projections required by this graph's local authoring and playback paths. */
	presets?: SoundPresetDocument[];
}
interface PreparedSound {
	/** True while a delivered voice can still be stopped. */
	readonly active?: boolean;
	/** A modulation source's control outlets as they will read at the occurrence frame (#472, e.g. an LFO after its reset). */
	readonly projected?: Readonly<Record<string, number>>;
	cancel(effectiveFrame: number): void;
}
type Values = NonNullable<SoundModuleData["values"]>;
interface SoundLive {
	values: Record<string, number>;
	fired: Record<string, number>;
}
interface Runtime {
	/** Explicit provider opt-in to the standard deterministic LFO outlet. */
	oscillatorOutlet?: "out";
	/** The oscillator outlet sampled this many turns ahead (an Assign route's phase, #444); a random wave gives its current value. */
	shifted?(turns: number): number;
	modulationParam?(item: string): AudioParam | undefined;
	input?: AudioNode;
	/** Resolve an additional named audio inlet when a cable is attached. */
	connectInput?(name: string): AudioNode | undefined;
	inputs?: Readonly<Record<string, AudioNode>>;
	output?: AudioNode;
	/**
	 * A sampler can publish its pre-pan tap once its decoded layout is known, before any voice starts.
	 * @since 4.6
	 */
	onSpatialTap?(ready: (tap: SpatialAudioTap) => void): void;
	/**
	 * A spatial module (its spec's `spatial`, #478) takes the channel-preserving tap of a sampler wired straight into its main
	 * audio inlet instead of the sampler's panned output: a mono sample stays one source, a stereo one keeps L and R. Called
	 * once per such sampler, when its sample is decoded; the module renders it with its own `spatial` host.
	 * @since 4.7
	 */
	connectSpatialTap?(tap: SpatialAudioTap): void;
	tick?(dt: number): void;
	/**
	 * A control outlet's value at an audio frame (an envelope's trajectory): wires and readers sample this instead of the
	 * last ticked value.
	 * @since 4.6
	 */
	controlValue?(item: string, frame: number): number | undefined;
	/** Optional display telemetry, read on demand and separate from the module's wireable ports. */
	read?(name: string): number | undefined;
	/**
	 * An event on a named inlet. `live` (since 4.6, #438) says whether this delivery may still sound: a sampler that waits
	 * for its decode checks it again before it starts the voice (the caller's authority, the graph's hold, mute and
	 * disposal). Without a wait it can be ignored.
	 */
	fire?(item: string, live?: () => boolean): void;
	prepareTrigger?(frame: number, payload?: unknown): PreparedSound | undefined;
	/**
	 * Prepare a scheduled edge on a named event inlet other than `trigger` (an envelope's gateOn/gateOff, an LFO's
	 * retrigger) at an absolute context frame. Without it, that inlet takes ordinary delivery.
	 * @since 4.6
	 */
	prepareEvent?(item: string, frame: number, payload?: unknown): PreparedSound | undefined;
	hold?(): void;
	resume?(): void;
	dispose(): void;
}
type ScheduledBeat = ((effectiveFrame?: number) => void) & {
	rebase(frame: number, effectiveFrame?: number): boolean;
};
interface ModuleOptions {
	scheduleEvent?: (event: string, frame: number, payload?: unknown) => ScheduledBeat | undefined;
	src?: string;
	/**
	 * The delivery URL for a levelled sample, chosen by the reader's quality policy (#437). The built-in and the fixture
	 * sampler ask it again for every play (#438): each play keeps the rendition it was admitted with.
	 * @since 4.6
	 */
	sampleSource?: () => string;
	context: AudioContext;
	id: string;
	settings: Values;
	live: SoundLive;
	selectedVideo?: () => HTMLVideoElement | undefined;
	video?: () => HTMLVideoElement | undefined;
	/** Resolve this placement's exact, digest-verified impulse response independently of sample quality. */
	impulse?: (lengthSeconds: number) => Promise<AudioBuffer>;
	sample: (url: string) => Promise<AudioBuffer>;
	/**
	 * For a module whose spec declares `spatial`, placed on a scene node: the engine's spatial renderer and the poses of
	 * that node and the listener (#478). Absent anywhere else (a module of the scene's or the experience's graph, a host
	 * without a scene) – a spatial module then passes its input on as it is.
	 * @since 4.7
	 */
	spatial?: SpatialAudioHost;
}
export type SoundFactory = (options: ModuleOptions) => Runtime;
interface Target extends Omit<TargetData, "entity"> {
	entryId: string;
	sceneId: string;
	entity?: EntityData;
}
interface Entry extends Omit<EntryData, "target"> {
	sceneId: string;
	target?: Target;
}
interface Scene extends SceneData {
	/** Every entry of the scene, with or without target */
	entries: Entry[];
	/** In entry order */
	targets: Target[];
}
type LoadedAsset = {
	assetType: "glb" | "gltf";
	scene: Group;
	animations: AnimationClip[];
} | {
	assetType: "image";
	texture: Texture;
} | {
	assetType: "video";
	element: HTMLVideoElement;
	texture: VideoTexture;
} | {
	assetType: "audio";
	element: HTMLAudioElement;
};
/**
 * The plugin runtime behind `api.events`, `api.vars`, `api.progress` and `api.scene`
 * (docs/plugins.md "Across nodes and pages"): what lets an experience's code reach across nodes and pages.
 *
 * - **Events** have two owners (the concept's rule): *core events* describe the experience and are emitted by the scene
 *   only (`CORE_EVENTS` – a plugin that emits one gets an error); *scene events* are the content's own, any other
 *   name, emitted and listened to by plugins freely. One flat bus: every plugin on the stage listens to every event.
 * - **Variables** live in a scope: `scene` while the scene is the current one, `stage` while the scene exists,
 *   `session` per app start, `experience` persisted with the reader's progress (through the app's `ProgressReader`;
 *   in memory without one). A read without a scope looks outward – scene, stage, session, experience – and the innermost
 *   definition wins. Every write emits the core event `varChanged`.
 * - **Progress** is read-only for plugins and comes from the app (`ArSceneOptions.progress`): unlocked targets,
 *   consulted entries, completion – never the app's store itself.
 * - **The scene** is the engine's own content model of the current scene.
 *
 * Listeners are kept per plugin id so that uninstalling a plugin (the editor's Run) removes them.
 *
 * The vocabulary – the scopes, the core events' names, the name pattern and the value type – is the behaviour
 * grammar's (`shared/types/behaviour.ts`): a behaviour rule and a plugin speak the same words.
 */
/** A variable's value: a JSON scalar; `null` on a write deletes the variable */
export type VarValue = BehaviourValue;
export type VarScope = BehaviourScope;
declare const AR_STATES: readonly [
	"running",
	"paused",
	"stopped"
];
export type ArStateName = (typeof AR_STATES)[number];
/** The core events: the scene emits them, plugins subscribe @since 1.1 */
export interface CoreEvents {
	/** @since 1.1 */
	targetFound: {
		targetId: string;
	};
	/** @since 1.1 */
	targetLost: {
		targetId: string;
	};
	/** The first find of a target (the app's progress tells the scene through `celebrate`) @since 1.1 */
	targetUnlocked: {
		targetId: string;
	};
	/** @since 1.1 */
	targetTapped: {
		targetId: string;
	};
	/** @since 2.0 */
	sceneChanged: {
		sceneId: string;
		previous: string | null;
	};
	/** @since 2.0 */
	arState: {
		state: ArStateName;
	};
	/** @since 1.1 */
	varChanged: {
		name: string;
		scope: VarScope;
		value: VarValue | undefined;
		previous: VarValue | undefined;
	};
}
type EventListener$1<P = unknown> = (payload: P) => void;
/** `api.events` @since 1.1 */
export interface PluginEvents {
	/**
	 * Listen to a core event or a scene event; returns the unsubscribe (a plugin's listeners go when it is uninstalled)
	 * @since 1.1
	 */
	on<E extends keyof CoreEvents>(event: E, listener: EventListener$1<CoreEvents[E]>): () => void;
	/** @since 1.1 */
	on(event: string, listener: EventListener$1): () => void;
	/** Emit a scene event (any name that is not a core event) to every plugin on the stage @since 1.1 */
	emit(event: string, payload?: unknown): void;
}
/** `api.vars` @since 1.1 */
export interface PluginVars {
	/** The value in `scope`, or without one the innermost definition (scene → stage → session → experience) @since 1.1 */
	get(name: string, scope?: VarScope): VarValue | undefined;
	/** Set (or delete with `null`) a variable in a scope – `scene` by default @since 1.1 */
	set(name: string, value: VarValue | null, scope?: VarScope): void;
	/** Listen to every change of a variable (in any scope) @since 1.1 */
	on(name: string, listener: (value: VarValue | undefined, previous: VarValue | undefined, scope: VarScope) => void): () => void;
	/** Every variable of a scope @since 1.1 */
	all(scope: VarScope): Record<string, VarValue>;
}
/** `api.progress` – read-only @since 1.1 */
export interface PluginProgress {
	/** @since 1.1 */
	unlocked(targetId: string): boolean;
	/** @since 1.1 */
	consulted(entryId: string): boolean;
	/**
	 * Unlocked targets of a scene (the whole experience without an id) as 0–1; a scene without targets counts as complete
	 * @since 1.1
	 */
	completion(sceneId?: string): number;
	/** @since 1.1 */
	counts(sceneId?: string): {
		unlocked: number;
		targets: number;
	};
}
/** `api.scene` @since 1.1 */
export interface PluginScene {
	/** The current scene as the engine knows it, null before the first scene @since 1.1 */
	readonly current: Scene | null;
	/** @since 1.1 */
	get(sceneId: string): Scene | undefined;
}
/**
 * The pass registry: every post-processing type the engine can run – the built-in ones (`./bloom`, `./vignette`,
 * `./grade`, registered by `./index`) and a plugin's own, registered through the plugin API's `registerPass` with
 * the plugin as the owner. The content names passes by type (`passes: [{ type, …params }]`, `shared/types/passes.ts`) –
 * a plugin's too, where a declared plugin recorded it; `PostChain` builds them from here, in
 * the content's order, and skips one that cannot be built (logged).
 *
 * A pass is a three.js `Pass` (`render(renderer, writeBuffer, readBuffer)` over the composer's buffers): the read
 * buffer holds the AR layer as the scene rendered it – premultiplied colour over alpha, in linear RGB, nothing of
 * the camera picture, which lies under the canvas (in the editor the stage's desk stands in for it and is part of
 * the buffer: the passes shade it like the camera picture, a grade with `reach: ar` is limited to the AR layer by `setMask`;
 * the look-around world and sky, while drawn, lie in the buffer under the AR layer the same way).
 * A pass that writes alpha 1 everywhere would cover the camera picture with black: a pass keeps the texel's alpha unless it means to shade the camera picture too (a vignette
 * raises the alpha where it darkens – the picture below shows through less).
 */
/** What a pass factory gets @since 1.1 */
export interface PassContext<P = Record<string, unknown>> {
	/**
	 * The pass's parameters with the spec's defaults filled in – a `texture` parameter as a three.js texture (a Library
	 * picture, a procedural texture of a plugin) or null for none
	 * @since 1.1
	 */
	params: P;
	/** The app's three.js (one instance – a plugin never imports three itself) @since 1.1 */
	three: typeof THREE;
	/** three's `ShaderPass` (`new ShaderPass({ uniforms, vertexShader, fragmentShader })`) @since 1.1 */
	ShaderPass: typeof ShaderPass;
	/** The canvas size in CSS px and the renderer's pixel ratio @since 1.1 */
	size: Vector2;
	/** @since 1.1 */
	pixelRatio: number;
	/**
	 * A full-screen shader pass from a fragment shader: `tDiffuse` (the image so far) and `vUv` are defined, the
	 * vertex shader is the standard one; `uniforms` are added to it
	 * @since 1.1
	 */
	shaderPass(fragmentShader: string, uniforms?: Record<string, {
		value: unknown;
	}>): ShaderPass;
}
/**
 * A registered pass: three's `Pass`, optionally with `update` for new parameter values in place (the editor's live edit).
 * `render` gets the seconds since the last frame as its fourth argument (an animated grain counts its time with it). A
 * feedback buffer the factory makes (`api.feedback`) belongs to the pass: it steps while the pass runs and
 * goes with it.
 * @since 1.1
 */
export interface PostPass extends Pass {
	/** @since 1.1 */
	update?(params: Record<string, unknown>): void;
	/**
	 * The AR layer's coverage (its alpha) while the image holds more than the AR layer – the editor's stage, where the
	 * desk stands in for the camera picture, or the look-around world and sky under the scene; `null` while the image
	 * is the AR layer alone. A pass that reaches the AR layer only (the grade with `reach: ar`) limits itself to it with
	 * this.
	 * @since 1.1
	 */
	setMask?(mask: THREE.Texture | null): void;
}
export type PassFactory<P = Record<string, unknown>> = (context: PassContext<P>) => PostPass;
/**
 * A node's material of a plugin (`api.registerMaterial`): the node's
 * `material: { type, params }` names a material a plugin registered; its `build` makes a three.js material (a
 * `ShaderMaterial` with GLSL of its own, a `MeshStandardMaterial` with a procedural texture …) and the engine puts it on
 * every mesh of the node's own object, in place of the material its type made (a model's, an image's or video's plane,
 * a plugin node's). The node's material layers then add on top (`utils/layers.ts` patches the plugin's material in
 * place – a `ShaderMaterial` takes them before `#include <colorspace_fragment>` and reads `vUv`). Texture parameters
 * arrive as three.js textures (`textures.ts`); `time` is a uniform the engine advances every frame, so a shader can use
 * it directly (`uniforms: { time }`).
 */
/** What a material's `build` gets @since 1.4 */
export interface MaterialContext<P = Record<string, unknown>> {
	/** @since 1.4 */
	node: EntityData;
	/**
	 * The material's parameters with the spec's defaults filled in – a `texture` parameter as a three.js `Texture` (or null)
	 * @since 1.4
	 */
	params: P;
	/**
	 * Seconds since the material was built, as a uniform the engine advances every frame (`uniforms: { time }`)
	 * @since 1.4
	 */
	time: {
		value: number;
	};
	/**
	 * The picture of the material it replaces – an image's or video's texture, a model's base colour map – or null: a
	 * material that keeps the node's own picture reads it here
	 * @since 1.4
	 */
	map: Texture | null;
	/** @since 1.4 */
	target: Target;
	/** The app's three.js (one instance – plugins never import three themselves) @since 1.4 */
	three: typeof THREE;
}
/** What `build` returns when it needs more than the material: hooks, as a node type's @since 1.4 */
export interface MaterialInstance {
	/** @since 1.4 */
	material: Material;
	/** Every frame (seconds since the last one) – `time` advances by itself @since 1.4 */
	update?(delta: number): void;
	/** Other parameter values in place (the editor's live edit); false = the material is built anew @since 1.4 */
	tune?(params: Record<string, unknown>): boolean;
	/** Free what the build made beside the material (the engine disposes the material) @since 1.4 */
	dispose?(): void;
}
/** Builds the material: a three.js material, or a `MaterialInstance` with hooks */
export type MaterialBuild<P = Record<string, unknown>> = (context: MaterialContext<P>) => Material | MaterialInstance | null | void;
/**
 * Texture parameters: a spec's parameter of kind `texture` takes a file – a Library
 * image or video, a file of the content – or a procedural texture a plugin registered (`api.registerTexture`, drawn by
 * its code: a canvas or a data texture, animated or not). Wherever a plugin's code gets its parameters (a material's
 * `build`, a node type's `build`, a component's `apply`, a layer's GLSL) the engine resolves such a value into a
 * three.js `Texture` first (`resolveTextures`): the code never loads a file itself.
 *
 * A **file** texture is shared by every use of the same file (counted, disposed with its last use) – change its wrap or
 * repeat once, never dispose it. A picture is a **GPU texture** (#302): with a KTX2 variant in the configuration it is a
 * compressed texture at the reader's *Model detail* level (512 / 1024 / 2048 – `webglTextureSize()`), swapped in place
 * when the setting changes (`refreshTextureFiles`); its `image` then has a size but no pixels a canvas could read. A video plays muted in a loop while it is used (unless the editor holds the scene's
 * media, `media.ts`). A **procedural** texture is drawn per
 * use: the use owns it (its `update` runs every frame, it is disposed with the node).
 */
/**
 * What a procedural texture's `draw` gets: its parameters resolved (the spec's defaults filled in), three.js
 * @since 1.4
 */
export interface TextureContext<P = Record<string, unknown>> {
	/** @since 1.4 */
	params: P;
	/** The app's three.js (one instance – plugins never import three themselves) @since 1.4 */
	three: typeof THREE;
}
/**
 * What `draw` returns: the texture and, for an animated one, an `update` every frame; `dispose` frees what it made beside it
 * @since 1.4
 */
export interface TextureInstance {
	/** @since 1.4 */
	texture: Texture;
	/** @since 1.4 */
	update?(delta: number): void;
	/** @since 1.4 */
	dispose?(): void;
}
/** Draws a procedural texture: a texture (a `CanvasTexture`, a `DataTexture`) or a `TextureInstance` */
export type TextureDraw<P = Record<string, unknown>> = (context: TextureContext<P>) => TextureInstance | Texture | null | void;
interface AppearanceTarget {
	/** The target's id – the anchor's name @since 4.2 */
	id: string;
	/** Its entry's id @since 4.2 */
	entry: string;
	/** The scene it lies on @since 4.2 */
	scene: string;
	/** The printed image, as a URL to load (a content path resolved against the content's base) @since 4.2 */
	imageSrc: string;
	/** Its printed size in mm, when it has a place on a surface @since 4.2 */
	width?: number;
	/** @since 4.2 */
	height?: number;
	/**
	 * Height by width of the print – what 1 unit across the anchor is high; null when nothing says (no place)
	 * @since 4.2
	 */
	aspect: number | null;
}
interface AppearanceContext<P = Record<string, unknown>> {
	/**
	 * The entity on its anchor – its whole node tree. Its position, rotation and scale are its placement; whatever the
	 * look sets on them is put back when the animation ends
	 * @since 1.8
	 */
	object: Object3D;
	/**
	 * The target's anchor: the page – x to the right, y to the top of the page, z out of it, 1 unit = the target's width
	 * @since 1.8
	 */
	anchor: Object3D;
	/** The look's parameters with the spec's defaults filled in @since 1.8 */
	params: P;
	/** What happens: the first find (`reveal`), a later one (`found`), the page is lost (`lost`) @since 1.8 */
	moment: Moment;
	/** The app's three.js (one instance – a plugin never imports three itself) @since 1.8 */
	three: typeof THREE;
	/**
	 * Copies of the entity's materials for this animation, on its meshes until it ends (a model's own materials are
	 * shared with every entity of the same file – never change those): set opacity, colour or a shader of your own on these
	 * @since 1.8
	 */
	materials(): Material[];
	/** The target it plays on: its printed image and its proportions (plugin API 4.2) @since 4.2 */
	target: AppearanceTarget;
	/**
	 * Who named the look (plugin API 4.2): `experience` – the experience's `appearance`, every target's moment; `entity` –
	 * the node's own `reveal` / `found` / `lost` component, a local override for this entity or node
	 * @since 4.2
	 */
	source: "experience" | "entity";
	/** The node it animates, as a path of child indices from the entity's root (`""` = the root itself) @since 4.2 */
	node: string;
	/**
	 * How much of the entity the code on it should see (`userData.shown`, 0…1 – a contact shadow, the lights) from now
	 * on, in place of `visible`: a look that keeps the entity hidden for a while, or grows it, says so here. `null` hands
	 * it back to `visible`. Plugin API 4.2 – a look that writes `userData.shown` itself still works, but this is the way.
	 * @since 4.2
	 */
	shown(value: number | null): void;
	/**
	 * An object of the look's own on the page – a copy of the print, a glow: added to the anchor for this animation, on
	 * the overlay layer (`OVERLAY_LAYER`), so the AR picture shows it but a contact shadow or the editor's picking does
	 * not. Taken off the anchor when the animation ends; its geometry and materials are the look's to dispose. Returns
	 * the object. Plugin API 4.2.
	 * @since 4.2
	 */
	overlay<T extends Object3D>(object: T): T;
}
interface AppearanceRun {
	/** ms @since 1.8 */
	duration: number;
	/**
	 * Show the entity `visible` of the way there: 0 = nothing of it, 1 = as it is. `reveal` and `found` run from 0 to 1,
	 * `lost` from 1 to 0 – a look that only says how the entity looks at `visible` covers all three
	 * @since 1.8
	 */
	update(visible: number): void;
	/** Free what the look created; the engine puts the placement and the materials back itself @since 1.8 */
	dispose?(): void;
}
type AppearanceFactory<P = Record<string, unknown>> = (context: AppearanceContext<P>) => AppearanceRun;
interface CardLookContext<P = Record<string, unknown>> {
	/** The look's parameters with the spec's defaults filled in @since 4.1 */
	params: P;
	/** The app's three.js (one instance – a plugin never imports three itself) @since 4.1 */
	three: typeof THREE;
	/**
	 * The AR camera. The three.js camera stays at the origin and looks down −z; the page's anchor is placed relative to it
	 * (1 unit = the target's width). Read its matrices every frame: the projection follows the screen
	 * @since 4.1
	 */
	camera: PerspectiveCamera;
	/** The AR scene: add the card's objects here and remove them in `dispose` @since 4.1 */
	scene: Object3D;
	/**
	 * The page the card leaves: the target's anchor – x to the right, y to the top of the page, z out of it, its scale the
	 * target's width. It follows the page while the page is found (`found()`), else it keeps its last pose
	 * @since 4.1
	 */
	anchor: Object3D;
	/** Whether the page is still found right now @since 4.1 */
	found(): boolean;
	/** The printed picture (the target's image) – the engine owns the textures: never dispose them @since 4.1 */
	front: Texture;
	/** The card's back: the book's cover, else a default pattern @since 4.1 */
	back: Texture;
	/**
	 * The entry's own picture in full resolution, to show once the card has landed – null when it is the printed one
	 * @since 4.1
	 */
	reveal: Texture | null;
	/** The picture's height / width @since 4.1 */
	aspect: number;
	/**
	 * How far in front of the camera a card `width` wide (and `width · aspect` high) fills `fill` of the screen in both
	 * directions – where the built-in flight lands (`fill` default 0.62)
	 * @since 4.1
	 */
	landing(width: number, fill?: number): number;
	/** Let the phone vibrate (where it can; nothing elsewhere) @since 4.1 */
	vibrate(pattern: number | number[]): void;
}
interface CardLookRun {
	/** ms of the whole flight – the entry opens when it is over, over the card, which stays a moment longer @since 4.1 */
	duration: number;
	/** One frame: `t` from 0 to 1 over `duration`, `delta` the seconds since the last frame @since 4.1 */
	update(t: number, delta: number): void;
	/** Remove and free what the look created (the engine frees the textures) @since 4.1 */
	dispose?(): void;
}
type CardLookFactory<P = Record<string, unknown>> = (context: CardLookContext<P>) => CardLookRun;
declare const FEEDBACK_TYPES: readonly [
	"half",
	"float",
	"byte"
];
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];
/** What a channel reads: the buffer's own previous frame, another buffer's current one, a texture, or nothing */
export type FeedbackChannel = "self" | Feedback | Texture | null;
/** @since 1.6 */
export interface FeedbackOptions {
	/** Pixels across and down (1…2048) @since 1.6 */
	width: number;
	/** @since 1.6 */
	height: number;
	/**
	 * GLSL ES 3.0 with `void main()` writing `gl_FragColor`; the prelude declares the `i…` uniforms and `vUv`
	 * @since 1.6
	 */
	fragment: string;
	/**
	 * The plugin's own uniforms (`{ name: { value } }`), declared in its fragment – kept by reference, change `.value`
	 * @since 1.6
	 */
	uniforms?: Record<string, {
		value: unknown;
	}>;
	/** `iChannel0…3` in order; default `["self"]` (Buffer A reading itself) @since 1.6 */
	channels?: FeedbackChannel[];
	/**
	 * The target's precision: `half` (default), `float` or `byte`; falls back where the device cannot render into it
	 * @since 1.6
	 */
	type?: FeedbackType;
	/** Sampling of the buffer's texture: `linear` (default) or `nearest` @since 1.6 */
	filter?: "linear" | "nearest";
	/** Outside 0…1: `clamp` (default) or `repeat` @since 1.6 */
	wrap?: "clamp" | "repeat";
}
/** The handle `api.feedback` returns @since 1.6 */
export interface Feedback {
	/** The buffer's current frame – the last step's output; with ping-pong another texture after every step @since 1.6 */
	readonly texture: Texture;
	/**
	 * `{ value: texture }`, kept current by every step: put it into a ShaderMaterial's uniforms and it follows
	 * @since 1.6
	 */
	readonly uniform: {
		value: Texture;
	};
	/** Every uniform of the pass (the engine's `i…` and the plugin's own) @since 1.6 */
	readonly uniforms: Record<string, {
		value: unknown;
	}>;
	/** @since 1.6 */
	readonly width: number;
	/** @since 1.6 */
	readonly height: number;
	/** The precision it got (after a fallback) @since 1.6 */
	readonly type: FeedbackType;
	/** Steps done (`iFrame` of the next step) @since 1.6 */
	readonly frame: number;
	/** Stop stepping by hand (it also pauses by itself while its node is hidden) @since 1.6 */
	paused: boolean;
	/**
	 * Start again: `iFrame` and `iTime` back to 0 (the pass's own start, e.g. `if (iFrame < 10)`, runs again)
	 * @since 1.6
	 */
	reset(): void;
	/** Free its render targets and its material; it never steps again @since 1.6 */
	dispose(): void;
}
/**
 * The plugin API (version `PLUGIN_API_VERSION`, docs/plugins.md): an experience's own code
 * extends the engine without touching it. A plugin module exports `register(api)` and calls the registries –
 *
 *   api.registerComponent("spin", SPEC, ({ object, params }) => ({ update: delta => { object.rotation.y += … } }))
 *   api.registerLayer("tint", SPEC, { glsl: "return mix(rgba, vec4(color, rgba.a), opacity);" })
 *   api.registerPass("halo", PASS_SPEC, ({ shaderPass }) => shaderPass(FRAGMENT))
 *   api.registerNodeType("sparkle", NODE_SPEC, ({ params, three }) => ({ object: new three.Points(…) }))
 *   api.registerMaterial("water", MATERIAL_SPEC, ({ params, time, three }) => new three.ShaderMaterial({ uniforms: { time }, … }))
 *   api.registerTexture("caustics", TEXTURE_SPEC, ({ params, three }) => ({ texture: new three.CanvasTexture(canvas), update }))
 *   api.registerAppearance("softFade", LOOK_SPEC, ({ params, materials }) => ({ duration: params.duration, update: visible => … }))
 *   api.registerCardLook("drop", CARD_SPEC, ({ scene, camera, front }) => ({ duration: 900, update: t => … }))
 *
 * – with the specs of `shared/types/components.ts` (a pass: `shared/types/passes.ts`, a node type:
 * `shared/types/node-types.ts`), so the editor's Entity panel, the content build and the guard read a plugin's
 * component like the built-in `animation`. A **component** runs code on a node (`applyComponents`, called by the
 * entity registry when a node is built); a **material layer** is a piece of GLSL the engine composes into the node's
 * material (`utils/layers.ts`); a **pass** is a post-processing effect over the rendered AR image
 * (`post/registry.ts`); a **node type** builds a node's own three.js object (`buildPluginNode`, called by the entity
 * registry for a type without a built-in builder – the node is placed, holds children, components and layers like
 * any); a **material** (`materials.ts`) replaces the material of a node's meshes (`material: { type, params }`);
 * a **procedural texture** (`textures.ts`) is drawn by code and taken by any spec's `texture` parameter. Components
 * and layers are used in the content as `components: [{ type, … }]`, a node type as `type`. A **look** (`appearances.ts`)
 * is how an entity appears and disappears: the experience names it for a moment (`appearance: { reveal, found, lost }`). A
 * **card look** (`card-looks.ts`, API 4.1) is how the marginalia card is picked up: the experience names it in `appearance.card`.
 * Across nodes and pages a plugin uses the runtime (`plugin-runtime.ts`): `api.events` (core events of the
 * scene, scene events of the content), `api.vars` (variables in the scopes scene / stage / session / experience),
 * `api.progress` (what the reader unlocked – from the app) and `api.scene` (the current scene). A file of the experience's
 * Library – a shader (`.glsl`, `.frag`, `.vert`, `.wgsl`) – comes in as text through `api.loadText(url)` (#186), a
 * model the author picked in a `model` parameter through `api.loadModel(url)` (#263).
 * A **feedback buffer** (`feedback.ts`) is a fragment shader the engine runs once per frame into a render target
 * of its own (`api.feedback`), its own previous frame as `iChannel0` – a fluid on the GPU without the renderer in the
 * plugin's hands; `api.shadertoy(source)` turns a Shadertoy pass (`mainImage`) into its fragment.
 *
 * Registrations are kept per plugin id: installing a plugin again (the editor's Run) replaces what it registered
 * before; an exception in `register` leaves the previous registration in place. The reader loads the plugins the
 * configuration declares (`loadPlugins`), compiled by the content build; the editor also installs modules it
 * transpiled itself (`installPlugin`) – unchecked code. Both run in the editor's own page (#340, 5.0 – the stage frame
 * of #234 is gone): plugin code there acts with the signed-in editor's session, so the editor asks before it runs code
 * someone else saved last. Leaving the workspace clears the registry (`resetPlugins`).
 */
/** A spec's parameters as its handler gets them: typed from the spec (`ParamsOf`), a texture parameter as a three.js texture or null */
export type PluginParams<S> = ParamsOf<S, THREE.Texture | null>;
/**
 * What a component's `apply` gets: the node, its parameters resolved, the node's objects, the target, three.js, and `emit`.
 * `P`, `E`: the parameters and the event names its spec declares (inferred by `registerComponent`)
 * @since 1.0
 */
export interface ComponentContext<P = Record<string, unknown>, E extends string = string> {
	/** @since 1.0 */
	node: EntityData;
	/** The component's parameters with the spec's defaults filled in @since 1.0 */
	params: P;
	/**
	 * The node's own object (a model's scene, a video's plane) – the placement group for a node without one
	 * @since 1.0
	 */
	object: Object3D;
	/** The placement group around the node (its position / rotation / scale relative to the parent) @since 1.0 */
	placed: Object3D;
	/** The placement groups of the node's children, in content order (empty for a leaf) @since 1.1 */
	children: Object3D[];
	/** @since 1.0 */
	target: Target;
	/** The app's three.js (one instance – plugins never import three themselves) @since 1.0 */
	three: typeof THREE;
	/**
	 * Emit one of the events its spec declares (`events`) on the bus, with the target's id (and the payload's fields) – a
	 * rule listens to it by name. An event the spec does not declare is not sent (a warning)
	 * @since 3.1
	 */
	emit(event: E, payload?: Record<string, unknown>): void;
}
/** The hooks a component returns; every one is optional. `P`, `A`: its spec's parameters and actions @since 1.0 */
export interface ComponentInstance<P = Record<string, unknown>, A extends string = string> {
	/** Every rendered frame while the scene runs (seconds since the last frame) @since 1.0 */
	update?(delta: number): void;
	/** @since 1.0 */
	onFound?(): void;
	/** @since 1.0 */
	onLost?(): void;
	/** The target's first find (the app's progress decides; the scene is told through `celebrate`) @since 1.1 */
	onUnlocked?(): void;
	/** A tap on the entity @since 1.0 */
	onTap?(): void;
	/** The scene paused (consultation, overlays) @since 1.0 */
	onPause?(): void;
	/** Free what the component created @since 1.0 */
	dispose?(): void;
	/** Apply other parameter values in place (the editor's live edit); false = the node is built anew @since 1.0 */
	tune?(params: P): boolean;
	/**
	 * A rule's verb on the node, one of the spec's `actions` (`play: door` reaches a component of the node `door` that
	 * declares `play`) – beside what the engine does itself (a model's clip, the node's visibility)
	 * @since 3.1
	 */
	onAction?(action: A): void;
}
export type ComponentApply<P = Record<string, unknown>, A extends string = string, E extends string = string> = (context: ComponentContext<P, E>) => ComponentInstance<P, A> | null | void;
/**
 * A material layer: the body of a GLSL function `vec4 (vec4 rgba, vec2 uv, float time, <the parameters>)`, run on
 * every pixel of the node's material after its own shading, in linear RGB. The spec's parameters arrive as
 * arguments in their order: number → float, boolean → float (0 / 1), color → vec3, choice → int (the index in its
 * options); string parameters are not passed. `time` is the seconds since the node was built.
 * @since 1.0
 */
export interface LayerDefinition {
	/** @since 1.0 */
	glsl: string;
}
/**
 * What a node type's `build` gets: the node, its parameters resolved, its file loaded, the target, three.js, `emit`
 * @since 1.2
 */
export interface NodeTypeContext<P = Record<string, unknown>, E extends string = string> {
	/** @since 1.2 */
	node: EntityData;
	/** The node type's parameters (from the node's `params`) with the spec's defaults filled in @since 1.2 */
	params: P;
	/**
	 * The node's file, loaded – a model's `scene` and `animations`, a video's `element` and `texture`, an image's
	 * `texture` – or undefined (a type without `src`, or the file did not load). It is shared with every node that uses
	 * the same file: clone what you change (`asset.scene.clone()`), never dispose it.
	 * @since 1.2
	 */
	asset?: LoadedAsset;
	/** @since 1.2 */
	target: Target;
	/** The app's three.js (one instance – plugins never import three themselves) @since 1.2 */
	three: typeof THREE;
	/** Emit one of the events its spec declares, as a component's `emit` @since 3.1 */
	emit(event: E, payload?: Record<string, unknown>): void;
}
/**
 * What a node type's `build` returns: the node's own three.js object – the engine puts it into the node's placement
 * group, next to its children – and the hooks it needs (every one optional, as a component's). When the node carries a
 * material it replaces the material of every mesh of the object, except a mesh with `userData.keepMaterial =
 * true`.
 * @since 1.2
 */
export interface NodeTypeInstance<P = Record<string, unknown>, A extends string = string> {
	/** @since 1.2 */
	object: Object3D;
	/** @since 1.2 */
	update?(delta: number): void;
	/** @since 1.2 */
	onFound?(): void;
	/** @since 1.2 */
	onLost?(): void;
	/** @since 1.2 */
	onUnlocked?(): void;
	/** @since 1.2 */
	onTap?(): void;
	/** @since 1.2 */
	onPause?(): void;
	/** Free what the build created (geometries, materials, textures of its own – not the shared asset) @since 1.2 */
	dispose?(): void;
	/** Apply other parameter values in place (the editor's live edit); false = the node is built anew @since 1.2 */
	tune?(params: P): boolean;
	/** A rule's verb on the node, one of the spec's `actions` (as a component's) @since 3.1 */
	onAction?(action: A): void;
}
export type NodeTypeBuild<P = Record<string, unknown>, A extends string = string, E extends string = string> = (context: NodeTypeContext<P, E>) => NodeTypeInstance<P, A> | null | void;
/** @since 1.0 */
export interface PluginApi {
	/** `PLUGIN_API_VERSION` @since 1.0 */
	readonly version: string;
	/** @since 1.0 */
	readonly three: typeof THREE;
	/**
	 * The parameter builders (API 3.1, `p.number({ min, max, slider? })`, `p.choice(["a", "b"])` …): they write the plain
	 * parameter objects, and the register functions infer the handler's `params` from them
	 * @since 3.1
	 */
	readonly p: ParamBuilders;
	/**
	 * A component: its spec (parameters, and optionally `actions`, `events`, `uses`) and `apply`, which gets the parameters
	 * typed from the spec (`params.speed: number`), `emit` for the declared events and returns hooks (`onAction` for the
	 * declared actions)
	 * @since 1.0
	 */
	registerComponent<const S extends ComponentSpec>(type: string, spec: S, apply: ComponentApply<PluginParams<S>, ActionsOf<S>, EventsOf<S>>): void;
	/** @since 1.0 */
	registerLayer<const S extends ComponentSpec>(type: string, spec: S, layer: LayerDefinition): void;
	/**
	 * A node type of the plugin's own: `build` makes its three.js object with `api.three` (Points, a Sprite,
	 * a Line, a mesh with its own material); the engine places it like every node – placement, children, components and
	 * layers come with it. The spec declares its parameters (rows in the Entity panel, values in the node's `params`)
	 * and the file its `src` takes (`glb`, `video`, `image` or `none`).
	 * @since 1.2
	 */
	registerNodeType<const S extends NodeTypeSpec>(type: string, spec: S, build: NodeTypeBuild<PluginParams<S>, ActionsOf<S>, EventsOf<S>>): void;
	/**
	 * A post-processing pass of the plugin's own: its spec as the built-in passes have it, the factory builds the
	 * three.js pass (`PassContext`: the resolved parameters, `shaderPass`, the canvas size). The content names it in
	 * `passes: [{ type, … }]`; the plugin's pass leaves the registry when the plugin is uninstalled.
	 * @since 1.1
	 */
	registerPass<const S extends PassSpec>(type: string, spec: S, factory: PassFactory<PluginParams<S>>): void;
	/**
	 * A whole material: `build` makes a three.js material – a `ShaderMaterial` with GLSL of its own, a
	 * `MeshStandardMaterial` with a procedural texture – and may return `{ material, update, tune, dispose }`. A node names
	 * it as `material: { type, params }`; it replaces the material of the node's meshes (a model's, a plane's, a plugin
	 * node's), the node's layers still add on top. `time` in the context is a uniform the engine advances.
	 * @since 1.4
	 */
	registerMaterial<const S extends MaterialSpec>(type: string, spec: S, build: MaterialBuild<PluginParams<S>>): void;
	/**
	 * A procedural texture: `draw` makes a three.js texture (a `CanvasTexture`, a `DataTexture`) and may
	 * return `{ texture, update, dispose }` to animate it. Any spec's `texture` parameter takes it by its type – a
	 * material's, a layer's, a component's, a node type's.
	 * @since 1.4
	 */
	registerTexture<const S extends TextureSpec>(type: string, spec: S, draw: TextureDraw<ParamsOf<S>>): void;
	/**
	 * Register an audio or control module. The factory gets one card's settings, live ports and audio context.
	 * @since 4.5
	 */
	registerSoundModule(type: string, spec: SoundModuleSpec, factory: SoundFactory): void;
	/**
	 * A look of the plugin's own: how an entity appears and disappears. The factory runs once per animation with the
	 * entity, its anchor, the resolved parameters and the moment (`AppearanceContext`) and returns
	 * `{ duration, update(visible), dispose? }` – `visible` runs from 0 to 1 on `reveal` and `found`, from 1 to 0 on
	 * `lost`. The experience names it by its type in `appearance: { reveal, found, lost }`, in a built-in look's place.
	 * @since 1.8
	 */
	registerAppearance<const S extends AppearanceSpec>(type: string, spec: S, factory: AppearanceFactory<ParamsOf<S>>): void;
	/**
	 * A card look of the plugin's own (API 4.1, #361): how the marginalia card is picked up – a glossary target found in
	 * scan mode flies its card, and the entry opens once it has landed. The factory runs once per flight with the AR scene,
	 * its camera, the page's anchor, the card's pictures and the resolved parameters (`CardLookContext`) and returns
	 * `{ duration, update(t, delta), dispose? }` – `t` runs from 0 to 1 over `duration`. The experience names it in
	 * `appearance.card`, in the built-in `cardFlight`'s place.
	 * @since 4.1
	 */
	registerCardLook<const S extends AppearanceSpec>(type: string, spec: S, factory: CardLookFactory<ParamsOf<S>>): void;
	/** Core events of the scene (read-only) and scene events of the content @since 1.1 */
	readonly events: PluginEvents;
	/** Variables in the scopes scene, stage, session and experience @since 1.1 */
	readonly vars: PluginVars;
	/** The reader's progress: unlocked, consulted, completion (read-only) @since 1.1 */
	readonly progress: PluginProgress;
	/** The current scene @since 2.0 */
	readonly scene: PluginScene;
	/**
	 * A text file: a shader of the experience's Library by its URL (the Library shows it; a replace gives a new URL and
	 * rewrites it in the sources that name it), or a content path (`/assets/content/…`). One request per URL however often
	 * it is asked for; rejects on an HTTP error. A layer's GLSL is a string at register time – load files where a build
	 * runs: a material's `build`, a pass's factory, a node type's `build` (set the shader when it arrives, `needsUpdate`).
	 * @since 1.5
	 */
	loadText(url: string): Promise<string>;
	/**
	 * A model file (`.glb`, `.gltf`): a model of the experience's Library by its URL, or a content path (`/assets/content/…`) –
	 * the value of a `model` parameter, which the author picks in the editor. One request per URL however often it is
	 * asked for; rejects on an HTTP error or a file that is no model. The model is shared by everyone who loads the same
	 * file: clone what you change (`model.scene.clone()`, a geometry's `clone()`), never dispose it. It loads after the
	 * build that asked for it returned – apply it when it arrives, and not at all once the node is disposed.
	 * @since 1.7
	 */
	loadModel(url: string): Promise<PluginModel>;
	/**
	 * A GPU feedback buffer: `fragment` runs once per frame into a render target the engine keeps (two, swapped
	 * every frame, while it reads its own previous frame – the channel `"self"`, the default `iChannel0`), before the scene
	 * renders, with `iTime`, `iTimeDelta`, `iFrame`, `iResolution` and `iChannel0…3` set. Show `texture` – or put `uniform`
	 * into a ShaderMaterial's uniforms, it follows every swap. Made in a node's build (a node type's, a component's, a
	 * material's) it belongs to the node: it pauses while the node is hidden or its page is not in view, and goes with it.
	 * Half-float targets by default, float on request – 8 bits where the device renders into neither (a warning).
	 * @since 1.6
	 */
	feedback(options: FeedbackOptions): Feedback;
	/**
	 * A Shadertoy pass as `feedback`'s fragment: its `mainImage(out vec4, in vec2)` source unchanged, called with
	 * Shadertoy's `fragCoord`; `iTime`, `iFrame`, `iResolution`, `iChannel0…3` are the buffer's. Throws without `mainImage`.
	 * @since 1.6
	 */
	shadertoy(source: string): string;
	/** To the console, prefixed with the plugin's id @since 1.0 */
	log(...args: unknown[]): void;
}
interface PluginModel {
	/** @since 1.7 */
	scene: THREE.Group;
	/** @since 1.7 */
	animations: THREE.AnimationClip[];
}
/** What a compiled plugin module exports @since 1.0 */
export interface PluginModule {
	/** @since 1.0 */
	register?: (api: PluginApi) => void;
	/** @since 1.0 */
	default?: (api: PluginApi) => void;
}
export type * from "three";

export {
	AnimationClip,
	EventListener$1 as EventListener,
	Group,
	Material,
	Object3D,
	PerspectiveCamera,
	Texture,
	Vector2,
	VideoTexture,
};

export {};
