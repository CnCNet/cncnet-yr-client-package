import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';

import { MpMapsFileService } from 'mpmaps-updater/class/mp-maps-file.service.ts';
interface IMapKeyPairing {
    mapKey: string;
    imageName: string;
}

export class MapNameCaseFixService {
    private mpMapsFileService: MpMapsFileService;
    private mapDirectoryFiles: string[] = [];
    private mapDirectoryFilesLower: string[] = [];
    private mapsPath: string;

    private readonly workingDir: string;

    public constructor(workingDir: string) {
        this.workingDir = path.resolve(workingDir);
        this.mapsPath = path.join(this.workingDir, 'Maps');
        this.mpMapsFileService = new MpMapsFileService(this.workingDir);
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
                'Missing required argument: --workingDir\nExample: npm run map-name-case-fix -- --workingDir /path/to/ClientFiles',
            );
        }

        return new MapNameCaseFixService(values.workingDir).run();
    }

    private async run(): Promise<void> {
        // scan MPMaps.ini file for eligible maps
        // compare keys found in MPMaps.ini to filenames for *.map and *.png files
        this.loadMapDirectoryFiles();
        const invalidMapPairings: IMapKeyPairing[] = (await this.mpMapsFileService.getMapKeysAsync())
            .map((mapKey) => this.getInvalidMapPairing(mapKey))
            .filter((pairing) => !!pairing);

        invalidMapPairings.forEach((pairing) => this.fixInvalidMapKey(pairing));
        console.log(`processed ${invalidMapPairings.length} invalid map(s)`);
    }

    private fixInvalidMapKey(mapKeyPairing: IMapKeyPairing): void {
        const mapFilePreviewImg = this.getMapKeyImagePath(mapKeyPairing.mapKey);

        const oldName = mapKeyPairing.imageName;
        const newName = mapFilePreviewImg;

        // console.log('fix', oldName, newName);

        fs.renameSync(oldName, newName);
    }

    private loadMapDirectoryFiles(): void {
        this.mapDirectoryFiles = this.readDir(this.mapsPath);
        this.mapDirectoryFilesLower = this.mapDirectoryFiles.map((f) => f.toLowerCase());
    }

    private readDir(filePath: string): Array<string> {
        const files: Array<string> = [];
        for (const f of fs.readdirSync(filePath, { withFileTypes: true })) {
            if (f.isFile()) {
                files.push(path.join(filePath, f.name));
                continue;
            }

            files.push(...this.readDir(path.join(filePath, f.name)));
        }

        return files;
    }

    private getInvalidMapPairing(mapKey: string): IMapKeyPairing | null {
        const mapFilePreviewImg = this.getMapKeyImagePath(mapKey);
        if (this.mapDirectoryFiles.includes(mapFilePreviewImg)) return null;

        const index = this.mapDirectoryFilesLower.indexOf(mapFilePreviewImg.toLowerCase());
        const imageName = this.mapDirectoryFiles[index];
        return imageName === undefined ? null : { mapKey, imageName };
    }

    private getMapKeyImagePath(mapKey: string): string {
        // A map key is the map's path relative to the working directory, e.g. Maps\Battle\hillbtwn
        const mapFileBase = path.join(this.workingDir, ...mapKey.split('\\'));
        return `${mapFileBase}.png`;
    }
}
