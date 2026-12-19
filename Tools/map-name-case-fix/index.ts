import { MapNameCaseFixService } from './service/map-name-case-fix.service.ts';

try {
    await MapNameCaseFixService.run();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
