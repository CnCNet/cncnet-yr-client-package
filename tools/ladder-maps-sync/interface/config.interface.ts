export interface LadderPoolConfig {
    name: string;
    gameMode: string;
    apiEndpoint: string;
    fileNamePattern: string;
    enabled: boolean;
    /**
     * What happens to a map file that leaves this pool and is in no other pool:
     * true  = delete the .map/.png (ladder-only modes such as Blitz)
     * false = keep the file and only stop tracking it, so mpmaps-updater removes this
     *         pool's GameMode but the map stays playable in its other modes (RA2/YR ladders)
     */
    deleteRemovedMaps: boolean;
    description?: string;
}

export interface LadderMapsConfig {
    ladderPools: LadderPoolConfig[];
    settings: SyncSettings;
}

export interface SyncSettings {
    mapDatabaseUrl: string;
    mapImageBaseUrl: string;
    mapsDirectory: string;
    mpMapsIniPath: string;
    tempDirectory: string;
    download: DownloadSettings;
    imageOptimization: ImageOptimizationSettings;
    logging: LoggingSettings;
}

export interface ImageOptimizationSettings {
    enabled: boolean;
    minFileSizeKB: number;
    quality: number;
    maxWidth?: number;
    maxHeight?: number;
}

export interface DownloadSettings {
    maxRetries: number;
    retryDelayMs: number;
    timeoutMs: number;
}

export interface LoggingSettings {
    level: 'debug' | 'info' | 'warn' | 'error';
    file: string;
}
