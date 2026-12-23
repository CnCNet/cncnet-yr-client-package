import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import type {
    LadderMapsMetadataFile,
    LadderMapMetadata,
    LegacyLadderMapMetadataV1,
} from '#/interface/ladder-maps-metadata.interface.ts';
import { TOOL_DIR } from '#/paths.ts';

/**
 * Service for managing ladder maps metadata (tools/ladder-maps-sync/ladder-maps-metadata.json).
 * mpmaps-updater reads this file to decide which ladder GameModes each map gets in MPMaps.ini.
 */
export class LadderMapsMetadataService {
    private readonly metadataPath: string;
    private metadata: LadderMapsMetadataFile | null = null;
    private dirty = false;

    constructor(metadataPath: string = join(TOOL_DIR, 'ladder-maps-metadata.json')) {
        this.metadataPath = metadataPath;
    }

    /**
     * Load metadata from file (migrating v1 to v2), or create empty metadata if the file doesn't exist
     */
    async load(): Promise<LadderMapsMetadataFile> {
        if (this.metadata) {
            return this.metadata;
        }

        if (existsSync(this.metadataPath)) {
            const raw = JSON.parse(await readFile(this.metadataPath, 'utf-8'));
            this.metadata = this.migrate(raw);
        } else {
            this.metadata = this.createEmptyMetadata();
            this.dirty = true;
        }

        return this.metadata;
    }

    /**
     * Save metadata to file. Does nothing when nothing changed, so a sync with
     * no ladder changes leaves the file (and git) untouched.
     * @returns true if the file was written
     */
    async save(): Promise<boolean> {
        if (!this.metadata) {
            throw new Error('No metadata to save. Call load() first.');
        }

        if (!this.dirty) {
            return false;
        }

        this.metadata.lastSync = new Date().toISOString();

        // Sort keys so diffs stay stable regardless of processing order
        this.metadata.maps = sortKeys(this.metadata.maps);
        for (const entry of Object.values(this.metadata.maps)) {
            entry.pools = sortKeys(entry.pools);
        }
        this.metadata.syncedPools = sortKeys(this.metadata.syncedPools);

        await mkdir(dirname(this.metadataPath), { recursive: true });
        await writeFile(this.metadataPath, JSON.stringify(this.metadata, null, 2) + '\n', 'utf-8');
        this.dirty = false;
        return true;
    }

    /** All entries (key = filename without .map) */
    entries(): [string, LadderMapMetadata][] {
        return Object.entries(this.requireLoaded().maps);
    }

    get(filename: string): LadderMapMetadata | null {
        return this.requireLoaded().maps[toKey(filename)] || null;
    }

    /** Find the file that holds a pool's map, by that pool's map ID */
    findByPoolMapId(pool: string, mapId: number): string | null {
        for (const [key, entry] of this.entries()) {
            if (entry.pools[pool]?.mapId === mapId) {
                return key;
            }
        }
        return null;
    }

    /** Find the file that holds a pool entry (LadderMap.id), whatever map ID it currently has */
    findByPoolQmMapId(pool: string, qmMapId: number): string | null {
        for (const [key, entry] of this.entries()) {
            if (entry.pools[pool]?.qmMapId === qmMapId) {
                return key;
            }
        }
        return null;
    }

    /** Files that are members of a pool */
    entriesForPool(pool: string): [string, LadderMapMetadata][] {
        return this.entries().filter(([, entry]) => pool in entry.pools);
    }

    /**
     * Add a pool membership to a file, creating the entry if needed.
     * If the entry exists with a different hash, the hash is updated (the file content changed).
     */
    addMembership(
        filename: string,
        pool: string,
        mapId: number,
        qmMapId: number,
        gameMode: string,
        hash: string,
        originalName: string,
        adopted: boolean,
    ): void {
        const maps = this.requireLoaded().maps;
        const key = toKey(filename);
        const entry = maps[key];

        if (!entry) {
            maps[key] = {
                hash,
                pools: { [pool]: { mapId, qmMapId, gameMode } },
                downloadedAt: new Date().toISOString(),
                originalName,
                ...(adopted ? { adopted: true } : {}),
            };
            this.dirty = true;
            return;
        }

        if (entry.hash !== hash) {
            entry.hash = hash;
            entry.downloadedAt = new Date().toISOString();
            entry.originalName = originalName;
            this.dirty = true;
        }

        const existing = entry.pools[pool];
        if (!existing || existing.mapId !== mapId || existing.qmMapId !== qmMapId || existing.gameMode !== gameMode) {
            entry.pools[pool] = { mapId, qmMapId, gameMode };
            this.dirty = true;
        }
    }

    /**
     * Remove a pool membership from a file.
     * @returns the number of pools the file still belongs to (the entry is removed when 0)
     */
    removeMembership(filename: string, pool: string): number {
        const maps = this.requireLoaded().maps;
        const key = toKey(filename);
        const entry = maps[key];
        if (!entry) {
            return 0;
        }

        if (pool in entry.pools) {
            delete entry.pools[pool];
            this.dirty = true;
        }

        const remaining = Object.keys(entry.pools).length;
        if (remaining === 0) {
            delete maps[key];
            this.dirty = true;
        }
        return remaining;
    }

    /** Record that the file left a pool whose removed maps stay in the client */
    setKeepWhenRemoved(filename: string): void {
        const entry = this.get(filename);
        if (entry && !entry.keepWhenRemoved) {
            entry.keepWhenRemoved = true;
            this.dirty = true;
        }
    }

    /** Give an entry another filename that has no entry yet, and that the client had before the ladder did */
    renameToAdopted(from: string, to: string): void {
        const maps = this.requireLoaded().maps;
        const entry = maps[toKey(from)];
        if (!entry || maps[toKey(to)]) {
            throw new Error(`Cannot move the metadata of ${from} to ${to}`);
        }
        delete maps[toKey(from)];
        maps[toKey(to)] = { ...entry, adopted: true };
        this.dirty = true;
    }

    /** Remove an entry entirely */
    removeEntry(filename: string): void {
        const maps = this.requireLoaded().maps;
        const key = toKey(filename);
        if (key in maps) {
            delete maps[key];
            this.dirty = true;
        }
    }

    /** Record that a pool has been fully synced, so mpmaps-updater manages its GameMode */
    markPoolSynced(pool: string, gameMode: string): void {
        const synced = this.requireLoaded().syncedPools;
        if (synced[pool]?.gameMode !== gameMode) {
            synced[pool] = { gameMode };
            this.dirty = true;
        }
    }

    getMetadataPath(): string {
        return this.metadataPath;
    }

    private requireLoaded(): LadderMapsMetadataFile {
        if (!this.metadata) {
            throw new Error('Metadata not loaded. Call load() first.');
        }
        return this.metadata;
    }

    private migrate(raw: any): LadderMapsMetadataFile {
        if (raw?.version === '2.0') {
            raw.syncedPools ??= {};
            raw.maps ??= {};
            return raw as LadderMapsMetadataFile;
        }

        // v1: one pool per entry. Pools that appear in v1 entries were synced by the tool.
        const migrated: LadderMapsMetadataFile = {
            version: '2.0',
            lastSync: raw?.lastSync ?? new Date().toISOString(),
            syncedPools: {},
            maps: {},
        };

        for (const [key, legacy] of Object.entries<LegacyLadderMapMetadataV1>(raw?.maps ?? {})) {
            migrated.maps[key] = {
                hash: legacy.hash,
                pools: { [legacy.ladder]: { mapId: legacy.mapId, gameMode: legacy.gameMode } },
                downloadedAt: legacy.downloadedAt,
                ...(legacy.originalName !== undefined ? { originalName: legacy.originalName } : {}),
            };
            migrated.syncedPools[legacy.ladder] = { gameMode: legacy.gameMode };
        }

        this.dirty = true;
        console.log(`  Migrated ladder maps metadata from v${raw?.version ?? '?'} to v2.0`);
        return migrated;
    }

    private createEmptyMetadata(): LadderMapsMetadataFile {
        return {
            version: '2.0',
            lastSync: new Date().toISOString(),
            syncedPools: {},
            maps: {},
        };
    }
}

function toKey(filename: string): string {
    return filename.replace(/\.map$/i, '');
}

function sortKeys<T>(obj: Record<string, T>): Record<string, T> {
    return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
}
