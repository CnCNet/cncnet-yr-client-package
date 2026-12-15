#!/usr/bin/env node

import { parseArgs } from 'node:util';

import { LadderMapsSyncService } from './service/ladder-maps-sync.service.ts';

async function main() {
    const { values: options } = parseArgs({
        options: {
            ladder: { type: 'string' },
            'dry-run': { type: 'boolean', default: false },
            force: { type: 'boolean' },
            help: { type: 'boolean', short: 'h' },
            version: { type: 'boolean', short: 'V' },
        },
    });

    if (options.version) {
        console.log('1.0.0');
        return;
    }

    if (options.help) {
        console.log(`Usage: ladder-maps-sync [options]

Synchronize ladder maps from CnCNet API to local client package

Options:
  -V, --version    output the version number
  --ladder <name>  Sync specific ladder (e.g., blitz, ra2, yr, blitz-2v2)
  --dry-run        Preview changes without making them
  --force          Force redownload of all maps (not yet implemented)
  -h, --help       display help for command`);
        return;
    }

    const dryRun = options['dry-run'];
    const ladderFilter = options.ladder || null;

    if (dryRun) {
        console.log('=== DRY RUN MODE ===');
        console.log('No files will be modified. This is a preview only.\n');
    }

    console.log('Starting Ladder Maps Sync...\n');

    const syncService = new LadderMapsSyncService(dryRun);

    if (options.force) {
        console.log('Note: Force mode is not yet implemented.\n');
    }

    await syncService.syncAllLadders(ladderFilter);

    if (dryRun) {
        console.log('\n=== DRY RUN COMPLETE ===');
        console.log('No files were modified. Run without --dry-run to apply changes.');
    } else {
        console.log('\nSync completed successfully!');
    }
}

try {
    await main();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
