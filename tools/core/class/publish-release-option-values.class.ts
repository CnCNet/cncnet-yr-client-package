import { AbstractOptionValues } from './abstract-option-values.class.ts';

export class PublishReleaseOptionValues extends AbstractOptionValues {
    sshHost!: string;
    sshPort!: number;
    sshUsername!: string;
    sshKeyBase64!: string;
    sshPassphrase!: string;
    yrGamePath!: string;
    ircServer!: string;
    ircChannel!: string;
    ircNick!: string;
    ircUserName!: string;
    ircPassword!: string;
    ircRealName!: string;

    static parse(): PublishReleaseOptionValues {
        const values = this.parseOptions('publish-release', [
            'sshHost',
            'sshPort',
            'sshUsername',
            'sshPassphrase',
            'sshKey',
            'sshKeyBase64',
            'yrGamePath',
            'ircServer',
            'ircChannel',
            'ircNick',
            'ircUserName',
            'ircPassword',
            'ircRealName',
        ]);
        const sshPort = Number(values.sshPort ?? 22);
        if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) {
            throw new Error('Invalid --sshPort. Expected an integer from 1 to 65535.');
        }
        return Object.assign(new PublishReleaseOptionValues(), values, { sshPort });
    }
}
