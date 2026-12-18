import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LadderApiService } from './service/ladder-api.service.ts';
import { LadderMapsSyncService } from './service/ladder-maps-sync.service.ts';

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
