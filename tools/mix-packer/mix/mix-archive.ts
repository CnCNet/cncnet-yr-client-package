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
    fileName: string;
}

interface LocalDatabase {
    id: number;
    names: string[];
    size: number;
}

export default class MixArchive {
    private readonly options: MixOptions;
    private readonly flagsSize: number;
    private readonly headerSize: number;
    private readonly body: BinaryWriter;
    private readonly entries = new Map<number, MixEntry>();

    constructor(files: readonly string[], options: MixOptions) {
        this.options = options;
        // A zero entry count would make an empty classic archive look extended.
        const needsDatabaseEntry = options.includeLmd || (options.layout === 'classic' && files.length === 0);
        const count = files.length + Number(needsDatabaseEntry);
        if (count > constants.maxEntries) {
            throw new Error(`MIX has ${count} entries, exceeding the limit of ${constants.maxEntries}.`);
        }

        this.flagsSize = options.layout === 'extended' ? constants.extendedFlagsSize : 0;
        this.headerSize = this.flagsSize + constants.classicHeaderSize + count * constants.indexEntrySize;
        const maxBodySize = constants.maxArchiveSize - this.headerSize;

        const databaseNames = options.includeLmd
            ? [...files.map((file) => path.basename(file)), constants.localDatabaseName].sort()
            : [];
        const databaseSize = options.includeLmd
            ? databaseNames.reduce((size, name) => size + name.length + 1, constants.databaseHeaderSize)
            : 0;
        const bodySize = this.calculateBodySize(files, databaseSize, maxBodySize);
        this.body = new BinaryWriter(bodySize, maxBodySize);

        for (const file of files) {
            const fileName = path.basename(file);
            const id = this.options.nameIdAlgorithm.getId(fileName);
            const existing = this.entries.get(id);
            if (existing) {
                throw new Error(`MIX ID 0x${id.toString(16)} collision: '${existing.fileName}' and '${fileName}'.`);
            }
            const data = fs.readFileSync(file);
            const offset = this.body.writeUniqueBuffer(data);
            this.entries.set(id, { id, offset, size: data.length, fileName });
        }

        if (needsDatabaseEntry) {
            const id = this.options.nameIdAlgorithm.getId(constants.localDatabaseName);
            const existing = this.entries.get(id);
            if (existing) {
                throw new Error(
                    `MIX ID 0x${id.toString(16)} collision: '${existing.fileName}' and '${constants.localDatabaseName} (generated XCC database)'.`,
                );
            }
            this.addLocalDatabase({ id, names: databaseNames, size: databaseSize }, options.xccGameId);
        }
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

    private addLocalDatabase({ id, names, size }: LocalDatabase, xccGameId: number): void {
        const offset = this.body.writeGeneratedBuffer(size, (target) => {
            if (size > 0) this.writeLocalDatabase(target, names, xccGameId);
        });
        this.entries.set(id, { id, offset, size, fileName: constants.localDatabaseName });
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
        const entries = [...this.entries.values()].sort((a, b) => toInt32(a.id) - toInt32(b.id));
        const header = Buffer.alloc(this.headerSize);
        let offset = header.writeUInt16LE(entries.length, this.flagsSize);
        offset = header.writeUInt32LE(bodySize, offset);

        for (const entry of entries) {
            offset = header.writeUInt32LE(entry.id, offset);
            offset = header.writeUInt32LE(entry.offset, offset);
            offset = header.writeUInt32LE(entry.size, offset);
        }
        return header;
    }

    save(mixPath: string): this {
        const body = this.body.toBuffer();
        const header = this.getHeader(body.length);
        fs.writeFileSync(mixPath, header);
        fs.appendFileSync(mixPath, body);

        const written = fs.statSync(mixPath).size;
        const expected = header.length + body.length;
        if (written !== expected) {
            throw new Error(`${mixPath}: wrote ${written} bytes, expected ${expected}`);
        }
        console.log(`${mixPath}: ${this.entries.size} files, ${written} bytes`);
        return this;
    }
}
