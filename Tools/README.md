# Tools

A set of helper scripts for building, preparing, and publishing the `CnCNet Yuri's Revenge` package.

Most utilities are run from the `Tools` root via `npm run <script>`.

## Shared Packages

| Package       | Purpose                                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `cncnet-core` | Shared classes, constants, and services for release utilities: GitHub API, SSH, IRC, common option values, and repository paths. |

## Utilities

| Script                           | Package                  | Short Description                                                                                                                                                          |
| -------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build-installer`        | `build-installer`        | Generates an Inno Setup script from a template and builds an installer from the contents of `ClientFiles/`; on Linux it runs `ISCC.exe` via `wine` with a local prefix.        |
| `npm run csf-converter`          | `csf-converter`          | Converts CSF source `.csf.ini` files into the `.csf` files expected by the game.                                                                                           |
| `npm run map-name-case-fix`      | `map-name-case-fix`      | Fixes the filename casing of map preview `.png` files based on keys from `MPMaps.ini`.                                                                                     |
| `npm run mix-packer`             | `mix-packer`             | Packs `.pack` directories from `Game Assets` into `.mix` archives and writes the result into `ClientFiles/`.                                                                   |
| `npm run mpmaps-updater`         | `mpmaps-updater`         | Synchronizes `ClientFiles/INI/MPMaps.ini` with maps from the game mode folders in `ClientFiles/Maps`, adds new maps, and removes missing ones.                                               |
| `npm run publish-release`        | `publish-release`        | Publishes the latest version to the server and sends an IRC release notification.                                                                                          |
| `npm run release-asset-uploader` | `release-asset-uploader` | Uploads the specified file as a GitHub release asset for the current tag.                                                                                                  |
| `npm run release-tag-validator`  | `release-tag-validator`  | Validates that a release tag matches the `yr-x.y` or `yr-x.y.z` format.                                                                                                    |
| `npm run version-writer`         | `version-writer`         | A wrapper around `VersionWriter.exe` that writes version data for the contents of `ClientFiles/`; on Linux it runs `VersionWriter.exe` via mono or `wine` with a local prefix. |

## Auxiliary Scripts

| Path                                              | Purpose                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `base-config.ps1`                                 | Shared PowerShell configuration with paths to the repository, `ClientFiles/`, `Resources/`, and logs. |
| `download-artifacts/download-client.ps1`          | Downloads client artifacts from GitHub Actions and copies resources into `ClientFiles/Resources`.     |
| `download-artifacts/download-client-launcher.ps1` | Downloads the launcher from a GitHub release and places it into `ClientFiles/`.                       |

## Notes

- `csf-converter` requires the .NET 8 runtime; `Ra2CsfFileCLI` is vendored in `csf-converter/Ra2CsfFileCLI`. The build workflow installs .NET automatically; for local setup see `csf-converter/README.md`.
- [MIX Packer](mix-packer/README.md) defaults to the `yr` profile and classic headers. Use `npm run mix-packer -- --layout extended` for the previous format.
- `build-installer`, `mpmaps-updater`, `map-name-case-fix`, and `version-writer` require `--workingDir` when run directly. The root scripts use `../../ClientFiles`.
- `release-tag-validator`, `release-asset-uploader`, and `publish-release` are intended to run in CI or in an environment with the required GitHub, SSH, and IRC parameters.
