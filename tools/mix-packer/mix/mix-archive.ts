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

export default class MixArchive {
    private readonly options: MixOptions;
    private readonly body: BinaryWriter;
    private readonly entries = new Map<number, MixEntry>();

    constructor(files: readonly string[], options: MixOptions) {
        this.options = options;

        const bodySize = files.reduce((sum, filePath) => sum + fs.statSync(filePath).size, 0);
        this.body = new BinaryWriter(bodySize);

        for (const file of files) {
            this.addFile(file);
        }
        this.addLocalMixDatabase();
    }

    private addFile(filePath: string) {
        const fileName = path.basename(filePath);
        const id = this.options.nameIdAlgorithm.getId(fileName);
        const existing = this.entries.get(id);
        if (existing) {
            throw new Error(`MIX ID 0x${id.toString(16)} collision: '${existing.fileName}' and '${fileName}'.`);
        }
        const fileBuffer = fs.readFileSync(filePath);
        const offset = this.body.writeUniqueBuffer(fileBuffer);
        const size = fileBuffer.length;

        this.entries.set(id, { id, offset, size, fileName });

        return this;
    }

    private buildLocalDatabase(): Buffer {
        const fileList = Array.from(this.entries.values()).map((el) => el.fileName);
        fileList.push(constants.localDatabaseName);
        fileList.sort();

        const body = fileList.join('\x00');
        const size = 0x34 + body.length + 1;

        const fileBuffer = Buffer.alloc(size, 0);
        fileBuffer.write('XCC by Olaf van der Spek', 0);
        fileBuffer.writeInt32BE(0x1a041727, 0x18);
        fileBuffer.writeInt32BE(0x10198000, 0x1c);

        fileBuffer.writeInt32LE(size, 0x20);

        fileBuffer.writeUInt8(this.options.xccGameId, 0x2c);
        fileBuffer.writeInt32LE(fileList.length, 0x30);
        fileBuffer.write(body, 0x34);

        return fileBuffer;
    }

    private addLocalMixDatabase() {
        // A zero entry count would make an empty classic archive look extended.
        if (!this.options.includeLmd && (this.options.layout === 'extended' || this.entries.size > 0)) return;

        const id = this.options.nameIdAlgorithm.getId(constants.localDatabaseName);
        const existing = this.entries.get(id);
        if (existing) {
            throw new Error(
                `MIX ID 0x${id.toString(16)} collision: '${existing.fileName}' and '${constants.localDatabaseName} (generated XCC database)'.`,
            );
        }
        const data = this.options.includeLmd ? this.buildLocalDatabase() : Buffer.alloc(0);
        const offset = this.body.writeUniqueBuffer(data);
        this.entries.set(id, { id, offset, size: data.length, fileName: constants.localDatabaseName });
    }

    private getHeader(bodySize: number): Buffer {
        const entries = [...this.entries.values()].sort((a, b) => toInt32(a.id) - toInt32(b.id));
        const flagsSize = this.options.layout === 'extended' ? constants.extendedFlagsSize : 0;
        const header = Buffer.alloc(flagsSize + constants.classicHeaderSize + entries.length * 12);
        let offset = header.writeUInt16LE(entries.length, flagsSize);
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
