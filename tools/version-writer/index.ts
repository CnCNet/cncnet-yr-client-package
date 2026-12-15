import { VersionWriterService } from './service/version-writer.service.ts';

try {
    await VersionWriterService.run();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
