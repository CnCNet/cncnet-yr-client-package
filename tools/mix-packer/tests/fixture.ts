import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import type { TestContext } from 'node:test';

export function createFixture(t: TestContext) {
    const root = fs.mkdtempSync(path.join(tmpdir(), 'mix-packer-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));

    function directory(name: string) {
        const dir = path.join(root, name);
        fs.mkdirSync(dir, { recursive: true });
        return dir;
    }

    function file(name: string, data = 'data') {
        const filePath = path.join(root, name);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, data);
        return filePath;
    }

    const input = directory('in');
    const output = path.join(root, 'out');
    function run(...args: string[]) {
        const cli = path.resolve(import.meta.dirname, '..', 'index.ts');
        const result = spawnSync(process.execPath, [cli, '-i', input, '-o', output, ...args], { encoding: 'utf8' });
        if (result.error) throw result.error;
        return result;
    }

    return { root, input, output, directory, file, run };
}
