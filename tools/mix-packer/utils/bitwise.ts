export function toInt32(value: number): number {
    return value >> 0;
}

export function toUInt32(value: number): number {
    return value >>> 0;
}

export function rotateLeft(value: number, bits: number): number {
    return toUInt32((value << bits) | (value >>> (32 - bits)));
}
