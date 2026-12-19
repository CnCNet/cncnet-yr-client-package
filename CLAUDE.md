# CLAUDE.md

CnCNet Yuri's Revenge client package. See [README.md](README.md) for the layout. Game and client content is in `ClientFiles/`, MIX and CSF sources are in `GameAssets/`, and the Node tools are in `Tools/`.

## Commands

Run all npm commands from `Tools/`, which is an npm workspace that needs Node >= 26. Node may not be on PATH:

```bash
export PATH="/c/Program Files/nodejs:$PATH"   # PowerShell: $env:Path = "C:\Program Files\nodejs;$env:Path"
cd Tools && npm ci
npm run typecheck && npm test && npm run spellcheck && npm run format:check   # no CI runs these, not even on push
npm run format                      # prettier --write
npm run mpmaps-updater              # sync ClientFiles/INI/MPMaps.ini (+ updateexec [Delete])
npm run map-name-case-fix           # fix .png preview casing to match MPMaps.ini keys
(cd ladder-maps-sync && node index.ts --dry-run --ladder blitz)   # live API; ladders RA2, YR, blitz, blitz-2v2
npm run csf-converter               # *.csf.ini -> .csf (needs .NET 8 runtime)
npm run mix-packer                  # GameAssets/*.pack -> ClientFiles/*.mix (yr default = extended; `-- --layout classic`)
npm run version-writer              # ClientFiles/version via VersionWriter.exe (mono/wine on Linux)
npm run build-installer             # CnCNet5_YR_Installer.exe at repo root
git submodule update --init         # needed by build-installer (InnoDependencyInstaller)
```

- Do NOT run `npm run ladder-maps-sync -- --dry-run`. That root script has no trailing `--`, so the flags go to npm and the tool runs a real sync of every ladder.
- Root scripts already pass `--workingDir ../../ClientFiles` or `--inDir`/`--outDir`, and direct `node index.ts` runs need these flags. Two exceptions: `csf-converter` needs none, and `ladder-maps-sync` has no path flag and resolves `../../ClientFiles` from the cwd, so run it only from `Tools/ladder-maps-sync/`.
- Extra relative paths after `npm run X --` resolve from `Tools/<pkg>/`, not `Tools/`, so use `../../ClientFiles/...`.
- Local build order is `csf-converter` -> `mix-packer` -> `version-writer` -> `build-installer`. mix-packer packs whatever `.csf` files are on disk. The installer reads `ClientFiles/version`. A local installer bundles everything in `ClientFiles/`, gitignored runtime files included, so don't share it.
- The `.bat` wrappers (`build-installer/installer.bat`, `mpmaps-updater/maps-updater.bat`, `version-writer/version-writer.bat`) run `cd ../`, `npm ci`, the npm script and then `pause`. They only work from their own folder and are for double-click use: call the npm script instead.
- Never run `publish-release`, `release-asset-uploader` or `release-tag-validator` locally. They are CI-only. Their tests use `<pkg>/test-data/`.

## Tools code conventions (Tools/)

- There is no build step: Node runs `.ts` directly. `Tools/tsconfig.json` sets `erasableSyntaxOnly`, `verbatimModuleSyntax` and `allowImportingTsExtensions`, so:
  - write explicit `.ts` import extensions;
  - use `import type` for types;
  - don't use enums, namespaces or parameter properties.
- Strict options are on: `noUnusedLocals`/`Parameters`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitReturns`.
- Use `#/...` instead of `../` inside a package. It needs `"imports": { "#/*": "./*" }` in that package's package.json, which csf-converter, map-name-case-fix, publish-release, release-asset-uploader and release-tag-validator lack. Shared code is `cncnet-core/...` (in `core/`): list it under `dependencies`.
- `Tools/.gitignore` ignores `*.js`. A `.js` file is never committed, so write `.ts` only.
- Prettier (`Tools/.prettierrc.json`): width 120, single quotes, trailing commas. Indent is 4 for `*.ts` and 2 for everything else.
- Add new words to `words` in `Tools/cspell.json`, or spellcheck fails.
- Tests are `<pkg>/test.ts`, matched by the glob `./*/test.ts`. `mix-packer/test.ts` imports each `tests/*.test.ts` by name, so add a new test file to that list or it never runs.
- Vendored folders are replaced as a whole, never edited: `csf-converter/Ra2CsfFileCLI/` and `build-installer/inno/bin/`. `inno/libs/InnoDependencyInstaller` is a git submodule.
- `Tools/README.md` is outdated on the mix-packer default layout. Trust `mix-packer/README.md`.

## Generated files: never commit, never edit

All of these are gitignored:
- `*.csf` under `GameAssets/` and `ClientFiles/`
- `ClientFiles/cncnet.mix`, `ra2mode.mix` and `GameAssets/**/*.mix` (nested packs)
- `ClientFiles/version`, `version_u`, `versionconfig.ini`, `updateexec`, `preupdateexec`
- `ClientFiles/VersionWriter-CopiedFiles/`. The temporary `ClientFiles/VersionWriter.runtime.exe` is NOT ignored: delete it if a version-writer run is killed.
- `Tools/build-installer/inno/installer.iss` and `CnCNet5_YR_Installer.exe`
- `ddraw.*` at the root and in `ClientFiles/`

Edit these sources instead:
- **Strings:** the `.csf.ini` files in `GameAssets/cncnet.pack/` and `ClientFiles/Resources/Translations/<lang>/`. To import a binary CSF:
  1. Run `dotnet Tools/csf-converter/Ra2CsfFileCLI/Ra2CsfFileCLI.dll csf2ini x.csf --output x.csf.ini`.
  2. Commit the `.csf.ini` and delete the `.csf`.
- **Updater config:** `Tools/VersionFileWriter/VersionConfig.ini` and `Miscellaneous/UpdateServerScripts/{updateexec,preupdateexec}`. version-writer copies them into `ClientFiles/`.
- **Renderers:** `ClientFiles/Resources/Compatibility/{DLL,Configs}/`, registered in `Resources/Renderers.ini`.
- **Client binaries:** `Resources/Binaries`, `BinariesNET8`, `Resources/client{dx,ogl,xna}.{exe,exe.config,pdb}` and `CnCNetYRLauncher.exe` (+ `.exe.config`) are replaced by daily bot PRs (`upd-xna-client.yml`, `upd-client-launcher.yml`).
  - Don't hand-edit these files. The `Tools/download-artifacts/*.ps1` scripts are stale: don't run them.
  - Don't rename the launcher, `Resources/clientdx.exe` or `Resources/clienticon.ico`, and don't move `Miscellaneous/UpdateServerScripts/updateexec`: the workflows hard-code these paths.

## Gotchas: things that must change together

- **Shipping files:** the installer and package archives take everything in `ClientFiles/`. The updater delivers a new top-level file or folder to existing installs only if it is listed under `[Include]` in `VersionConfig.ini`.
  - Runtime-written files go under `[ExcludeFiles]`. Write the `[Include]` entry as it appears, then backslashes for deeper folders (e.g. `Map Editor/UserData\X.ini`).
  - Leave `[Version]` (line 2) as `0.0`: CI overwrites it with sed.
- **Removing, renaming or moving a shipped file:** add the OLD path (relative to `ClientFiles`, with backslashes) to `updateexec`, under `[Delete]` for files or `[DeleteFolder]` for folders. Add a `;` comment saying why. Keep `do_not_remove_this_line` as the last line of both updateexec files.
- **Maps:** never hand-edit `[MultiMaps]` or add/remove map sections in `MPMaps.ini`. Run `npm run mpmaps-updater`.
  - When the updater removes a map, it appends the map's `.map`/`.png` to `[Delete]` in `Miscellaneous/UpdateServerScripts/updateexec`. Commit both files together.
  - js-ini drops `;` comments when the updater rewrites `MPMaps.ini` (every run) and `updateexec` (on a removal): restore the `updateexec` comments from `git diff`, and use `MetaData.Comment=` keys in `MPMaps.ini`.
  - Add a map as `[players]_[name].map` plus a same-name `.png` (longest side 768px), in lowercase, placed in `ClientFiles/Maps/<first GameMode>/`.
  - The updater throws unless `[Basic]`/`[Map]` has `GameMode`, `MaxPlayer` and `Name` (use `Name=[N] Title`). `Author=` is expected by convention.
  - A section is built only for a map that has none and is never refreshed from the `.map`: edit existing sections in `MPMaps.ini`. A new section gets only whitelisted keys, `MinPlayers=1`, `EnforceMaxPlayers=True` and the `.map`'s GameModes (`standard` becomes `Battle`), not the folder's.
  - Every run resets `GameModes` for maps named `blitz_*` or listed in `Tools/ladder-maps-sync/ladder-maps-metadata.json` (`Blitz`/`Blitz 2v2` replace it, `RA2 Ladder`/`YR Ladder` are appended): change the filename or the metadata instead.
  - For other maps, fix `GameModes=` and add per-map keys such as `ForcedOptions=razer_survival_options` (a section in MPMaps.ini) by hand after the run.
  - A map's key is its path, so moving or renaming it regenerates the section: re-add the hand-edited keys.
- **New game mode:** make all of these in one change:
  - in `MPMaps.ini`: a `[GameModes]` entry and a `[<Name>]` section with `MapCodeIniName=` (a new or existing file in `INI/Map Code/`). Optional option sections apply only if `[<Name>]` points at them with `ForcedOptions=<section>` / `ForcedSpawnIniOptions=<section>`; by convention they are named `[<Name>ForcedOptions]`/`[<Name>ForcedSpawnIniOptions]`;
  - a `ClientFiles/Maps/<Name>/` folder, only once a map has the mode as its first GameMode;
  - the same section edits in `ClientFiles/INI/MPMapsBase.ini`, which is hand-maintained and read by no tool. The two files have drifted, so never copy one over the other;
  - an `INI:GameModes:<Name>:UIName=` line in `Resources/Translations/{tr,zh-Hans}/Translation.ini`.
  - Keep `[Standard]` named as it is: custom maps use `GameMode=standard`.
- **Translations:** keys in `Resources/Translations/{ru,tr,zh-Hans}/Translation.ini` embed names: `INI:Maps:Maps\<Folder>\<file>:Description`, `INI:GameModes:<Name>:UIName`, `INI:Themes:<Display Name>`, `INI:Controls:<Window>:<control>:Text`. Moving or renaming a map, game mode, theme display name or control means renaming those keys in the same change.
- **Lobby options:** add a control section in `Resources/GameLobbyBase.ini` and register it under `[GameOptionsPanel]` as `$CC-GOnn=<name>:GameLobbyCheckBox` (or `:GameLobbyDropDown`).
  - Map-code options also need INIs under `INI/Game Options/`: a checkbox points at one with `CustomIniPath=`, and a dropdown lists one per item in `Items=` with `DataWriteMode=MapCode`.
  - ForcedOptions keys are control names (`Documentation/ForcedOptions.md`).
- **Themes:** add `ClientFiles/Resources/Themes/<Folder>/` and `N=<Display Name>,Themes\<Folder>\` (trailing backslash) under `[Themes]` in `Resources/ClientDefinitions.ini`. The first entry is the default. A file missing from a theme falls back to `Resources/` (client behavior).
  - Exception: every theme needs its own `DTACnCNetClient.ini` (with `BasedOn=..\..\GlobalThemeSettings.ini`). `Resources/` has none.
  - All themes take their menu music from `Themes\CnCNet Classic\MainMenuTheme`, so renaming that folder means editing every theme's `DTACnCNetClient.ini`.
  - Keep the display name when renaming a folder: saved theme choices and the `INI:Themes:<Display Name>` translation keys match on it.
- **Key binaries** (`gamemd-spawn.exe`, Syringe, Ares, Phobos, the spawner): renaming one means updating every place that hard-codes the name:
  - `[Settings]` in `ClientDefinitions.ini` (`GameExecutableNames`, `ExtraCommandLineParams`, `CompatibilityCheckExecutables`) and `[Include]` in `VersionConfig.ini`;
  - `[FilenameList]` in `Resources/FHCConfig.ini` (file-hash check) and `GameExe=`/`Launch=` in `Qt/QuickMatch.ini`;
  - Syringe only: `Resources/Compatibility/Unix/wine-game.sh`;
  - `gamemd-spawn.exe` only: `YRLauncherUnix.sh`, `Tools/build-installer/inno/installer.twig` and the `[gamemd-spawn]` sections in `Resources/Compatibility/Configs/cnc-ddraw*.ini`.
- **CSF labels** (`.github/CONTRIBUTING.md`):
  - `stringtable00` is reserved for Ares/Phobos and `stringtable01` for the spawner. In those two, translations may have extra labels, so never delete them.
  - From `stringtable02` up, every language must have the same labels. Add, remove or rename a label in every language in the same PR, using the English text as a placeholder for a missing translation. No CI check enforces this.
- **MIX packing:** dot-files, `*.md`, `*.csf.ini`, loose `*.mix` and `local mix database.dat` are skipped. Plain subfolders are flattened.
  - IDs come from the case-insensitive ASCII basename, so two files with the same name in one pack fail the build ("MIX ID 0x... collision").
  - A nested `*.pack` is built to `<name>.mix` beside it, then embedded.
- **Line endings** (`.gitattributes`): CRLF for `*.ini/.map/.txt/.cfg/.bat/.cmd/.xdp` and for the extensionless `updateexec`/`preupdateexec`/`version`. LF for `*.sh` and `*.ps1`. Tools that use js-ini write LF, and git normalizes it.
  - Exception: `Translations/zh-Hans/subtitle.txt` and `subtitlemd.txt` are UTF-16 LE with BOM and marked `binary` by a nested `.gitattributes`. Don't edit them as plain text.

## Git, CI and releases

- PRs target `develop`, which needs 1 approval; new commits dismiss approvals. No workflow runs on `pull_request`. Bug-fix PRs must link an issue (CONTRIBUTING.md).
- Commit subjects are short, imperative and sentence case, with no type prefix and no trailing period. Squash merges append `(#NNN)`. Bodies explain why, including any updateexec additions.
- **Pushing deploys.** Any push to `develop`, `pre-release`, `legacy`, `feature/*` or `hotfix/*` builds and deploys to the production update server, on that branch's own channel (not `live`). The mirror link is named after the GitVersion label (`develop` -> `dev`). A manual `workflow_dispatch` run deploys from any branch.
- Versioning uses GitVersion 5 in ContinuousDeployment mode with tag prefix `yr-`. Release tags must be `yr-X.Y` or `yr-X.Y.Z`, or `release-tag-validator` fails.
- Publishing a GitHub release attaches the package and installer as release assets.
  - A non-prerelease also flips `live` and uploads the Windows installer and the Linux tarball.
  - `publish.yml` (manual) re-points `live` and posts to IRC.
- Keep the `appleboy` actions pinned to commit SHAs: they receive deploy secrets.
- `Documentation/Deployments.md` is partly stale: the `live` flip is now automatic, and its trigger list omits `pre-release` and `legacy`. Trust `.github/workflows/deployment.yml` and `GitVersion.yml`.
