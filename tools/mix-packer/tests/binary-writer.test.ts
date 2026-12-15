import assert from 'node:assert/strict';
import { test } from 'node:test';

import BinaryWriter from '#/mix/binary-writer.ts';

test('buffer growth preserves data and duplicate offsets', () => {
    const writer = new BinaryWriter(0, 12);
    for (const [data, offset] of [
        ['ab', 0],
        ['cd', 2],
        ['1234', 4],
        ['ab', 0],
        ['cd', 2],
    ] as const) {
        assert.equal(writer.writeUniqueBuffer(Buffer.from(data)), offset);
    }
    assert.equal(writer.toBuffer().toString(), 'abcd1234');
});

test('generated data is zero-filled and deduplicated against file data', () => {
    const writer = new BinaryWriter(8, 8);
    const data = Buffer.of(1, 0, 0, 0);
    writer.writeUniqueBuffer(data);
    assert.equal(
        writer.writeGeneratedBuffer(4, (target) => target.writeUInt8(1)),
        0,
    );
    assert.deepEqual(writer.toBuffer(), data);
});

test('an oversized estimate can fit after deduplication at the size limit', () => {
    const writer = new BinaryWriter(10, 2);
    writer.writeUniqueBuffer(Buffer.from('ab'));
    assert.equal(
        writer.writeGeneratedBuffer(2, (target) => target.write('ab')),
        0,
    );
    assert.throws(() => writer.writeGeneratedBuffer(2, (target) => target.write('cd')), /maximum size/);
    assert.throws(() => writer.writeUniqueBuffer(Buffer.of(1)), /maximum size/);
    assert.equal(writer.toBuffer().toString(), 'ab');
});
