import { ReleaseAssetUploaderService } from './service/release-asset-uploader.service.ts';

ReleaseAssetUploaderService.run() //
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
