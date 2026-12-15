import * as fs from 'node:fs';
import * as path from 'node:path';
import { crc32 } from 'node:zlib';

import ExFS from '#/ExFS.ts';
import { toInt32 } from '#/utils/bitwise.ts';

import BinaryWriter from './binary-writer.ts';

interface MixEntry {
    id: number;
    offset: number;
    size: number;
    fileName: string;
}

export default class MixArchive {
    folderPath: string;
    private readonly body: BinaryWriter;
    private readonly entries = new Map<number, MixEntry>();

    // CreateFromFolder
    constructor(folderPath: string) {
        this.folderPath = folderPath;

        const filesArray = ExFS.GetFileArray(this.folderPath);

        // Size the body from the files that go into it, not from a folder-size estimate.
        const bodySize = filesArray.reduce((sum, filePath) => sum + ExFS.GetFileSize(filePath), 0);
        this.body = new BinaryWriter(bodySize);

        for (const filePath of filesArray) {
            this.addFile(filePath);
        }
    }

    private addFile(filePath: string) {
        const fileName = path.basename(filePath);
        const id = MixArchive.getID(fileName);

        const existing = this.entries.get(id);
        if (existing) {
            throw new Error(`MIX ID 0x${id.toString(16)} collision: '${existing.fileName}' and '${fileName}'.`);
        }

        const fileBuffer = ExFS.GetFile(filePath);
        const offset = this.body.writeUniqueBuffer(fileBuffer);
        const size = fileBuffer.length;

        this.entries.set(id, { id, offset, size, fileName });

        return this;
    }

    addLocalMixDatabase() {
        const fileName = 'local mix database.dat';

        const fileList = Array.from(this.entries.values()).map((el) => el.fileName);
        fileList.push(fileName);
        fileList.sort();

        const body = fileList.join('\x00');
        const size = 0x34 + body.length + 1;

        const fileBuffer = Buffer.alloc(size, 0);
        fileBuffer.write('XCC by Olaf van der Spek', 0);
        fileBuffer.writeInt32BE(0x1a041727, 0x18);
        fileBuffer.writeInt32BE(0x10198000, 0x1c);

        fileBuffer.writeInt32LE(size, 0x20);

        fileBuffer.writeInt8(0x05, 0x2c);
        fileBuffer.writeInt32LE(fileList.length, 0x30);
        fileBuffer.write(body, 0x34);

        const id = MixArchive.getID(fileName);
        const offset = this.body.writeUniqueBuffer(fileBuffer);
        this.entries.set(id, { id, offset, size, fileName });

        return this;
    }

    private getHeader(bodySize: number): Buffer {
        const entries = [...this.entries.values()].sort((a, b) => toInt32(a.id) - toInt32(b.id));
        const flagsSize = 4;
        const header = Buffer.alloc(flagsSize + 6 + entries.length * 12);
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
        this.addLocalMixDatabase();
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

    static getID(fileName: string): number {
        fileName = fileName.toUpperCase();

        const a1 = fileName.length % 4;
        if (a1) {
            const a2 = fileName.length & ~3;
            fileName += String.fromCharCode(a1);
            let b = 3 - a1;
            while (b--) fileName += fileName[a2];
        }

        return crc32(Buffer.from(fileName, 'latin1'));
    }
}
