import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getNameIdAlgorithm, type NameFormat } from '#/mix/name-format.ts';

// Known IDs from mix-arc, src/internal/names/nameformat.
const vectors: Record<NameFormat, [string, number][]> = {
    rol1: [
        ['', 0],
        ['A', 0x41],
        ['ABCD', 0x44434241],
        ['ABCDE', 0x888684c7],
    ],
    rol3: [
        ['RULES.INI', 0xf157b213],
        ['LOCAL MIX DATABASE.DAT', 0xdcfbd989],
    ],
    ror6: [
        ['RULES.INI', 0x4301a36f],
        ['LOCAL MIX DATABASE.DAT', 0xfb979da6],
    ],
    'padded-crc32': [
        ['local mix database.dat', 0x366e051f],
        ['HELLO.TXT', 0x51ba06e5],
        ['RULES.INI', 0xf025a96c],
        ['BYTES.BIN', 0x564b0045],
        ['EMPTY.SHP', 0x740e6e9d],
        ['A', 0xeb978531],
        ['AB', 0x421faa6e],
        ['ABC', 0x33aff496],
        ['ABCD', 0xdb1720a5],
        ['ABCDE', 0x518e3366],
    ],
};

for (const [format, cases] of Object.entries(vectors)) {
    test(`${format} matches known IDs and ignores ASCII case`, () => {
        const algorithm = getNameIdAlgorithm(format);
        for (const [name, expected] of cases) {
            assert.equal(algorithm.getId(name), expected, name);
        }
        assert.equal(algorithm.getId('Rules.ini'), algorithm.getId('RULES.INI'));
    });
}

test('filename algorithms reject null bytes and non-ASCII characters', () => {
    for (const format of Object.keys(vectors)) {
        const algorithm = getNameIdAlgorithm(format);
        for (const name of ['bad\0name', 'caf\u00e9']) {
            assert.throws(() => algorithm.getId(name), /Invalid MIX filename.*index 3/, format);
        }
    }
});
