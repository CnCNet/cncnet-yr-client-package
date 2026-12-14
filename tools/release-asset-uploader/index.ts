import { ReleaseAssetUploaderService } from './service/release-asset-uploader.service.ts';

try {
    await ReleaseAssetUploaderService.run();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
