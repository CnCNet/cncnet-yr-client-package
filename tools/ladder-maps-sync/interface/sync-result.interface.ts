export interface SyncResult {
    totalMapsInLadder: number;
    /** Already tracked and up to date */
    existingMaps: number;
    /** Existing local file matched by content and added to this pool (no download) */
    adoptedMaps: number;
    /** Downloaded as a new file */
    downloadedMaps: number;
    /** Tracked file whose content changed, rewritten in place (filename kept) */
    updatedMaps: number;
    /** Files deleted because they left the pool (deleteRemovedMaps pools only) */
    deletedMaps: number;
    /** Files kept but no longer tracked for this pool (pools with deleteRemovedMaps=false) */
    untrackedMaps: number;
    /** Orphaned old copies deleted with --prune-orphans */
    prunedMaps: number;
    failedDownloads: DownloadFailure[];
    errors: Error[];
    /** MPMaps.ini sections that list this pool's GameMode but are not in the pool */
    staleListings: string[];
    /**
     * Untracked files (without .map) listed under this pool whose GameModes are all ladder GameModes.
     * Usually older copies saved under another name; removed with --prune-orphans.
     */
    orphanFiles: string[];
    /**
     * Groups of top-level map files that are the same playable map (same content fingerprint) but
     * different files, where at least one file is in this pool. Each group is reported once, in the
     * first pool (in config order) that has one of its files.
     */
    duplicates: DuplicateGroup[];
    /**
     * Maps installed for this pool in this run that look like an edited, resized or moved copy of
     * another map. A hint to review, since many are deliberate variants.
     */
    similarMaps: SimilarMap[];
    /** Every non-trivial action, for reports and review */
    actions: SyncAction[];
}

export type SyncActionType =
    | 'adopt'
    | 'share'
    | 'new'
    | 'replace-untracked'
    | 'rename-collision'
    | 'replace-duplicate'
    | 'update'
    | 'detach'
    | 'leave'
    | 'delete'
    | 'untrack'
    | 'prune'
    | 'failed';

export interface SyncAction {
    type: SyncActionType;
    pool: string;
    mapName: string;
    file: string | null;
    detail?: string;
}

export interface DownloadFailure {
    hash: string;
    mapName: string;
    error: string;
}

export interface SimilarMap {
    /** The installed file (with .map) */
    file: string;
    /** The map it resembles (with .map; may be in a subdirectory) */
    similarTo: string;
    /** Pools of similarTo (empty if untracked) */
    pools: string[];
    /** Percentage of buildings and terrain objects that line up */
    overlap: number;
    /** How far the map was moved, in cells */
    shift: { x: number; y: number };
    sameStarts: boolean;
}

export interface DuplicateGroup {
    /** Filenames (with .map), sorted */
    files: string[];
    /** Pools of each tracked file (untracked files have none) */
    pools: Record<string, string[]>;
    /**
     * 'pools': every file is used by a ladder pool with a different hash. The client needs each exact
     * file, so only the ladder admins can fix it (by using one file in all pools).
     * 'local': at least one file is untracked. Remove it, or move the ladder file onto it.
     */
    kind: 'pools' | 'local';
}
