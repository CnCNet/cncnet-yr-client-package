import * as fs from 'node:fs';
import * as path from 'node:path';

import CRC32 from './CRC32.ts';
import ExBuffer from './ExBuffer.ts';
import ExFS from './ExFS.ts';

export default class MIXFile {
    folderPath: string;
    body: ExBuffer;

    includedFilesID: Map<
        number,
        {
            id: number;
            offset: number;
            size: number;
            fileName: string;
        }
    >;

    // CreateFromFolder
    constructor(folderPath: string) {
        this.folderPath = folderPath;
        this.includedFilesID = new Map();

        const filesArray = ExFS.GetFileArray(this.folderPath);

        // Size the body from the files that go into it, not from a folder-size estimate.
        const bodySize = filesArray.reduce((sum, filePath) => sum + ExFS.GetFileSize(filePath), 0);
        this.body = new ExBuffer(bodySize);

        for (let i = 0; i < filesArray.length; i++) {
            this.addFile(filesArray[i]);
            // console.log(i + 1, " of ", filesArray.length, "\r");
        }
    }

    addFile(filePath: string) {
        const fileName = path.basename(filePath);
        const id = MIXFile.getID(fileName);

        const existing = this.includedFilesID.get(id);
        if (existing) {
            throw new Error(`MIX ID 0x${id.toString(16)} collision: '${existing.fileName}' and '${fileName}'.`);
        }

        const fileBuffer = ExFS.GetFile(filePath);
        const offset = this.body.findOrCopy(fileBuffer);
        const size = fileBuffer.length;

        this.includedFilesID.set(id, { id, offset, size, fileName });

        return this;
    }

    addLocalMixDatabase() {
        const fileName = 'local mix database.dat';

        const fileList = Array.from(this.includedFilesID.values()).map((el) => el.fileName);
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

        const id = MIXFile.getID(fileName);
        const offset = this.body.findOrCopy(fileBuffer);
        this.includedFilesID.set(id, { id, offset, size, fileName });

        return this;
    }

    getHeader() {
        const array = Array.from(this.includedFilesID.values());
        array.sort((a, b) => ~~a.id - ~~b.id);

        const buf = new ExBuffer(array.length * 12 + 10);
        buf.offset = 10;

        for (const item of array) {
            buf.write(item.id);
            buf.write(item.offset);
            buf.write(item.size);
        }

        const result = buf.GetBuffer();
        result.writeUInt32LE(0x00_00_00_00, 0);
        result.writeUInt16LE(array.length, 4);
        result.writeUInt32LE(this.body.offset, 6);

        return result;
    }

    getBody() {
        return this.body.GetBuffer();
    }

    save(mixPath: string): this {
        this.addLocalMixDatabase();
        const headerBuffer = this.getHeader();
        const bodyBuffer = this.getBody();
        if (bodyBuffer.length !== this.body.offset) {
            throw new Error(
                `${mixPath}: the index describes ${this.body.offset} bytes but only ${bodyBuffer.length} were collected`,
            );
        }

        fs.writeFileSync(mixPath, headerBuffer);
        fs.appendFileSync(mixPath, bodyBuffer);

        const written = fs.statSync(mixPath).size;
        const expected = headerBuffer.length + bodyBuffer.length;
        if (written !== expected) {
            throw new Error(`${mixPath}: wrote ${written} bytes, expected ${expected}`);
        }
        console.log(`${mixPath}: ${this.includedFilesID.size} files, ${written} bytes`);
        return this;
    }

    // ===== statics =====
    static getID(fileName: string): number {
        fileName = fileName.toUpperCase();

        const a1 = fileName.length % 4;
        if (a1) {
            const a2 = fileName.length & ~3;
            fileName += String.fromCharCode(a1);
            let b = 3 - a1;
            while (b--) fileName += fileName[a2];
        }

        return CRC32(fileName);
    }
}
