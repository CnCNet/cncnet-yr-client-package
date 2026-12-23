import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';

import { getGameProfile } from './game-profiles.ts';
import MixArchive, { type MixOptions } from './mix/mix-archive.ts';
import { getNameIdAlgorithm } from './mix/name-format.ts';
import * as packFiles from './pack-files.ts';

function getOptions() {
    const { values } = parseArgs({
        options: {
            game: { type: 'string', short: 'g', default: 'yr' },
            inDir: { type: 'string', short: 'i' },
            outDir: { type: 'string', short: 'o' },
            xccGameId: { type: 'string' },
            nameFormat: { type: 'string' },
            layout: { type: 'string' },
            'no-lmd': { type: 'boolean', default: false },
        },
    });

    if (!values.inDir || !values.outDir) {
        throw new Error('Missing required arguments: --inDir and --outDir.');
    }

    const profile = getGameProfile(values.game);
    const xccGameId = values.xccGameId ?? String(profile.xccGameId);
    if (!/^\d+$/.test(xccGameId) || Number(xccGameId) > 255) {
        throw new Error('Invalid --xccGameId. Use an integer from 0 to 255.');
    }
    const requestedLayout = values.layout ?? profile.layout;
    const layout = profile.supportedLayouts.find((value) => value === requestedLayout);
    if (!layout) {
        throw new Error(
            `Invalid --layout '${requestedLayout}' for --game ${profile.id}. Supported layouts: ${profile.supportedLayouts.join(', ')}.`,
        );
    }

    const options: MixOptions = {
        xccGameId: Number(xccGameId),
        nameIdAlgorithm: getNameIdAlgorithm(values.nameFormat ?? profile.nameFormat),
        layout,
        includeLmd: !values['no-lmd'],
    };
    return {
        inDir: path.resolve(values.inDir),
        outDir: path.resolve(values.outDir),
        options,
    };
}

function main() {
    const { inDir, outDir, options } = getOptions();
    const targets = packFiles.getPackTargets(inDir, outDir);

    console.log(`Packing ${options.layout} MIX files from '${inDir}' to '${outDir}'`);
    fs.mkdirSync(outDir, { recursive: true });

    for (const { files, destination } of targets) {
        new MixArchive(files, options).save(destination);
    }
}

try {
    main();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
