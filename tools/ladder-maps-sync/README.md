# Ladder Maps Sync

Keeps the client's Quick Match ladder maps in `package/Maps/Yuri's Revenge/` identical to the
map pools served by the CnCNet ladder API, then runs `mpmaps-updater` so `package/INI/MPMaps.ini`
lists each map under the right ladder GameModes.

Pools (see `config/ladder-pools.json`): `RA2`, `YR`, `blitz`, `blitz-2v2`.

## Usage

Run from `tools/ladder-maps-sync` (paths are resolved from the tool's own location, so any
working directory works, but this is the documented one):

```bash
cd tools/ladder-maps-sync
npx tsx index.ts --dry-run                      # preview every pool, change nothing in package/
npx tsx index.ts --dry-run --report out.json    # same, plus a JSON report of every action
npx tsx index.ts                                # apply
npx tsx index.ts --ladder blitz                 # one pool only (RA2, YR, blitz, blitz-2v2)
npx tsx index.ts --prune-orphans                # also delete orphaned old copies (see below)
```

`npm run ladder-maps-sync -- <flags>` from `tools/` also works, but **npm 8 workspaces report exit
code 0 even when the tool fails**. Call `npx tsx index.ts` directly when the exit code matters.

Exit code is `1` if any pool failed to fetch, any map failed to download/verify, or mpmaps-updater
failed. A dry run with problems also exits `1`.

### Dry run

`--dry-run` never touches `package/` or the metadata file. It still downloads map ZIPs into
`.temp/` (git-ignored) so the preview shows the real filenames and catches broken maps.

## How a sync works

1. **Fetch** every selected pool from the API. A pool that returns 0 maps is an error (never
   treated as "everything was removed").
2. **Match** each API map to a local file, in this order:
   - the file already tracked for this pool in `ladder-maps-metadata.json` (by API map ID) and its
     content matches → up to date;
   - any top-level map file whose content matches the API hash → **adopt** (untracked file) or
     **share** (file already used by another pool, e.g. the same map in RA2 and YR).
3. **Download** the rest (after all pools had a chance to adopt):
   - tracked file whose content changed → **update** in place, filename kept;
   - otherwise a new file named by the pool's `fileNamePattern`. If that name is taken by an
     untracked file it is overwritten (**replace-untracked**, usually an older copy of the same
     map); if it is taken by another tracked map, `_<pool>` is appended (**rename-collision**).
4. **Removed maps**: a file that left the pool loses that membership. If it's in no pool any more:
   - `deleteRemovedMaps: true` (Blitz pools) → `.map`/`.png` deleted;
   - `deleteRemovedMaps: false` (RA2/YR) → file kept, just untracked (it stays playable in
     Battle etc.; mpmaps-updater drops the ladder GameMode).
5. **Orphans**: untracked top-level files listed under a ladder GameMode, whose GameModes are all
   ladder GameModes (nothing else to keep them for). Usually old copies saved under another name.
   They are only reported, unless `--prune-orphans` is passed.
6. Save metadata (only if something changed) and run mpmaps-updater.

Hashes are compared ignoring line endings: `.gitattributes` checks `.map` files out with CRLF, while
the ladder API hashes the original file.

## Filenames

| Pool      | Pattern                | Example                     |
|-----------|------------------------|-----------------------------|
| RA2 / YR  | `{players}_{mapname}`  | `2_arabian_oasis.map`       |
| Blitz     | `blitz_{mapname}`      | `blitz_boom.map`            |
| Blitz 2v2 | `blitz_{mapname}_2v2`  | `blitz_caladan_2v2.map`     |

`{mapname}` comes from the ladder API name (falling back to the map's `[Basic] Name` when the API
name looks like a filename or hash), lowercased, with player-count prefixes, `blitz`, `2v2`,
version numbers (`v2`, `v11.3`, `11.9`), trailing dates and dots removed. `{players}` comes from the
map file. Existing files are never renamed: updates keep the current filename.

## Metadata (`ladder-maps-metadata.json`, v2)

Committed alongside the maps; read by mpmaps-updater.

```jsonc
{
  "version": "2.0",
  "lastSync": "…",
  "syncedPools": { "YR": { "gameMode": "YR Ladder" } },   // pools whose GameMode mpmaps-updater manages
  "maps": {
    "4_caverns_v410": {                                    // filename without .map
      "hash": "…",                                         // ladder API hash
      "pools": {
        "RA2": { "mapId": 1380, "gameMode": "RA2 Ladder" },
        "YR":  { "mapId": 680,  "gameMode": "YR Ladder" }
      },
      "downloadedAt": "…",
      "originalName": "4_caverns_v410",
      "adopted": true                                      // pre-existing file, not created by the sync
    }
  }
}
```

v1 files (one `ladder`/`gameMode`/`mapId` per entry) are migrated automatically.

### How mpmaps-updater uses it

For top-level maps in `Maps\Yuri's Revenge`:

- Blitz maps get exactly their Blitz GameMode(s) (`Blitz`, `Blitz 2v2`, or both for a shared file).
- Other ladder maps keep their regular GameModes (Battle, …) and get every ladder GameMode of the
  pools they're in.
- A GameMode of a synced pool is removed from maps not in that pool — unless it is the map's only
  GameMode (then it is kept and a warning is printed; see orphans).

## Configuration (`config/ladder-pools.json`)

- `ladderPools[]`: `name`, `gameMode` (MPMaps.ini value), `apiEndpoint`, `fileNamePattern`,
  `enabled`, `deleteRemovedMaps`, `description`.
- `settings`: `mapDatabaseUrl`, `mapImageBaseUrl`, `mapsDirectory`, `mpMapsIniPath`,
  `tempDirectory` (all paths relative to the repo root), `download` (retries/timeouts),
  `imageOptimization` (preview PNGs larger than `minFileSizeKB` are resized/recompressed).

## Reviewing a sync

Before committing, check the dry-run report / log for:

- `new`, `replace-untracked`, `rename-collision` — are the filenames sensible? Is a "new" map
  really an update of an existing file under another name (then remove the old one or prune it)?
- orphans — safe to prune?
- `[WARN]` lines from mpmaps-updater.

A second dry run right after a sync must report every map as up to date.

## Architecture

```
ladder-maps-sync/
├── config/ladder-pools.json
├── interface/                       # config, API, metadata and result types
├── service/
│   ├── config.service.ts            # load/validate config
│   ├── ladder-api.service.ts        # API client with retries
│   ├── ladder-maps-sync.service.ts  # orchestrator (fetch → match → download → remove → orphans)
│   ├── ladder-maps-metadata.service.ts
│   ├── map-download.service.ts
│   ├── map-extraction.service.ts    # ZIP → verified temp map → final name → install
│   ├── map-hash.service.ts          # SHA-1, line-ending tolerant
│   └── image-optimizer.service.ts
├── paths.ts                         # tool/tools/repo root paths
├── index.ts                         # CLI
└── ladder-maps-metadata.json
```
