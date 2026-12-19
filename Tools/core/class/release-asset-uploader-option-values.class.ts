import { AbstractOptionValues } from './abstract-option-values.class.ts';

export class ReleaseAssetUploaderOptionValues extends AbstractOptionValues {
    assetPath!: string;
    assetName!: string;

    static parse(): ReleaseAssetUploaderOptionValues {
        const values = this.parseOptions('release-asset-uploader', ['assetName', 'assetPath']);
        return Object.assign(new ReleaseAssetUploaderOptionValues(), values);
    }
}
