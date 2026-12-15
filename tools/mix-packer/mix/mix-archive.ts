import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { toInt32 } from '#/utils/bitwise.ts';

import BinaryWriter from './binary-writer.ts';
import * as constants from './constants.ts';
import type { NameIdAlgorithm } from './name-format.ts';

export type MixLayout = 'classic' | 'extended';

export interface MixOptions {
    xccGameId: number;
    nameIdAlgorithm: NameIdAlgorithm;
    layout: MixLayout;
    includeLmd: boolean;
}

interface MixEntry {
    id: number;
    offset: number;
    size: number;
}

interface LocalDatabase {
    id: number;
    names: string[];
    size: number;
}

export default class MixArchive {
    private readonly flagsSize: number;
    private readonly headerSize: number;
    private readonly body: BinaryWriter;
    private readonly entries: MixEntry[] = [];

    constructor(files: readonly string[], options: MixOptions) {
        // The first two bytes of a classic MIX header store the entry count.
        // MIX readers interpret zero here as the start of an extended header.
        // If there are no files and the XCC database is disabled, add a zero-byte
        // placeholder so the classic header reports one entry.
        const needsDatabaseEntry = options.includeLmd || (options.layout === 'classic' && files.length === 0);
        const count = files.length + Number(needsDatabaseEntry);
        if (count > constants.maxEntries) {
            throw new Error(`MIX has ${count} entries, exceeding the limit of ${constants.maxEntries}.`);
        }

        this.flagsSize = options.layout === 'extended' ? constants.extendedFlagsSize : 0;
        this.headerSize = this.flagsSize + constants.classicHeaderSize + count * constants.indexEntrySize;
        const maxBodySize = constants.maxArchiveSize - this.headerSize;

        const { sources, database } = this.prepareFiles(files, options, needsDatabaseEntry);
        const bodySize = this.calculateBodySize(files, database?.size ?? 0, maxBodySize);
        this.body = new BinaryWriter(bodySize, maxBodySize);

        for (const { filePath, id } of sources) {
            this.addFile(filePath, id);
        }
        if (database) {
            this.addLocalDatabase(database, options.xccGameId);
        }
    }

    private prepareFiles(files: readonly string[], options: MixOptions, needsDatabaseEntry: boolean) {
        const sourcesById = new Map<number, string>();
        const names: string[] = [];
        const registerName = (fileName: string, source: string): number => {
            const id = options.nameIdAlgorithm.getId(fileName);
            const existing = sourcesById.get(id);
            if (existing !== undefined) {
                throw new Error(`MIX ID 0x${id.toString(16)} collision: '${existing}' and '${source}'.`);
            }
            sourcesById.set(id, source);
            if (options.includeLmd) names.push(fileName);
            return id;
        };

        const sources = files.map((filePath) => ({
            filePath,
            id: registerName(path.basename(filePath), filePath),
        }));

        if (!needsDatabaseEntry) return { sources, database: undefined };

        const id = registerName(constants.localDatabaseName, `${constants.localDatabaseName} (generated XCC database)`);
        names.sort();
        const size = options.includeLmd
            ? names.reduce((sum, name) => sum + name.length + 1, constants.databaseHeaderSize)
            : 0;
        return { sources, database: { id, names, size } };
    }

    private calculateBodySize(files: readonly string[], databaseSize: number, maxBodySize: number): number {
        let total = databaseSize;
        for (const file of files) {
            const size = fs.statSync(file).size;
            if (size > maxBodySize) throw new Error(`File exceeds the MIX size limit: '${file}'.`);
            total += size;
        }
        return total;
    }

    private addFile(filePath: string, id: number): void {
        const data = fs.readFileSync(filePath);
        const offset = this.body.writeUniqueBuffer(data);
        this.entries.push({ id, offset, size: data.length });
    }

    private addLocalDatabase({ id, names, size }: LocalDatabase, xccGameId: number): void {
        const offset = this.body.writeGeneratedBuffer(size, (target) => {
            if (size > 0) this.writeLocalDatabase(target, names, xccGameId);
        });
        this.entries.push({ id, offset, size });
    }

    private writeLocalDatabase(target: Buffer, names: string[], xccGameId: number): void {
        // The 32-byte XCC signature consists of 24 ASCII bytes followed by eight fixed bytes.
        target.write('XCC by Olaf van der Spek', 0);
        target.writeUInt32BE(0x1a041727, 0x18);
        target.writeUInt32BE(0x10198000, 0x1c);

        // Five little-endian 32-bit fields follow the signature. BinaryWriter zeroes the buffer,
        // so the type (0x24), version (0x28) and upper three bytes of the game ID stay zero.
        target.writeUInt32LE(target.length, 0x20); // Total size including the 52-byte header.
        target.writeUInt8(xccGameId, 0x2c);
        target.writeUInt32LE(names.length, 0x30); // Includes the database's own filename.

        // Each ASCII filename starts after the previous name's single zero terminator.
        let offset = constants.databaseHeaderSize;
        for (const name of names) {
            offset += target.write(name, offset, 'ascii') + 1;
        }
    }

    private getHeader(bodySize: number): Buffer {
        this.entries.sort((a, b) => toInt32(a.id) - toInt32(b.id));
        const header = Buffer.alloc(this.headerSize);
        let offset = header.writeUInt16LE(this.entries.length, this.flagsSize);
        offset = header.writeUInt32LE(bodySize, offset);

        for (const entry of this.entries) {
            offset = header.writeUInt32LE(entry.id, offset);
            offset = header.writeUInt32LE(entry.offset, offset);
            offset = header.writeUInt32LE(entry.size, offset);
        }
        return header;
    }

    private writeArchive(fd: number, mixPath: string, header: Buffer, body: Buffer): void {
        const expected = header.length + body.length;
        try {
            fs.writeFileSync(fd, header);
            fs.writeFileSync(fd, body);
            const written = fs.fstatSync(fd).size;
            if (written !== expected) {
                throw new Error(`${mixPath}: wrote ${written} bytes, expected ${expected}`);
            }
        } finally {
            fs.closeSync(fd);
        }
    }

    save(mixPath: string): this {
        const body = this.body.toBuffer();
        const header = this.getHeader(body.length);
        const tempPath = path.join(path.dirname(mixPath), `.${randomUUID()}.tmp`);
        const fd = fs.openSync(tempPath, 'wx');
        try {
            this.writeArchive(fd, mixPath, header, body);
            fs.renameSync(tempPath, mixPath);
        } catch (error) {
            fs.rmSync(tempPath, { force: true });
            throw error;
        }
        console.log(`${mixPath}: ${this.entries.length} files, ${header.length + body.length} bytes`);
        return this;
    }
}
