export default class BinaryWriter {
    private readonly offsetsBySize = new Map<number, number[]>();
    private buffer: Buffer;
    private length = 0;
    constructor(size: number) {
        this.buffer = Buffer.allocUnsafe(size);
    }

    toBuffer(): Buffer {
        return this.buffer.subarray(0, this.length);
    }

    writeUniqueBuffer(source: Buffer): number {
        const existing = this.findOffset(source);
        if (existing !== undefined) return existing;

        this.ensureCapacity(source.length);
        source.copy(this.buffer, this.length);
        return this.commit(source.length);
    }

    // Generate data directly in the unused part of the buffer.
    writeGeneratedBuffer(size: number, write: (target: Buffer) => void): number {
        this.ensureCapacity(size);
        const target = this.buffer.subarray(this.length, this.length + size);
        target.fill(0);
        write(target);
        return this.findOffset(target) ?? this.commit(size);
    }

    private findOffset(source: Buffer): number | undefined {
        return this.offsetsBySize
            .get(source.length)
            ?.find((offset) => this.buffer.subarray(offset, offset + source.length).equals(source));
    }

    private commit(size: number): number {
        const offset = this.length;
        const offsets = this.offsetsBySize.get(size);
        if (offsets) offsets.push(offset);
        else this.offsetsBySize.set(size, [offset]);
        this.length += size;
        return offset;
    }

    private ensureCapacity(size: number): void {
        const needed = this.length + size;
        if (needed <= this.buffer.length) return;

        const capacity = Math.max(needed, this.buffer.length * 2);
        const grown = Buffer.allocUnsafe(capacity);
        this.buffer.copy(grown, 0, 0, this.length);
        this.buffer = grown;
    }
}
