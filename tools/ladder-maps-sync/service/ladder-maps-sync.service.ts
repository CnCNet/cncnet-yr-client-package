import { copyFile, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { parse as parseIni } from 'js-ini';
import { execFileSync } from 'node:child_process';
import type { LadderMap } from '#/interface/ladder-map.interface.ts';
import type { SyncAction, SyncResult } from '#/interface/sync-result.interface.ts';
import type { LadderPoolConfig } from '#/interface/config.interface.ts';
import { LadderApiService } from './ladder-api.service.ts';
import { MapDownloadService } from './map-download.service.ts';
import { MapHashService } from './map-hash.service.ts';
import { MapSimilarityService, type MapLayout } from './map-similarity.service.ts';
import { MapExtractionService, type PreparedMap } from './map-extraction.service.ts';
import { ConfigService } from './config.service.ts';
import { LadderMapsMetadataService } from './ladder-maps-metadata.service.ts';
import { GitAttributesService } from './git-attributes.service.ts';
import { REPO_ROOT, TOOLS_DIR } from '#/paths.ts';

/** Line-ending handling of the ladder map files (phase 5), for the summary and the report */
export interface LineEndingsResult {
    /** Files (without .map) stored byte-exact through a -text rule in .gitattributes */
    byteExact: string[];
    /** Files newly given a -text rule by this run */
    added: string[];
    /** Files whose -text rule was removed by this run */
    removed: string[];
    /** Files whose working copy was rewritten with the original line endings (no download needed) */
    rewritten: string[];
    /** Tracked files whose content matches neither their metadata hash nor any line-ending form of it */
    mismatched: string[];
}

/** Work left for phase 2 (downloads) after phase 1 (matching) */
interface PendingMap {
    pool: LadderPoolConfig;
    map: LadderMap;
    /** 'update' rewrites `file` in place; 'new' installs a new file */
    kind: 'update' | 'new';
    /** update: file to rewrite. new: preferred filename (e.g. the pool's old, now missing, file) */
    file: string | null;
    /** update: why the file is rewritten (for the log/report) */
    reason?: string;
}

interface PoolRun {
    pool: LadderPoolConfig;
    maps: LadderMap[];
    result: SyncResult;
}

/**
 * Maps content hashes of top-level .map files to their filenames (without extension).
 * Each file found on disk is indexed under its raw, LF and CRLF hashes, so it matches the ladder
 * API's hash whatever line endings git checked it out with.
 */
class LocalMapIndex {
    private readonly byHash = new Map<string, string[]>();
    /** file -> content fingerprint (see MapHashService.fingerprint) */
    private readonly fingerprints = new Map<string, string>();

    static async build(mapsDir: string, hashService: MapHashService): Promise<LocalMapIndex> {
        const index = new LocalMapIndex();
        const files = (await readdir(mapsDir)).filter((f) => f.toLowerCase().endsWith('.map')).sort();
        for (const file of files) {
            const name = file.slice(0, -4);
            for (const hash of new Set(await hashService.computeHashVariants(join(mapsDir, file)))) {
                index.add(hash, name);
            }
            index.fingerprints.set(name, await hashService.computeFingerprint(join(mapsDir, file)));
        }
        return index;
    }

    /** Files whose content has this hash (in any line-ending form), in filename order */
    findAll(hash: string): string[] {
        return this.byHash.get(hash) ?? [];
    }

    /** Files that are the same playable map (same fingerprint), in filename order */
    findByFingerprint(fingerprint: string): string[] {
        return [...this.fingerprints]
            .filter(([, fp]) => fp === fingerprint)
            .map(([file]) => file)
            .sort();
    }

    /** True if both files are the same playable map */
    isSameMap(a: string, b: string): boolean {
        const fingerprint = this.fingerprints.get(a);
        return fingerprint !== undefined && fingerprint === this.fingerprints.get(b);
    }

    getFingerprint(file: string): string | undefined {
        return this.fingerprints.get(file);
    }

    /** Groups of two or more files with the same fingerprint */
    duplicateGroups(): string[][] {
        const groups = new Map<string, string[]>();
        for (const [file, fp] of this.fingerprints) {
            groups.set(fp, [...(groups.get(fp) ?? []), file]);
        }
        return [...groups.values()].filter((files) => files.length > 1).map((files) => files.sort());
    }

    /** Records that the file now holds exactly this content */
    set(file: string, hash: string, fingerprint: string): void {
        this.remove(file);
        this.add(hash, file);
        this.fingerprints.set(file, fingerprint);
    }

    remove(file: string): void {
        this.fingerprints.delete(file);
        for (const [hash, names] of this.byHash) {
            const rest = names.filter((name) => name !== file);
            if (rest.length === 0) {
                this.byHash.delete(hash);
            } else if (rest.length !== names.length) {
                this.byHash.set(hash, rest);
            }
        }
    }

    private add(hash: string, file: string): void {
        const names = this.byHash.get(hash) ?? [];
        if (!names.includes(file)) {
            names.push(file);
            names.sort();
        }
        this.byHash.set(hash, names);
    }
}

export class LadderSyncError extends AggregateError {
    readonly results: Map<string, SyncResult>;
    constructor(failures: Error[], results: Map<string, SyncResult>) {
        super(failures, `Ladder sync failed with ${failures.length} error(s).`);
        this.results = results;
    }
}

export class LadderMapsSyncService {
    private readonly ladderApiService = new LadderApiService();
    private readonly mapDownloadService = new MapDownloadService();
    private readonly mapHashService = new MapHashService();
    private readonly mapSimilarityService = new MapSimilarityService();
    private readonly configService = new ConfigService();
    private readonly metadata = new LadderMapsMetadataService();

    private mapsDir = '';
    private index!: LocalMapIndex;
    private extraction!: MapExtractionService;
    private apiByPool = new Map<string, LadderMap[]>();
    private readonly deletedFiles = new Set<string>();
    /** Files installed in this run -> the downloaded map in the temp directory (what a dry run would write) */
    private readonly installed = new Map<string, string>();
    /** Dry run only: files that would get the content of another file in the maps directory -> that file's path */
    private readonly moved = new Map<string, string>();
    private readonly reportedOrphans = new Set<string>();
    /** GameModes of the pools fetched successfully in this run */
    private fetchedGameModes = new Set<string>();
    private mapsDirectory = '';
    private lineEndings: LineEndingsResult = { byteExact: [], added: [], removed: [], rewritten: [], mismatched: [] };

    private readonly dryRun: boolean;
    private readonly pruneOrphans: boolean;
    constructor(dryRun = false, pruneOrphans = false) {
        this.dryRun = dryRun;
        this.pruneOrphans = pruneOrphans;
    }

    async syncAllLadders(ladderFilter: string | null = null): Promise<Map<string, SyncResult>> {
        const config = await this.configService.loadConfig();
        await this.metadata.load();

        let pools = this.configService.getEnabledLadderPools(config);
        if (ladderFilter) {
            const filtered = pools.filter((p) => p.name.toLowerCase() === ladderFilter.toLowerCase());
            if (filtered.length === 0) {
                throw new Error(
                    `Ladder '${ladderFilter}' not found or not enabled. Available ladders: ${pools.map((p) => p.name).join(', ')}`,
                );
            }
            pools = filtered;
            console.log(`Filtering to specific ladder: ${ladderFilter}\n`);
        }

        this.mapsDirectory = config.settings.mapsDirectory.replace(/\\/g, '/').replace(/\/+$/, '');
        this.mapsDir = join(REPO_ROOT, this.mapsDirectory);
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
            this.dryRun,
        );

        console.log('\n=== Ladder Maps Sync ===\n');
        console.log(`Pools: ${pools.map((p) => `${p.name} (${p.gameMode})`).join(', ')}\n`);

        // Fetch every selected pool up front: shared files need the other pools' hashes.
        const runs: PoolRun[] = [];
        for (const pool of pools) {
            const result = emptyResult();
            const run: PoolRun = { pool, maps: [], result };
            runs.push(run);
            console.log(`--- Fetching ${pool.name} ---`);
            try {
                const maps = await this.ladderApiService.fetchLadderMaps(
                    pool.apiEndpoint,
                    config.settings.download.maxRetries,
                    config.settings.download.retryDelayMs,
                    config.settings.download.timeoutMs,
                );
                if (maps.length === 0) {
                    // Treating this as an empty pool would delete or untrack every map in it.
                    throw new Error(`API returned 0 maps for ${pool.name}; refusing to sync this pool`);
                }
                run.maps = maps;
                result.totalMapsInLadder = maps.length;
                this.apiByPool.set(pool.name, maps);
            } catch (error) {
                result.errors.push(toError(error));
                console.error(`  [ERROR] ${toError(error).message}`);
            }
        }
        const fetched = runs.filter((r) => r.result.errors.length === 0);
        this.fetchedGameModes = new Set(fetched.map((r) => r.pool.gameMode));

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
        this.findDuplicates(fetched);
        const layouts = await this.loadLayouts();
        this.findSimilarMaps(fetched, layouts);
        this.findLadderCopies(fetched, layouts, this.readTitles(mpMapsIni, mapsKeyPrefix));

        // Phase 5: keep LF / mixed line ending maps byte-exact in git.
        console.log('\n--- Line endings ---');
        await this.syncLineEndings();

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

        const failures = [...results].flatMap(([name, result]) => [
            ...result.errors.map((error) => new Error(`${name}: ${error.message}`, { cause: error })),
            ...result.failedDownloads.map((failure) => new Error(`${name}: ${failure.mapName}: ${failure.error}`)),
        ]);
        if (failures.length) throw new LadderSyncError(failures, results);
        console.log('\n=== Sync Complete ===\n');
        return results;
    }

    /** Phase 1 for one API map. Returns pending download work, or null when resolved. */
    private async matchMap(run: PoolRun, map: LadderMap): Promise<PendingMap | null> {
        const { pool, result } = run;
        const mapId = map.map.id;
        const currentFile = this.metadata.findByPoolMapId(pool.name, mapId);

        if (currentFile) {
            const path = this.contentPath(currentFile);
            const fileExists = existsSync(path);

            const entry = this.metadata.get(currentFile)!;

            // The entry's hash is the exact file the ladder serves. A file shared by several pools can only
            // hold one of them, so a pool whose hash differs (even only in line endings) is not up to date.
            if (entry.hash === map.hash && fileExists && (await this.mapHashService.matchesHash(path, map.hash))) {
                if (await this.mergeIntoSharedFile(run, map, currentFile)) {
                    return null;
                }
                this.metadata.addMembership(
                    currentFile,
                    pool.name,
                    mapId,
                    map.id,
                    pool.gameMode,
                    map.hash,
                    map.map.name,
                    false,
                );
                result.existingMaps++;
                return null;
            }

            // Admins gave this map ID another file. If the client already has that exact file, use it there:
            // writing it over currentFile would add a duplicate.
            const existing = fileExists ? this.findUsableFile(map.hash) : null;
            if (existing && existing !== currentFile) {
                await this.moveToExistingFile(run, map, currentFile, existing);
                return null;
            }

            const otherPools = Object.keys(entry.pools).filter((p) => p !== pool.name);
            const othersAgree = otherPools.every(
                (p) => this.apiByPool.get(p)?.find((m) => m.map.id === entry.pools[p]!.mapId)?.hash === map.hash,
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
                detail: fileExists
                    ? `still used by ${otherPools.join(', ')} with different content`
                    : 'file missing on disk',
            });

            if (!fileExists && otherPools.length === 0) {
                return this.adoptOrQueue(run, map, currentFile);
            }
        }

        // Content already on disk (shared with another pool, or an untracked copy): no download needed.
        if (this.findUsableFile(map.hash)) {
            return this.adoptOrQueue(run, map, null);
        }

        // A new map ID in a pool entry we track: admins swapped the entry to a new version of the map.
        // Rewrite the old version's file in place, unless another pool still needs its content. If the name
        // changed, the entry was reused for a different map, which must not replace the old one.
        const slotFile = this.metadata.findByPoolQmMapId(pool.name, map.id);
        const slotEntry = slotFile ? this.metadata.get(slotFile) : null;
        if (
            slotFile &&
            slotEntry &&
            this.mapSimilarityService.isSameName(slotEntry.originalName ?? '', map.map.name) &&
            existsSync(this.mapPath(slotFile)) &&
            this.isLeavingAllPools(slotEntry)
        ) {
            const oldId = slotEntry.pools[pool.name]!.mapId;
            return {
                pool,
                map,
                kind: 'update',
                file: slotFile,
                reason: `new version in pool entry ${map.id} (map ID ${oldId} -> ${mapId}), filename kept`,
            };
        }

        return this.adoptOrQueue(run, map, null);
    }

    /**
     * Two tracked files with exactly the same hash are the same bytes, so one file can serve every pool
     * (e.g. Blitz and Blitz 2v2 listing the same map under two map IDs). Moves this pool's membership
     * to the first such file in filename order, or to one the client had before the ladder did (adopted),
     * and deletes `currentFile` if no pool uses it any more. An adopted `currentFile` always stays.
     * @returns true if the membership was moved
     */
    private async mergeIntoSharedFile(run: PoolRun, map: LadderMap, currentFile: string): Promise<boolean> {
        const { pool, result } = run;
        if (this.metadata.get(currentFile)?.adopted) {
            return false;
        }
        const candidates = this.index
            .findAll(map.hash)
            .filter(
                (file) =>
                    !this.deletedFiles.has(file) &&
                    this.metadata.get(file)?.hash === map.hash &&
                    existsSync(this.mapPath(file)),
            );
        const shared = candidates.find((file) => this.metadata.get(file)?.adopted) ?? candidates[0];
        if (!shared || shared === currentFile) {
            return false;
        }

        const remaining = this.metadata.removeMembership(currentFile, pool.name);
        this.metadata.addMembership(
            shared,
            pool.name,
            map.map.id,
            map.id,
            pool.gameMode,
            map.hash,
            map.map.name,
            false,
        );
        const otherPools = Object.keys(this.metadata.get(shared)!.pools).filter((p) => p !== pool.name);
        this.log(run, {
            type: 'share',
            pool: pool.name,
            mapName: map.map.name,
            file: `${shared}.map`,
            detail: `identical to ${currentFile}.map; one file now serves ${[...otherPools, pool.name].join(', ')}`,
        });
        result.adoptedMaps++;

        if (remaining === 0) {
            if (!this.dryRun) {
                await this.deleteMapFiles(currentFile);
            }
            this.deletedFiles.add(currentFile);
            this.index.remove(currentFile);
            this.log(run, {
                type: 'delete',
                pool: pool.name,
                mapName: map.map.name,
                file: `${currentFile}.map`,
                detail: `identical copy of ${shared}.map`,
            });
            result.deletedMaps++;
        }
        return true;
    }

    /**
     * The pool's map ID now serves a file the client already has as `target`. Moves this pool's membership
     * there. If no pool uses `currentFile` any more it is deleted, unless the client had it before the
     * ladder did (adopted). Then `target` moves into `currentFile` if both are the same playable map, so
     * the client's own file stays; otherwise `currentFile` stays as a normal, untracked map.
     */
    private async moveToExistingFile(run: PoolRun, map: LadderMap, currentFile: string, target: string): Promise<void> {
        const { pool, result } = run;
        const entry = this.metadata.get(currentFile);
        const wasAdopted = entry?.adopted === true;
        const isLastPool = Object.keys(entry?.pools ?? {}).every((name) => name === pool.name);
        if (wasAdopted && isLastPool && this.canReplace(currentFile, target, map.hash)) {
            await this.moveIntoClientFile(run, map, target, currentFile);
            return;
        }

        const remaining = this.metadata.removeMembership(currentFile, pool.name);
        this.adoptOrQueue(run, map, null); // finds target
        if (remaining > 0) {
            return;
        }

        const action = { pool: pool.name, mapName: map.map.name, file: `${currentFile}.map` };
        if (wasAdopted) {
            this.log(run, {
                ...action,
                type: 'untrack',
                detail: `the ladder now uses ${target}.map; file kept, it was in the client before the ladder used it`,
            });
            result.untrackedMaps++;
            return;
        }
        if (!this.dryRun) {
            await this.deleteMapFiles(currentFile);
        }
        this.deletedFiles.add(currentFile);
        this.index.remove(currentFile);
        this.log(run, { ...action, type: 'delete', detail: `the ladder now uses ${target}.map` });
        result.deletedMaps++;
    }

    /** True if `copy`, a file the sync added, can move into the client's own file of the same map */
    private canReplace(clientFile: string, copy: string, hash: string): boolean {
        const entry = this.metadata.get(copy);
        if (!entry || entry.adopted || !this.index.isSameMap(clientFile, copy)) {
            return false;
        }
        // A pool that no longer serves this hash is about to change the copy itself.
        return Object.entries(entry.pools).every(([name, membership]) => {
            const apiMaps = this.apiByPool.get(name);
            return !apiMaps || apiMaps.find((m) => m.map.id === membership.mapId)?.hash === hash;
        });
    }

    /** Puts the ladder's `copy` into the client's own file of the same map, for all pools, and deletes the copy */
    private async moveIntoClientFile(run: PoolRun, map: LadderMap, copy: string, clientFile: string): Promise<void> {
        const { pool, result } = run;
        if (this.dryRun) {
            this.moved.set(clientFile, this.contentPath(copy));
        } else {
            await copyFile(this.mapPath(copy), this.mapPath(clientFile));
            const [copyImage, clientImage] = [copy, clientFile].map((file) => join(this.mapsDir, `${file}.png`));
            if (existsSync(copyImage!) && !existsSync(clientImage!)) {
                await copyFile(copyImage!, clientImage!);
            }
            await this.deleteMapFiles(copy);
        }

        const fingerprint = this.index.getFingerprint(copy)!;
        this.index.set(clientFile, map.hash, fingerprint);
        this.index.remove(copy);
        this.deletedFiles.add(copy);

        this.metadata.removeMembership(clientFile, pool.name);
        this.metadata.renameToAdopted(copy, clientFile);
        this.metadata.addMembership(
            clientFile,
            pool.name,
            map.map.id,
            map.id,
            pool.gameMode,
            map.hash,
            map.map.name,
            true,
        );

        const pools = Object.keys(this.metadata.get(clientFile)!.pools).join(', ');
        const action = { pool: pool.name, mapName: map.map.name };
        this.log(run, {
            ...action,
            type: 'share',
            file: `${clientFile}.map`,
            detail: `now holds the ladder's version from ${copy}.map; one file now serves ${pools}`,
        });
        this.log(run, {
            ...action,
            type: 'delete',
            file: `${copy}.map`,
            detail: `same map as the client's own ${clientFile}.map`,
        });
        result.adoptedMaps++;
        result.deletedMaps++;
    }

    /**
     * A local file that can serve this hash: a tracked file whose hash is exactly this one (shared with
     * another pool), otherwise an untracked file with this content in any line-ending form (adopted;
     * phase 5 restores the original line endings). A tracked file with the same content but a
     * different hash can't be shared: it must keep the bytes its own pools' hash describes.
     */
    private findUsableFile(hash: string): string | null {
        const files = this.index.findAll(hash);
        return (
            files.find((file) => this.metadata.get(file)?.hash === hash) ??
            files.find((file) => !this.metadata.get(file)) ??
            null
        );
    }

    /** Use an existing local file with identical content, otherwise queue a download. */
    private adoptOrQueue(run: PoolRun, map: LadderMap, preferredFile: string | null): PendingMap | null {
        const { pool, result } = run;
        const localFile = this.findUsableFile(map.hash);

        if (localFile) {
            const tracked = this.metadata.get(localFile);
            const otherPools = tracked ? Object.keys(tracked.pools).filter((p) => p !== pool.name) : [];
            this.metadata.addMembership(
                localFile,
                pool.name,
                map.map.id,
                map.id,
                pool.gameMode,
                map.hash,
                map.map.name,
                !tracked,
            );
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
        let { kind, file: itemFile } = item;

        if (kind === 'update') {
            // An earlier download may have moved the file, or used it for another map of this pool.
            const heldId = this.metadata.get(itemFile!)?.pools[pool.name]?.mapId;
            if (heldId === undefined || (heldId !== map.map.id && run.maps.some((m) => m.map.id === heldId))) {
                kind = 'new';
                itemFile = null;
            }
        }

        // Another pool may have written this exact content earlier in phase 2 (maps shared by RA2 and YR).
        const alreadyWritten = this.findUsableFile(map.hash);
        if (alreadyWritten) {
            if (kind === 'new' || alreadyWritten === itemFile) {
                this.adoptOrQueue(run, map, null);
            } else {
                await this.moveToExistingFile(run, map, itemFile!, alreadyWritten);
            }
            return;
        }

        try {
            const prepared = await this.extraction.prepare(map.hash, map.map.name, pool);

            // Phase 1 decided on the update. Since then another pool may have started to use the file, or
            // may have written its own version into it.
            const otherUsers = kind === 'update' ? this.poolsNeedingContent(itemFile!, pool.name, map.hash) : [];
            if (otherUsers.length > 0) {
                this.metadata.removeMembership(itemFile!, pool.name);
                this.log(run, {
                    type: 'detach',
                    pool: pool.name,
                    mapName: map.map.name,
                    file: `${itemFile}.map`,
                    detail: `still used by ${otherUsers.join(', ')} with different content`,
                });
                kind = 'new';
                itemFile = null;
            }

            if (kind === 'update') {
                const file = itemFile!;
                await this.writeMap(prepared, file, map);
                this.metadata.addMembership(
                    file,
                    pool.name,
                    map.map.id,
                    map.id,
                    pool.gameMode,
                    map.hash,
                    map.map.name,
                    false,
                );
                this.log(run, {
                    type: 'update',
                    pool: pool.name,
                    mapName: map.map.name,
                    file: `${file}.map`,
                    detail: item.reason ?? 'content changed, filename kept',
                });
                result.updatedMaps++;
                return;
            }

            // The same playable map may already be on disk under another name with a different exact hash
            // (e.g. a stock map whose [Basic] Name differs). Installing it again would list the map twice.
            const fingerprint = await this.mapHashService.computeFingerprint(prepared.tempMapFile);
            const duplicate = this.findDuplicateTarget(fingerprint);
            if (duplicate) {
                const owner = this.metadata.get(duplicate);
                const oldIds = owner
                    ? Object.entries(owner.pools)
                          .map(([p, m]) => `${p} ${m.mapId}`)
                          .join(', ')
                    : '';
                await this.writeMap(prepared, duplicate, map, fingerprint, { keepExistingImage: true });
                this.metadata.addMembership(
                    duplicate,
                    pool.name,
                    map.map.id,
                    map.id,
                    pool.gameMode,
                    map.hash,
                    map.map.name,
                    !owner,
                );
                this.log(run, {
                    type: owner ? 'update' : 'replace-duplicate',
                    pool: pool.name,
                    mapName: map.map.name,
                    file: `${duplicate}.map`,
                    detail: owner
                        ? `same map as retired ${duplicate}.map (was map ID ${oldIds}, now ${map.map.id}), filename kept`
                        : `same map as untracked ${duplicate}.map (only labels/preview differ); replaced with the ladder file instead of adding a duplicate`,
                });
                if (owner) {
                    result.updatedMaps++;
                } else {
                    result.downloadedMaps++;
                }
                return;
            }

            let target = itemFile ?? prepared.generatedName;
            let type: SyncAction['type'] = 'new';
            let detail: string | undefined;
            let preexisting = false;

            if (this.mapExists(target)) {
                const owner = this.metadata.get(target);
                if (!owner) {
                    // Untracked file with the generated name: almost always an older local copy of this map.
                    type = 'replace-untracked';
                    detail = 'overwrote untracked file with the same name (content differed)';
                    preexisting = true;
                } else if (this.isLeavingAllPools(owner)) {
                    // A new version of a map comes from the API as a new map ID. The old version's file has
                    // the same generated name and no pool wants its content any more: rewrite it in place.
                    // Its old memberships are dropped in phase 3 (or replaced below for this pool).
                    const oldIds = Object.entries(owner.pools)
                        .map(([p, m]) => `${p} ${m.mapId}`)
                        .join(', ');
                    await this.writeMap(prepared, target, map);
                    this.metadata.addMembership(
                        target,
                        pool.name,
                        map.map.id,
                        map.id,
                        pool.gameMode,
                        map.hash,
                        map.map.name,
                        false,
                    );
                    this.log(run, {
                        type: 'update',
                        pool: pool.name,
                        mapName: map.map.name,
                        file: `${target}.map`,
                        detail: `new version (was map ID ${oldIds}, now ${map.map.id}), filename kept`,
                    });
                    result.updatedMaps++;
                    return;
                } else {
                    const alt = `${target}_${pool.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
                    if (this.mapExists(alt) || this.metadata.get(alt)) {
                        throw new Error(`Name collision: ${target}.map and ${alt}.map are both taken by other maps`);
                    }
                    type = 'rename-collision';
                    detail = `${target}.map belongs to ${Object.keys(owner.pools).join(', ')}; used ${alt}.map instead`;
                    target = alt;
                }
            }

            await this.writeMap(prepared, target, map);
            this.metadata.addMembership(
                target,
                pool.name,
                map.map.id,
                map.id,
                pool.gameMode,
                map.hash,
                map.map.name,
                preexisting,
            );
            this.log(run, {
                type,
                pool: pool.name,
                mapName: map.map.name,
                file: `${target}.map`,
                ...(detail ? { detail } : {}),
            });
            result.downloadedMaps++;
        } catch (error) {
            const message = toError(error).message;
            result.failedDownloads.push({ hash: map.hash, mapName: map.map.name, error: message });
            this.log(run, {
                type: 'failed',
                pool: pool.name,
                mapName: map.map.name,
                file: item.file ? `${item.file}.map` : null,
                detail: message,
            });
        }
    }

    /** Installs a prepared map as <file>.map (in a dry run only records it) */
    private async writeMap(
        prepared: PreparedMap,
        file: string,
        map: LadderMap,
        fingerprint?: string,
        options: { keepExistingImage?: boolean } = {},
    ): Promise<void> {
        const hasImage = existsSync(join(this.mapsDir, `${file}.png`));
        const keepImage = options.keepExistingImage && hasImage;
        // The API leaves image_hash empty for some maps whose preview is served under the map hash
        const imageHash = map.map.image_hash || (hasImage ? null : map.hash);
        await this.extraction.install(prepared, file, keepImage ? null : imageHash);
        this.installed.set(file, prepared.tempMapFile);
        this.index.set(
            file,
            map.hash,
            fingerprint ?? (await this.mapHashService.computeFingerprint(prepared.tempMapFile)),
        );
    }

    /**
     * A local file that is the same playable map as a download and may take the ladder's file in place:
     * an untracked file (e.g. a stock map with a different [Basic] Name), or a tracked file no pool
     * wants any more (an older version). Files still used by a pool must keep their own bytes, so they
     * are left alone and the pair is reported as a duplicate instead.
     */
    private findDuplicateTarget(fingerprint: string): string | null {
        const candidates = this.index.findByFingerprint(fingerprint).filter((file) => !this.deletedFiles.has(file));
        return (
            candidates.find((file) => !this.metadata.get(file)) ??
            candidates.find((file) => {
                const entry = this.metadata.get(file);
                return entry != null && this.isLeavingAllPools(entry);
            }) ??
            null
        );
    }

    /**
     * Phase 4b: groups of files that are the same playable map, where at least one file is tracked.
     * Each group is reported in the first fetched pool that has one of its files.
     */
    private findDuplicates(runs: PoolRun[]): void {
        for (const files of this.index.duplicateGroups()) {
            const live = files.filter((file) => !this.deletedFiles.has(file));
            if (live.length < 2) {
                continue;
            }
            const pools: Record<string, string[]> = {};
            for (const file of live) {
                pools[`${file}.map`] = Object.keys(this.metadata.get(file)?.pools ?? {});
            }
            const run = runs.find((r) => Object.values(pools).some((p) => p.includes(r.pool.name)));
            if (!run) {
                continue; // only untracked files: not the sync's business
            }
            // 'pools' only when every file is tracked and each holds a different exact hash: then no single
            // file can serve all pools. Same-hash files can share one file, so the client can fix them.
            const hashes = live.map((file) => this.metadata.get(file)?.hash);
            const distinct = hashes.every((hash) => hash !== undefined) && new Set(hashes).size === hashes.length;
            run.result.duplicates.push({
                files: live.map((file) => `${file}.map`),
                pools,
                kind: distinct ? 'pools' : 'local',
            });
        }
    }

    /** Layouts of all maps as this run leaves them */
    private async loadLayouts(): Promise<Map<string, MapLayout>> {
        const layouts = await this.mapSimilarityService.loadLayouts(this.mapsDir);
        if (this.dryRun) {
            // The package still holds the old files: look at what a real run would leave there.
            for (const file of this.deletedFiles) {
                layouts.delete(file);
            }
            for (const [file, tempFile] of this.installed) {
                if (!this.deletedFiles.has(file)) {
                    layouts.set(file, await this.mapSimilarityService.loadLayout(tempFile));
                }
            }
        }
        return layouts;
    }

    /**
     * Phase 4d: pool entries with their own copy of a map the client already has. The client must ship
     * the exact file of every pool, so these copies only go away when the ladder uses the client's file.
     */
    private findLadderCopies(runs: PoolRun[], layouts: Map<string, MapLayout>, titles: Map<string, string>): void {
        const sameMap = new Map<string, string[]>();
        for (const files of this.index.duplicateGroups()) {
            const live = files.filter((file) => layouts.has(file));
            live.forEach((file) => sameMap.set(file, live));
        }
        const orphans = new Set(runs.flatMap((run) => run.result.orphanFiles));

        for (const [file, layout] of layouts) {
            const entry = this.metadata.get(file);
            if (!entry) {
                continue;
            }
            const same = sameMap.get(file) ?? [];
            const candidates = [...layouts]
                .filter(([other, otherLayout]) => {
                    if (other === file || orphans.has(other)) {
                        return false; // orphans are old versions, about to be pruned
                    }
                    if (same.includes(other)) {
                        // Untracked: a duplicate to fix in the client (see findDuplicates), not on the ladder.
                        return this.metadata.get(other) !== null;
                    }
                    // Listed under different titles: deliberate variants (e.g. "Tour of Egypt [NO PYRAMID]").
                    const title = titles.get(file);
                    const otherTitle = titles.get(other);
                    if (title && otherTitle && title !== otherTitle) {
                        return false;
                    }
                    return (
                        layout.name !== '' &&
                        layout.name === otherLayout.name &&
                        this.mapSimilarityService.compare(layout, otherLayout)?.sameStarts === true
                    );
                })
                .map(([other]) => other);
            const useFile = [file, ...candidates].sort((a, b) => this.compareClientAge(a, b))[0]!;
            if (useFile === file) {
                continue;
            }
            const useHash = this.metadata.get(useFile)?.hash;
            const usedBy = Object.entries(this.metadata.get(useFile)?.pools ?? {}).map(([pool, m]) => ({
                pool,
                mapId: m.mapId,
            }));
            for (const run of runs) {
                const membership = entry.pools[run.pool.name];
                if (membership) {
                    run.result.ladderCopies.push({
                        mapName: entry.originalName ?? file,
                        mapId: membership.mapId,
                        ...(membership.qmMapId === undefined ? {} : { qmMapId: membership.qmMapId }),
                        file: `${file}.map`,
                        useFile: `${useFile}.map`,
                        ...(useHash === undefined ? {} : { useHash }),
                        usedBy,
                        kind: same.includes(useFile) ? 'same' : 'similar',
                    });
                }
            }
        }
    }

    /** Normalized MPMaps.ini descriptions, by path like in MapSimilarityService.loadLayouts */
    private readTitles(mpMapsIni: any, mapsKeyPrefix: string): Map<string, string> {
        const titles = new Map<string, string>();
        for (const [key, section] of Object.entries<any>(mpMapsIni)) {
            if (typeof section?.Description === 'string' && key.startsWith(mapsKeyPrefix)) {
                const file = key.slice(mapsKeyPrefix.length).replaceAll('\\', '/');
                titles.set(file, this.mapSimilarityService.normalizeName(section.Description));
            }
        }
        return titles;
    }

    /** Sorts the file the client had first to the front: untracked, then adopted, then by download date */
    private compareClientAge(a: string, b: string): number {
        const age = (file: string): string => {
            const entry = this.metadata.get(file);
            return !entry ? '0' : entry.adopted ? '1' : `2 ${entry.downloadedAt}`;
        };
        return age(a).localeCompare(age(b)) || a.localeCompare(b);
    }

    /**
     * Phase 4c: maps installed in this run that look like a changed copy of another map, including maps
     * in subdirectories. Only this run's files are checked, so reviewed pairs aren't reported forever.
     */
    private findSimilarMaps(runs: PoolRun[], layouts: Map<string, MapLayout>): void {
        const installed = [...this.installed.keys()].filter((file) => !this.deletedFiles.has(file)).sort();
        const duplicates = new Set(
            this.index.duplicateGroups().flatMap((files) => files.flatMap((a) => files.map((b) => `${a}|${b}`))),
        );

        for (const file of installed) {
            const filePools = Object.keys(this.metadata.get(file)?.pools ?? {});
            const run = runs.find((r) => filePools.includes(r.pool.name));
            if (!run) {
                continue;
            }
            for (const [other, layout] of layouts) {
                const alreadyReported = this.installed.has(other) && other < file;
                if (other === file || alreadyReported || duplicates.has(`${file}|${other}`)) {
                    continue;
                }
                const similarity = this.mapSimilarityService.compare(layouts.get(file)!, layout);
                if (similarity) {
                    run.result.similarMaps.push({
                        file: `${file}.map`,
                        similarTo: `${other}.map`,
                        pools: Object.keys(this.metadata.get(other)?.pools ?? {}),
                        overlap: Math.floor(similarity.overlap * 100),
                        shift: similarity.shift,
                        sameStarts: similarity.sameStarts,
                    });
                }
            }
            run.result.similarMaps.sort((a, b) => b.overlap - a.overlap);
        }
    }

    /** Where to read what <file>.map holds after this run's changes so far (a dry run doesn't write them) */
    private contentPath(file: string): string {
        return (this.dryRun && (this.installed.get(file) ?? this.moved.get(file))) || this.mapPath(file);
    }

    /** True if <file>.map exists, or was installed earlier in this run (a dry run doesn't write it) */
    private mapExists(file: string): boolean {
        return this.installed.has(file) || existsSync(this.mapPath(file));
    }

    /**
     * True if none of the file's pools still has the map ID it holds, judged only by pools fetched in
     * this run. Its content is then no longer needed and the file can take a new version.
     */
    private isLeavingAllPools(entry: { pools: Record<string, { mapId: number }> }): boolean {
        const memberships = Object.entries(entry.pools);
        return (
            memberships.length > 0 &&
            memberships.every(([poolName, membership]) => {
                const apiMaps = this.apiByPool.get(poolName);
                return apiMaps !== undefined && !apiMaps.some((m) => m.map.id === membership.mapId);
            })
        );
    }

    /** Other pools that use the file and don't serve this hash. Pools the map has left don't count. */
    private poolsNeedingContent(file: string, poolName: string, hash: string): string[] {
        return Object.entries(this.metadata.get(file)?.pools ?? {})
            .filter(([name, membership]) => {
                if (name === poolName) {
                    return false;
                }
                const apiMaps = this.apiByPool.get(name);
                const served = apiMaps?.find((m) => m.map.id === membership.mapId);
                return !apiMaps || (served !== undefined && served.hash !== hash);
            })
            .map(([name]) => name);
    }

    /** Phase 3: drop memberships of maps no longer in the pool. */
    private async removeLeftMaps(run: PoolRun): Promise<void> {
        const { pool, maps, result } = run;
        const apiIds = new Set(maps.map((m) => m.map.id));

        // A failed download may be the new version of a map that left the pool (new map ID): removing the
        // old file now would lose the map. Keep everything until a run downloads all of the pool's maps.
        if (result.failedDownloads.length > 0) {
            console.warn(
                `  [WARN] ${pool.name}: downloads failed, so maps that left the pool are kept until the next successful sync`,
            );
            return;
        }

        for (const [file, entry] of this.metadata.entriesForPool(pool.name)) {
            if (apiIds.has(entry.pools[pool.name]!.mapId)) {
                continue;
            }

            const mapName = entry.originalName ?? file;
            const remaining = this.metadata.removeMembership(file, pool.name);
            // The client's own map (old Blitz copies are named blitz_*), or one that was in a pool whose
            // removed maps stay in the client.
            const keep = entry.keepWhenRemoved || (entry.adopted && !/^blitz_/i.test(file));

            if (remaining > 0) {
                if (!pool.deleteRemovedMaps) {
                    this.metadata.setKeepWhenRemoved(file);
                }
                this.log(run, {
                    type: 'leave',
                    pool: pool.name,
                    mapName,
                    file: `${file}.map`,
                    detail: 'removed from pool; file kept for other pools',
                });
            } else if (pool.deleteRemovedMaps && !keep) {
                if (!this.dryRun) {
                    await this.deleteMapFiles(file);
                }
                this.deletedFiles.add(file);
                this.index.remove(file);
                this.log(run, {
                    type: 'delete',
                    pool: pool.name,
                    mapName,
                    file: `${file}.map`,
                    detail: 'removed from pool',
                });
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
     * all GameModes of pools fetched in this run - typically older copies of ladder maps saved under another name.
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
            const modes = section.GameModes.split(',')
                .map((m: string) => m.trim())
                .filter(Boolean);
            if (!modes.includes(pool.gameMode)) {
                continue;
            }
            const isTopLevel =
                key.toLowerCase().startsWith(mapsKeyPrefix.toLowerCase()) &&
                !key.slice(mapsKeyPrefix.length).includes('\\');
            const file = isTopLevel ? key.slice(mapsKeyPrefix.length) : null;
            if (file && (this.metadata.get(file)?.pools[pool.name] || this.deletedFiles.has(file))) {
                continue;
            }
            stale.push(key);
            // Only pools fetched in this run say what is in them: an untracked file listed under the
            // GameMode of a pool that wasn't fetched (--ladder, or a failed fetch) may be in that pool.
            if (
                file &&
                !this.metadata.get(file) &&
                !this.reportedOrphans.has(file) &&
                modes.every((m: string) => this.fetchedGameModes.has(m)) &&
                existsSync(this.mapPath(file))
            ) {
                orphans.push(file);
                this.reportedOrphans.add(file);
            }
        }

        result.staleListings = stale.sort();
        result.orphanFiles = orphans.sort();

        if (this.pruneOrphans && result.failedDownloads.length > 0 && result.orphanFiles.length > 0) {
            console.warn(`  [WARN] ${pool.name}: downloads failed, so orphans are not pruned in this run`);
        } else if (this.pruneOrphans) {
            for (const file of result.orphanFiles) {
                if (!this.dryRun) {
                    await this.deleteMapFiles(file);
                }
                this.deletedFiles.add(file);
                this.index.remove(file);
                this.log(run, {
                    type: 'prune',
                    pool: pool.name,
                    mapName: file,
                    file: `${file}.map`,
                    detail: 'untracked old copy, only listed in this pool',
                });
                result.prunedMaps++;
            }
        }
    }

    getLineEndingsResult(): LineEndingsResult {
        return this.lineEndings;
    }

    /**
     * Phase 5. Players get the .map files as git checks them out, and the ladder (and the QM client,
     * which downloads any ladder map it can't find by hash) identifies maps by the SHA-1 of the
     * original file. '*.map text eol=crlf' reproduces that only for originals with CRLF line endings.
     * Every other tracked map gets a -text rule, so git stores and checks it out byte-exact, and its
     * working copy is put back to the original bytes (a CRLF checkout of an LF original).
     *
     * Rules for files that left all pools but still exist are kept, so their stored bytes stay valid.
     * Only files in pools fetched in this run are checked; the others keep their current rule.
     */
    private async syncLineEndings(): Promise<void> {
        const attributes = new GitAttributesService(join(REPO_ROOT, '.gitattributes'));
        const previous = await attributes.readByteExactPaths();
        const toRepoPath = (file: string) => `${this.mapsDirectory}/${file}.map`;

        const byteExact = new Set<string>();
        const tracked = new Set<string>();
        for (const [file, entry] of this.metadata.entries()) {
            tracked.add(toRepoPath(file));
            // Only files of pools fetched in this run were checked against the API. Others (--ladder, failed
            // fetch) keep the rule they had.
            if (!Object.keys(entry.pools).some((pool) => this.apiByPool.has(pool))) {
                if (previous.has(toRepoPath(file))) {
                    byteExact.add(file);
                }
                continue;
            }
            // A dry run doesn't write downloaded maps: judge them by the downloaded copy.
            const path = this.contentPath(file);
            if (!existsSync(path)) {
                continue;
            }

            const match = await this.mapHashService.matchVariant(path, entry.hash);
            if (!match) {
                // Not expected after a sync (a failed download keeps the old content and the old hash).
                this.lineEndings.mismatched.push(file);
                console.warn(
                    `  [WARN] ${file}.map does not match its ladder hash ${entry.hash}; line-ending rule left as is`,
                );
                if (previous.has(toRepoPath(file))) {
                    byteExact.add(file);
                }
                continue;
            }
            if (match.variant === 'crlf') {
                continue;
            }

            byteExact.add(file);
            if (path === this.mapPath(file) && !(await readFile(path)).equals(match.bytes)) {
                this.lineEndings.rewritten.push(file);
                if (!this.dryRun) {
                    await writeFile(path, match.bytes);
                }
            }
        }

        // Untracked files keep their rule while they exist; deleted files lose it.
        const rules = new Set([...byteExact].map(toRepoPath));
        for (const path of previous) {
            if (!tracked.has(path) && existsSync(join(REPO_ROOT, path)) && !this.isDeleted(path)) {
                rules.add(path);
            }
        }

        this.lineEndings.byteExact = [...byteExact].sort();
        this.lineEndings.added = [...rules].filter((p) => !previous.has(p)).sort();
        this.lineEndings.removed = [...previous].filter((p) => !rules.has(p)).sort();
        this.lineEndings.rewritten.sort();

        const prefix = this.dryRun ? '[DRY RUN] ' : '';
        console.log(`  Byte-exact maps (-text in .gitattributes): ${rules.size}`);
        for (const path of this.lineEndings.added) {
            console.log(`  ${prefix}[BYTE-EXACT] ${path}`);
        }
        for (const path of this.lineEndings.removed) {
            console.log(`  ${prefix}[TEXT] ${path} (rule removed)`);
        }
        for (const file of this.lineEndings.rewritten) {
            console.log(`  ${prefix}[RESTORE] ${file}.map: working copy rewritten with the original line endings`);
        }

        if (!this.dryRun && (await attributes.writeByteExactPaths(rules))) {
            console.log('  .gitattributes updated');
        }
    }

    /** True if the file (repository-relative path) was deleted or pruned in this run */
    private isDeleted(repoPath: string): boolean {
        const prefix = `${this.mapsDirectory}/`;
        return (
            repoPath.startsWith(prefix) && this.deletedFiles.has(repoPath.slice(prefix.length).replace(/\.map$/, ''))
        );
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
        // Run Node directly rather than `npm run`: npm 8 workspaces report exit code 0 even when the
        // script fails. mpmaps-updater exits non-zero on failure, so execFileSync throws and fails the sync.
        execFileSync(process.execPath, ['index.ts', '--workingDir', '../../package'], {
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
            console.log(
                `    MPMaps.ini entries listing this GameMode but not in the pool (GameMode removed where the map has other modes):`,
            );
            for (const key of result.staleListings) {
                console.log(`      - ${key}`);
            }
        }
        for (const group of result.duplicates) {
            const files = group.files
                .map((f) => `${f} (${group.pools[f]!.length ? group.pools[f]!.join(', ') : 'untracked'})`)
                .join(' = ');
            const hint =
                group.kind === 'pools'
                    ? 'the pools serve different files of the same map; ask the ladder admins to use one file'
                    : 'remove the untracked copy, or move the ladder file onto it';
            console.warn(`    [DUPLICATE] ${files}: ${hint}`);
        }
        for (const similar of result.similarMaps) {
            const pools = similar.pools.join(', ') || 'untracked';
            const starts = similar.sameStarts ? 'same start layout' : 'different starts';
            console.warn(
                `    [SIMILAR] ${similar.file} ~ ${similar.similarTo} (${pools}): ${similar.overlap}% of objects line up, ${starts}; check that both are needed`,
            );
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
        duplicates: [],
        similarMaps: [],
        ladderCopies: [],
        actions: [],
    };
}

function toError(error: unknown): Error {
    return error instanceof Error ? error : new Error(String(error));
}
