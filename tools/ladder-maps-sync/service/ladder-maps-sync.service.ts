import { readdir, readFile, unlink } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';
import { parse as parseIni } from 'js-ini';
import { execSync } from 'child_process';
import type { LadderMap } from '../interface/ladder-map.interface.js';
import type { SyncAction, SyncResult } from '../interface/sync-result.interface.js';
import type { LadderPoolConfig, LadderMapsConfig } from '../interface/config.interface.js';
import { LadderApiService } from './ladder-api.service.js';
import { MapDownloadService } from './map-download.service.js';
import { MapHashService } from './map-hash.service.js';
import { MapExtractionService } from './map-extraction.service.js';
import { ConfigService } from './config.service.js';
import { LadderMapsMetadataService } from './ladder-maps-metadata.service.js';
import { REPO_ROOT, TOOLS_DIR } from '../paths.js';

/** Work left for phase 2 (downloads) after phase 1 (matching) */
interface PendingMap {
  pool: LadderPoolConfig;
  map: LadderMap;
  /** 'update' rewrites `file` in place; 'new' installs a new file */
  kind: 'update' | 'new';
  /** update: file to rewrite. new: preferred filename (e.g. the pool's old, now missing, file) */
  file: string | null;
}

interface PoolRun {
  pool: LadderPoolConfig;
  maps: LadderMap[];
  result: SyncResult;
}

/**
 * Maps content hashes of top-level .map files to their filename (without extension).
 * Each file is indexed under its raw, LF and CRLF hashes, so it matches the ladder API's hash
 * whatever line endings git checked it out with.
 */
class LocalMapIndex {
  private readonly byHash = new Map<string, string>();

  static async build(mapsDir: string, hashService: MapHashService): Promise<LocalMapIndex> {
    const index = new LocalMapIndex();
    const files = (await readdir(mapsDir)).filter((f) => f.toLowerCase().endsWith('.map')).sort();
    for (const file of files) {
      for (const hash of await hashService.computeHashVariants(join(mapsDir, file))) {
        if (!index.byHash.has(hash)) {
          index.byHash.set(hash, file.slice(0, -4));
        }
      }
    }
    return index;
  }

  find(hash: string): string | null {
    return this.byHash.get(hash) ?? null;
  }

  set(file: string, hash: string): void {
    this.remove(file);
    this.byHash.set(hash, file);
  }

  remove(file: string): void {
    for (const [hash, name] of this.byHash) {
      if (name === file) {
        this.byHash.delete(hash);
      }
    }
  }
}

export class LadderMapsSyncService {
  private readonly ladderApiService = new LadderApiService();
  private readonly mapDownloadService = new MapDownloadService();
  private readonly mapHashService = new MapHashService();
  private readonly configService = new ConfigService();
  private readonly metadata = new LadderMapsMetadataService();

  private mapsDir = '';
  private index!: LocalMapIndex;
  private extraction!: MapExtractionService;
  private apiByPool = new Map<string, LadderMap[]>();
  private readonly deletedFiles = new Set<string>();
  private readonly reportedOrphans = new Set<string>();
  private allPoolGameModes = new Set<string>();

  constructor(
    private readonly dryRun: boolean = false,
    private readonly pruneOrphans: boolean = false
  ) {}

  async syncAllLadders(ladderFilter: string | null = null): Promise<Map<string, SyncResult>> {
    const config = await this.configService.loadConfig();
    await this.metadata.load();

    let pools = this.configService.getEnabledLadderPools(config);
    this.allPoolGameModes = new Set(config.ladderPools.map((p) => p.gameMode));
    if (ladderFilter) {
      const filtered = pools.filter((p) => p.name.toLowerCase() === ladderFilter.toLowerCase());
      if (filtered.length === 0) {
        throw new Error(
          `Ladder '${ladderFilter}' not found or not enabled. Available ladders: ${pools.map((p) => p.name).join(', ')}`
        );
      }
      pools = filtered;
      console.log(`Filtering to specific ladder: ${ladderFilter}\n`);
    }

    this.mapsDir = join(REPO_ROOT, config.settings.mapsDirectory);
    if (!existsSync(this.mapsDir)) {
      throw new Error(`Maps directory not found: ${this.mapsDir}`);
    }

    this.extraction = new MapExtractionService(
      this.mapDownloadService,
      this.mapHashService,
      config.settings.mapDatabaseUrl,
      config.settings.mapImageBaseUrl,
      join(REPO_ROOT, config.settings.tempDirectory),
      this.mapsDir,
      config.settings.download.maxRetries,
      config.settings.download.retryDelayMs,
      config.settings.download.timeoutMs,
      config.settings.imageOptimization,
      this.dryRun
    );

    console.log('\n=== Ladder Maps Sync ===\n');
    console.log(`Pools: ${pools.map((p) => `${p.name} (${p.gameMode})`).join(', ')}\n`);

    // Fetch every selected pool up front: shared files need the other pools' hashes.
    const runs: PoolRun[] = [];
    for (const pool of pools) {
      const result = emptyResult();
      runs.push({ pool, maps: [], result });
      console.log(`--- Fetching ${pool.name} ---`);
      try {
        const maps = await this.ladderApiService.fetchLadderMaps(
          pool.apiEndpoint,
          config.settings.download.maxRetries,
          config.settings.download.retryDelayMs,
          config.settings.download.timeoutMs
        );
        if (maps.length === 0) {
          // Treating this as an empty pool would delete or untrack every map in it.
          throw new Error(`API returned 0 maps for ${pool.name}; refusing to sync this pool`);
        }
        runs[runs.length - 1].maps = maps;
        result.totalMapsInLadder = maps.length;
        this.apiByPool.set(pool.name, maps);
      } catch (error) {
        result.errors.push(toError(error));
        console.error(`  [ERROR] ${toError(error).message}`);
      }
    }
    const fetched = runs.filter((r) => r.result.errors.length === 0);

    console.log('\n--- Indexing local maps ---');
    this.index = await LocalMapIndex.build(this.mapsDir, this.mapHashService);

    // Phase 1: match API maps to local files (up to date / adopt / share), decide updates.
    const pending: PendingMap[] = [];
    for (const run of fetched) {
      console.log(`\n--- Matching ${run.pool.name} ---`);
      for (const map of run.maps) {
        const next = await this.matchMap(run, map);
        if (next) {
          pending.push(next);
        }
      }
    }

    // Phase 2: downloads (after every pool had a chance to adopt existing files).
    for (const run of fetched) {
      const work = pending.filter((p) => p.pool === run.pool);
      if (work.length > 0) {
        console.log(`\n--- Downloading ${run.pool.name} (${work.length}) ---`);
      }
      for (const item of work) {
        await this.installMap(run, item);
      }
    }

    // Phase 3: maps that left a pool.
    for (const run of fetched) {
      console.log(`\n--- Checking removed maps: ${run.pool.name} ---`);
      await this.removeLeftMaps(run);
    }

    // Phase 4: MPMaps.ini listings that mpmaps-updater will drop, and orphaned old copies.
    const mpMapsIni = await this.loadMpMapsIni(join(REPO_ROOT, config.settings.mpMapsIniPath));
    const mapsKeyPrefix = config.settings.mapsDirectory.replace(/^package[\\/]/, '').replace(/\//g, '\\') + '\\';
    for (const run of fetched) {
      await this.findStaleListings(run, mpMapsIni, mapsKeyPrefix);
    }

    for (const run of fetched) {
      if (run.result.failedDownloads.length === 0) {
        this.metadata.markPoolSynced(run.pool.name, run.pool.gameMode);
      }
    }

    const results = new Map(runs.map((r) => [r.pool.name, r.result]));
    for (const run of runs) {
      this.printSyncResult(run.pool.name, run.result);
    }

    if (this.dryRun) {
      console.log('\n--- Metadata / MPMaps updater ---');
      console.log('  [DRY RUN] Would save metadata and run: npm run mpmaps-updater');
    } else {
      console.log('\n--- Saving ladder maps metadata ---');
      const written = await this.metadata.save();
      console.log(written ? `  Metadata saved to: ${this.metadata.getMetadataPath()}` : '  Metadata unchanged');

      console.log('\n--- Running MPMaps updater ---');
      this.runMpMapsUpdater();
    }

    console.log('\n=== Sync Complete ===\n');
    return results;
  }

  /** Phase 1 for one API map. Returns pending download work, or null when resolved. */
  private async matchMap(run: PoolRun, map: LadderMap): Promise<PendingMap | null> {
    const { pool, result } = run;
    const mapId = map.map.id;
    const currentFile = this.metadata.findByPoolMapId(pool.name, mapId);

    if (currentFile) {
      const path = this.mapPath(currentFile);
      const fileExists = existsSync(path);

      if (fileExists && (await this.mapHashService.matchesHash(path, map.hash))) {
        this.metadata.addMembership(currentFile, pool.name, mapId, pool.gameMode, map.hash, map.map.name, false);
        result.existingMaps++;
        return null;
      }

      const entry = this.metadata.get(currentFile)!;
      const otherPools = Object.keys(entry.pools).filter((p) => p !== pool.name);
      const othersAgree = otherPools.every(
        (p) => this.apiByPool.get(p)?.find((m) => m.map.id === entry.pools[p].mapId)?.hash === map.hash
      );

      if (fileExists && othersAgree) {
        return { pool, map, kind: 'update', file: currentFile };
      }

      // The file is gone, or other pools still need its current content: stop using it for this pool.
      this.metadata.removeMembership(currentFile, pool.name);
      this.log(run, {
        type: 'detach',
        pool: pool.name,
        mapName: map.map.name,
        file: `${currentFile}.map`,
        detail: fileExists ? `still used by ${otherPools.join(', ')} with different content` : 'file missing on disk',
      });

      if (!fileExists && otherPools.length === 0) {
        return this.adoptOrQueue(run, map, currentFile);
      }
    }

    return this.adoptOrQueue(run, map, null);
  }

  /** Use an existing local file with identical content, otherwise queue a download. */
  private adoptOrQueue(run: PoolRun, map: LadderMap, preferredFile: string | null): PendingMap | null {
    const { pool, result } = run;
    const localFile = this.index.find(map.hash);

    if (localFile) {
      const tracked = this.metadata.get(localFile);
      const otherPools = tracked ? Object.keys(tracked.pools).filter((p) => p !== pool.name) : [];
      this.metadata.addMembership(localFile, pool.name, map.map.id, pool.gameMode, map.hash, map.map.name, !tracked);
      this.log(run, {
        type: tracked ? 'share' : 'adopt',
        pool: pool.name,
        mapName: map.map.name,
        file: `${localFile}.map`,
        detail: tracked
          ? `same file as ${otherPools.join(', ') || 'existing entry'}`
          : 'existing untracked file with identical content',
      });
      result.adoptedMaps++;
      return null;
    }

    return { pool, map, kind: 'new', file: preferredFile };
  }

  /** Phase 2 for one queued map. */
  private async installMap(run: PoolRun, item: PendingMap): Promise<void> {
    const { pool, result } = run;
    const { map } = item;

    // Another pool may have written this exact content earlier in phase 2 (maps shared by RA2 and YR).
    const alreadyWritten = this.index.find(map.hash);
    if (alreadyWritten && (item.kind === 'new' || alreadyWritten === item.file)) {
      this.adoptOrQueue(run, map, null);
      return;
    }

    try {
      const prepared = await this.extraction.prepare(map.hash, map.map.name, pool);

      if (item.kind === 'update') {
        const file = item.file!;
        await this.extraction.install(prepared, file, map.map.image_hash || null);
        this.index.set(file, map.hash);
        this.metadata.addMembership(file, pool.name, map.map.id, pool.gameMode, map.hash, map.map.name, false);
        this.log(run, { type: 'update', pool: pool.name, mapName: map.map.name, file: `${file}.map`, detail: 'content changed, filename kept' });
        result.updatedMaps++;
        return;
      }

      let target = item.file ?? prepared.generatedName;
      let type: SyncAction['type'] = 'new';
      let detail: string | undefined;
      let preexisting = false;

      if (existsSync(this.mapPath(target))) {
        const owner = this.metadata.get(target);
        if (!owner) {
          // Untracked file with the generated name: almost always an older local copy of this map.
          type = 'replace-untracked';
          detail = 'overwrote untracked file with the same name (content differed)';
          preexisting = true;
        } else {
          const alt = `${target}_${pool.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
          if (existsSync(this.mapPath(alt)) || this.metadata.get(alt)) {
            throw new Error(`Name collision: ${target}.map and ${alt}.map are both taken by other maps`);
          }
          type = 'rename-collision';
          detail = `${target}.map belongs to ${Object.keys(owner.pools).join(', ')}; used ${alt}.map instead`;
          target = alt;
        }
      }

      await this.extraction.install(prepared, target, map.map.image_hash || null);
      this.index.set(target, map.hash);
      this.metadata.addMembership(target, pool.name, map.map.id, pool.gameMode, map.hash, map.map.name, preexisting);
      this.log(run, { type, pool: pool.name, mapName: map.map.name, file: `${target}.map`, detail });
      result.downloadedMaps++;
    } catch (error) {
      const message = toError(error).message;
      result.failedDownloads.push({ hash: map.hash, mapName: map.map.name, error: message });
      this.log(run, { type: 'failed', pool: pool.name, mapName: map.map.name, file: item.file ? `${item.file}.map` : null, detail: message });
    }
  }

  /** Phase 3: drop memberships of maps no longer in the pool. */
  private async removeLeftMaps(run: PoolRun): Promise<void> {
    const { pool, maps, result } = run;
    const apiIds = new Set(maps.map((m) => m.map.id));

    for (const [file, entry] of this.metadata.entriesForPool(pool.name)) {
      if (apiIds.has(entry.pools[pool.name].mapId)) {
        continue;
      }

      const mapName = entry.originalName ?? file;
      const remaining = this.metadata.removeMembership(file, pool.name);

      if (remaining > 0) {
        this.log(run, { type: 'leave', pool: pool.name, mapName, file: `${file}.map`, detail: 'removed from pool; file kept for other pools' });
      } else if (pool.deleteRemovedMaps) {
        if (!this.dryRun) {
          await this.deleteMapFiles(file);
        }
        this.deletedFiles.add(file);
        this.index.remove(file);
        this.log(run, { type: 'delete', pool: pool.name, mapName, file: `${file}.map`, detail: 'removed from pool' });
        result.deletedMaps++;
      } else {
        this.log(run, {
          type: 'untrack',
          pool: pool.name,
          mapName,
          file: `${file}.map`,
          detail: `removed from pool; file kept, '${pool.gameMode}' GameMode will be dropped`,
        });
        result.untrackedMaps++;
      }
    }
  }

  /**
   * staleListings: MPMaps.ini sections with this pool's GameMode that are not in the pool.
   * orphanFiles: untracked top-level files listed under this pool's GameMode whose GameModes are
   * all ladder GameModes - typically older copies of ladder maps saved under another name.
   * mpmaps-updater can't remove their GameMode (they'd have none left), so they stay listed
   * until pruned with --prune-orphans.
   */
  private async findStaleListings(run: PoolRun, mpMapsIni: any, mapsKeyPrefix: string): Promise<void> {
    const { pool, result } = run;
    const stale: string[] = [];
    const orphans: string[] = [];

    for (const [key, section] of Object.entries<any>(mpMapsIni)) {
      if (typeof section !== 'object' || section === null || typeof section.GameModes !== 'string') {
        continue;
      }
      const modes = section.GameModes.split(',').map((m: string) => m.trim()).filter(Boolean);
      if (!modes.includes(pool.gameMode)) {
        continue;
      }
      const isTopLevel =
        key.toLowerCase().startsWith(mapsKeyPrefix.toLowerCase()) && !key.slice(mapsKeyPrefix.length).includes('\\');
      const file = isTopLevel ? key.slice(mapsKeyPrefix.length) : null;
      if (file && (this.metadata.get(file)?.pools[pool.name] || this.deletedFiles.has(file))) {
        continue;
      }
      stale.push(key);
      if (
        file &&
        !this.metadata.get(file) &&
        !this.reportedOrphans.has(file) &&
        modes.every((m: string) => this.allPoolGameModes.has(m)) &&
        existsSync(this.mapPath(file))
      ) {
        orphans.push(file);
        this.reportedOrphans.add(file);
      }
    }

    result.staleListings = stale.sort();
    result.orphanFiles = orphans.sort();

    if (this.pruneOrphans) {
      for (const file of result.orphanFiles) {
        if (!this.dryRun) {
          await this.deleteMapFiles(file);
        }
        this.deletedFiles.add(file);
        this.index.remove(file);
        this.log(run, { type: 'prune', pool: pool.name, mapName: file, file: `${file}.map`, detail: 'untracked old copy, only listed in this pool' });
        result.prunedMaps++;
      }
    }
  }

  private mapPath(file: string): string {
    return join(this.mapsDir, `${file}.map`);
  }

  private async loadMpMapsIni(path: string): Promise<any> {
    if (!existsSync(path)) {
      return {};
    }
    return parseIni(await readFile(path, 'utf-8'));
  }

  private async deleteMapFiles(file: string): Promise<void> {
    for (const ext of ['.map', '.png']) {
      const path = join(this.mapsDir, file + ext);
      if (existsSync(path)) {
        await unlink(path);
      }
    }
  }

  private runMpMapsUpdater(): void {
    // Run tsx directly rather than `npm run`: npm 8 workspaces report exit code 0 even when the
    // script fails. mpmaps-updater exits non-zero on failure, so execSync throws and fails the sync.
    execSync('npx tsx index.ts --workingDir ../../package', {
      cwd: join(TOOLS_DIR, 'mpmaps-updater'),
      stdio: 'inherit',
    });
    console.log('  MPMaps.ini updated successfully');
  }

  private log(run: PoolRun, action: SyncAction): void {
    run.result.actions.push(action);
    const prefix = this.dryRun ? '[DRY RUN] ' : '';
    const detail = action.detail ? ` - ${action.detail}` : '';
    const line = `  ${prefix}[${action.type.toUpperCase()}] ${action.mapName} -> ${action.file ?? '?'}${detail}`;
    if (action.type === 'failed') {
      console.error(line);
    } else {
      console.log(line);
    }
  }

  private printSyncResult(ladderName: string, result: SyncResult): void {
    console.log(`\n  Results for ${ladderName}:`);
    console.log(`    Total in ladder: ${result.totalMapsInLadder}`);
    console.log(`    Up to date: ${result.existingMaps}`);
    console.log(`    Adopted/shared (no download): ${result.adoptedMaps}`);
    console.log(`    Downloaded (new): ${result.downloadedMaps}`);
    console.log(`    Updated in place: ${result.updatedMaps}`);
    console.log(`    Deleted: ${result.deletedMaps}`);
    console.log(`    Untracked (file kept): ${result.untrackedMaps}`);
    console.log(`    Orphans pruned: ${result.prunedMaps}`);
    console.log(`    Failed: ${result.failedDownloads.length}`);

    for (const failure of result.failedDownloads) {
      console.log(`    [FAILED] ${failure.mapName} (${failure.hash.substring(0, 8)}...): ${failure.error}`);
    }
    for (const error of result.errors) {
      console.log(`    [ERROR] ${error.message}`);
    }
    if (result.staleListings.length > 0) {
      console.log(`    MPMaps.ini entries listing this GameMode but not in the pool (GameMode removed where the map has other modes):`);
      for (const key of result.staleListings) {
        console.log(`      - ${key}`);
      }
    }
    if (result.orphanFiles.length > 0 && !this.pruneOrphans) {
      console.log(`    Orphaned old copies (only listed in this GameMode; delete with --prune-orphans):`);
      for (const file of result.orphanFiles) {
        console.log(`      - ${file}.map`);
      }
    }
  }
}

function emptyResult(): SyncResult {
  return {
    totalMapsInLadder: 0,
    existingMaps: 0,
    adoptedMaps: 0,
    downloadedMaps: 0,
    updatedMaps: 0,
    deletedMaps: 0,
    untrackedMaps: 0,
    prunedMaps: 0,
    failedDownloads: [],
    errors: [],
    staleListings: [],
    orphanFiles: [],
    actions: [],
  };
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
