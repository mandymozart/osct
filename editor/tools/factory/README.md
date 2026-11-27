# Factory package validation

Run the product inventory and its rejection cases from the project root with `npm --prefix editor test -- factory-package`. The package lives under `server/api/src/factory/osct/`, so the container and FTPS layouts carry the same TypeScript source.

Each item pins its source digest, the digest produced by the editor's one-file plugin compiler, and the sound module declaration obtained by calling its exported `register`. Validation uses a fresh registry for each candidate. It leaves the installed plugin registry and the reserved built-in names intact.

The bundle has no approved presets. Its display credit is pending owner approval. Release validation requires that credit. Installation, protection, cloning, and the switch from the existing Sound lab providers have their own tickets.
