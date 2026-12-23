/**
 * Membership of a map file in one ladder pool
 */
export interface LadderPoolMembership {
    /** Map ID from the ladder API (map.id). One per map file; kept when a pool is cloned. */
    mapId: number;
    /**
     * The pool entry's ID in the ladder API (LadderMap.id). Kept when admins swap the entry to a new
     * version of the map, so a new mapId in the same entry is an update of this file.
     */
    qmMapId?: number;
    /** Ladder GameMode in MPMaps.ini (e.g., "Blitz", "Blitz 2v2", "YR Ladder", "RA2 Ladder") */
    gameMode: string;
}

/**
 * Metadata for a single ladder map file. One file can be in several pools
 * (e.g. the same map in both the RA2 and YR ladders).
 */
export interface LadderMapMetadata {
    /** SHA-1 hash of the map file as reported by the ladder API */
    hash: string;
    /** Memberships keyed by ladder pool name (e.g. "RA2", "YR", "blitz", "blitz-2v2") */
    pools: Record<string, LadderPoolMembership>;
    /** ISO 8601 timestamp when the file was downloaded or adopted */
    downloadedAt: string;
    /** Original map name from ladder API */
    originalName?: string;
    /** True if the file already existed locally and was adopted rather than created by the sync */
    adopted?: boolean;
    /** True if the file left a pool with deleteRemovedMaps: false, so no other pool may delete it either */
    keepWhenRemoved?: boolean;
}

/**
 * A ladder pool that has been synced at least once. mpmaps-updater only manages
 * (adds/removes) the GameModes of synced pools.
 */
export interface SyncedPool {
    gameMode: string;
}

/**
 * Complete metadata file structure
 */
export interface LadderMapsMetadataFile {
    /** Metadata format version */
    version: '2.0';
    /** ISO 8601 timestamp of last sync operation that changed something */
    lastSync: string;
    /** Pools that have been synced, keyed by ladder pool name */
    syncedPools: Record<string, SyncedPool>;
    /** Map metadata, keyed by filename (without .map extension) */
    maps: Record<string, LadderMapMetadata>;
}

/** Version 1 entry (one pool per file), migrated on load */
export interface LegacyLadderMapMetadataV1 {
    hash: string;
    mapId: number;
    gameMode: string;
    ladder: string;
    downloadedAt: string;
    originalName?: string;
}
