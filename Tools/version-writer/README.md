# Version Writer

This script is simply a wrapper for the `VersionWriter.exe` tool.
It can be executed by simply running `version-writer.bat`.

Runtime behavior:

- On Windows, `VersionWriter.exe` is started directly.
- On Linux, the script first tries `mono`.
- If `mono` is not available, it falls back to `wine` with a local `WINEPREFIX` in `version-writer/.wine`.
- The script requires `--workingDir`. Before `VersionWriter.exe` runs, it copies `Tools/VersionFileWriter/VersionConfig.ini` (as `versionconfig.ini`) and `Miscellaneous/UpdateServerScripts/preupdateexec` and `updateexec` into that directory. These copies are ignored by Git; edit the originals.

`VersionWriter.exe` is called with these arguments:

- `/S` - silent, no prompts
- `<workingDir>` - this is the directory whose `versionconfig.ini` and relative include paths should be used

Example:

`npm run version-writer -- --workingDir /path/to/ClientFiles`

Details on the VersionWriter.exe tool here:
https://github.com/CnCNet/xna-client-versionwriter
