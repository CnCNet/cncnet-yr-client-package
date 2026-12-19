import { CsfConverterService } from './service/csf-converter.service.ts';

try {
    CsfConverterService.run();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
