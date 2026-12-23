#!/usr/bin/env node

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { LadderMapsSyncService, LadderSyncError } from './service/ladder-maps-sync.service.ts';

async function main() {
    const { values: options } = parseArgs({
        options: {
            ladder: { type: 'string' },
            'dry-run': { type: 'boolean', default: false },
            report: { type: 'string' },
            'prune-orphans': { type: 'boolean', default: false },
            help: { type: 'boolean', short: 'h' },
            version: { type: 'boolean', short: 'V' },
        },
    });

    if (options.version) {
        console.log('2.0.0');
        return;
    }

    if (options.help) {
        console.log(`Usage: ladder-maps-sync [options]

Synchronize ladder maps from CnCNet API to local client package

Options:
  -V, --version    output the version number
  --ladder <name>  Sync specific ladder (e.g., RA2, YR, ra2-2v2, blitz, blitz-2v2)
  --dry-run        Preview changes without modifying the package (ZIPs are still fetched into .temp)
  --report <file>  Write a JSON report of all actions and results
  --prune-orphans  Delete untracked old copies only listed under ladder GameModes
  -h, --help       display help for command`);
        return;
    }

    const dryRun = options['dry-run'];
    const ladderFilter = options.ladder || null;

    if (dryRun) {
        console.log('=== DRY RUN MODE ===');
        console.log('No package files will be modified. This is a preview only.\n');
    }

    console.log('Starting Ladder Maps Sync...\n');

    const service = new LadderMapsSyncService(dryRun, options['prune-orphans']);
    const results = await service.syncAllLadders(ladderFilter).catch((error: unknown) => {
        if (error instanceof LadderSyncError) return error.results;
        throw error;
    });
    const lineEndings = service.getLineEndingsResult();

    const problems = [...results.entries()]
        .filter(([, r]) => r.failedDownloads.length > 0 || r.errors.length > 0)
        .map(([name]) => name);
    if (lineEndings.mismatched.length > 0) {
        problems.push('line endings');
    }

    if (options.report) {
        const reportPath = resolve(process.env.INIT_CWD ?? process.cwd(), options.report);
        const report = {
            dryRun,
            ladderFilter,
            finishedAt: new Date().toISOString(),
            success: problems.length === 0,
            pools: Object.fromEntries(
                [...results.entries()].map(([name, r]) => [name, { ...r, errors: r.errors.map((e) => e.message) }]),
            ),
            lineEndings,
        };
        writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf-8');
        console.log(`Report written to: ${reportPath}`);
    }

    console.log('=== Summary ===');
    for (const [name, r] of results) {
        console.log(
            `${name}: total=${r.totalMapsInLadder} upToDate=${r.existingMaps} adopted=${r.adoptedMaps} ` +
                `new=${r.downloadedMaps} updated=${r.updatedMaps} deleted=${r.deletedMaps} ` +
                `untracked=${r.untrackedMaps} orphans=${r.orphanFiles.length} pruned=${r.prunedMaps} duplicates=${r.duplicates.length} similar=${r.similarMaps.length} ` +
                `failed=${r.failedDownloads.length} errors=${r.errors.length}`,
        );
    }
    console.log(
        `line endings: byteExact=${lineEndings.byteExact.length} added=${lineEndings.added.length} ` +
            `removed=${lineEndings.removed.length} restored=${lineEndings.rewritten.length} mismatched=${lineEndings.mismatched.length}`,
    );

    const ladderCopies = [...results].flatMap(([pool, r]) => r.ladderCopies.map((copy) => ({ pool, ...copy })));
    if (ladderCopies.length > 0) {
        console.warn(`\n=== Ladder pools to update (${ladderCopies.length}) ===`);
        console.warn(
            'These ladder maps are copies of a map the client already has. Ask the ladder admins to upload the client file, unmodified, to that map ID:',
        );
        for (const copy of ladderCopies) {
            const usedBy = copy.usedBy.length ? `, same file as ${copy.usedBy.map((u) => u.pool).join(', ')}` : '';
            const hash = copy.useHash ? ` (SHA-1 ${copy.useHash}${usedBy})` : '';
            const note = copy.kind === 'same' ? 'plays the same' : 'similar, check the differences first';
            console.warn(
                `  [LADDER] ${copy.pool}: "${copy.mapName}" (map ID ${copy.mapId}) uses ${copy.file} -> upload ${copy.useFile}${hash}; ${note}`,
            );
        }
    }

    if (problems.length > 0) {
        console.error(`\n[FAILED] Problems in: ${problems.join(', ')}. See the log above.`);
        process.exitCode = 1;
        return;
    }

    console.log(
        dryRun ? '\nDry run complete. Run without --dry-run to apply changes.' : '\nSync completed successfully!',
    );
}

try {
    await main();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
