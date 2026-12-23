import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { test, type TestContext } from 'node:test';

import { REPO_ROOT } from './paths.ts';
import { ConfigService } from './service/config.service.ts';
import { LadderApiService } from './service/ladder-api.service.ts';
import { LadderMapsMetadataService } from './service/ladder-maps-metadata.service.ts';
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

/**
 * Dry run in which the RA2 pool's map ID 1 gets the file that YR already uses as yr_copy.map
 * @returns the RA2 pool's actions as "type file", and the number of duplicates left
 */
async function syncReplacedFile(t: TestContext, oldFileAdopted: boolean, oldFileCredits = '') {
    const tempRoot = join(REPO_ROOT, '.temp');
    await mkdir(tempRoot, { recursive: true });
    const dir = await mkdtemp(join(tempRoot, 'test-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const oldMap = mapFile({ gameMode: 'standard', credits: oldFileCredits });
    const newMap = mapFile({ gameMode: 'Battle' });
    await writeFile(join(dir, 'ra2_copy.map'), oldMap);
    await writeFile(join(dir, 'yr_copy.map'), newMap);
    await writeFile(join(dir, 'MPMaps.ini'), '[MultiMaps]\r\n');
    const sha1 = (content: Buffer): string => createHash('sha1').update(content).digest('hex');
    const path = relative(REPO_ROOT, dir);

    const config = await new ConfigService().loadConfig();
    t.mock.method(ConfigService.prototype, 'loadConfig', async () => ({
        ladderPools: config.ladderPools.filter((pool) => pool.name === 'RA2' || pool.name === 'YR'),
        settings: { ...config.settings, mapsDirectory: path, mpMapsIniPath: join(path, 'MPMaps.ini') },
    }));
    const entry = (hash: string, pool: string, mapId: number, adopted: boolean) => ({
        hash,
        pools: { [pool]: { mapId, qmMapId: mapId, gameMode: `${pool} Ladder` } },
        downloadedAt: '2026-01-01T00:00:00.000Z',
        ...(adopted ? { adopted } : {}),
    });
    const metadata = {
        version: '2.0',
        lastSync: '',
        syncedPools: {},
        maps: {
            ra2_copy: entry(sha1(oldMap), 'RA2', 1, oldFileAdopted),
            yr_copy: entry(sha1(newMap), 'YR', 2, false),
        },
    };
    t.mock.method(LadderMapsMetadataService.prototype, 'load', async function (this: { metadata: unknown }) {
        this.metadata = metadata;
    });
    t.mock.method(LadderApiService.prototype, 'fetchLadderMaps', async (endpoint: string) => {
        const id = endpoint.includes('/ra2/') ? 1 : 2;
        return [{ id, hash: sha1(newMap), map: { id, hash: sha1(newMap), name: 'Test' } }];
    });

    const results = await new LadderMapsSyncService(true).syncAllLadders();
    assert.deepEqual(results.get('YR')!.actions, []);
    const { actions, duplicates } = results.get('RA2')!;
    return { actions: actions.map((action) => `${action.type} ${action.file}`), duplicates: duplicates.length };
}

test('uses the existing file when a map ID gets a file the client already has', async (t) => {
    assert.deepEqual(await syncReplacedFile(t, false), {
        actions: ['share yr_copy.map', 'delete ra2_copy.map'],
        duplicates: 0,
    });
});

test("moves the ladder's version into the client's own file of the same map", async (t) => {
    assert.deepEqual(await syncReplacedFile(t, true), {
        actions: ['share ra2_copy.map', 'delete yr_copy.map'],
        duplicates: 0,
    });
});

test("keeps the client's own file if it plays differently", async (t) => {
    assert.deepEqual(await syncReplacedFile(t, true, '5000'), {
        actions: ['share yr_copy.map', 'untrack ra2_copy.map'],
        duplicates: 0,
    });
});
