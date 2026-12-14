import { ReleaseTagValidatorService } from './service/release-tag-validator.service.ts';

try {
    await ReleaseTagValidatorService.run();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
