import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { test } from 'node:test';

import MixArchive, { type MixOptions } from '#/mix/mix-archive.ts';
import { getNameIdAlgorithm } from '#/mix/name-format.ts';
import { createFixture } from './fixture.ts';

const options: MixOptions = {
    layout: 'classic',
    includeLmd: false,
    xccGameId: 5,
    nameIdAlgorithm: getNameIdAlgorithm('padded-crc32'),
};

for (const layout of ['classic', 'extended'] as const) {
    test(`${layout} header uses signed ID order and shared offsets for duplicates`, (t) => {
        const { file, output } = createFixture(t);
        const files = [file('hello.txt', 'ab'), file('rules.ini', 'c'), file('bytes.bin', 'ab')];
        new MixArchive(files, { ...options, layout }).save(output);
        const flags = layout === 'extended' ? '00000000' : '';
        const expected = Buffer.from(
            flags +
                [
                    '0300', // Three index entries.
                    '03000000', // Three bytes of file data after deduplication.

                    // Each entry stores the ID, body-relative offset and size in little-endian order.
                    // rules.ini sorts first because its ID is negative as a signed 32-bit integer.
                    '6ca925f0', // rules.ini
                    '02000000', // Offset 2
                    '01000000', // Size 1
                    'e506ba51', // hello.txt
                    '00000000', // Offset 0
                    '02000000', // Size 2
                    '45004b56', // bytes.bin shares the data of hello.txt.
                    '00000000', // Offset 0
                    '02000000', // Size 2

                    '616263', // Body in write order, "ab" followed by "c".
                ].join(''),
            'hex',
        );
        assert.deepEqual(fs.readFileSync(output), expected);
    });
}

test('the XCC database shares its offset with an identical input file', (t) => {
    const { file, output } = createFixture(t);
    const resource = file('rules.ini', '');
    const withDatabase = { ...options, includeLmd: true };
    const bodyStart = 6 + 2 * 12; // Classic header and two index entries.

    new MixArchive([resource], withDatabase).save(output);
    const database = fs.readFileSync(output).subarray(bodyStart);
    fs.writeFileSync(resource, database);

    new MixArchive([resource], withDatabase).save(output);
    const archive = fs.readFileSync(output);
    assert.equal(archive.readUInt16LE(0), 2);
    assert.equal(archive.readUInt32LE(10), 0);
    assert.equal(archive.readUInt32LE(22), 0);
    assert.deepEqual(archive.subarray(bodyStart), database);
});

test('empty archives without XCC have unambiguous headers', (t) => {
    const { output } = createFixture(t);
    new MixArchive([], options).save(output);
    // Classic needs one entry to distinguish it from the extended layout.
    // The XCC placeholder has ID 0x366e051f, offset 0 and size 0.
    assert.deepEqual(fs.readFileSync(output), Buffer.from('0100000000001f056e360000000000000000', 'hex'));
    new MixArchive([], { ...options, layout: 'extended' }).save(output);
    const extendedHeaderSize = 4 + 2 + 4; // Flags, entry count and body size.
    assert.deepEqual(fs.readFileSync(output), Buffer.alloc(extendedHeaderSize));
});

test('validation precedes file reads and reports both conflicting sources', () => {
    assert.throws(() => new MixArchive(['a/one', 'b/ONE'], options), /collision.*a\/one.*b\/ONE/);
    assert.throws(() => new MixArchive(['missing', 'bad\0name'], options), /Invalid MIX filename/);
    const withDatabase = { ...options, includeLmd: true };
    assert.throws(() => new MixArchive(['LOCAL MIX DATABASE.DAT'], withDatabase), /collision.*generated XCC database/);
    assert.throws(() => new MixArchive(Array<string>(32767).fill('missing'), withDatabase), /32768 entries/);
});

test('failed replacement leaves the destination intact and removes temporary files', (t) => {
    const { root, directory, file } = createFixture(t);
    const destination = directory('existing.mix');
    const marker = file('existing.mix/marker', 'original');
    const before = fs.readdirSync(root);
    const archive = new MixArchive([], options);
    assert.throws(() => archive.save(destination), /rename/);
    assert.equal(fs.readFileSync(marker, 'utf8'), 'original');
    assert.deepEqual(fs.readdirSync(root), before);
});
