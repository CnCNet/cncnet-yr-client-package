import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

/** tools/ladder-maps-sync */
export const TOOL_DIR = dirname(fileURLToPath(import.meta.url));

/** tools */
export const TOOLS_DIR = join(TOOL_DIR, '..');

/** Repository root. Config paths (mapsDirectory, mpMapsIniPath, tempDirectory) are relative to this. */
export const REPO_ROOT = join(TOOL_DIR, '..', '..');
