import { createHash } from 'crypto';
import { readFile } from 'fs/promises';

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
