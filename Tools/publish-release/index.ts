import { PublishReleaseService } from './services/publish-release.service.ts';

try {
    await PublishReleaseService.run();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
