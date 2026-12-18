# MIX Packer

Run these commands from `Tools/` with Node.js 26 after `npm ci`.

```sh
npm run mix-packer
npm run mix-packer -- --game yr --layout classic
npm run mix-packer -- --game ts --inDir /path/to/MixSource --outDir /path/to/MIX
npm run mix-packer -- --game ra1 --inDir /path/to/assets --outDir /path/to/output --no-lmd
```

The default command builds extended MIX archives for Yuri's Revenge from
`Game Assets/` into `ClientFiles/`. Use `--layout classic` for classic headers.
Run `npm run csf-converter` first if you changed any CSF sources.

## Options

| Option           | Default  | Description                                                             |
| ---------------- | -------- | ----------------------------------------------------------------------- |
| `--game`, `-g`   | `yr`     | Select a profile from `game-profiles.ts`.                               |
| `--inDir`, `-i`  | Required | Search recursively for directories ending in `.pack`.                   |
| `--outDir`, `-o` | Required | Write top-level archives here.                                          |
| `--nameFormat`   | Profile  | Compute file IDs using `padded-crc32`, `rol1`, `rol3` or `ror6`.        |
| `--xccGameId`    | Profile  | Write a decimal game ID from 0 to 255 to the XCC database.              |
| `--layout`       | Profile  | Select `classic` or `extended` for all archives, including nested ones. |
| `--no-lmd`       | Off      | Omit the embedded XCC local mix database.                               |

The npm script supplies `--game yr --inDir "../../Game Assets" --outDir ../../ClientFiles`.
You can override these arguments after `--`. When running `node index.ts` directly,
provide both paths. Relative paths start at the working directory of the packer
(`Tools/mix-packer/` when run via npm).

## Game profiles

| Profile | Game           | Name format    | XCC ID | Default layout |
| ------- | -------------- | -------------- | ------ | -------------- |
| `yr`    | Yuri's Revenge | `padded-crc32` | 5      | `extended`     |
| `ts`    | Tiberian Sun   | `padded-crc32` | 2      | `extended`     |
| `ra1`   | Red Alert      | `rol1`         | 1      | `extended`     |
| `td`    | Tiberian Dawn  | `rol1`         | 0      | `classic`      |

Tiberian Dawn (`--game td`) supports only `--layout classic`. The packer rejects
`--layout extended` for this profile before writing any archives.

Each profile defines its default layout, filename ID algorithm and XCC game ID.
Use `--layout` to select another supported
layout or `--nameFormat` and `--xccGameId` to override the other defaults.
The `yr` profile keeps XCC ID 5. Use `--xccGameId 6` if needed.

## Input and output

The packer searches `--inDir` recursively for directories ending in `.pack`,
ignoring case. It fails if it finds no packs or cannot read a directory.
Each top-level pack produces a file in `--outDir`. Nested packs are built
first and written beside their source directories.

```text
Game Assets/
├── main.pack/
│   ├── rules.ini
│   └── ui/
│       └── sidebar.pack/
│           └── icon.shp
└── audio.pack/
    └── theme.wav
```

This tree produces `ClientFiles/main.mix` and `ClientFiles/audio.mix` with the default
paths. The packer also writes `Game Assets/main.pack/ui/sidebar.mix`.
The two resources in `main.mix` are `rules.ini` and `sidebar.mix`.
Only `sidebar.mix` contains `icon.shp`.

- The output directory may equal the input directory. Within the input tree,
  it cannot be a pack or lie inside one, even through a symbolic link or
  when the directory has yet to be created.
- Output paths must be unique ignoring case. For example, `a/audio.pack`
  and `b/Audio.pack` would both produce the same top-level archive.
- Before writing any archives, the packer checks every destination, including
  nested archives. If any destination is a directory or a symbolic link to
  a directory, the build fails and existing archives remain unchanged.
- Each archive replaces its destination atomically via a temporary file.
  A later failure leaves earlier successful replacements in place.

## Packing rules

- The packer skips files and directories whose names start with a dot,
  including `.gitkeep`. It also excludes `.md`, `.csf.ini` and existing
  `local mix database.dat` files, ignoring case.
- Only nested MIX archives planned for the current build enter a parent
  archive. Unrelated MIX files remain on disk.
- A symbolic link to a regular file contributes the target's contents under
  the link's name. Directory links are skipped. The packer applies name
  exclusions before following links. A broken link to an included resource
  or a link to any planned output fails the build before writing archives.
- File IDs use the uppercase ASCII basename. The XCC database preserves the
  original case. Non-ASCII names, null bytes and duplicate IDs within one
  archive cause an error. Two files named `rules.ini` in different ordinary
  subdirectories of the same pack therefore conflict.

## Archive format and limits

The classic header starts with a 16-bit entry count and a 32-bit body size.
The extended header adds four zero flag bytes before those fields.
Index entries are sorted by signed 32-bit ID. Each entry stores three
little-endian 32-bit values for the ID, body-relative offset and size.
Files with identical contents share the same data but keep separate entries.

An archive can contain up to 32,767 entries, including the XCC database,
and occupy up to 2,147,483,647 bytes including the header and index.
The size limit applies after deduplication.

### XCC compatibility

Use the profile defaults when another tool needs to recover filenames.
Overriding `--nameFormat` leaves the XCC game ID unchanged. A reader that
uses a different ID algorithm may fail to match filenames to archive entries.

An empty classic archive with `--no-lmd` gets one zero-byte entry named
`local mix database.dat`. A zero entry count would signal an extended
header. An empty extended archive can have zero entries.

## Development

`index.ts` handles CLI arguments, `game-profiles.ts` defines game defaults
and `pack-files.ts` plans the build. The `mix/` directory contains the
archive writer, format constants and filename algorithms. Shared bitwise
helpers live in `utils/`.

Run these commands from `Tools/`. The first runs the MIX Packer tests
registered in `mix-packer/test.ts`. The second runs all workspace tests.

```sh
node --test mix-packer/test.ts
npm test
```
