import { errorText, getProjectPreset, listFactoryPresets, listProjectPresets, uploadProjectPreset } from "./api";
import { instrumentPresetProblems, isSoundPresetRef, libraryDocumentKey, soundPresetKey } from "@shared/types/sound-presets";
import type { InstrumentPresetDefinition, LibraryDocumentRef, SoundPresetDocument } from "@shared/types/sound-presets";

class PresetLibrary {
  private catalogs = $state<Record<string, SoundPresetDocument[]>>({});
  private requests = new Map<string, Promise<void>>();
  private failures = $state<Record<string, string>>({});

  load(experience: string, bundle?: string): Promise<void> {
    const key = JSON.stringify([experience, bundle]);
    const pending = this.requests.get(key);
    if (pending) return pending;
    const fetch = bundle ? listFactoryPresets(experience, bundle) : listProjectPresets(experience).then(result => result.documents);
    const request = fetch.then(documents => {
      for (const doc of documents) {
        if (!isSoundPresetRef(doc)) throw new Error("The Library returned an invalid preset reference.");
        const [problem] = instrumentPresetProblems(doc.definition);
        if (problem) throw new Error(problem);
      }
      this.catalogs[key] = documents;
      delete this.failures[key];
    }).catch(error => {
      this.failures[key] = errorText(error);
    }).finally(() => this.requests.delete(key));
    this.requests.set(key, request);
    return request;
  }

  documents(experience: string, instrument?: LibraryDocumentRef): SoundPresetDocument[] {
    const project = this.catalogs[JSON.stringify([experience, undefined])] ?? [];
    if (!instrument) return project;
    const factory = instrument.kind === "factory" ? this.catalogs[JSON.stringify([experience, instrument.bundle])] ?? [] : [];
    const key = libraryDocumentKey(instrument);
    return [...project, ...factory].filter(doc => libraryDocumentKey(doc.definition.instrument) === key);
  }

  problem(experience: string, instrument: LibraryDocumentRef): string | undefined {
    return this.failures[JSON.stringify([experience, undefined])]
      ?? (instrument.kind === "factory" ? this.failures[JSON.stringify([experience, instrument.bundle])] : undefined);
  }

  async save(experience: string, version: number, definition: InstrumentPresetDefinition): Promise<SoundPresetDocument> {
    const [problem] = instrumentPresetProblems(definition);
    if (problem) throw new Error(problem);
    const name = definition.name.replace(/[/\\\u0000-\u001f]/g, "-");
    const file = new File([JSON.stringify(definition)], `${name}.preset`, { type: "application/json" });
    const { asset } = await uploadProjectPreset(experience, file, version);
    const doc = await getProjectPreset(experience, asset.id, asset.version);
    // Let a concurrent load settle before promoting the newly committed document.
    const key = JSON.stringify([experience, undefined]);
    await this.requests.get(key);
    const entries = this.catalogs[key] ?? [];
    this.catalogs[key] = [...entries.filter(item => soundPresetKey(item) !== soundPresetKey(doc)), doc]
      .sort((a, b) => a.definition.name.localeCompare(b.definition.name));
    return doc;
  }
}

export const presetLibrary = new PresetLibrary();
