import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test, type TestContext } from 'node:test';

import { getPackTargets } from '#/pack-files.ts';
import { createFixture } from './fixture.ts';

function link(t: TestContext, target: string, name: string, type: 'file' | 'dir' = 'file') {
    try {
        fs.symlinkSync(target, name, type);
        return true;
    } catch (error) {
        if (error instanceof Error && 'code' in error && ['EPERM', 'ENOSYS', 'ENOTSUP'].includes(String(error.code))) {
            t.skip('Symbolic links are unavailable');
            return false;
        }
        throw error;
    }
}

test('nested packs are built first and only their generated archives enter the parent', (t) => {
    const { input, output, file, run } = createFixture(t);
    const child = file('in/Main.PACK/sub/Child.PaCk/resource.bin', 'child data');
    const included = file('in/Main.PACK/extra/other.bin');
    const nested = path.join(input, 'Main.PACK/sub/Child.mix');
    const parent = path.join(output, 'Main.mix');
    const excludedFiles = [
        //
        'old.MIX',
        'notes.MD',
        'stringtable00.CSF.ini',
        'LOCAL MIX DATABASE.DAT',
        '.gitkeep',
        '.hidden/file',
    ];

    for (const name of excludedFiles) {
        file('in/Main.PACK/' + name);
    }
    const expected = [
        { destination: nested, files: [child] },
        { destination: parent, files: [included, nested] },
    ];
    assert.deepEqual(getPackTargets(input, output), expected);
    const result = run('--no-lmd', '--layout', 'classic');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(getPackTargets(input, output), expected);
    assert.equal(fs.readFileSync(parent).readUInt16LE(0), 2);
    assert.ok(fs.readFileSync(parent).includes(fs.readFileSync(nested)));
    assert.equal(fs.readFileSync(path.join(input, 'Main.PACK/old.MIX'), 'utf8'), 'data');
});

test('empty input and conflicting destinations fail before writing', (t) => {
    const { input, output, directory } = createFixture(t);
    assert.throws(() => getPackTargets(input, output), /No .pack directories/);
    directory('in/a/audio.pack');
    directory('in/b/Audio.pack');
    assert.throws(() => getPackTargets(input, output), /Conflicting MIX output/);
    assert.ok(!fs.existsSync(output));
});

test('a directory at the parent output prevents replacement of nested archives', (t) => {
    const { directory, file, run } = createFixture(t);
    directory('in/main.pack/child.pack');
    const nested = file('in/main.pack/child.mix', 'previous');
    const destination = directory('out/main.mix');

    const result = run();
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(`MIX output '${destination}' is a directory`));
    assert.equal(fs.readFileSync(nested, 'utf8'), 'previous');
    assert.ok(fs.statSync(destination).isDirectory());
});

test('a nested output pointing to a directory is rejected during planning', (t) => {
    const { input, output, directory, file } = createFixture(t);
    directory('in/main.pack/child.pack');
    const shared = directory('shared');
    const resource = file('shared/resource.bin');
    const destination = path.join(input, 'main.pack/child.mix');
    if (!link(t, shared, destination, 'dir')) return;

    assert.throws(() => getPackTargets(input, output), { message: `MIX output '${destination}' is a directory.` });
    assert.ok(fs.lstatSync(destination).isSymbolicLink());
    assert.equal(fs.readFileSync(resource, 'utf8'), 'data');
});

test('output may be inside the input tree but never within an existing or future pack', (t) => {
    const { input, directory } = createFixture(t);
    directory('in/main.pack');
    for (const name of ['main.pack', 'main.pack/out', 'new.PACK', 'new.pack/sub']) {
        assert.throws(() => getPackTargets(input, path.join(input, name)), /Invalid --outDir/);
    }
    for (const name of ['.', 'out', 'main.pack-backup']) {
        assert.equal(getPackTargets(input, path.join(input, name)).length, 1);
    }
});

test('links preserve resource names, skip directories and resolve only included files', (t) => {
    const { input, output, directory, file } = createFixture(t);
    const pack = directory('in/main.pack');
    const asset = path.join(pack, 'asset.bin');
    if (!link(t, file('shared'), asset)) return;
    if (!link(t, input, path.join(pack, 'loop'), 'dir')) return;
    if (!link(t, 'missing', path.join(pack, 'ignore.md'))) return;
    assert.deepEqual(getPackTargets(input, output), [{ destination: path.join(output, 'main.mix'), files: [asset] }]);
    if (!link(t, 'missing', path.join(pack, 'broken.bin'))) return;
    assert.throws(() => getPackTargets(input, output), { code: 'ENOENT' });
});

test('a missing directory before .. makes a resource link invalid during planning', (t) => {
    if (process.platform === 'win32') return t.skip('Requires POSIX path resolution');
    const { input, output, directory, file } = createFixture(t);
    const pack = directory('in/main.pack');
    directory('in/main.pack/dir');
    file('in/main.pack/real.bin');
    const resource = path.join(pack, 'link.bin');

    for (const target of ['missing/../dir', 'missing/../real.bin']) {
        if (!link(t, target, resource)) return;
        assert.throws(() => getPackTargets(input, output), { code: 'ENOENT' }, target);
        fs.unlinkSync(resource);
    }
});

test('a directory alias cannot place output inside a pack', (t) => {
    const { root, input, directory } = createFixture(t);
    const alias = path.join(root, 'alias');
    if (!link(t, directory('in/main.pack'), alias, 'dir')) return;
    assert.throws(() => getPackTargets(input, path.join(alias, 'out')), /Invalid --outDir/);
});

for (const name of ['main', 'other']) {
    test(`links to planned ${name}.mix fail before any archive is replaced`, (t) => {
        const { root, directory, file, run } = createFixture(t);
        const pack = directory('in/main.pack');
        directory('in/other.pack');
        const original = file('out/main.mix', 'previous');
        directory('in/main.pack/sub.pack');
        const chain = path.join(root, 'chain');
        if (!link(t, path.join(root, 'out', name + '.mix'), chain)) return;
        if (!link(t, chain, path.join(pack, 'previous.bin'))) return;
        const result = run();
        assert.equal(result.status, 1);
        assert.match(result.stderr, /previous\.bin.*planned MIX output/);
        assert.ok(result.stderr.includes(name + '.mix'));
        assert.equal(fs.readFileSync(original, 'utf8'), 'previous');
        assert.ok(!fs.existsSync(path.join(pack, 'sub.mix')));
    });
}

test('inaccessible directories stop discovery before existing archives are replaced', (t) => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return t.skip('Requires POSIX permissions');
    const { directory, file, run } = createFixture(t);
    directory('in/a.pack');
    const original = file('out/a.mix', 'previous');
    const locked = directory('in/z.pack/locked');
    fs.chmodSync(locked, 0);
    try {
        const result = run();
        assert.equal(result.status, 1);
        assert.match(result.stderr, /EACCES/);
        assert.equal(fs.readFileSync(original, 'utf8'), 'previous');
    } finally {
        fs.chmodSync(locked, 0o700);
    }
});
