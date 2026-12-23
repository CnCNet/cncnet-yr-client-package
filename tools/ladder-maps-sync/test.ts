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
import { MapExtractionService } from './service/map-extraction.service.ts';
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

const sha1 = (content: Buffer): string => createHash('sha1').update(content).digest('hex');
const [A, B, C] = ['1000', '2000', '3000'].map((credits) => mapFile({ credits })) as [Buffer, Buffer, Buffer];

type Pools = Record<string, [mapId: number, entryId: number]>;
const tracked = (content: Buffer, pools: Pools, adopted = false, originalName = 'Test') => ({
    hash: sha1(content),
    pools: Object.fromEntries(
        Object.entries(pools).map(([pool, [mapId, qmMapId]]) => [pool, { mapId, qmMapId, gameMode: pool }]),
    ),
    downloadedAt: '2026-01-01T00:00:00.000Z',
    originalName,
    ...(adopted ? { adopted } : {}),
});
const served = (id: number, mapId: number, content: Buffer, name = 'Test') => ({
    id,
    hash: sha1(content),
    map: { id: mapId, hash: sha1(content), name },
});

/** Dry run with these files, metadata entries and API maps; A, B and C can be downloaded */
async function dryRun(
    t: TestContext,
    files: Record<string, Buffer>,
    maps: Record<string, ReturnType<typeof tracked> & { keepWhenRemoved?: boolean }>,
    api: Record<string, ReturnType<typeof served>[]>,
) {
    const tempRoot = join(REPO_ROOT, '.temp');
    await mkdir(tempRoot, { recursive: true });
    const dir = await mkdtemp(join(tempRoot, 'test-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const mapsDir = join(dir, 'maps');
    await mkdir(mapsDir);
    for (const [file, content] of Object.entries(files)) {
        await writeFile(join(mapsDir, `${file}.map`), content);
    }

    const config = await new ConfigService().loadConfig();
    const ladderPools = config.ladderPools.filter((pool) => pool.name in api);
    t.mock.method(ConfigService.prototype, 'loadConfig', async () => ({
        ladderPools,
        settings: {
            ...config.settings,
            mapsDirectory: relative(REPO_ROOT, mapsDir),
            mpMapsIniPath: relative(REPO_ROOT, join(dir, 'MPMaps.ini')),
        },
    }));
    t.mock.method(LadderMapsMetadataService.prototype, 'load', async function (this: { metadata: unknown }) {
        this.metadata = { version: '2.0', lastSync: '', syncedPools: {}, maps };
    });
    t.mock.method(
        LadderApiService.prototype,
        'fetchLadderMaps',
        async (endpoint: string) => api[ladderPools.find((pool) => pool.apiEndpoint === endpoint)!.name],
    );
    t.mock.method(MapExtractionService.prototype, 'prepare', async (hash: string) => {
        const tempMapFile = join(dir, `${hash}.map`);
        await writeFile(
            tempMapFile,
            [A, B, C].find((content) => sha1(content) === hash)!,
        );
        return { hash, tempMapFile, generatedName: 'generated' };
    });

    const results = await new LadderMapsSyncService(true).syncAllLadders();
    return [...results].flatMap(([pool, { actions }]) => actions.map((a) => `${pool} ${a.type} ${a.file}`));
}

test('two pools that swap a shared file for different versions each get their own file', async (t) => {
    const maps = { shared: tracked(A, { RA2: [1, 10], YR: [2, 20] }) };
    await dryRun(t, { shared: A }, maps, { RA2: [served(10, 3, B)], YR: [served(20, 4, C)] });
    assert.equal(maps.shared.hash, sha1(B));
    assert.deepEqual(Object.keys(maps.shared.pools), ['RA2']);
    assert.equal((maps as Record<string, { hash: string }>)['generated']!.hash, sha1(C));
});

test('an update does not overwrite a file that another pool started to share in the same run', async (t) => {
    const maps = { x: tracked(A, { RA2: [1, 10] }) };
    await dryRun(t, { x: A }, maps, { RA2: [served(10, 1, B)], YR: [served(20, 2, A)] });
    assert.equal(maps.x.hash, sha1(A));
    assert.deepEqual(Object.keys(maps.x.pools), ['YR']);
    assert.equal((maps as Record<string, { hash: string }>)['generated']!.hash, sha1(B));
});

test('a pool entry reused for a different map does not overwrite the old map', async (t) => {
    const swap = (newName: string) =>
        dryRun(
            t,
            { old: A },
            { old: tracked(A, { RA2: [1, 10] }, true, 'Hills Between v1') },
            { RA2: [served(10, 2, B, newName)] },
        );
    assert.deepEqual(await swap('Dry Heat'), ['RA2 new generated.map', 'RA2 untrack old.map']);
    t.mock.restoreAll();
    assert.deepEqual(await swap('Hills Between v2'), ['RA2 update old.map']);
});

test("merging identical files keeps the client's own file", async (t) => {
    const maps = { a_copy: tracked(A, { RA2: [1, 10] }), own: tracked(A, { YR: [2, 20] }, true) };
    const actions = await dryRun(t, { a_copy: A, own: A }, maps, { RA2: [served(10, 1, A)], YR: [served(20, 2, A)] });
    assert.deepEqual(actions, ['RA2 share own.map', 'RA2 delete a_copy.map']);
});

test('two pools that change to the same new version end up with one file', async (t) => {
    const maps = { a_copy: tracked(A, { RA2: [1, 10] }), own: tracked(B, { YR: [2, 20] }, true) };
    const actions = await dryRun(t, { a_copy: A, own: B }, maps, { RA2: [served(10, 1, C)], YR: [served(20, 2, C)] });
    assert.deepEqual(actions, ['RA2 update a_copy.map', 'YR share a_copy.map', 'YR untrack own.map']);
});

test("Blitz does not delete the client's own map, or one that another pool keeps", async (t) => {
    const leave = async (adopted: boolean, inRa2: boolean, keepWhenRemoved = false) => {
        t.mock.restoreAll();
        const maps = {
            stock: {
                ...tracked(A, { ...(inRa2 ? { RA2: [1, 10] } : {}), blitz: [2, 20] } as Pools, adopted),
                keepWhenRemoved,
            },
            ra2: tracked(B, { RA2: [3, 30] }),
            blitz: tracked(C, { blitz: [4, 40] }),
        };
        const files = { stock: A, ra2: B, blitz: C };
        return (await dryRun(t, files, maps, { RA2: [served(30, 3, B)], blitz: [served(40, 4, C)] })).at(-1);
    };
    assert.equal(await leave(true, true), 'blitz untrack stock.map');
    assert.equal(await leave(false, true), 'blitz untrack stock.map');
    assert.equal(await leave(false, false, true), 'blitz untrack stock.map');
    assert.equal(await leave(false, false), 'blitz delete stock.map');
});

test('rejects an API hash that is not a SHA-1 before using it in a path', async () => {
    const config = await new ConfigService().loadConfig();
    const prepare = MapExtractionService.prototype.prepare;
    await assert.rejects(prepare('../../evil', 'Test', config.ladderPools[0]!), /Invalid map hash/);
});
