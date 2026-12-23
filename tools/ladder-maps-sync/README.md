# Ladder Maps Sync

Keeps the client's Quick Match ladder maps in `package/Maps/Yuri's Revenge/` identical to the
map pools served by the CnCNet ladder API, then runs `mpmaps-updater` so `package/INI/MPMaps.ini`
lists each map under the right ladder GameModes.

Pools (see `config/ladder-pools.json`): `RA2`, `YR`, `ra2-2v2` (GameMode `RA2 Pro 2v2`), `blitz`, `blitz-2v2`.

## Usage

Run from `tools/ladder-maps-sync` (paths are resolved from the tool's own location, so any
working directory works, but this is the documented one):

```bash
cd tools/ladder-maps-sync
node index.ts --dry-run                      # preview every pool, change nothing in package/
node index.ts --dry-run --report out.json    # same, plus a JSON report of every action
node index.ts                                # apply
node index.ts --ladder blitz                 # one pool only (RA2, YR, ra2-2v2, blitz, blitz-2v2)
node index.ts --prune-orphans                # also delete orphaned old copies (see below)
```

`npm run ladder-maps-sync -- <flags>` from `tools/` also works, but **npm 8 workspaces report exit
code 0 even when the tool fails**. Call `node index.ts` directly when the exit code matters.

Exit code is `1` if any pool failed to fetch, any map failed to download/verify, a tracked map doesn't
match its ladder hash, or mpmaps-updater failed. A dry run with problems also exits `1`.

### Report (`--report <file>`)

JSON with `dryRun`, `ladderFilter`, `finishedAt`, `success`, `lineEndings` (see _Line endings_) and
`pools.<name>`: the counts printed in the summary, `actions` (every adopt/share/new/update/
replace-untracked/replace-duplicate/rename-collision/detach/leave/delete/untrack/prune/failed with
pool, map name, file and detail), `failedDownloads`, `errors`, `staleListings`, `orphanFiles`,
`duplicates`, `similarMaps` and `ladderCopies` (see _Duplicates_). A relative path is resolved against the directory the command was
started from.

### Dry run

`--dry-run` never touches `package/`, `.gitattributes` or the metadata file. It still downloads map ZIPs into
`.temp/` (git-ignored) so the preview shows the real filenames and catches broken maps.

## How a sync works

1. **Fetch** every selected pool from the API. A pool that returns 0 maps is an error (never
   treated as "everything was removed").
2. **Match** each API map to a local file, in this order:
   - the file already tracked for this pool in `ladder-maps-metadata.json` (by API map ID), whose
     metadata hash is the API hash and whose content matches → up to date;
   - if admins gave that map ID another file the client already has → **share**/**adopt** that file.
     The old file is deleted if no pool uses it (**delete**). If the client had the old file before the
     ladder did, it is kept: when both are the same playable map (see _Duplicates_) it gets the ladder's
     version and the other file is deleted (**share**, **delete**), otherwise it is only untracked
     (**untrack**);
   - a top-level map file with this content → **adopt** (untracked file) or **share** (file already
     used by another pool with exactly the same hash, e.g. the same map in RA2 and YR);
   - a tracked file of the same pool entry (`LadderMap.id`) whose old map ID left every pool it was
     in → **update** in place: admins swapped the entry to a new version of the map. Only if the map
     name is the same apart from the version; otherwise the entry was reused for a different map.
3. **Download** the rest (after all pools had a chance to adopt):
   - tracked file whose content changed → **update** in place, filename kept;
   - the same playable map already on disk under another name (see _Duplicates_): an untracked
     copy is overwritten with the ladder file (**replace-duplicate**, its name and preview image are
     kept), a tracked file no pool wants any more is rewritten in place (**update**);
   - otherwise a file named by the pool's `fileNamePattern`. If that name is taken by an untracked
     file it is overwritten (**replace-untracked**, usually an older copy of the same map); if it is
     taken by a tracked file that no pool wants any more (the old version of a map re-added under a
     new pool entry) it is rewritten in place (**update**); if it is taken by a map still in use,
     `_<pool>` is appended (**rename-collision**).
4. **Removed maps**: a file that left the pool loses that membership. If it's in no pool any more:
   - `deleteRemovedMaps: true` (Blitz pools) → `.map`/`.png` deleted, unless the file was in the client
     before the ladder used it (and isn't an old `blitz_*` copy) or also left a pool that keeps its maps;
   - `deleteRemovedMaps: false` (RA2, YR, ra2-2v2) → file kept, just untracked (it stays playable in
     Battle etc.; mpmaps-updater drops the ladder GameMode).

   A pool with failed downloads skips this step (and pruning): the failed map may be the new
   version of one that left the pool. The run exits `1`; the next successful run catches up.

5. **Orphans**: untracked top-level files listed under a ladder GameMode, whose GameModes all
   belong to pools fetched in this run (nothing else to keep them for). Usually old copies saved
   under another name. They are only reported, unless `--prune-orphans` is passed. With `--ladder`,
   a file also listed under another pool's GameMode is never an orphan.
6. **Duplicates** (see below) are reported.
7. **Line endings** (see below).
8. Save metadata (only if something changed) and run mpmaps-updater.

### Duplicates

The exact hash only says whether two files are byte-identical. A copy of the same map whose
`[Basic] Name` differs (e.g. the stock `xpacific.map` and the ladder's Pacific Heights) has another
hash, and adding it would list the map twice in the lobby. So every map also gets a **content
fingerprint**: the SHA-1 of the file without line-ending differences, trailing whitespace, blank and
comment lines, the `[Digest]`, `[Preview]` and `[PreviewPack]` sections and the `[Basic]` keys
`Name`, `Author`, `GameMode` (the client takes game modes from MPMaps.ini), `NextScenario` and
`AltNextScenario`. Same fingerprint = same playable map.

- Before installing a new file, the sync reuses a local file with the same fingerprint (step 3).
- Two tracked files with exactly the same hash (e.g. Blitz and Blitz 2v2 listing the same upload under
  two map IDs) are merged: the first in filename order serves both pools (**share**), the other is
  deleted (**delete**, "identical copy of ...").
- After every run, groups of top-level files with the same fingerprint, where at least one is
  tracked, are reported per pool as `[DUPLICATE]` (report: `duplicates`):
  - `kind: "pools"`: every file is tracked and each has a different exact hash: different pools
    serve different files of the same map (e.g. RA2 serves a CRLF copy of YR's LF original). The QM
    client needs each exact file, so only the ladder admins can fix it, by using one file in all pools.
  - `kind: "local"`: one file is untracked (or two tracked files share a hash and weren't merged,
    e.g. with `--ladder`). Delete the untracked file, or move the ladder file onto it (copy the
    ladder file over it, delete the tracked file, re-run the sync: it adopts the copy by hash).

Edited, resized or moved copies have another fingerprint. For every map a run installs, the sync
therefore also compares the start positions, buildings and terrain objects with all other maps,
including those in subdirectories, and reports likely copies as `[SIMILAR]` (report: `similarMaps`).
It needs the same theater and either the same start layout with 50% of the objects lining up, or 90%
of the objects on their own. Maps with fewer than 15 objects are skipped. This is only a hint: many
pairs are deliberate variants, and nothing is merged automatically. A later run doesn't repeat it,
so review it before committing.

Every run ends with **Ladder pools to update**: `[LADDER]` lines (report: `ladderCopies`) for pool
entries that use their own copy of a map the client already has. The client has to ship each pool's
exact file, so these copies only go away when a ladder admin uploads the client's file to that map ID (every
ladder has its own map records, so another ladder's map ID can't be used). Upload it unmodified:
converted line endings change the hash.
Listed are maps with the same fingerprint, and similar maps with the same name and start layout,
unless MPMaps.ini lists them under different titles (check
those for deliberate differences first). The file the client had first is the one to use: an untracked
file, then an adopted one, then the oldest download. The list repeats until the ladder is changed.

None of these reports fail the run.

### Line endings

The ladder identifies a map by the SHA-1 of the original file, and the QM client looks for that
hash among the files in `Maps/` (it downloads any map it can't find into `Maps/Custom/`). Players
get the files as git checks them out, and `.gitattributes` checks `.map` files out with CRLF.

- Originals with CRLF line endings come out of git unchanged: nothing to do.
- Originals with LF or mixed line endings would not. The sync adds a `-text` rule for each of them
  to a generated block at the end of the root `.gitattributes` (`# BEGIN/END ladder-maps-sync
byte-exact maps`), so git stores them byte-exact, and restores the original bytes in the working
  copy if a CRLF checkout changed them.

Matching local files ignores line endings (a CRLF checkout of an LF original is still that map), but a
file belongs to one exact hash: two pools serving the same map with different line endings get two
files. Rules of files that left all pools stay while the file exists. With `--ladder`, only the
selected pools' files are checked.

## Filenames

| Pool               | Pattern               | Example                 |
| ------------------ | --------------------- | ----------------------- |
| RA2 / YR / ra2-2v2 | `{players}_{mapname}` | `2_arabian_oasis.map`   |
| Blitz              | `blitz_{mapname}`     | `blitz_boom.map`        |
| Blitz 2v2          | `blitz_{mapname}_2v2` | `blitz_caladan_2v2.map` |

ra2-2v2 shares the RA2/YR pattern on purpose: the client's hand-made 2v2 copies already use those
names, so a new version replaces them in place. A name taken by a different RA2/YR version of the map
gets `_ra2_2v2` (**rename-collision**).

`{mapname}` comes from the ladder API name (falling back to the map's `[Basic] Name` when the API
name looks like a filename or hash), lowercased, with player-count prefixes, `blitz`, `2v2`,
version numbers (`v2`, `v.02`, `v11.3`, `11.9`), trailing dates (`2024-10-06`, `(Jan 2023)`) and dots removed. `{players}` comes from the
map file. Existing files are never renamed: updates, including new versions of a map (see _How a sync
works_), keep the current filename.

## Metadata (`ladder-maps-metadata.json`, v2)

Committed alongside the maps; read by mpmaps-updater.

```jsonc
{
  "version": "2.0",
  "lastSync": "…",
  "syncedPools": { "YR": { "gameMode": "YR Ladder" } }, // pools whose GameMode mpmaps-updater manages
  "maps": {
    "4_caverns_v410": {
      // filename without .map
      "hash": "…", // ladder API hash
      "pools": {
        // mapId = API map.id, qmMapId = pool entry (LadderMap.id)
        "RA2": { "mapId": 1380, "qmMapId": 5078, "gameMode": "RA2 Ladder" },
        "YR": { "mapId": 680, "qmMapId": 4323, "gameMode": "YR Ladder" },
      },
      "downloadedAt": "…",
      "originalName": "4_caverns_v410",
      "adopted": true, // pre-existing file, not created by the sync
    },
  },
}
```

v1 files (one `ladder`/`gameMode`/`mapId` per entry) are migrated automatically. `qmMapId` is filled
in by the next sync.

### How mpmaps-updater uses it

For top-level maps in `Maps\Yuri's Revenge`:

- Blitz maps get exactly their Blitz GameMode(s) (`Blitz`, `Blitz 2v2`, or both for a shared file).
- Other ladder maps keep their regular GameModes (Battle, …) and get every ladder GameMode of the
  pools they're in.
- A GameMode of a synced pool is removed from maps not in that pool — unless it is the map's only
  GameMode (then it is kept and a warning is printed; see orphans).
- Ladder maps keep only GameModes the client defines (`[GameModes]` in MPMaps.ini) and ladder
  GameModes. Map files often declare others in `[Basic] GameMode` (`RA2 Ladder Maps`, `SFJ`,
  `Nukewar`, ...), which the client would show as extra lobby modes; `Meatgrind`/`Navalwar` become
  `Meat Grinder`/`Naval War`.
- `Size`, `LocalSize` and the start `Waypoint<n>` values of ladder maps are refreshed from the map
  file, so a new version doesn't keep the old version's start positions on the preview.

mpmaps-updater also removes `updateexec` `[Delete]` entries of maps that exist again (a map removed
in the past and added back under the same name), which would otherwise delete it from players'
installs after every update.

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
- `replace-duplicate` — an existing (often stock) map now holds the ladder's file. Expected.
- `[DUPLICATE]` — see _Duplicates_. `local` groups must be resolved before committing; report
  `pools` groups to the ladder admins.
- `[SIMILAR]` — is the new map really a different version, and are both needed? If the other file is
  untracked, consider replacing it; if both are in a pool, tell the ladder admins.
- `[LADDER]` — send these to the ladder admins, with the files.
- orphans — safe to prune?
- `[WARN]` lines from mpmaps-updater (e.g. dropped GameModes).
- `.gitattributes`: the byte-exact block must be committed together with the maps.

A second dry run right after a sync must report every map as up to date, no orphans (unless you
chose to keep them) and no duplicates other than `pools` groups that were already reported.

## Architecture

```
ladder-maps-sync/
├── config/ladder-pools.json
├── interface/                       # config, API, metadata and result types
├── service/
│   ├── config.service.ts            # load/validate config
│   ├── ladder-api.service.ts        # API client with retries
│   ├── ladder-maps-sync.service.ts  # orchestrator (fetch → match → download → remove → orphans → duplicates → line endings)
│   ├── ladder-maps-metadata.service.ts
│   ├── git-attributes.service.ts    # byte-exact (-text) block in the root .gitattributes
│   ├── map-download.service.ts
│   ├── map-extraction.service.ts    # ZIP → verified temp map → final name → install
│   ├── map-hash.service.ts          # SHA-1 of the raw, LF and CRLF forms of a file; content fingerprint
│   ├── map-similarity.service.ts   # finds edited, resized or moved copies
│   └── image-optimizer.service.ts
├── paths.ts                         # tool/tools/repo root paths
├── index.ts                         # CLI
└── ladder-maps-metadata.json
```
