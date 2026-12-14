import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';

import { ReleaseAssetUploaderService } from './service/release-asset-uploader.service.ts';
import { testPackageContext } from './test-data/test-package.ts';

test('uploads the original binary data to the release matching the tag', async (t) => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-asset-uploader-test-'));
    t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
    const assetPath = path.join(tempDir, 'local.bin');
    const data = Buffer.from([0x00, 0xff, 0x80, 0x42]);
    fs.writeFileSync(assetPath, data);

    const getReleaseByTag = t.mock.fn(async () => ({ status: 200, data: { id: 123 } }));
    const uploadReleaseAsset = t.mock.fn(async () => ({ status: 201 }));
    await ReleaseAssetUploaderService.run(testPackageContext, {
        github: { rest: { repos: { getReleaseByTag, uploadReleaseAsset } } },
        optionValues: { token: '', assetName: 'release.bin', assetPath },
    });

    assert.equal(getReleaseByTag.mock.callCount(), 1);
    assert.deepEqual(getReleaseByTag.mock.calls[0].arguments, [{ ...testPackageContext.repo, tag: 'yr-8.28' }]);
    assert.equal(uploadReleaseAsset.mock.callCount(), 1);
    assert.deepEqual(uploadReleaseAsset.mock.calls[0].arguments, [
        { ...testPackageContext.repo, release_id: 123, name: 'release.bin', data },
    ]);
});

test('skips GitHub requests for a branch ref', async (t) => {
    const getReleaseByTag = t.mock.fn(async () => ({ status: 200, data: { id: 123 } }));
    const uploadReleaseAsset = t.mock.fn(async () => ({ status: 201 }));
    await ReleaseAssetUploaderService.run(
        { ...testPackageContext, ref: 'refs/heads/develop' },
        { github: { rest: { repos: { getReleaseByTag, uploadReleaseAsset } } } },
    );

    assert.equal(getReleaseByTag.mock.callCount(), 0);
    assert.equal(uploadReleaseAsset.mock.callCount(), 0);
});
