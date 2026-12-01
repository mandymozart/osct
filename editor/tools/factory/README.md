# Factory package validation

Run the product inventory and its rejection cases from the project root with `npm --prefix editor test -- factory-package`. The package lives under `server/api/src/factory/osct/`, so the container and FTPS layouts carry the same TypeScript source.

Each item pins its source digest, the digest produced by the editor's one-file plugin compiler, and the sound module declaration obtained by calling its exported `register`. Validation uses a fresh registry for each candidate. It leaves the installed plugin registry and the reserved built-in names intact.

The immutable historical 1.0.0 receipt contains LFO, Sampler and Voice Sidechain. The 1.1.0 inventory adds the sama voice providers, LFO, four effects, one instrument and eight presets. It pins the donor commit and module path. The bundle and each item display the approved credit Mandy Mozart.

The existing OSCT Sampler is the sole packaged sampler. The sama instrument selects noise, sine, wind, FM, pluck or grain. Its eight presets use that selector, and its dependency list omits the OSCT Sampler.

Run both sama composers, then `node editor/tools/factory/build-sama-manifest.mjs` to regenerate the receipt. Both composers and the manifest command support `--check`. Package files remain separate for authoring and review. The receipt includes the document bytes so a pinned instrument or preset still resolves after its packaged file changes. The install transaction changes documents and originals together.

## sama effects

The donor pans the voice, runs 2× oversampled drive into a low-pass filter and sends the filtered signal to three paths. The dry path and the independent wet returns sum at the instrument's 0.8 gain stage. Keep delay and reverb in **Wet** mode in that graph. **Insert** mode adds a unity dry path for standalone use.

| Factory item | Port controls |
| --- | --- |
| `osct/sama-drive` | `drive` 0–1 with a clean zero and the donor's cached soft-saturation curves |
| `osct/sama-filter` | `cut` 200–12000 Hz, `res` 0.3–12 Q, `env` −1–1 for a ±4 octave trigger sweep, `edecay` 0.02–2 s |
| `osct/sama-delay` | `dtime` 0.03–0.9 s, `dfb` 0–0.85, `dmix` 0–1, `dwidth` 0–1. The first leg applies the donor's 2200 Hz low-pass |
| `osct/sama-reverb` | `rsize` 0.2–3 s in tenth-second steps, `rmix` 0–1.5, `rwidth` 0–1. The room is authored while gain and width can modulate live |

Run `node editor/tools/factory/sama-fx-proof.mjs <local-samarecordings-checkout> <evidence-directory> <chromium-executable>` to compare the four registered modules with Web Audio rendering of the pinned donor's actual bus. The report keeps raw amplitude deltas and second-return frame offsets. The matching WAVs retain the original unaligned PCM for listening.

## Install and update (#478)

`GET /editor/experiences/{experience}/factory/osct/install` answers the server's package receipt (`bundle`, `version`, `sha256`) and the experience's installed version (`null` when not installed). `POST` the same path installs the package (`{}`), or updates an older installed version to it (`{ "update": true }`); an optional `expected` receipt refuses with 409 when the server's package differs. Installing the installed version again changes nothing. It runs `FactoryInstaller::install` – the same transaction, conflict checks and pinned-provider protection the tests use.

## Authenticated draft document API

`GET /editor/experiences/{experience}/factory/osct/documents` lists installed instruments and presets. Each entry supplies `id`, a typed `ref`, `kind`, `label`, `version`, `bundleVersion`, `author`, `sha256` and `requires`. A preset also has a `target` factory reference.

`GET /editor/experiences/{experience}/factory/osct/documents/{item}?version=N` returns the same fields and the pinned `definition`. The preset definition contains `name`, the typed `instrument` reference and sparse numeric `values`. The instrument uses the portable Library definition. These authenticated endpoints serve authoring. Published editions resolve the document and its dependencies from frozen publication data.

`POST /editor/experiences/{experience}/factory/osct/documents/{instrument}/clone` takes `{ "version": N }` for the open original and returns a new project instrument asset. The new definition keeps the factory provider references it still uses.
