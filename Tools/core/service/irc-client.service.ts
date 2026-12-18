import { Client } from 'irc';
import type { IMessage } from 'irc';

import type { IIrcServerConfig } from '#/interface/irc-server-config.interface.ts';

const timeout = 60000; // 1 minute
/**
 * This is a simple IRC client with the sole purpose of posting an update message for a newly published release.
 */
export class IrcClientService {
    private client: Client;
    private readonly config: IIrcServerConfig;
    private readonly channel: string;
    private readonly releaseVersion: string;

    /**
     * @param config the IRC server connection settings
     * @param channel the channel to post this update message to
     * @param releaseVersion the release version to include in the update message
     */
    public constructor(config: IIrcServerConfig, channel: string, releaseVersion: string) {
        this.config = config;
        this.channel = channel;
        this.releaseVersion = releaseVersion;
        this.client = new Client(this.config.server, this.config.nick, {
            autoConnect: false,
            userName: this.config.userName,
            password: this.config.password,
            retryCount: 0,
        });
    }

    /**
     * Post a CTCP message notifying that there is an update. Users will only see this if the username used
     * is an admin/mod of the channel used.
     */
    public async postUpdateMessage(): Promise<void> {
        const client = this.client;
        let timer: NodeJS.Timeout | undefined;
        try {
            await new Promise<void>((resolve, reject) => {
                timer = setTimeout(() => reject(new Error('IRC update timed out')), timeout);
                client.on('error', (message: IMessage) => reject(new Error(`IRC error: ${message.command}`)));
                client.once('netError', reject);
                client.once('abort', () => reject(new Error('IRC connection closed unexpectedly')));

                const onNotice = (message: IMessage) => {
                    if (this.isIncorrectPasswordMessage(message)) {
                        reject(new Error('Invalid IRC password'));
                        return;
                    }
                    if (!this.isAuthorizedMessage(message)) return;

                    client.removeListener('raw', onNotice);
                    client.join(this.channel, () => {
                        client.ctcp(this.channel, 'notice', `UPDATE ${this.releaseVersion}`);
                        client.disconnect('Closing session', resolve);
                    });
                };

                client.connect(0, () => {
                    client.on('raw', onNotice);
                    client.send('AUTHSERV', 'auth', this.config.userName, this.config.password);
                });
            });
        } finally {
            clearTimeout(timer);
            client.conn?.destroy();
        }
    }

    private isAuthorizedMessage(message: IMessage): boolean {
        return (
            message.command === 'NOTICE' &&
            message.args.length > 1 &&
            message.args[0] === this.config.nick &&
            message.args[1] === 'I recognize you.'
        );
    }

    private isIncorrectPasswordMessage(message: IMessage): boolean {
        return (
            message.command === 'NOTICE' &&
            message.args.length > 1 &&
            message.args[0] === this.config.nick &&
            message.args[1] === 'Incorrect password; please try again.'
        );
    }
}
