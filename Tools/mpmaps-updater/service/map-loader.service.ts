import * as fsPromises from 'node:fs/promises';
import * as path from 'node:path';

import { IniFile } from '#/class/ini-file.class.ts';

// User maps in Maps/Custom are not shipped and never belong in MPMaps.ini.
const CUSTOM_MAPS_DIRECTORY = 'Custom';

export class MapLoaderService {
    private readonly packagePath: string;
    private readonly mapsPath: string;

    public constructor(packagePath: string, mapsPath: string) {
        this.packagePath = packagePath;
        this.mapsPath = mapsPath;
    }

    public getMapIniFilesAsync(): Promise<IniFile[]> {
        console.log('Reading all .map files');
        return this.getMapFilesFromDirAsync(this.mapsPath);
    }

    private async getMapFilesFromDirAsync(dir: string): Promise<IniFile[]> {
        const maps: IniFile[] = [];
        const dirFiles: string[] = await fsPromises.readdir(dir, {
            encoding: 'utf-8',
        });

        for (const fileOrDir of dirFiles) {
            const fileOrDirPath = path.join(dir, fileOrDir);
            const stats = await fsPromises.stat(fileOrDirPath);
            if (stats.isDirectory()) {
                if (dir === this.mapsPath && fileOrDir === CUSTOM_MAPS_DIRECTORY) continue;
                maps.push(...(await this.getMapFilesFromDirAsync(fileOrDirPath)));
            } else if (this.isMapFile(fileOrDir)) {
                await this.addMapFileAsync(maps, fileOrDirPath);
            }
        }

        return maps;
    }

    private async addMapFileAsync(mapIniFiles: IniFile[], filePath: string): Promise<void> {
        try {
            const mapIniFile = await IniFile.createAsync(filePath, this.packagePath);
            mapIniFiles.push(mapIniFile);
        } catch (e) {
            throw new Error(`Unable to parse map: ${filePath}`, { cause: e });
        }
    }

    private isMapFile(file: string): boolean {
        return file.toLowerCase().endsWith('.map');
    }
}
