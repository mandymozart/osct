# Sound migration inputs

The fixture matrix pins the two published configuration files already verified on #387, the Sound lab source trees for 6.5 through 6.10, and disposable copies of the local Demo and Sound lab drafts. Historical file digests cover Git blob bytes. The tree ID pins the entire fixture directory. Resolve a file with `git show <commit>:<path>`.

The local snapshots were taken in one SQLite read transaction. The adjacent private directory `../osct-387-inputs/` holds the content-only database and both editable JSON exports from the normal PHP export path. The database contains the two experiences and their content rows. Authentication and account tables were left empty. Per-table hashes cover UTF-8 compact JSON of the columns and rows in original rowid order before copying. The database hash covers the scratch copy after schema preparation. The draft schema labels are stored values and must be checked alongside provider inventory. The published builds are identified by their previously verified config hashes. Candidate rendering, downloads and publication remain later gates.

Both converters should consume the same JSON vectors. The sampler tick sequence assumes a linear unipolar input, unit depth and a 90-second sample. Resolve the bounds for the specific graph instance before converting link values. Sum the mapped signals and clamp once per tick. Select portable sampler bounds by verified provider revision and ownership. The two early portable source digests use the same 4-second instance profile as the built-in. The later portable revision uses the ordinary 60-second Interface. A schema label or registration name alone cannot select a profile. Compare the effective Interface, saved discriminator, Inspector readout, and every tick before conversion, after conversion and after save/reload for each origin.

For each playback assertion, trigger a fresh voice at offset zero on the 90-second buffer with the resolved length held constant, pitch at zero semitones (rate 1), and the default 0.15-second release. Measure from the scheduled trigger on the audio clock. The length is the release threshold. Gain release begins on the first graph tick reaching that threshold; bracket the observed onset between that tick and its predecessor. Buffer playback ends at the scheduled length plus release, subject to the rendering sample boundary. Measure the buffer endpoint independently of gain level and event callback delivery time. Compare the same observables in the historical and converted graphs, including after reload. The provider cases describe inputs and expected decisions. The synthetic recovery tuple exercises evidence matching only. Approval of a real historical recovery allowlist requires an independently verified published executable and its parent inventory.

## Candidate playback proof

Run `node scripts/test/sound-migration/run.mjs <results.json>` from the candidate checkout with the scripts dependencies installed, Git and Python on PATH, and `OSCT_FACTORY_BROWSER` pointing to Edge or Chromium. The optional `OSCT_TEST_DEPENDENCIES` selects a checkout with the same installed scripts dependencies. The runner reads the pinned historical files from Git and serves the bundles on loopback.

The CSV records 72 offline renders from Edge. Each row names the historical source schema, stage, zero-based golden tick, resolved control value, observed gain release time and raw buffer stop time in seconds. All four historical engines and both candidate stages produced routed samples through the master. A separate channel captured the raw source endpoint at 8 kHz. Release automation was observed on its actual AudioParam. The harness advanced graph ticks at offline render suspension points and reported the graph clock as running during those ticks. The two-source case also lowered the input on the same graph after saturation. This checks the sound graph and serialized placement; editor save, publication, hardware output and database application are separate gates.

Provider decisions consume evidence from a trusted inventory. A content field alone cannot establish ownership. The candidate registration option is used only by the proof harness. No release schema or database migration is selected here.

## Placement dry runs

The source planner accepts an editable JSON export, or a YAML source directory with its pinned parent export. The PHP planner reads a disposable SQLite copy directly, using a read-only connection and a single read transaction. Neither command applies changes. Both emit a stable report on stdout. Exit 0 means the active sound placements could be planned, 2 means an evidence conflict, and 1 means an input or execution error. A blocked report may include proposed changes for other placements; the experience must remain untouched.

```sh
node scripts/src/sound-migration-dry-run.mjs --export book.json [trusted-proof.json]
node scripts/src/sound-migration-dry-run.mjs source-folder parent-export.json [trusted-proof.json]
php server/tools/sound-migration/dry-run.php db drafts-copy.sqlite experience-id [trusted-proof.json]
php server/tools/sound-migration/dry-run.php parent drafts-copy.sqlite experience-id
python -B scripts/test/sound-migration/dry-run.py [private-input-directory]
```

The PHP parent command emits the active inventory fingerprint and retained reader declarations. The ordinary editable export can omit the recorded Interface for a plugin with local source. Supply the independently pinned parent's output to compare that export with the database. Source folders use the archive's asset map to resolve portable references. Each report lists stable logical paths, complete before/after placements, and per-file raw hashes plus the version-one canonical fingerprint. Raw CRLF bytes can differ in the editable archive. The reports compare their canonical source identities independently.

Ownership claims and recovery evidence belong in a separate trusted proof argument supplied by the operator. Never derive them from author-provided fields or plugin names. The proof binds the experience, source schema, active placements, declarations and canonical editable sources with `inventorySha256`. Each used runtime type needs one verified claim. A compiled-only recovery also needs its versioned allowlist entry, pinned origin, recorded Interface, and the actual executable and source artifact bytes matching their full digests. The synthetic recovery fixture tests this boundary. No production recovery allowlist is approved by this slice.

The source and PHP implementations share the historical revision catalog. Source conversion uses the reviewed placement resolver; PHP independently plans the database projection. Tests compare their serialized reports, rerun each planner, hash the input copies before and after, and compare normalized archive sources. Tests for the six historical Git fixtures check that the saved base and the instance's short-range discriminator survive the proposed transformation.

### Remaining apply and cutover tests

- Verify the complete candidate registration inventory, including exact-revision proof of empty sound registrations for unused project-only plugins. A successful placement report alone cannot authorize activation.
- On isolated SQLite and MariaDB copies, fence and drain writers; add, edit and remove child rows after planning. Each stale apply must abort before provider, ownership, schema, timestamp or history writes.
- Inject failure after provider insertion and before schema advancement. Compare the entire before/after state. Retry and require exactly one provider install and one intended history change. Repeat successful apply and require no changes.
- Re-enter old data through import, archive reimport and history restore; preserve original history, published bytes, project source and independent trust. Compare persisted PHP output with a staged source-folder build and cold editor, publish and reader playback before switching the app/database pair.
