import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

interface PlacedObject {
    type: string;
    x: number;
    y: number;
}

/** The parts of a map that show whether it was made from the same original as another map */
export interface MapLayout {
    /** [Basic] Name in lowercase, without the [players] prefix, spaces and punctuation */
    name: string;
    theater: string;
    /** Start positions relative to the first one, so moving the whole map doesn't change it */
    starts: string;
    /** Buildings and terrain objects (trees, lights, ...) */
    objects: PlacedObject[];
}

export interface MapSimilarity {
    /** Share (0-1) of the objects that line up after moving one map by `shift` */
    overlap: number;
    shift: { x: number; y: number };
    sameStarts: boolean;
}

/** Maps with fewer objects can line up by chance, so they are never compared */
const MIN_OBJECTS = 15;
/** Enough when the start positions have the same layout too */
const MIN_OVERLAP_SAME_STARTS = 0.5;
/** Enough on its own (e.g. a 2 player version of a 4 player map) */
const MIN_OVERLAP = 0.9;
const MAX_PLAYERS = 8;

/**
 * Finds maps that are probably edited, resized or moved copies of each other. The content fingerprint
 * (MapHashService) can't: any edit changes it. This is a hint for a human, not proof: many pairs are
 * deliberate variants (e.g. a Blitz version of a ladder map).
 */
export class MapSimilarityService {
    /** Layouts of all .map files in the directory and its subdirectories, by path without extension */
    async loadLayouts(mapsDir: string): Promise<Map<string, MapLayout>> {
        const files = (await readdir(mapsDir, { recursive: true }))
            .filter((file) => file.toLowerCase().endsWith('.map'))
            .sort();
        const layouts = new Map<string, MapLayout>();
        for (const file of files) {
            layouts.set(file.slice(0, -4).replaceAll('\\', '/'), await this.loadLayout(join(mapsDir, file)));
        }
        return layouts;
    }

    async loadLayout(filePath: string): Promise<MapLayout> {
        return this.parseLayout(await readFile(filePath));
    }

    parseLayout(raw: Buffer): MapLayout {
        let name = '';
        let theater = '';
        const starts: { x: number; y: number }[] = [];
        const objects: PlacedObject[] = [];
        let section = '';
        for (const rawLine of raw.toString('latin1').split(/\r?\n|\r/)) {
            const line = rawLine.trim();
            const header = /^\[([^\]]*)\]/.exec(line);
            if (header) {
                section = header[1]!.trim().toLowerCase();
                continue;
            }
            const separator = line.indexOf('=');
            if (separator < 1 || line.startsWith(';')) {
                continue;
            }
            const key = line.slice(0, separator).trim();
            const value = line.slice(separator + 1).trim();
            if (section === 'basic' && key.toLowerCase() === 'name') {
                name = this.normalizeName(value);
            } else if (section === 'map' && key.toLowerCase() === 'theater') {
                theater = value.toUpperCase();
            } else if (section === 'waypoints' && Number(key) < MAX_PLAYERS) {
                starts.push(this.parseCell(value));
            } else if (section === 'terrain') {
                objects.push({ type: `terrain:${value.toUpperCase()}`, ...this.parseCell(key) });
            } else if (section === 'structures') {
                // Owner,Type,Health,X,Y,...
                const fields = value.split(',');
                objects.push({
                    type: `structure:${(fields[1] ?? '').toUpperCase()}`,
                    x: Number(fields[3]),
                    y: Number(fields[4]),
                });
            }
        }
        starts.sort((a, b) => a.x - b.x || a.y - b.y);
        const first = starts[0];
        return {
            name,
            theater,
            starts: first ? starts.map((s) => `${s.x - first.x},${s.y - first.y}`).join(' ') : '',
            objects,
        };
    }

    /** @returns null if the maps aren't similar enough to be worth a look */
    compare(a: MapLayout, b: MapLayout): MapSimilarity | null {
        const smaller = Math.min(a.objects.length, b.objects.length);
        const larger = Math.max(a.objects.length, b.objects.length);
        const sameStarts = a.starts.includes(' ') && a.starts === b.starts;
        const required = sameStarts ? MIN_OVERLAP_SAME_STARTS : MIN_OVERLAP;
        if (a.theater !== b.theater || smaller < MIN_OBJECTS || smaller / larger < required) {
            return null;
        }

        const byType = new Map<string, PlacedObject[]>();
        for (const object of b.objects) {
            const sameType = byType.get(object.type);
            if (sameType) {
                sameType.push(object);
            } else {
                byType.set(object.type, [object]);
            }
        }
        // Every pair of same-type objects votes for the shift between them; a copy has one clear winner.
        const votes = new Map<string, number>();
        let best = 0;
        let bestShift = '0,0';
        for (const object of a.objects) {
            for (const other of byType.get(object.type) ?? []) {
                const shift = `${other.x - object.x},${other.y - object.y}`;
                const count = (votes.get(shift) ?? 0) + 1;
                votes.set(shift, count);
                if (count > best) {
                    best = count;
                    bestShift = shift;
                }
            }
        }
        const overlap = best / larger;
        if (overlap < required) {
            return null;
        }
        const [x, y] = bestShift.split(',').map(Number);
        return { overlap, shift: { x: x!, y: y! }, sameStarts };
    }

    /** Lowercase, without the [players] prefix, spaces and punctuation */
    normalizeName(name: string): string {
        return name
            .toLowerCase()
            .replace(/^\s*\[\d+\]/, '')
            .replace(/[^\p{L}\p{N}]/gu, '');
    }

    /** True if two ladder names are the same map, ignoring its version ("Tubac v3 - blitz", "Red valley (jan 2023)") */
    isSameName(a: string, b: string): boolean {
        const [nameA, nameB] = [a, b].map((name) =>
            this.normalizeName(
                name
                    .replace(/\.map$/i, '')
                    .replace(/\([^)]*\)/g, '')
                    .replace(/[\s_]+v\.?\d.*$/i, ''),
            ),
        );
        return nameA !== '' && nameA === nameB;
    }

    /** Map files store a cell as Y * 1000 + X */
    private parseCell(cell: string): { x: number; y: number } {
        const value = Number(cell);
        return { x: value % 1000, y: Math.floor(value / 1000) };
    }
}
