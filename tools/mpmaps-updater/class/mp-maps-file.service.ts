import * as path from 'node:path';

import { IniFile } from './ini-file.class.ts';

export class MpMapsFileService {
    private readonly packagePath: string;
    private readonly mpMapsIniPath: string;

    public constructor(
        packagePath: string,
        mpMapsIniPath: string = path.join(packagePath, 'INI', 'MPMaps.ini'),
    ) {
        this.packagePath = packagePath;
        this.mpMapsIniPath = mpMapsIniPath;
    }

    public async getMpMapsIniFileAsync(): Promise<IniFile> {
        console.log(`Reading MPMaps.ini file from ${this.mpMapsIniPath}`);
        return await IniFile.createAsync(this.mpMapsIniPath, this.packagePath);
    }

    public async getMapKeysAsync(mpMapsIniFile?: IniFile): Promise<string[]> {
        mpMapsIniFile = mpMapsIniFile || (await this.getMpMapsIniFileAsync());
        return mpMapsIniFile.getMultiMapsValues();
    }
}
