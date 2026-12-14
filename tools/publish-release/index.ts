import { PublishReleaseService } from './services/publish-release.service.ts';

PublishReleaseService.run() //
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
