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

test('an oversized estimate can fit after deduplication at the size limit', () => {
    const writer = new BinaryWriter(10, 2);
    writer.writeUniqueBuffer(Buffer.from('ab'));
    assert.equal(writer.writeUniqueBuffer(Buffer.from('ab')), 0);
    assert.throws(() => writer.writeUniqueBuffer(Buffer.of(1)), /maximum size/);
    assert.equal(writer.toBuffer().toString(), 'ab');
});
