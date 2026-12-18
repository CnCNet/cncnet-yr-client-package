import { crc32 } from 'node:zlib';

import { rotateLeft, toUInt32 } from '#/utils/bitwise.ts';

export type NameFormat = 'rol1' | 'padded-crc32' | 'rol3' | 'ror6';

export interface NameIdAlgorithm {
    getId(name: string): number;
}

function canonicalize(name: string, alignment = 1): Buffer {
    const result = Buffer.alloc(Math.ceil(name.length / alignment) * alignment);
    for (let i = 0; i < name.length; i++) {
        const value = name.charCodeAt(i);
        if (value === 0 || value > 0x7f) {
            throw new Error(`Invalid MIX filename "${name}": expected non-null ASCII at index ${i}`);
        }
        result[i] = value >= 0x61 && value <= 0x7a ? value - 0x20 : value;
    }
    return result;
}

function rolId(name: string, bits: number): number {
    const data = canonicalize(name, 4);
    let id = 0;
    for (let offset = 0; offset < data.length; offset += 4) {
        const rotation = offset + 4 > name.length ? 1 : bits;
        id = toUInt32(rotateLeft(id, rotation) + data.readUInt32LE(offset));
    }
    return id;
}

function ror6Id(name: string): number {
    const data = canonicalize(name);
    let id = 0;
    for (const value of data) {
        id = toUInt32(rotateLeft(id, 26) + ((value - 0x30) & 0x3f));
    }
    return id;
}

class RolAlgorithm implements NameIdAlgorithm {
    private readonly rotation: 1 | 3;

    constructor(rotation: 1 | 3) {
        this.rotation = rotation;
    }

    getId(name: string): number {
        return rolId(name, this.rotation);
    }
}

class PaddedCrc32Algorithm implements NameIdAlgorithm {
    getId(name: string): number {
        const data = canonicalize(name);
        const remainder = data.length % 4;
        if (!remainder) {
            return crc32(data);
        }

        const padding = Buffer.alloc(4 - remainder, data[data.length - remainder]);
        padding[0] = remainder;
        return crc32(padding, crc32(data));
    }
}

class Ror6Algorithm implements NameIdAlgorithm {
    getId(name: string): number {
        return ror6Id(name);
    }
}

const algorithms: Record<NameFormat, NameIdAlgorithm> = {
    rol1: new RolAlgorithm(1),
    'padded-crc32': new PaddedCrc32Algorithm(),
    rol3: new RolAlgorithm(3),
    ror6: new Ror6Algorithm(),
};

export function getNameIdAlgorithm(format: string): NameIdAlgorithm {
    if (!Object.hasOwn(algorithms, format)) {
        throw new Error(`Invalid --nameFormat '${format}'. Choose from ${Object.keys(algorithms).join(', ')}.`);
    }
    return algorithms[format as NameFormat];
}
