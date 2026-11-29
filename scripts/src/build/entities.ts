import type { AssetData, EntityData, EntityRefData, SpatialAudioSourceData } from '../../../shared/types/game-config';
import { isKnownNodeType, nodeAssetTypes, nodeParamProblems, nodeTypes, nodeTypeSpec } from '../../../shared/types/node-types';
import { type FilterData, filterProblems } from '../../../shared/types/filters';
import { componentProblems, componentSpec, paramProblems, textureSource, type ComponentData, type ComponentParamSpec } from '../../../shared/types/components';
import { materialProblems, materialSpec, textureSpec, type MaterialData } from '../../../shared/types/materials';
import { lightProblems, type LightData } from '../../../shared/types/lights';
import { textureSetProblems, type TextureSetData, type TextureSize } from '../../../shared/types/textures';
import { mediaLevelProblems, type MediaLevelData } from '../../../shared/types/media-levels';
import { placementProblems } from '../../../shared/types/placement';
import { isObject, MAX_NODE_DEPTH } from '../../../shared/guards/game-config';
import { soundModuleProblems, type SoundComponentData } from '../../../shared/types/sound';
import { readGltfJson } from './zero-plane';
import fs from 'fs';
import path from 'path';
import { CONTENT_DIR } from '../config';
import { buildErrors, buildWarnings } from '../lib/errors';
import { assetType, contentFile, readSection, validate } from '../lib/content';

/** A node of the content's YAML: `type`, a `src` (or `assets`) for model / video / image, `text` / `color`, `light`, `children` */
type RawNode = Record<string, unknown>;

const isMapping: (value: unknown) => value is RawNode = isObject;

/**
 * A model's `textures` as authored: one map as a mapping of size to file (`512: face_512.jpg`), or a list of
 * `{ material, sizes: { 512: … } }` for a model with a map per material. The files are checked like every file of
 * the node; sizes come out smallest first. The values are checked by `textureSetProblems` on the built asset.
 */
function textureSets(raw: unknown, label: string, file: (src: string) => string): TextureSetData[] | undefined {
  if (raw === undefined) return undefined;
  const sizes = (map: unknown, where: string): TextureSetData['sizes'] => {
    if (!isMapping(map)) {
      buildErrors.push(`${where}: expected sizes and their files (512: map_512.jpg)`);
      return [];
    }
    return Object.entries(map)
      .map(([size, src]) => ({ size: Number(size) as TextureSize, src: typeof src === 'string' ? file(src) : '' }))
      .sort((a, b) => a.size - b.size);
  };
  if (isMapping(raw)) return [{ sizes: sizes(raw, `${label}: textures`) }];
  if (!Array.isArray(raw)) {
    buildErrors.push(`${label}: textures must be sizes and their files, or a list of { material, sizes }`);
    return undefined;
  }
  return raw.map((set: unknown, i): TextureSetData => {
    const where = `${label}: textures[${i}]`;
    if (!isMapping(set)) {
      buildErrors.push(`${where}: expected { material, sizes }`);
      return { sizes: [] };
    }
    return { ...(typeof set.material === 'string' ? { material: set.material } : {}), sizes: sizes(set.sizes, where) };
  });
}

/**
 * A medium's `levels` as authored (content schema 4.3, #331): a mapping of level to file – an image's longest side
 * (`1024: sky_1024.webp`), a video's height (`720: film_720.mp4`), a sound's kbps (`128: voice_128.mp3`). The files are
 * checked like every file of the node; levels come out smallest first, their values checked by `mediaLevelProblems`.
 */
export function mediaLevels(raw: unknown, label: string, file: (src: string) => string): MediaLevelData[] | undefined {
  if (raw === undefined) return undefined;
  if (!isMapping(raw)) {
    buildErrors.push(`${label}: levels must be levels and their files (720: film_720.mp4)`);
    return undefined;
  }
  return Object.entries(raw)
    .map(([level, src]) => ({ level: Number(level), src: typeof src === 'string' ? file(src) : '' }))
    .sort((a, b) => a.level - b.level);
}

export function buildEntities(): Record<string, EntityData> {
  const entities: Record<string, EntityData> = {};
  for (const { id, data } of readSection('entities', 'entity.yaml')) {
    const label = `entities/${id}`;
    const e = validate(data, 'entity', label);
    if (!e) continue;
    const node = buildNode(e, label, id, file => contentFile('entities', id, file, label), 0, 'entities');
    if (node) entities[id] = node;
  }
  return entities;
}

/**
 * One node of an entity's tree (content schema 2.0), its children recursively. `assets: [{ id?, src }]` (the root
 * of a shared entity) or `src` (inline nodes) name the node's files; `group`, `text` and `light` have none. A plugin's
 * node type (schema 2.13) takes the file its spec names and has its parameters checked in `params`; a node's `material`
 * (schema 2.17) names a plugin's material. A `texture` parameter (of a node type, a component, a material) that names a
 * file next to the node becomes its content path; one that names a procedural texture must be a plugin's. Asset ids:
 * `<idBase>-<n>` for a shared root, `<targetId>-media` for an inline root, `<parent id>-<index>` below.
 */
/** A Spatial Source keeps its Width only: the output mode is the experience's one setting (#446), not a source's. */
function spatialSource(raw: unknown): SpatialAudioSourceData {
  const width = (raw as { widthMetres?: unknown } | null)?.widthMetres;
  return typeof width === 'number' ? { widthMetres: width } : {};
}

export function buildNode(
  node: unknown,
  label: string,
  idBase: string,
  file: (src: string) => string,
  depth: number,
  kind: 'entities' | 'entries',
  entryId?: string,
): EntityData | null {
  const raw: RawNode = isMapping(node) ? node : {};
  // A built-in type, or one a plugin registered (recorded by build/plugins.ts before the nodes are built)
  const type = typeof raw.type === 'string' && isKnownNodeType(raw.type) ? raw.type : undefined;
  if (!type) {
    buildErrors.push(`${label}: node type "${raw.type}" must be one of ${nodeTypes().join(', ')}`);
    return null;
  }
  const pluginSpec = nodeTypeSpec(type);
  if (raw.params !== undefined && !isMapping(raw.params)) {
    buildErrors.push(`${label}: params must be a mapping`);
  }
  buildErrors.push(...placementProblems(raw.params, `${label}: params`));
  if (pluginSpec) buildErrors.push(...nodeParamProblems(pluginSpec, raw.params, `${label}: params`, type));
  // The node's files
  let assets: AssetData[] = [];
  if (Array.isArray(raw.assets) && raw.assets.length) {
    assets = raw.assets.map((asset: unknown, i): AssetData | null => {
      if (!isMapping(asset) || typeof asset.src !== 'string') {
        buildErrors.push(`${label}: assets[${i}] needs a src`);
        return null;
      }
      const textures = textureSets(asset.textures, `${label}: assets[${i}]`, file);
      const levels = mediaLevels(asset.levels, `${label}: assets[${i}]`, file);
      return { id: `${idBase}-${asset.id ?? i}`, assetType: assetType(asset.src, label), src: file(asset.src), ...(textures ? { textures } : {}), ...(levels ? { levels } : {}) };
    }).filter((asset): asset is AssetData => asset !== null);
  } else if (typeof raw.src === 'string') {
    // Entry videos may be missing from a checkout (they reach the CDN by the content sync): a build without
    // them (CI, deploys) gives the target no AR video instead of failing
    if (kind === 'entries' && type === 'video' && entryId && !fs.existsSync(path.join(CONTENT_DIR, 'entries', entryId, raw.src))) {
      buildWarnings.push(`${label}: video "${raw.src}" is not on this machine (videos are not in git) – built without its AR video`);
      return null;
    }
    const textures = textureSets(raw.textures, label, file);
    const levels = mediaLevels(raw.levels, label, file);
    assets = [{ id: depth === 0 && kind === 'entries' ? `${idBase}-media` : idBase, assetType: assetType(raw.src, label), src: file(raw.src), ...(textures ? { textures } : {}), ...(levels ? { levels } : {}) }];
  } else if (raw.textures !== undefined) {
    buildErrors.push(`${label}: textures belong to a model file – the node has no src`);
  } else if (raw.levels !== undefined) {
    buildErrors.push(`${label}: levels belong to an image, video or audio file – the node has no src`);
  }
  assets.forEach(asset => {
    if (asset.textures) textureSetProblems(asset.textures, asset.assetType).forEach(problem => buildErrors.push(`${label}: textures${problem.startsWith('[') ? '' : ': '}${problem}`));
    if (asset.levels) mediaLevelProblems(asset.levels, asset.assetType).forEach(problem => buildErrors.push(`${label}: levels${problem.startsWith('[') ? '' : ': '}${problem}`));
  });
  // The files a type takes: none (group, text, light, a plugin's type without src), else at least one of its kind
  const takes = nodeAssetTypes(type) ?? [];
  if (!assets.length && takes.length) {
    buildErrors.push(`${label}: node type "${type}" needs a src`);
    return null;
  }
  if (pluginSpec) {
    if (!takes.length && assets.length) buildErrors.push(`${label}: node type "${type}" takes no file (its plugin's spec has no src)`);
    else assets.filter(asset => !takes.includes(asset.assetType)).forEach(asset => buildErrors.push(`${label}: node type "${type}" takes ${takes.join(' / ')} files, not "${asset.assetType}"`));
  }
  if (type === 'text' && typeof raw.text !== 'string') buildErrors.push(`${label}: a text node needs a text`);
  if (raw.name !== undefined && typeof raw.name !== 'string') buildErrors.push(`${label}: name must be a string`);
  if (raw.color !== undefined && !(typeof raw.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color))) {
    buildErrors.push(`${label}: color must be #rrggbb`);
  }
  let light: LightData | undefined;
  if (raw.light !== undefined) {
    if (type !== 'light') buildErrors.push(`${label}: only a light node has a light (type is "${type}")`);
    const problems = lightProblems(raw.light, 'light');
    problems.forEach(problem => buildErrors.push(`${label}: ${problem}`));
    if (!problems.length) light = raw.light as LightData;
  }
  const filters = buildFilters(raw.filters, type, label);
  let components: ComponentData[] | undefined;
  if (raw.components !== undefined) {
    const problems = componentProblems(raw.components, 'components', type);
    problems.forEach(problem => buildErrors.push(`${label}: ${problem}`));
    if (!problems.length) {
      components = (raw.components as ComponentData[]).map((component, i) => {
        if (component.type === 'sound') {
          const sound = component as unknown as SoundComponentData;
          const at = `${label}: components[${i}]`;
          if (sound.body?.pores.some(pore => pore.meshes?.length)) {
            const models = assets.filter(asset => (asset.assetType === 'glb' || asset.assetType === 'gltf') && asset.src.startsWith('/assets/content/'))
              .flatMap(asset => {
                const model = path.join(CONTENT_DIR, asset.src.slice('/assets/content/'.length));
                if (!fs.existsSync(model)) return [];
                const gltf = readGltfJson(fs.readFileSync(model));
                return gltf ? [gltf] : [];
              });
            if (models.length) {
              const meshes = new Set(models.flatMap(model => [
                ...(model.nodes ?? []).flatMap(node => node.mesh !== undefined && node.name ? [node.name] : []),
                ...(model.meshes ?? []).flatMap(mesh => mesh.name ? [mesh.name] : []),
              ]));
              buildErrors.push(...soundModuleProblems(sound, at, meshes));
            }
          }
          const local = (src: string) => /^(?:https?:\/\/|\/assets\/content\/)/.test(src) ? src : file(src);
          const sample = sound.values?.sample;
          return { ...component,
            ...(sound.src ? { src: local(sound.src) } : {}),
            ...(typeof sample === 'string' ? { values: { ...sound.values, sample: local(sample) } } : {}),
            ...(sound.levels ? { levels: sound.levels.map(({ level, src }) => ({ level, src: local(src) })) } : {}),
          };
        }
        const spec = componentSpec(component.type);
        return spec ? { ...component, ...resolveFileParams(spec.params, component, `${label}: components[${i}]`, file) } as ComponentData : component;
      });
    }
  }
  let material: MaterialData | undefined;
  if (raw.material !== undefined) {
    const problems = materialProblems(raw.material, 'material', type);
    problems.forEach(problem => buildErrors.push(`${label}: ${problem}`));
    if (!problems.length) {
      const data = raw.material as MaterialData;
      const spec = materialSpec(data.type)!;
      material = { type: data.type, ...(data.params ? { params: resolveFileParams(spec.params, data.params, `${label}: material`, file) } : {}) };
    }
  }
  const params = isMapping(raw.params) && pluginSpec ? resolveFileParams(pluginSpec.params, raw.params, `${label}: params`, file) : raw.params;
  let children: EntityData[] | undefined;
  if (raw.children !== undefined) {
    if (!Array.isArray(raw.children)) buildErrors.push(`${label}: children must be a list`);
    else if (depth >= MAX_NODE_DEPTH) buildErrors.push(`${label}: nodes nest deeper than ${MAX_NODE_DEPTH} levels`);
    else {
      children = raw.children
        .map((child: unknown, i) => buildNode(child, `${label} children[${i}]`, `${idBase}-${i}`, file, depth + 1, kind, entryId))
        .filter((child): child is EntityData => child !== null);
    }
  }
  return {
    ...(typeof raw.id === 'string' ? { id: raw.id } : {}),
    ...(typeof raw.name === 'string' && raw.name.trim() ? { name: raw.name.trim() } : {}),
    type,
    assets,
    ...(isMapping(params) ? { params } : {}),
    ...(raw.spatialAudio !== undefined ? { spatialAudio: spatialSource(raw.spatialAudio) } : {}),
    ...(filters ? { filters } : {}),
    ...(components?.length ? { components } : {}),
    ...(material ? { material } : {}),
    ...(children?.length ? { children } : {}),
    ...(type === 'text' ? { text: String(raw.text ?? ''), ...(typeof raw.color === 'string' && raw.color ? { color: raw.color } : {}) } : {}),
    ...(type === 'light' && light ? { light } : {}),
  };
}

/** A texture file of the content: an image or a video */
const TEXTURE_ASSET_TYPES = ['image', 'video'];
/** A model file of the content */
const MODEL_ASSET_TYPES = ['glb', 'gltf'];

/** A file named as a URL or a path of its own (`/assets/content/…`) – not one next to the node */
const isAddress = (src: string): boolean => /^[a-z]+:\/\//i.test(src) || src.startsWith('/');

/**
 * The parameters of a spec in `values` that name a file. A `texture` (schema 2.17): a file next to the node (`sand.jpg`)
 * becomes its content path (an image or a video); a procedural texture must be one a plugin of the experience registers, its
 * own parameters checked. A `model` (schema 2.27): a file next to the node (`sheet.glb`) becomes its content path (a
 * `.glb` or `.gltf`). A URL or a `/assets/content/…` path stays as it is; every other value is returned as it is.
 */
export function resolveFileParams(
  specParams: Record<string, ComponentParamSpec>,
  values: Record<string, unknown>,
  label: string,
  file: (src: string) => string,
): Record<string, unknown> {
  const resolved = { ...values };
  for (const [name, param] of Object.entries(specParams)) {
    if (values[name] === undefined) continue;
    if (param.kind === 'model') {
      const src = values[name];
      if (typeof src !== 'string' || !src.trim() || isAddress(src)) continue;
      if (!MODEL_ASSET_TYPES.includes(assetType(src, `${label}.${name}`))) {
        buildErrors.push(`${label}.${name}: a model is a .glb or .gltf file, not "${src}"`);
        continue;
      }
      resolved[name] = file(src);
      continue;
    }
    if (param.kind !== 'texture') continue;
    const source = textureSource(values[name]);
    if (source.kind === 'file') {
      if (isAddress(source.src)) continue;
      if (!TEXTURE_ASSET_TYPES.includes(assetType(source.src, `${label}.${name}`))) {
        buildErrors.push(`${label}.${name}: a texture is an image or a video, not "${source.src}"`);
        continue;
      }
      resolved[name] = file(source.src);
    } else if (source.kind === 'procedural') {
      const spec = textureSpec(source.type);
      if (!spec) buildErrors.push(`${label}.${name}: "${source.type}" is no texture a plugin of the experience registers (nor a file – a file has its extension)`);
      else paramProblems(spec.params, source.params, `${label}.${name}`, source.type).forEach(problem => buildErrors.push(problem));
    }
  }
  return resolved;
}

/**
 * Video filters `[{ type, ...parameters }]` – checked against their definitions in shared/types/filters.ts
 */
export function buildFilters(raw: unknown, type: string, label: string): FilterData[] | undefined {
  if (raw === undefined) return undefined;
  if (type !== 'video') {
    buildErrors.push(`${label}: filters only work on video entities (type is "${type}")`);
    return undefined;
  }
  const problems = filterProblems(raw, 'filters');
  problems.forEach(problem => buildErrors.push(`${label}: ${problem}`));
  return problems.length ? undefined : (raw as FilterData[]);
}

/**
 * Inline entity `{ type, src?, params?, filters?, children?, text?, color?, light? }` (a node tree) or reference `{ ref }`
 */
export function buildEntity(
  raw: unknown,
  entryId: string,
  targetId: string,
  entities: Record<string, EntityData>,
  label: string
): EntityData | EntityRefData | undefined {
  if (raw === undefined) return undefined;
  if (isMapping(raw) && typeof raw.ref === 'string') {
    if (!(raw.ref in entities)) buildErrors.push(`${label}: entity ref "${raw.ref}" not found in content/entities/`);
    return { ref: raw.ref };
  }
  if (!raw || typeof raw !== 'object') {
    buildErrors.push(`${label}: entity must be a mapping with a type (or { ref })`);
    return undefined;
  }
  return buildNode(raw, label, targetId, file => contentFile('entries', entryId, file, label), 0, 'entries', entryId) ?? undefined;
}
