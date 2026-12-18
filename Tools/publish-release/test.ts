import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PublishReleaseService } from './services/publish-release.service.ts';
import { testPublishRelease } from './test-data/test-publish-release.ts';
import type { PublishReleaseOptionValues } from 'cncnet-core/class/publish-release-option-values.class.ts';

const testOptionValues = {
    token: '',
    sshHost: 'localhost',
    sshPort: 22,
    sshUsername: 'test-user',
    sshKeyBase64: Buffer.from('test-key').toString('base64'),
    sshPassphrase: 'test-passphrase',
    yrGamePath: '/var/www/cncnet-yr',
    ircServer: 'irc.example.test',
    ircChannel: 'cncnet-test',
    ircNick: 'cncnet-bot',
    ircUserName: 'cncnet-user',
    ircPassword: 'secret',
    ircRealName: 'CnCNet Test',
} satisfies PublishReleaseOptionValues;

for (const [tag, version] of [
    ['yr-8.28', '8.28.0'],
    ['yr-8.28.1', '8.28.1'],
] as const) {
    test(`publishes ${tag} before announcing ${version} on IRC`, async () => {
        const events: string[] = [];
        await PublishReleaseService.run(testPublishRelease, {
            github: {
                rest: {
                    repos: {
                        async getLatestRelease(repo) {
                            assert.deepEqual(repo, testPublishRelease.repo);
                            events.push('latest release');
                            return { status: 200, data: { tag_name: tag } };
                        },
                    },
                },
            },
            optionValues: testOptionValues,
            createSshClient: () => ({
                async executeCommands(commands) {
                    events.push(...commands);
                },
            }),
            createIrcClient: (_options, releaseVersion) => ({
                async postUpdateMessage() {
                    events.push(`IRC: ${releaseVersion}`);
                },
            }),
        });

        assert.deepEqual(events, [
            'latest release',
            `cd ${testOptionValues.yrGamePath}`,
            `ln -sfn updates/${version} live`,
            `IRC: ${version}`,
        ]);
    });
}

test('does not announce a failed deployment on IRC', async (t) => {
    const postUpdateMessage = t.mock.fn(async () => {});
    const getLatestRelease = async () => ({ status: 200, data: { tag_name: 'yr-8.28' } });
    await assert.rejects(
        PublishReleaseService.run(testPublishRelease, {
            github: { rest: { repos: { getLatestRelease } } },
            optionValues: testOptionValues,
            createSshClient: () => ({
                async executeCommands() {
                    throw new Error('Deployment failed');
                },
            }),
            createIrcClient: () => ({ postUpdateMessage }),
        }),
        /Deployment failed/,
    );
    assert.equal(postUpdateMessage.mock.callCount(), 0);
});
