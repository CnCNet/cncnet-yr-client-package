import { readFile, copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import AdmZip from 'adm-zip';
import { parse as parseIni } from 'js-ini';
import type { IIniObject, IIniObjectSection, IniValue } from 'js-ini';

import type { LadderPoolConfig } from '#/interface/config.interface.ts';
import { ImageOptimizerService } from './image-optimizer.service.ts';
import type { ImageOptimizationOptions } from './image-optimizer.service.ts';
import type { MapDownloadService } from './map-download.service.ts';
import type { MapHashService } from './map-hash.service.ts';

function isIniSection(value: IniValue | undefined): value is IIniObjectSection {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A ladder map downloaded and verified in the temp directory, not yet installed */
export interface PreparedMap {
    hash: string;
    /** Extracted .map file in the temp directory */
    tempMapFile: string;
    /** Filename (without extension) generated from the pool's naming pattern */
    generatedName: string;
}

export class MapExtractionService {
    private readonly imageOptimizer: ImageOptimizerService;

    private readonly downloadService: MapDownloadService;
    private readonly hashService: MapHashService;
    private readonly mapDatabaseUrl: string;
    private readonly mapImageBaseUrl: string;
    private readonly tempDirectory: string;
    private readonly mapsDirectory: string;
    private readonly maxRetries: number;
    private readonly retryDelayMs: number;
    private readonly timeoutMs: number;
    private readonly dryRun: boolean;

    constructor(
        downloadService: MapDownloadService,
        hashService: MapHashService,
        mapDatabaseUrl: string,
        mapImageBaseUrl: string,
        tempDirectory: string,
        mapsDirectory: string,
        maxRetries: number,
        retryDelayMs: number,
        timeoutMs: number,
        imageOptimizationSettings: ImageOptimizationOptions,
        dryRun: boolean = false,
    ) {
        this.downloadService = downloadService;
        this.hashService = hashService;
        this.mapDatabaseUrl = mapDatabaseUrl;
        this.mapImageBaseUrl = mapImageBaseUrl;
        this.tempDirectory = tempDirectory;
        this.mapsDirectory = mapsDirectory;
        this.maxRetries = maxRetries;
        this.retryDelayMs = retryDelayMs;
        this.timeoutMs = timeoutMs;
        this.dryRun = dryRun;
        this.imageOptimizer = new ImageOptimizerService(imageOptimizationSettings);
    }

    /**
     * Downloads the map ZIP into the temp directory, extracts it, verifies the hash and
     * works out the filename. Runs in dry-run mode too (it only writes to the temp directory),
     * so the preview shows real filenames.
     */
    async prepare(hash: string, apiMapName: string, ladderPool: LadderPoolConfig): Promise<PreparedMap> {
        // The hash comes from the API and is used in paths below
        if (!/^[0-9a-f]{40}$/.test(hash)) {
            throw new Error(`Invalid map hash for ${apiMapName}: ${hash}`);
        }

        const tempDownloadsDir = join(this.tempDirectory, 'downloads');
        const tempExtractedDir = join(this.tempDirectory, 'extracted', hash);
        await mkdir(tempDownloadsDir, { recursive: true });
        await mkdir(tempExtractedDir, { recursive: true });

        const zipPath = join(tempDownloadsDir, `${hash}.zip`);
        const zipUrl = `${this.mapDatabaseUrl}/${hash}.zip`;
        console.log(`    Downloading ZIP: ${zipUrl}`);
        await this.downloadService.downloadFile(zipUrl, zipPath, this.maxRetries, this.retryDelayMs, this.timeoutMs);

        const extractedFiles = this.extractZip(zipPath, tempExtractedDir);
        const mapFile = extractedFiles.find((f) => f.toLowerCase().endsWith('.map'));
        if (!mapFile) {
            throw new Error(`No .map file found in ZIP for hash ${hash}`);
        }

        if (!(await this.hashService.matchesHash(mapFile, hash))) {
            const actual = await this.hashService.computeFileHash(mapFile);
            throw new Error(`Hash mismatch for ${apiMapName}: expected ${hash}, got ${actual}`);
        }

        // js-ini rejects section headers followed by a comment, e.g. "[E1] ; GI 20% slower"
        const content = (await readFile(mapFile, 'utf-8')).replace(/^(\s*\[[^\]\r\n]*\])[ \t]*;[^\r\n]*/gm, '$1');
        const mapIni = parseIni(content);
        const playerCount = this.extractPlayerCount(mapIni);
        const generatedName = this.buildFileName(
            ladderPool,
            playerCount,
            this.chooseNameSource(apiMapName, isIniSection(mapIni.Basic) ? mapIni.Basic.Name : undefined),
        );

        return { hash, tempMapFile: mapFile, generatedName };
    }

    /**
     * Copies a prepared map (and its preview image) into the maps directory as <finalFileName>.map.
     * In dry-run mode only logs what would happen.
     */
    async install(prepared: PreparedMap, finalFileName: string, imageHash: string | null): Promise<void> {
        const destPath = join(this.mapsDirectory, `${finalFileName}.map`);
        const imageUrl = imageHash ? `${this.mapImageBaseUrl}/${imageHash}.png` : null;

        if (this.dryRun) {
            console.log(`    [DRY RUN] Would write: ${destPath}`);
            if (imageUrl) {
                console.log(`    [DRY RUN] Would download image: ${imageUrl}`);
            }
            return;
        }

        await copyFile(prepared.tempMapFile, destPath);
        console.log(`    Wrote: ${destPath}`);

        if (imageUrl) {
            try {
                const imagePath = join(this.mapsDirectory, `${finalFileName}.png`);
                await this.downloadService.downloadFile(
                    imageUrl,
                    imagePath,
                    this.maxRetries,
                    this.retryDelayMs,
                    this.timeoutMs,
                );
                await this.imageOptimizer.optimizeImage(imagePath);
            } catch (error) {
                console.warn(
                    `    [WARN] Failed to download preview image ${imageUrl}:`,
                    error instanceof Error ? error.message : String(error),
                );
            }
        }
    }

    private extractZip(zipPath: string, destDir: string): string[] {
        const zip = new AdmZip(zipPath);
        zip.extractAllTo(destDir, true);
        return zip.getEntries().map((entry) => join(destDir, entry.entryName));
    }

    /**
     * The ladder API name is what players see and matches the existing hand-made filenames
     * (e.g. "Prime Blitz" -> blitz_prime). Use the map's [Basic] Name only when the API name
     * looks like a filename or hash (e.g. "goldvall.map", "2_across_the_frost", "dawn_3e1a...").
     */
    private chooseNameSource(apiMapName: string, basicName: unknown): string {
        const api = String(apiMapName ?? '').trim();
        const looksLikeFilename =
            /\.(map|mpr|yrm)$/i.test(api) || /[0-9a-f]{32,}/i.test(api) || (/_/.test(api) && !/\s/.test(api));
        if (api && !looksLikeFilename) {
            return api;
        }
        return typeof basicName === 'string' && basicName.trim() ? basicName : api;
    }

    private buildFileName(ladderPool: LadderPoolConfig, playerCount: number, rawMapName: string): string {
        const extractedName = this.extractMapName(rawMapName);
        let sanitizedName = this.sanitizeMapName(extractedName);

        // If the sanitized name still starts with a number followed by underscore,
        // the player-count extraction didn't catch it - remove it now
        if (/^\d+_/.test(sanitizedName)) {
            sanitizedName = sanitizedName.replace(/^\d+_/, '');
        }

        if (!sanitizedName) {
            throw new Error(`Map name '${rawMapName}' is empty after sanitization`);
        }

        return ladderPool.fileNamePattern
            .replace('{players}', playerCount.toString())
            .replace('{mapname}', sanitizedName);
    }

    private extractPlayerCount(mapIni: IIniObject): number {
        // Try Header->NumberStartingPoints first
        const fromHeader = isIniSection(mapIni.Header) && mapIni.Header.NumberStartingPoints;
        if (fromHeader) {
            return parseInt(String(fromHeader), 10);
        }

        // Fallback to Basic->MaxPlayer
        const fromBasic = isIniSection(mapIni.Basic) && mapIni.Basic.MaxPlayer;
        if (fromBasic) {
            return parseInt(String(fromBasic), 10);
        }

        throw new Error('Could not determine player count from map file');
    }

    private extractMapName(rawName: string): string {
        // Drop a trailing file extension some authors put in [Basic]->Name (e.g. "XEB1.map")
        let cleaned = String(rawName)
            .trim()
            .replace(/\.(map|mpr|yrm)$/i, '');

        // Remove player count prefixes: [2] Map Name, (4) Map Name, 2 - Map Name, ...
        cleaned = cleaned.replace(/^[\[\(]?\d+[\]\)\-\s:]+\s*/g, '');

        // Remove number at start followed by underscore (e.g., "2_map_name" -> "map_name")
        cleaned = cleaned.replace(/^\d+_/, '');

        // If there's still a number at the start followed by space, remove it
        cleaned = cleaned.replace(/^\d+\s+/, '');

        return cleaned.trim();
    }

    private sanitizeMapName(mapName: string): string {
        let cleaned = mapName.toLowerCase();

        // Remove all occurrences of "blitz" (will be added as prefix by pattern)
        cleaned = cleaned.replace(/[\s\-_]*blitz[\s\-_]*/gi, ' ');

        // Remove all occurrences of "2v2" (will be added as suffix for 2v2 maps)
        cleaned = cleaned.replace(/[\s\-_]*2v2[\s\-_]*/gi, ' ');

        // Remove version annotations (v1, v2, v9b, v11.3, v12.8, v.02, etc.)
        cleaned = cleaned.replace(/[\s\-_]*\bv\.?\d+(\.\d+)*[a-z]?\b[\s\-_]*/gi, ' ');

        // Remove bare trailing version numbers and dates ("Surge 11.9", "Quick Sand 8.3", "Momento 2024-10-06")
        cleaned = cleaned.replace(/\s+\d+\.\d+(\.\d+)*\s*$/, ' ').replace(/\s+\d{4}-\d{2}-\d{2}\s*$/, ' ');

        // Remove trailing month/year dates, with or without parentheses ("Lake Island (Jan 2023)", "Downhill Rush (feb 15 2025)")
        cleaned = cleaned.replace(
            /\s*\(?\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(\s+\d{1,2},?)?\s+\d{4}\)?\s*$/i,
            ' ',
        );

        // Remove housekeeping suffixes ("Carnival_fixed", "Campgrounds (no preview)")
        cleaned = cleaned.replace(/\([^)]*preview[^)]*\)/gi, ' ').replace(/[\s_\-]+fixed\s*$/i, ' ');

        cleaned = cleaned.trim();

        return cleaned
            .replace(/[\s.]+/g, '_') // Spaces and dots to underscores (dots would break extensions)
            .replace(/[^a-z0-9_\-]/g, '') // Remove special chars
            .replace(/_+/g, '_') // Collapse multiple underscores
            .replace(/^_+|_+$/g, '') // Trim underscores from edges
            .replace(/^-+|-+$/g, ''); // Trim dashes from edges
    }
}
