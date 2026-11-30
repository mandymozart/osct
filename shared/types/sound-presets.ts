import { isObject } from "../guards/primitives";

export type LibraryDocumentRef =
  | { kind: "project"; id: string }
  | { kind: "factory"; bundle: string; item: string };

export interface SoundPresetRef {
  ref: LibraryDocumentRef;
  version: number;
}

export interface InstrumentPresetDefinition {
  name: string;
  instrument: LibraryDocumentRef;
  values: Record<string, number>;
}

export interface SoundPresetDocument extends SoundPresetRef {
  definition: InstrumentPresetDefinition;
}

export const PRESET_INLET = "@preset";

const key = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,96}$/.test(value);
export const isLibraryDocumentRef = (value: unknown): value is LibraryDocumentRef => isObject(value) &&
  (value.kind === "project" ? Object.keys(value).length === 2 && key(value.id) :
    value.kind === "factory" && Object.keys(value).length === 3 && key(value.bundle) && key(value.item));

export const libraryDocumentKey = (ref: LibraryDocumentRef): string => ref.kind === "project"
  ? `project:${ref.id}` : `factory:${ref.bundle}:${ref.item}`;

export const isSoundPresetRef = (value: unknown): value is SoundPresetRef => isObject(value)
  && isLibraryDocumentRef(value.ref) && Number.isSafeInteger(value.version) && Number(value.version) > 0;

export const soundPresetKey = (pin: SoundPresetRef): string => `${libraryDocumentKey(pin.ref)}@${pin.version}`;

export function instrumentPresetProblems(value: unknown, path = "preset"): string[] {
  if (!isObject(value) || Object.keys(value).some(key => !["name", "instrument", "values"].includes(key))) {
    return [`${path}: expected an instrument preset document`];
  }
  const problems: string[] = [];
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > 100) problems.push(`${path}.name: enter a name of 1–100 characters`);
  if (!isLibraryDocumentRef(value.instrument)) problems.push(`${path}.instrument: expected a Library instrument reference`);
  if (!isObject(value.values)) problems.push(`${path}.values: expected settings keyed by public control ID`);
  else for (const [id, setting] of Object.entries(value.values)) {
    if (!id || typeof setting !== "number" || !Number.isFinite(setting)) problems.push(`${path}.values.${id}: expected a finite control value`);
  }
  return problems;
}
