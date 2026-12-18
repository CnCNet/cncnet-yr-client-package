import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ReleaseTagValidatorService } from './service/release-tag-validator.service.ts';
import { testBadReleaseTagContext } from './test-data/test-bad-release-tag-context.ts';
import { testGoodReleaseTagContext } from './test-data/test-good-release-tag-context.ts';
import { testNonReleaseContext } from './test-data/test-non-release-context.ts';

test('accepts a version tag on a release', async () => {
    await assert.doesNotReject(ReleaseTagValidatorService.run(testGoodReleaseTagContext));
});

test('skips tag validation for a push', async () => {
    await assert.doesNotReject(ReleaseTagValidatorService.run(testNonReleaseContext));
});

test('rejects a malformed release tag', async () => {
    await assert.rejects(
        ReleaseTagValidatorService.run(testBadReleaseTagContext),
        /Invalid tag specified: refs\/tags\/foobar/,
    );
});
