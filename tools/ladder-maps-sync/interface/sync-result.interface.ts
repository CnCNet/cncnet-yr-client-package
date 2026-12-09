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
  /** Every non-trivial action, for reports and review */
  actions: SyncAction[];
}

export type SyncActionType =
  | 'adopt'
  | 'share'
  | 'new'
  | 'replace-untracked'
  | 'rename-collision'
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
