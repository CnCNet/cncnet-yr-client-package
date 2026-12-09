import { createHash } from 'crypto';
import { readFile } from 'fs/promises';

export class MapHashService {
  async computeFileHash(filePath: string): Promise<string> {
    const fileBuffer = await readFile(filePath);
    return this.sha1(fileBuffer);
  }

  async verifyFileHash(filePath: string, expectedHash: string): Promise<boolean> {
    const actualHash = await this.computeFileHash(filePath);
    return actualHash === expectedHash;
  }

  /**
   * Checks whether a local file matches the expected (ladder API) hash, ignoring line endings.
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
    const fileBuffer = await readFile(filePath);
    // latin1 maps bytes 1:1, so non-ASCII content survives the round trip unchanged.
    const lf = fileBuffer.toString('latin1').replace(/\r\n/g, '\n');
    const crlf = lf.replace(/\n/g, '\r\n');
    return [this.sha1(fileBuffer), this.sha1(Buffer.from(lf, 'latin1')), this.sha1(Buffer.from(crlf, 'latin1'))];
  }

  private sha1(buffer: Buffer): string {
    return createHash('sha1').update(buffer).digest('hex');
  }
}
