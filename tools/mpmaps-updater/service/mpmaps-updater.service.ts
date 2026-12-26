import * as fsPromises from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { parse as parseIni, stringify } from 'js-ini';
import type { IIniObject, IIniObjectSection } from 'js-ini';

import type { IniFile } from '#/class/ini-file.class.ts';
import { MpMapsFileService } from '#/class/mp-maps-file.service.ts';
import { createConstants } from '#/constants.ts';
import type { ISortedMapSection } from '#/interface/sorted-map-section.interface.ts';
import { MapLoaderService } from './map-loader.service.ts';

import type {
    LadderMapsMetadataFile,
    LegacyLadderMapMetadataV1,
} from 'ladder-maps-sync/interface/ladder-maps-metadata.interface.ts';

type LadderMapsMetadata = LadderMapsMetadataFile | { maps: Record<string, LegacyLadderMapMetadataV1> };

function isIniSection(value: unknown): value is IIniObjectSection {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class MpMapsUpdaterService {
    private constants: ReturnType<typeof createConstants>;

    private mpMapsIniFileService: MpMapsFileService;
    private mapLoaderService: MapLoaderService;
    private ladderMapsMetadataCache: LadderMapsMetadata | null = null;
    /** GameModes the client defines: MPMaps.ini [GameModes] values and [GameModeAliases] keys */
    private definedGameModes = new Set<string>();

    constructor(workingDir: string) {
        this.constants = createConstants(workingDir);
        this.mpMapsIniFileService = new MpMapsFileService(this.constants.paths.package);
        this.mapLoaderService = new MapLoaderService(this.constants.paths.package, this.constants.paths.maps);
    }

    public static run(): Promise<void> {
        const { values } = parseArgs({
            options: {
                workingDir: {
                    type: 'string',
                    short: 'w',
                },
            },
        });

        if (!values.workingDir) {
            throw new Error(
                'Missing required argument: --workingDir\nExample: npm run mpmaps-updater -- --workingDir /path/to/package',
            );
        }

        return new MpMapsUpdaterService(values.workingDir).run();
    }

    /**
     * @private
     */
    private async run(): Promise<void> {
        console.log('MPMaps.ini updater');
        await this.checkForRequiredFilesAsync();

        const mpMapsIniFile: IniFile = await this.mpMapsIniFileService.getMpMapsIniFileAsync();
        this.definedGameModes = this.getDefinedGameModes(mpMapsIniFile);
        const mapIniFiles: IniFile[] = await this.mapLoaderService.getMapIniFilesAsync();
        await this.mergeMapsKeys(mpMapsIniFile, mapIniFiles);

        await mpMapsIniFile.writeAsync();
    }

    /**
     * This merges the map data from .map files and the MPMaps.ini file.
     * @param mpMapsIniFile the MPMaps.ini file to merge
     * @param mapIniFiles the list of maps found on the system
     * @private
     */
    private async mergeMapsKeys(mpMapsIniFile: IniFile, mapIniFiles: IniFile[]): Promise<void> {
        console.log('Merging MPMaps.ini file with .map files');
        const addedMapFiles: IniFile[] = await this.addNewMapIniFiles(mpMapsIniFile, mapIniFiles);
        await this.updateExistingMapSections(mpMapsIniFile, mapIniFiles);
        const removedMapKeys: string[] = await this.removeMissingMaps(mpMapsIniFile, mapIniFiles);
        await this.clearDeleteEntriesOfExistingMaps(mapIniFiles);
        this.updateMultiMaps(mpMapsIniFile, addedMapFiles, removedMapKeys);
    }

    /**
     * updateexec [Delete] keeps the files of every map ever removed, and the client deletes them after each
     * update. When a map with the same filename is added back (e.g. a ladder map returning to a pool), its
     * old entries would delete the new file from players' installs, so they are removed here.
     */
    private async clearDeleteEntriesOfExistingMaps(mapIniFiles: IniFile[]): Promise<void> {
        const existing = new Set(
            mapIniFiles
                .flatMap((m) => [`${m.getMpMapsKey()}.map`, `${m.getMpMapsKey()}.png`])
                .map((f) => f.toLowerCase()),
        );
        const updateExecIniFile = await this.getUpdateExecIniFile();
        const deleteFiles = updateExecIniFile[this.constants.updateExecSections.deleteFile] as string[];
        const kept = deleteFiles.filter((file) => !existing.has(file.trim().toLowerCase()));
        if (kept.length === deleteFiles.length) {
            return;
        }

        for (const file of deleteFiles.filter((f) => !kept.includes(f))) {
            console.log(`Removing '${file}' from updateexec [Delete]: the map exists again`);
        }
        updateExecIniFile[this.constants.updateExecSections.deleteFile] = kept;
        await this.writeUpdateExecIniFile(updateExecIniFile);
    }

    private updateMultiMaps(mpMapsIniFile: IniFile, addedMapIniFiles: IniFile[], removedMapKeys: string[]): void {
        const addedMapKeys = addedMapIniFiles.map((m) => m.getMpMapsKey());
        const allMapKeys = mpMapsIniFile
            // get all existing map keys from [MultiMaps]
            .getMultiMapsValues()
            // filter out those that were removed
            .filter((mpMapKey) => removedMapKeys.indexOf(mpMapKey) === -1)
            // add new ones
            .concat(addedMapKeys);

        // This is the property of each map that we sort on when ordering them in the [MultiMaps] section.
        // This will also dictate how they are default sorted in the client game lobby.
        const sortKey: string = 'Description';
        const sortedMapSections: ISortedMapSection[] = allMapKeys
            .map((mapKey): ISortedMapSection | null => {
                const section = mpMapsIniFile.getSection(mapKey);
                if (!isIniSection(section)) {
                    return null;
                }

                // create simple array of objects for each map key and the map section in the MPMaps.ini file
                return {
                    mapKey,
                    section,
                };
            })
            .filter((mapSection): mapSection is ISortedMapSection => mapSection !== null)
            .filter((m, index, allMaps) => {
                // create unique array
                return allMaps.findIndex((_m) => _m.mapKey === m.mapKey) === index;
            })
            .sort((mapObjA, mapObjB) => {
                // sort the simple array by "sortKey" above
                const valueA = mapObjA.section[sortKey];
                const valueB = mapObjB.section[sortKey];
                if (valueA === valueB) return 0;
                return String(valueA) > String(valueB) ? 1 : -1;
            });

        // Use the map path as the key to produce stable, minimal diffs.
        // The CnCNet client reads all keys in [MultiMaps] regardless of format —
        // they do not need to be sequential integers.
        const multiMapsSection: { [key: string]: string } = {};
        for (const sortedMap of sortedMapSections) {
            multiMapsSection[sortedMap.mapKey] = sortedMap.mapKey;
        }

        mpMapsIniFile.setMultiMapsSection(multiMapsSection);
    }

    private getNewMapSection(mapIniFile: IniFile): Promise<IIniObjectSection> {
        const newSection: IIniObjectSection = Object.assign(
            {},
            this.getOptionalIniSection(mapIniFile.getMapSection()),
            this.getOptionalIniSection(mapIniFile.getBasicSection()),
        );
        Object.assign(newSection, this.getStartWaypoints(mapIniFile));

        return this.normalizeSection(mapIniFile, newSection);
    }

    /**
     * MPMaps.ini Waypoint<n> values for a map's start locations: waypoints 0 .. NumberStartingPoints-1
     * (default constants.maxWaypoints) from its [Waypoints] section.
     */
    private getStartWaypoints(mapIniFile: IniFile): IIniObjectSection {
        const headerSection = this.getOptionalIniSection(mapIniFile.getHeaderSection());
        const rawMaxWaypoints = headerSection['NumberStartingPoints'];
        const parsedMaxWaypoints =
            typeof rawMaxWaypoints === 'string' ? Number.parseInt(rawMaxWaypoints, 10) : Number.NaN;
        const maxWaypoints =
            Number.isFinite(parsedMaxWaypoints) && parsedMaxWaypoints > 0
                ? parsedMaxWaypoints
                : this.constants.maxWaypoints;
        const waypoints = this.getOptionalIniSection(mapIniFile.getWaypointsSection());
        const result: IIniObjectSection = {};
        for (let i = 0; i < maxWaypoints; i++) {
            const waypoint = waypoints[String(i)];
            if (typeof waypoint === 'string') {
                result[`Waypoint${i}`] = waypoint;
            }
        }
        return result;
    }

    /** MaxPlayers of a ladder map. Its [Basic] MaxPlayer can be wrong (e.g. 1 in a 2 player map). */
    private countStartWaypoints(section: IIniObjectSection): number {
        return Object.keys(section).filter((key) => /^Waypoint\d+$/.test(key)).length;
    }

    /**
     * Ladder maps are rewritten by ladder-maps-sync when a pool gets a new version, so the fields MPMaps.ini
     * copies from the map file (and the client uses to place start locations on the preview) must follow it:
     * Size, LocalSize, the start waypoints and MaxPlayers. Other fields (Description, GameModes, ...) are left alone.
     * @returns true if the section changed
     */
    private refreshMapGeometry(mapIniFile: IniFile, mpMapsKey: string, section: IIniObjectSection): boolean {
        const mapSection = this.getOptionalIniSection(mapIniFile.getMapSection());
        const fresh: IIniObjectSection = {};
        for (const key of ['Size', 'LocalSize']) {
            if (typeof mapSection[key] === 'string') {
                fresh[key] = mapSection[key];
            }
        }
        Object.assign(fresh, this.getStartWaypoints(mapIniFile));
        const startCount = this.countStartWaypoints(fresh);
        if (startCount > 0) {
            fresh['MaxPlayers'] = String(startCount);
        }

        const changes: string[] = [];
        for (const key of Object.keys(section)) {
            if (/^Waypoint\d+$/.test(key) && !(key in fresh)) {
                changes.push(`${key}: ${section[key]} -> (removed)`);
                delete section[key];
            }
        }
        for (const [key, value] of Object.entries(fresh)) {
            if (section[key] !== value) {
                changes.push(`${key}: ${section[key] ?? '(none)'} -> ${value}`);
                section[key] = value;
            }
        }

        if (changes.length > 0) {
            console.log(`  Updated '${mpMapsKey}' from its map file: ${changes.join('; ')}`);
        }
        return changes.length > 0;
    }

    /**
     * Clean up map description by removing version info and redundant suffixes
     * Examples (ladder maps):
     *   "[4] Village Swing v0.9 blitz QM (no preview)" -> "[4] Village Swing"
     *   "[4] Tubac v3 - Blitz 2v2" -> "[4] Tubac"
     *   "Boom v2" -> "Boom"
     * Examples (non-ladder maps):
     *   "[4] Custom Map v0.9 (no preview)" -> "[4] Custom Map v0.9"
     */
    private cleanDescription(description: string, isLadderMap: boolean = false): string {
        let cleaned = description;

        // Remove version info (v0.9, v3, v12.8, etc.) and everything after it
        // Only for ladder maps - preserve version info for custom/regular maps
        if (isLadderMap) {
            cleaned = cleaned.replace(/\s+v\d+(\.\d+)*.*$/i, '');
        }

        // Remove common ladder/mode suffixes (case insensitive)
        // Remove "- Blitz 2v2", "- blitz", etc.
        cleaned = cleaned.replace(/\s*-?\s*(blitz\s*(2v2)?|qm|ladder)\s*$/gi, '');

        // Remove parenthetical notes at the end (e.g., "(no preview)")
        cleaned = cleaned.replace(/\s*\([^)]*\)\s*$/g, '');

        // Remove "blitz" or "Blitz" in the middle or end (not part of the actual map name)
        // But be careful not to remove it if it's part of the core name
        cleaned = cleaned.replace(/\s+(blitz|qm|ladder)\s*$/gi, '');

        // Clean up multiple spaces and trim
        cleaned = cleaned.replace(/\s+/g, ' ').trim();

        // Remove trailing punctuation like " -" or ","
        cleaned = cleaned.replace(/[\s\-,]+$/, '');

        return cleaned;
    }

    private async normalizeSection(mapIniFile: IniFile, newSection: IIniObjectSection): Promise<IIniObjectSection> {
        console.log('Normalizing new map section');
        const gameMode = this.getRequiredSectionValue(mapIniFile, newSection, 'GameMode');
        const maxPlayer = this.getRequiredSectionValue(mapIniFile, newSection, 'MaxPlayer');
        const name = this.getRequiredSectionValue(mapIniFile, newSection, 'Name');

        // Determine if this is a ladder map
        const mpMapsKey = mapIniFile.getMpMapsKey();
        const isLadderMap = (await this.getLadderGameModes(mpMapsKey)).desired.length > 0;

        // map files declare this as 'GameMode'. MPMaps.ini declares this as 'GameModes'.
        newSection['GameModes'] = gameMode.replace(/standard/gi, 'Battle');
        newSection['MinPlayers'] = 1; //allow 1 person to launch the game, to practice/preview the map (this is existing behavior from previous script)
        newSection['MaxPlayers'] = (isLadderMap && String(this.countStartWaypoints(newSection) || '')) || maxPlayer;
        newSection['EnforceMaxPlayers'] = 'True';
        newSection['Description'] = this.cleanDescription(name, isLadderMap);
        delete newSection['Name'];

        // only pull properties that we've whitelisted
        for (const key of Object.keys(newSection)) {
            if (!this.constants.newMapSectionWhitelist.find((item) => new RegExp(`^${item}$`).test(key))) {
                delete newSection[key];
            }
        }

        this.normalizeGameModes(newSection);

        // Apply ladder GameModes from ladder-maps-sync metadata
        await this.applyLadderGameModes(mpMapsKey, newSection);

        return Object.fromEntries(Object.entries(newSection).sort(([a], [b]) => (a > b ? 1 : -1)));
    }

    private getRequiredSectionValue(mapIniFile: IniFile, section: IIniObjectSection, key: string): string {
        const value = section[key];
        if (typeof value === 'string' && value.trim()) {
            return value;
        }

        throw new Error(
            `Map '${mapIniFile.getPackageRelativePath()}' is missing required '${key}' metadata in its [Basic] or [Map] section.`,
        );
    }

    private normalizeGameModes(section: IIniObjectSection): void {
        const gameModesValue = section['GameModes'];
        const gameModes = typeof gameModesValue === 'string' ? gameModesValue.split(',') : [];
        section['GameModes'] = gameModes.map((mode) => this.normalizeGameMode(mode)).join(',');
    }

    private getOptionalIniSection(value: unknown): IIniObjectSection {
        return isIniSection(value) ? value : {};
    }

    private normalizeGameMode(gameMode: string): string {
        const normalized = gameMode
            .split(/\s+/)
            .map((a) => `${a.slice(0, 1).toUpperCase()}${a.slice(1)}`)
            .join(' ');
        return this.constants.gameModeNames[normalized.trim().toLowerCase()] ?? normalized;
    }

    private getDefinedGameModes(mpMapsIniFile: IniFile): Set<string> {
        const modes = new Set<string>();
        const gameModes = this.getOptionalIniSection(mpMapsIniFile.getSection('GameModes'));
        for (const value of Object.values(gameModes)) {
            if (typeof value === 'string' && value.trim()) {
                modes.add(value.trim());
            }
        }
        const aliases = this.getOptionalIniSection(mpMapsIniFile.getSection('GameModeAliases'));
        for (const key of Object.keys(aliases)) {
            modes.add(key.trim());
        }
        return modes;
    }

    /**
     * Works out which ladder GameModes a map should have, from tools/ladder-maps-sync/ladder-maps-metadata.json.
     *
     * desired: GameModes of every ladder pool the map file belongs to.
     * managed: GameModes of pools that ladder-maps-sync has synced. A managed GameMode on a map
     *          that is not in that pool is stale and gets removed.
     *
     * Only top-level files in the ladder maps directory (constants.ladderMapsDirKey) are ladder-managed.
     */
    private async getLadderGameModes(mpMapsKey: string): Promise<{ desired: string[]; managed: Set<string> }> {
        const metadata = await this.loadLadderMapsMetadata();
        const separator = mpMapsKey.lastIndexOf('\\');
        const dirKey = separator >= 0 ? mpMapsKey.slice(0, separator) : '';
        const filename = mpMapsKey.slice(separator + 1);
        const isLadderDir = dirKey.toLowerCase() === this.constants.ladderMapsDirKey.toLowerCase();

        const managed = new Set<string>(
            metadata && 'syncedPools' in metadata
                ? Object.values(metadata.syncedPools).map((pool) => pool.gameMode)
                : [],
        );

        const desired: string[] = [];
        const entry = isLadderDir ? metadata?.maps?.[filename] : undefined;
        if (entry && 'pools' in entry) {
            for (const pool of Object.values(entry.pools)) {
                if (!desired.includes(pool.gameMode)) {
                    desired.push(pool.gameMode);
                }
            }
        } else if (entry?.gameMode) {
            desired.push(entry.gameMode); // v1 metadata
        }

        // Legacy filename fallback for Blitz pools that have never been synced
        if (desired.length === 0 && isLadderDir) {
            const fallback = /^blitz_.+_2v2$/i.test(filename)
                ? 'Blitz 2v2'
                : /^blitz_.+/i.test(filename)
                  ? 'Blitz'
                  : null;
            if (fallback && !managed.has(fallback)) {
                desired.push(fallback);
            }
        }

        return { desired, managed };
    }

    /**
     * Sets a section's ladder GameModes. Blitz maps get only their Blitz GameMode(s); other ladder
     * maps keep their regular GameModes (Battle, ...) plus their ladder GameModes. Managed ladder
     * GameModes the map no longer belongs to are removed.
     * @returns true if GameModes changed
     */
    private async applyLadderGameModes(mpMapsKey: string, section: IIniObjectSection): Promise<boolean> {
        const { desired, managed } = await this.getLadderGameModes(mpMapsKey);
        const currentValue = typeof section['GameModes'] === 'string' ? section['GameModes'] : '';
        const current = currentValue
            .split(',')
            .map((g) => g.trim())
            .filter(Boolean);

        let next: string[];
        if (desired.length > 0 && desired.every((mode) => mode.startsWith('Blitz'))) {
            next = [...desired];
        } else {
            let kept = current;
            if (desired.length > 0 && this.definedGameModes.size > 0) {
                // A ladder map's own [Basic] GameMode can name modes the client doesn't have
                // ("RA2 Ladder Maps", "SFJ", "Nukewar", ...); the client would show each as a new lobby mode.
                // Keep only defined GameModes and ladder pool GameModes.
                kept = [];
                for (const mode of current) {
                    const name = this.constants.gameModeNames[mode.toLowerCase()] ?? mode;
                    if (this.definedGameModes.has(name) || managed.has(name) || desired.includes(name)) {
                        kept.push(name);
                    } else {
                        console.warn(`  [WARN] '${mpMapsKey}': dropped GameMode '${mode}' (not a client GameMode)`);
                    }
                }
            }
            next = kept
                .filter((mode) => !managed.has(mode) || desired.includes(mode))
                .filter((mode, i, all) => all.indexOf(mode) === i);
            for (const mode of desired) {
                if (!next.includes(mode)) {
                    next.push(mode);
                }
            }
        }

        if (next.length === 0) {
            console.warn(
                `  [WARN] '${mpMapsKey}' is not in any ladder pool and has no other GameModes; keeping '${currentValue}'`,
            );
            return false;
        }

        if (next.length === current.length && next.every((mode, i) => mode === current[i])) {
            return false; // unchanged (don't reformat spacing in hand-written values)
        }

        const nextValue = next.join(',');

        section['GameModes'] = nextValue;
        console.log(`  Updated '${mpMapsKey}' GameModes: '${currentValue}' -> '${nextValue}'`);
        return true;
    }

    /**
     * Load ladder maps metadata file (if exists)
     * Uses caching to avoid repeated file I/O
     */
    private async loadLadderMapsMetadata(): Promise<LadderMapsMetadata | null> {
        // Return cached metadata if already loaded
        if (this.ladderMapsMetadataCache !== null) {
            return this.ladderMapsMetadataCache;
        }

        try {
            const content = await fsPromises.readFile(this.constants.paths.ladderMapsMetadata, 'utf-8');
            this.ladderMapsMetadataCache = JSON.parse(content);
            return this.ladderMapsMetadataCache;
        } catch (error) {
            // Metadata file doesn't exist or can't be read - that's okay, it's optional
            this.ladderMapsMetadataCache = null;
            return null;
        }
    }

    private async addNewMapIniFiles(mpMapsIniFile: IniFile, mapIniFiles: IniFile[]): Promise<IniFile[]> {
        console.log('Checking for added maps');
        const mpMapKeys = mpMapsIniFile.getMultiMapsValues();
        // find all map files that so not have an entry in MPMaps.ini [MultiMaps] OR do not have a section of their own in MPMaps.ini
        const addedMapIniFiles = mapIniFiles.filter(
            (m) => mpMapKeys.indexOf(m.getMpMapsKey()) === -1 || !mpMapsIniFile.getSection(m.getMpMapsKey()),
        );

        if (!addedMapIniFiles.length) {
            console.log('No maps added');
            return [];
        }

        console.log(`${addedMapIniFiles.length} new map(s) found`);
        for (let addedMapIniFile of addedMapIniFiles) {
            await this.addNewMapIniFile(mpMapsIniFile, addedMapIniFile);
        }

        return addedMapIniFiles;
    }

    private async addNewMapIniFile(mpMapsIniFile: IniFile, mapIniFile: IniFile): Promise<void> {
        console.log(`Adding new map '${mapIniFile.getPackageRelativePath()}'`);
        const newMapSection = await this.getNewMapSection(mapIniFile);

        const mpMapsKey = mapIniFile.getMpMapsKey();
        console.log(`Adding map section to MPMaps.ini: '${mpMapsKey}'`);
        mpMapsIniFile.setMapSection(mpMapsKey, newMapSection);
    }

    /**
     * Update existing map sections with ladder GameModes and cleaned descriptions
     */
    private async updateExistingMapSections(mpMapsIniFile: IniFile, mapIniFiles: IniFile[]): Promise<void> {
        console.log('Checking for existing maps to update');
        const mpMapKeys = mpMapsIniFile.getMultiMapsValues();

        // Find maps that exist in both MPMaps.ini and on disk
        const existingMapFiles = mapIniFiles.filter(
            (mapFile) => mpMapKeys.includes(mapFile.getMpMapsKey()) && mpMapsIniFile.getSection(mapFile.getMpMapsKey()),
        );

        if (!existingMapFiles.length) {
            console.log('No existing maps to update');
            return;
        }

        let updatedCount = 0;

        for (const mapIniFile of existingMapFiles) {
            const mpMapsKey = mapIniFile.getMpMapsKey();
            const section = mpMapsIniFile.getSection(mpMapsKey);

            if (!isIniSection(section)) {
                continue;
            }

            let updated = false;

            // Determine if this is a ladder map
            const isLadderMap = (await this.getLadderGameModes(mpMapsKey)).desired.length > 0;

            // Update Description if needed (clean it)
            const currentDescription = section['Description'];
            if (typeof currentDescription === 'string') {
                const cleanedDescription = this.cleanDescription(currentDescription, isLadderMap);
                if (cleanedDescription !== currentDescription) {
                    section['Description'] = cleanedDescription;
                    updated = true;
                }
            }

            // Add/remove ladder GameModes according to ladder-maps-sync metadata
            if (await this.applyLadderGameModes(mpMapsKey, section)) {
                updated = true;
            }

            if (isLadderMap && this.refreshMapGeometry(mapIniFile, mpMapsKey, section)) {
                updated = true;
            }

            if (updated) {
                mpMapsIniFile.setMapSection(mpMapsKey, section);
                updatedCount++;
            }
        }

        if (updatedCount > 0) {
            console.log(`${updatedCount} existing map(s) updated`);
        } else {
            console.log('No existing maps needed updates');
        }
    }

    /**
     * If .map files are removed from the repo, we must also remove them from the MPMaps.ini file.
     * @param mpMapsIniFile the file to remove maps from
     * @param mapIniFiles the list of maps found on the system
     * @returns the missing map keys
     */
    private async removeMissingMaps(mpMapsIniFile: IniFile, mapIniFiles: IniFile[]): Promise<string[]> {
        console.log('Checking for removed maps');
        const mapKeys = mapIniFiles.map((m) => m.getMpMapsKey());
        const mpMapKeys = mpMapsIniFile.getMultiMapsValues();
        const missingMapKeys = mpMapKeys.filter((mapKey) => mapKeys.indexOf(mapKey) === -1);

        if (!missingMapKeys.length) {
            console.log('No maps removed');
            return [];
        }

        console.log(`${missingMapKeys.length} map(s) being removed`);
        this.removeMissingMapKeys(mpMapsIniFile, mpMapKeys, missingMapKeys);
        await this.addRemovedMapsToUpdateExec(missingMapKeys);

        return missingMapKeys;
    }

    /**
     * If .map files are removed from the repo, we must also remove them from the MPMaps.ini file.
     * @param mpMapsIniFile the file to remove maps from
     * @param currentMapKeys the current maps in the MPMaps.ini file
     * @param missingMapKeys the maps that should be removed from the MPMaps.ini file
     * @private
     */
    private removeMissingMapKeys(mpMapsIniFile: IniFile, currentMapKeys: string[], missingMapKeys: string[]): void {
        for (let missingMapKey of missingMapKeys) {
            currentMapKeys.splice(currentMapKeys.indexOf(missingMapKey), 1);
            console.log(`Clearing map key from MPMaps.ini: '${missingMapKey}'`);
            mpMapsIniFile.deleteMapSection(missingMapKey);
        }
    }

    /**
     * This adds entries to the updateexec file in the [Delete] section for all removed maps
     * @param missingMapKeys the map keys that should be added to the delete list
     */
    private async addRemovedMapsToUpdateExec(missingMapKeys: string[]): Promise<void> {
        const updateExecIniFile = await this.getUpdateExecIniFile();
        const deleteFiles = updateExecIniFile[this.constants.updateExecSections.deleteFile] as string[];
        const keysToAdd = missingMapKeys.map((key) => [`${key}.map`, `${key}.png`]).flat();

        for (let mapKey of keysToAdd) {
            deleteFiles.push(mapKey);
        }

        updateExecIniFile[this.constants.updateExecSections.deleteFile] = deleteFiles;

        await this.writeUpdateExecIniFile(updateExecIniFile);
    }

    /**
     * Get the content of the existing updateexec file.
     */
    private async getUpdateExecIniFile(): Promise<IIniObject> {
        const updateExecContent = await fsPromises.readFile(this.constants.paths.updateExec, {
            encoding: 'utf-8',
        });
        return parseIni(updateExecContent, {
            autoTyping: false,
            dataSections: [
                this.constants.updateExecSections.deleteFile,
                this.constants.updateExecSections.deleteFolder,
            ],
        });
    }

    /**
     * Write out data to the updateexec file
     * @param data the INI object content to write
     */
    private async writeUpdateExecIniFile(data: IIniObject): Promise<void> {
        const updateExecContent = stringify(data, {}).trim();
        await fsPromises.writeFile(this.constants.paths.updateExec, updateExecContent, 'utf8');
    }

    /**
     * There are some files or directories required for this tool.
     * Make sure they exist.
     * @private
     */
    private async checkForRequiredFilesAsync(): Promise<void> {
        console.log('Checking for required files');
        for (const path of [this.constants.paths.maps, this.constants.paths.mpMapsIni]) {
            await this.checkForRequiredFileAsync(path);
        }
    }

    /**
     * Validate that the specified file or directory
     * @param fileOrDirPath The file or directory to check
     * @private
     */
    private async checkForRequiredFileAsync(fileOrDirPath: string): Promise<void> {
        try {
            await fsPromises.access(fileOrDirPath);
        } catch (error) {
            throw new Error(`Unable to access file ${fileOrDirPath}`, { cause: error });
        }
    }
}
