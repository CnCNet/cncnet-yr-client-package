import * as path from 'node:path';

export function createConstants(workingDir: string) {
    const packagePath = path.resolve(workingDir);
    const mapsPath = path.resolve(packagePath, 'Maps');
    const yrMapsPath = path.resolve(mapsPath, `Yuri's Revenge`);
    const iniPath = path.resolve(packagePath, 'INI');
    const mpMapsIniPath = path.resolve(iniPath, 'MPMaps.ini');
    const updateExecPath = path.resolve(packagePath, 'updateexec');
    const ladderMapsMetadataPath = path.resolve(
        packagePath,
        '..',
        'tools',
        'ladder-maps-sync',
        'ladder-maps-metadata.json',
    );

    return {
        regex: {
            // some maps have bad Briefing values in this format
            badBriefing: /^Brief:(ALL|TRN)\d{2}(md)?$/,
            enemyHouse: /^(\d+,\d+,\d+)\s*;?.*$'/,
            // this is the "ideal" map name: "[4] Awesome Map"
            mapName: /^\[\d\] \S.+$/,
        },
        paths: {
            package: packagePath,
            maps: mapsPath,
            yrMaps: yrMapsPath,
            ini: iniPath,
            mpMapsIni: mpMapsIniPath,
            updateExec: updateExecPath,
            ladderMapsMetadata: ladderMapsMetadataPath,
        },
        newMapSectionWhitelist: [
            'Name',
            'Description',
            'Author',
            'GameModes',
            'MinPlayers',
            'MaxPlayers',
            'EnforceMaxPlayers',
            'Briefing',
            'ForceRandomStartLocations',
            'Size',
            'LocalSize',
            'Waypoint.*',
            'TeamStartMapping.*',
        ],
        maxWaypoints: 8,
        // MPMaps.ini key of the directory whose top-level maps ladder-maps-sync manages
        // (ladder-maps-sync config: settings.mapsDirectory)
        ladderMapsDirKey: `Maps\\Yuri's Revenge`,
        // Map files (RA2 era) declare GameModes the client doesn't have. Lowercase name -> client GameMode.
        // ('standard' -> 'Battle' is applied separately.) Other unknown GameModes of ladder maps are dropped.
        gameModeNames: {
            meatgrind: 'Meat Grinder',
            navalwar: 'Naval War',
        } as Record<string, string>,
        updateExecSections: {
            deleteFile: 'Delete',
            deleteFolder: 'DeleteFolder',
        },
    };
}
