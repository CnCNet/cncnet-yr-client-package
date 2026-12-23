import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LadderApiService } from './service/ladder-api.service.ts';
import { LadderMapsSyncService } from './service/ladder-maps-sync.service.ts';
import { MapHashService } from './service/map-hash.service.ts';
import { MapSimilarityService } from './service/map-similarity.service.ts';

test('reports ladder API failures even in dry-run mode', async (t) => {
    t.mock.method(LadderApiService.prototype, 'fetchLadderMaps', async () => {
        throw new Error('API unavailable');
    });
    await assert.rejects(new LadderMapsSyncService(true).syncAllLadders(), (error) => {
        assert.ok(error instanceof AggregateError);
        assert.match(error.errors[0].message, /API unavailable/);
        return true;
    });
});

/** A 2 player map with 20 trees and an oil derrick, optionally moved */
function mapFile({ name = 'Test', gameMode = 'standard', dx = 0, dy = 0, credits = '' } = {}): Buffer {
    const cell = (x: number, y: number) => (y + dy) * 1000 + x + dx;
    const trees = Array.from({ length: 20 }, (_, i) => `${cell(20 + i * 2, 30 + ((i * i) % 17))}=TREE0${(i % 3) + 1}`);
    return Buffer.from(
        [
            '[Basic]',
            `Name=${name}`,
            `GameMode=${gameMode}`,
            ...(credits ? [`InitTime=${credits}`] : []),
            '[Map]',
            'Theater=TEMPERATE',
            '[Waypoints]',
            `0=${cell(25, 40)}`,
            `1=${cell(60, 75)}`,
            '[Terrain]',
            ...trees,
            '[Structures]',
            `0=Neutral,BARREL,256,${40 + dx},${50 + dy},0,None,0,0,1,0,0,None,None,None,0`,
        ].join('\r\n'),
        'latin1',
    );
}

test('the fingerprint ignores labels, including GameMode, but not gameplay changes', () => {
    const hashes = new MapHashService();
    const original = hashes.fingerprint(mapFile());
    assert.equal(hashes.fingerprint(mapFile({ name: 'Other', gameMode: 'Battle,YR Ladder Maps' })), original);
    assert.notEqual(hashes.fingerprint(mapFile({ credits: '5000' })), original);
    assert.notEqual(hashes.fingerprint(mapFile({ dx: 1 })), original);
});

test('finds a moved copy of a map, but not an unrelated map', () => {
    const service = new MapSimilarityService();
    const original = service.parseLayout(mapFile());
    assert.deepEqual(service.compare(original, service.parseLayout(mapFile({ dx: -6, dy: 5 }))), {
        overlap: 1,
        shift: { x: -6, y: 5 },
        sameStarts: true,
    });
    const unrelated = {
        ...original,
        objects: original.objects.map((object, i) => ({ ...object, x: object.x + i * i * 3 })),
    };
    assert.equal(service.compare(original, unrelated), null);
});

test('compares map names without the player count, spaces and punctuation', () => {
    const service = new MapSimilarityService();
    const name = (value: string): string => service.parseLayout(mapFile({ name: value })).name;
    assert.equal(name('[6] Tour of Egypt RA2'), name('Tour of Egypt (RA2)'));
    assert.notEqual(name('[2] Speed Demon'), name('[2] Speed Demon (PE)'));
});
