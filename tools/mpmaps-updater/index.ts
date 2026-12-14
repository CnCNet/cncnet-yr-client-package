import { MpMapsUpdaterService } from './service/mpmaps-updater.service.ts';

try {
    await MpMapsUpdaterService.run();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
