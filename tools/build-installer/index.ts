import { BuildInstallerService } from './service/build-installer.service.ts';

try {
    await BuildInstallerService.run();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
