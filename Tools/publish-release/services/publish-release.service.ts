import { context as githubContext } from '@actions/github';

import { PublishReleaseOptionValues } from 'cncnet-core/class/publish-release-option-values.class.ts';
import type { IIrcServerConfig } from 'cncnet-core/interface/irc-server-config.interface.ts';
import { AbstractRepoService } from 'cncnet-core/service/abstract-repo.service.ts';
import { IrcClientService } from 'cncnet-core/service/irc-client.service.ts';
import { SshClientService } from 'cncnet-core/service/ssh-client.service.ts';

const tagRegex = /^yr-(?<major>\d+).(?<minor>\d+)(?:\.(?<patch>\d+))*$/;

type PublishReleaseContext = Pick<typeof githubContext, 'repo'>;

type PublishReleaseGitHub = {
    rest: {
        repos: {
            getLatestRelease(args: {
                owner: string;
                repo: string;
            }): Promise<{ status: number; data: { tag_name: string } }>;
        };
    };
};

type SshClientLike = {
    executeCommands(commands: string[]): Promise<void>;
};

type IrcClientLike = {
    postUpdateMessage(): Promise<void>;
};

type PublishReleaseDependencies = {
    github?: PublishReleaseGitHub;
    optionValues?: PublishReleaseOptionValues;
    createSshClient?: (options: PublishReleaseOptionValues) => SshClientLike;
    createIrcClient?: (options: PublishReleaseOptionValues, releaseVersion: string) => IrcClientLike;
};

export class PublishReleaseService extends AbstractRepoService<PublishReleaseOptionValues> {
    private readonly github: PublishReleaseGitHub | undefined;

    private options: PublishReleaseOptionValues;
    private createSshClient: (options: PublishReleaseOptionValues) => SshClientLike;
    private createIrcClient: (options: PublishReleaseOptionValues, releaseVersion: string) => IrcClientLike;

    constructor(dependencies: PublishReleaseDependencies = {}) {
        super();

        this.options = dependencies.optionValues || this.optionValues;
        this.github = dependencies.github ?? this.octokit;
        this.createSshClient =
            dependencies.createSshClient ||
            ((options) =>
                new SshClientService({
                    host: options.sshHost,
                    port: options.sshPort,
                    username: options.sshUsername,
                    privateKey: Buffer.from(options.sshKeyBase64, 'base64'),
                    passphrase: options.sshPassphrase,
                }));
        this.createIrcClient =
            dependencies.createIrcClient ||
            ((options, releaseVersion) => {
                const config: IIrcServerConfig = {
                    server: options.ircServer,
                    userName: options.ircUserName,
                    nick: options.ircNick,
                    password: options.ircPassword,
                    realName: options.ircRealName,
                };
                const channel = `#${options.ircChannel}`;

                return new IrcClientService(config, channel, releaseVersion);
            });
    }

    public static async run(
        context: PublishReleaseContext = githubContext,
        dependencies?: PublishReleaseDependencies,
    ): Promise<void> {
        const service = new PublishReleaseService(dependencies);
        if (!service.optionValues.help) await service.run(context);
    }

    private async run(context: PublishReleaseContext): Promise<void> {
        const releaseVersion = await this.getLatestReleaseNumber(context);

        await this.publishReleaseVersionOnServer(releaseVersion);
        await this.postIrcUpdateMessage(releaseVersion);
    }

    /**
     * Gets the latest release number for the latest release. It does this by getting the latest release from GitHub,
     * then parsing the tag for that release in our expected format of "yr-x.y" or "yr-x.y.z",
     * where "x.y" or "x.y.z" is the release number.
     * @param context the repository information used to query the latest release
     * @private
     */
    private async getLatestReleaseNumber(context: PublishReleaseContext): Promise<string> {
        const github = this.getRequiredGitHub();
        const response = await github.rest.repos.getLatestRelease({
            owner: context.repo.owner,
            repo: context.repo.repo,
        });

        if (response?.status !== 200) {
            throw new Error(`Unable to get latest release (HTTP ${response?.status})`);
        }

        let tagName = response.data.tag_name;
        if (!tagName) throw new Error('Unable to get tag name for latest release');

        return this.getReleaseVersionForTag(tagName);
    }

    /**
     * Publishes the specified release number.
     * This creates or modifies the "live" link to point to the directory for the specified release version.
     * @param releaseVersion the release version to publish on the server
     * @private
     */
    private async publishReleaseVersionOnServer(releaseVersion: string): Promise<void> {
        const sshClient = this.createSshClient(this.options);
        await sshClient.executeCommands([`cd ${this.options.yrGamePath}`, `ln -sfn updates/${releaseVersion} live`]);
    }

    /**
     * Post a message to IRC channel that there is an update available. This requires that the user used to send this message
     * is an admin/mod of the IRC channel.
     *
     * @param releaseVersion The release version to post as an update message.
     * @private
     */
    private async postIrcUpdateMessage(releaseVersion: string): Promise<void> {
        await this.createIrcClient(this.options, releaseVersion).postUpdateMessage();
    }

    /**
     * Parses the tag name into a release version in the form "x.y" or "x.y.z"
     *
     * @param tagName the tag name to parse, expected in the form "yr-x.y.z"
     * @private
     */
    private getReleaseVersionForTag(tagName: string): string {
        const matches = tagRegex.exec(tagName);
        if (!matches?.groups) throw new Error(`Unable to match tag name to regex: ${tagRegex}`);

        return `${matches.groups.major}.${matches.groups.minor}.${matches.groups.patch || '0'}`;
    }

    protected getOptionValues(): PublishReleaseOptionValues {
        return PublishReleaseOptionValues.parse();
    }

    private getRequiredGitHub(): PublishReleaseGitHub {
        if (!this.github) {
            throw new Error('Missing GitHub token/client. Pass --token when running publish-release.');
        }

        return this.github;
    }
}
