import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

/**
 * Which form of a file's content matches a hash:
 * - 'crlf': the content as git checks it out under `*.map text eol=crlf` (LF normalized, then CRLF)
 * - 'lf':   the content with all line endings normalized to LF
 * - 'raw':  the bytes exactly as they are on disk
 */
export type HashVariant = 'crlf' | 'lf' | 'raw';

export interface HashVariantMatch {
    variant: HashVariant;
    /** The content in the matching form */
    bytes: Buffer;
}

/** Sections that don't change how a map plays (lowercase) */
const IGNORED_SECTIONS = new Set(['digest', 'preview', 'previewpack']);
/**
 * [Basic] keys that only label a map (lowercase). GameMode is one: for the maps in the package the
 * client takes the game modes from MPMaps.ini, not from the map file.
 */
const IGNORED_BASIC_KEYS = new Set(['name', 'author', 'gamemode', 'nextscenario', 'altnextscenario']);

export class MapHashService {
    async computeFileHash(filePath: string): Promise<string> {
        const fileBuffer = await readFile(filePath);
        return this.sha1(fileBuffer);
    }

    /**
     * Checks whether a local file holds the content of the expected (ladder API) hash, ignoring line endings.
     *
     * .gitattributes checks .map files out with CRLF line endings, while the original map
     * (whose SHA-1 the ladder API reports) may use LF, or vice versa. A raw byte hash would
     * therefore report an unchanged map as "updated" on some checkouts.
     */
    async matchesHash(filePath: string, expectedHash: string): Promise<boolean> {
        return (await this.computeHashVariants(filePath)).includes(expectedHash);
    }

    /** SHA-1 of the file as-is, with LF line endings, and with CRLF line endings */
    async computeHashVariants(filePath: string): Promise<string[]> {
        const variants = this.variants(await readFile(filePath));
        return [this.sha1(variants.raw), this.sha1(variants.lf), this.sha1(variants.crlf)];
    }

    /**
     * Finds which form of the file matches the hash. 'crlf' is preferred, because that is what
     * git checks out for a normal text .map file; 'lf' and 'raw' mean the original can only be
     * reproduced if git stores the file byte-exact.
     * @returns null if no form matches
     */
    async matchVariant(filePath: string, expectedHash: string): Promise<HashVariantMatch | null> {
        const variants = this.variants(await readFile(filePath));
        for (const variant of ['crlf', 'lf', 'raw'] as const) {
            if (this.sha1(variants[variant]) === expectedHash) {
                return { variant, bytes: variants[variant] };
            }
        }
        return null;
    }

    /**
     * SHA-1 of the map's playable content: two files with the same fingerprint are the same map even if
     * their exact hashes differ. Ignores line endings, trailing whitespace, blank lines, comment-only
     * lines, the sections that don't affect gameplay ([Digest], [Preview], [PreviewPack]) and the
     * [Basic] keys that only label the map (Name, Author, GameMode, NextScenario, AltNextScenario).
     *
     * Example: the stock xpacific.map and the ladder's Pacific Heights differ only in [Basic] Name,
     * Author and NextScenario, so they share a fingerprint.
     */
    async computeFingerprint(filePath: string): Promise<string> {
        return this.fingerprint(await readFile(filePath));
    }

    fingerprint(raw: Buffer): string {
        const kept: string[] = [];
        let section = '';
        for (const rawLine of raw.toString('latin1').split(/\r?\n|\r/)) {
            const line = rawLine.trimEnd();
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(';')) {
                continue;
            }
            const header = /^\[([^\]]*)\]/.exec(trimmed);
            if (header) {
                section = header[1]!.trim().toLowerCase();
                if (!IGNORED_SECTIONS.has(section)) {
                    kept.push(`[${header[1]!.trim()}]`);
                }
                continue;
            }
            if (IGNORED_SECTIONS.has(section)) {
                continue;
            }
            if (section === 'basic') {
                const key = trimmed.split('=', 1)[0]!.trim().toLowerCase();
                if (IGNORED_BASIC_KEYS.has(key)) {
                    continue;
                }
            }
            kept.push(line);
        }
        return this.sha1(Buffer.from(kept.join('\n'), 'latin1'));
    }

    private variants(raw: Buffer): Record<HashVariant, Buffer> {
        // latin1 maps bytes 1:1, so non-ASCII content survives the round trip unchanged.
        // This mirrors git: CRLF is normalized to LF when the file is added, and LF becomes CRLF on checkout.
        const lf = raw.toString('latin1').replace(/\r\n/g, '\n');
        return {
            raw,
            lf: Buffer.from(lf, 'latin1'),
            crlf: Buffer.from(lf.replace(/\n/g, '\r\n'), 'latin1'),
        };
    }

    private sha1(buffer: Buffer): string {
        return createHash('sha1').update(buffer).digest('hex');
    }
}
