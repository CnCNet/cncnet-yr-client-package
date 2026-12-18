import * as path from 'node:path';

export function createConstants(workingDir: string) {
    const packagePath = path.resolve(workingDir);
    const mapsPath = path.resolve(packagePath, 'Maps');
    const iniPath = path.resolve(packagePath, 'INI');
    const mpMapsIniPath = path.resolve(iniPath, 'MPMaps.ini');
    const repoPath = path.resolve(packagePath, '..');
    const updateExecPath = path.resolve(repoPath, 'Miscellaneous', 'UpdateServerScripts', 'updateexec');
    const ladderMapsMetadataPath = path.resolve(
        repoPath,
        'Tools',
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
        updateExecSections: {
            deleteFile: 'Delete',
            deleteFolder: 'DeleteFolder',
        },
    };
}
