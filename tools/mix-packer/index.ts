import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';

import MixArchive from './mix/mix-archive.ts';
import * as packFiles from './pack-files.ts';

function getOptions() {
    const { values } = parseArgs({
        options: {
            inDir: {
                type: 'string',
                short: 'i',
            },
            outDir: {
                type: 'string',
                short: 'o',
            },
        },
    });

    if (!values.inDir || !values.outDir) {
        throw new Error(
            'Missing required arguments: --inDir and --outDir\nExample: npm run mix-packer -- --inDir /path/to/game-assets --outDir /path/to/package',
        );
    }

    return {
        inDir: path.resolve(values.inDir),
        outDir: path.resolve(values.outDir),
    };
}

function main() {
    const { inDir, outDir } = getOptions();
    const targets = packFiles.getPackTargets(inDir, outDir);

    console.log(`Packing MIX files from '${inDir}' to '${outDir}'`);
    fs.mkdirSync(outDir, { recursive: true });

    for (const { files, destination } of targets) {
        new MixArchive(files).save(destination);
    }
}

try {
    main();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
