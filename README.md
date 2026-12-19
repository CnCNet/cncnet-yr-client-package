# CnCNet Yuri's Revenge Client Package

![logo](https://user-images.githubusercontent.com/6104940/219884309-a1737d96-c140-49ae-b235-456cc2c43d6a.png)

The official CnCNet [Yuri's Revenge](https://cncnet.org/yuris-revenge) package for online.
This package is an add-on to the [XNA CnCNet Client](https://github.com/CnCNet/xna-cncnet-client) by [Rampastring](https://github.com/Rampastring)

### Contributors

* [tomsons26](https://github.com/tomsons26)
* [dkeetonx](https://github.com/dkeetonx)
* [GrantBartlett](https://github.com/GrantBartlett)
* [Martin](https://forums.cncnet.org/profile/32538-ravage/)
* [Kerbiter](https://github.com/Metadorius)
* [Burg](https://github.com/alexp8)
* [devo1929](https://github.com/devo1929)
* [Belonit](https://github.com/Belonit)
* [CCHyper](https://github.com/CCHyper)
* [[RU]Polye](https://github.com/bhdrks78)
* [CnCRAZER](https://github.com/CnCRAZER)
* [BRichardson1991](https://github.com/brichardson1991)

### Used projects

* [XNA CnCNet Client](https://github.com/CnCNet/xna-cncnet-client) (GNU GPLv3)
* [CnCNet Spawner for YR](https://github.com/CnCNet/yrpp-spawner) (GNU GPLv3)
* [Ares](https://ares-developers.github.io/Ares-docs/) (BSD 4-clause)
* [Phobos](https://github.com/Phobos-developers/Phobos) (GNU GPLv3)
* [SyringeEx](https://github.com/Phobos-developers/SyringeEx) (GNU LGPLv3)

### Development

**NOTE:** This is NOT the repository necessary for developing the CnCNet client for Yuri's revenge. That is the **XNA CnCNet Client** mentioned above. This is simply a configuration for it.

To contribute to the XNA client for YR, you must also check out the `xna-cncnet-client` repo mentioned above. Once that repo is checked out, you can copy and paste the `Directory.Build.Game.YR.props` file located in the `Miscellaneous/ClientDevelopment` folder of the `cncnet-yr-client-package` checkout location to the root of the `xna-cncnet-client` checkout location. This file should automatically copy over all necessary resources from this repository to the output directory of the compiled `xna-cncnet-client` executable. Then, when launched, it should do so with with the Yuri's revenge theme.

You MUST edit the `YRSource` property in the `Directory.Build.Game.YR.props` file if you use it.

### Repository Structure

The repository follows the layout of the [CnCNet client mod base](https://github.com/Starkku/cncnet-client-mod-base).

- `ClientFiles` - The exact file structure that makes up the client package delivered to users.
  - `Maps/<Game Mode>` - Multiplayer maps, one folder per game mode. A map lives in the folder of the first game mode listed in its `GameModes=` entry in `INI/MPMaps.ini`. `Maps/Custom` is for user maps.
  - `Resources/Themes` - One folder per client theme. The first entry of `[Themes]` in `Resources/ClientDefinitions.ini` is the default.
  - `Resources/Compatibility` - DirectDraw renderers (`DLL`), their configs (`Configs`) and the Unix launch scripts (`Unix`), as referenced by `Resources/Renderers.ini`.
  - `Map Editor` - The World-Altering Editor (WAE) map editor shipped with the client.
  - `Map Renderer` - The map renderer shipped with the client.
- `Tools` - The npm workspace with the scripts that build, check and publish the package. See [Tools/README.md](Tools/README.md).
  - `VersionFileWriter` - `VersionWriter.exe` and `VersionConfig.ini`, which lists the files the updater delivers.
- `Miscellaneous` - Files that are neither shipped to users nor part of the tools.
  - `UpdateServerScripts` - `preupdateexec` and `updateexec`, the lists of files and folders the updater deletes on users' machines before and after an update.
  - `ClientDevelopment` - `Directory.Build.Game.YR.props`, for building the `xna-cncnet-client` against this repository (see Development above).
  - `LauncherIcon` - The launcher icon and a note on replacing it by hand.
- `Documentation` - [Onboarding guide](Documentation/Onboarding.md), [deployments](Documentation/Deployments.md) and [forced options](Documentation/ForcedOptions.md).
- `GameAssets` - Game assets used by CnCNet. Every child directory with a `.pack` extension is packed at build time into a `*.mix` archive; top-level archives are written to `ClientFiles`.

`VersionConfig.ini`, `preupdateexec` and `updateexec` are copied into `ClientFiles` at build time by `npm run version-writer`, because the update server expects them next to the client files. Edit the originals, not the copies.

### Deployments

[Documentation](Documentation/Deployments.md)

## Sponsored by
<a href="https://www.digitalocean.com/?refcode=337544e2ec7b&utm_campaign=Referral_Invite&utm_medium=opensource&utm_source=CnCNet" title="Powered by Digital Ocean" target="_blank">
    <img src="https://opensource.nyc3.cdn.digitaloceanspaces.com/attribution/assets/PoweredByDO/DO_Powered_by_Badge_blue.svg" width="201px" alt="Powered By Digital Ocean" />
</a>
