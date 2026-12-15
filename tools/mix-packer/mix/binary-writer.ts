class FileItemArray {
    Array: Array<{ buffer: Buffer; offset: number }> = [];

    add(buffer: Buffer, offset: number): void {
        this.Array.push({ buffer, offset });
    }

    find(source: Buffer): number {
        const result = this.Array.find((i) => {
            return i.buffer.equals(source);
        });
        return result ? result.offset : -1;
    }
}

export default class BinaryWriter {
    fileItems = new FileItemArray();
    private buffer: Buffer;
    private length: number;

    // `size` is the expected number of bytes; the buffer grows if more is written.
    constructor(size: number) {
        this.length = 0;
        this.buffer = Buffer.allocUnsafe(Math.max(size, 1));
    }

    toBuffer(): Buffer {
        return this.buffer.subarray(0, this.length);
    }

    writeUniqueBuffer(source: Buffer) {
        let result = this.fileItems.find(source);
        if (result === -1) {
            result = this.writeBuffer(source);
        }
        return result;
    }

    writeBuffer(source: Buffer) {
        const result = this.length;
        this.ensureCapacity(source.length);
        source.copy(this.buffer, result);
        this.length += source.length;
        this.fileItems.add(this.buffer.subarray(result, this.length), result);

        return result;
    }

    // Make room for `length` more bytes. Buffer.copy drops whatever does not fit in the target
    // without an error, so a buffer that is too small would silently produce a MIX whose index
    // describes bytes that were never written.
    private ensureCapacity(length: number) {
        const needed = this.length + length;
        if (needed <= this.buffer.length) {
            return;
        }
        const grown = Buffer.allocUnsafe(Math.max(needed, this.buffer.length * 2));
        this.buffer.copy(grown, 0, 0, this.length);
        this.buffer = grown;
    }
}
