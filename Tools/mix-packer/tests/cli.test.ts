import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

import { createFixture } from './fixture.ts';

test('CLI validates options before looking for input packs', (t) => {
    const { run } = createFixture(t);
    for (const [args, error] of [
        [['--game', 'td', '--layout', 'extended'], /Invalid --layout/],
        [['--game', 'unknown'], /Unknown game/],
        [['--xccGameId', '256'], /Invalid --xccGameId/],
        [['--nameFormat', 'constructor'], /Invalid --nameFormat/],
    ] as const) {
        const result = run(...args);
        assert.equal(result.status, 1);
        assert.match(result.stderr, error);
    }
});

test('yr, ts and ra1 default to extended MIX headers', (t) => {
    const { file, output, run } = createFixture(t);
    file('in/main.pack/rules.ini');
    for (const game of ['yr', 'ts', 'ra1']) {
        const result = run('--game', game, '--no-lmd', '--outDir', path.join(output, game));
        assert.equal(result.status, 0, result.stderr);
        const archive = fs.readFileSync(path.join(output, game, 'main.mix'));
        assert.equal(archive.readUInt32LE(0), 0, game);
        assert.equal(archive.readUInt16LE(4), 1, game);
    }
});

test('CLI overrides the algorithm and XCC ID while keeping the td classic header', (t) => {
    const { file, output, run } = createFixture(t);
    file('in/main.pack/Rules.ini', 'abc');
    const result = run('--game', 'td', '--nameFormat', 'padded-crc32', '--xccGameId', '6');
    assert.equal(result.status, 0, result.stderr);
    const archive = fs.readFileSync(path.join(output, 'main.mix'));
    // The 6-byte classic header and two 12-byte entries put the body at byte 30.
    assert.equal(archive.readUInt16LE(0), 2);
    assert.equal(archive.readUInt32LE(2), archive.length - 30);
    assert.equal(archive.readUInt32LE(6), 0xf025a96c); // Padded CRC32 of Rules.ini
    assert.equal(archive.readUInt32LE(18), 0x366e051f);
    assert.equal(archive.readUInt32LE(22), 3);
    // The database follows the three bytes of Rules.ini.
    const database = archive.subarray(33);
    assert.equal(archive.readUInt32LE(26), database.length);
    assert.equal(database.toString('ascii', 0, 24), 'XCC by Olaf van der Spek');
    assert.equal(database.toString('hex', 24, 32), '1a04172710198000');
    // The 32-byte signature precedes size, type, version, game ID and name count.
    assert.deepEqual(
        [32, 36, 40, 44, 48].map((offset) => database.readUInt32LE(offset)),
        [database.length, 0, 0, 6, 2],
    );
    assert.equal(database.toString('ascii', 52), 'Rules.ini\0local mix database.dat\0');
});
