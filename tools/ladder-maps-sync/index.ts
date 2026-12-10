#!/usr/bin/env node

import { writeFileSync } from 'fs';
import { resolve } from 'path';
import { Command } from 'commander';
import { LadderMapsSyncService } from './service/ladder-maps-sync.service.js';

const program = new Command();

program
  .name('ladder-maps-sync')
  .description('Synchronize ladder maps from CnCNet API to local client package')
  .version('2.0.0')
  .option('--ladder <name>', 'Sync specific ladder (RA2, YR, ra2-2v2, blitz, blitz-2v2)')
  .option('--dry-run', 'Preview changes without modifying the package (ZIPs are still fetched into .temp to show real filenames)')
  .option('--report <file>', 'Write a JSON report of all actions and results to this file')
  .option(
    '--prune-orphans',
    'Also delete untracked old copies that are only listed under ladder GameModes and are not in any pool. Review them in a dry run first.'
  )
  .parse(process.argv);

const options = program.opts();

async function main() {
  const dryRun = Boolean(options.dryRun);
  const ladderFilter = options.ladder || null;

  try {
    if (dryRun) {
      console.log('=== DRY RUN MODE ===');
      console.log('No package files will be modified. This is a preview only.\n');
    }

    console.log('Starting Ladder Maps Sync...\n');

    const service = new LadderMapsSyncService(dryRun, Boolean(options.pruneOrphans));
    const results = await service.syncAllLadders(ladderFilter);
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
          [...results.entries()].map(([name, r]) => [name, { ...r, errors: r.errors.map((e) => e.message) }])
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
          `untracked=${r.untrackedMaps} orphans=${r.orphanFiles.length} pruned=${r.prunedMaps} duplicates=${r.duplicates.length} ` +
          `failed=${r.failedDownloads.length} errors=${r.errors.length}`
      );
    }
    console.log(
      `line endings: byteExact=${lineEndings.byteExact.length} added=${lineEndings.added.length} ` +
        `removed=${lineEndings.removed.length} restored=${lineEndings.rewritten.length} mismatched=${lineEndings.mismatched.length}`
    );

    if (problems.length > 0) {
      console.error(`\n[FAILED] Problems in: ${problems.join(', ')}. See the log above.`);
      process.exit(1);
    }

    console.log(dryRun ? '\nDry run complete. Run without --dry-run to apply changes.' : '\nSync completed successfully!');
    process.exit(0);
  } catch (error) {
    console.error('\n[FATAL ERROR] Sync failed:', error instanceof Error ? error.message : String(error));
    if (error instanceof Error && error.stack) {
      console.error(error.stack);
    }
    process.exit(1);
  }
}

main();
