import { Client, type ClientChannel } from 'ssh2';

import { type ISshConfig } from '#/interface/ssh-config.interface.ts';

export class SshClientService {
    private readonly sshConfig: ISshConfig;

    constructor(sshConfig: ISshConfig) {
        this.sshConfig = sshConfig;
    }

    public async executeCommands(commands: string[]): Promise<void> {
        const conn = new Client();
        conn.on('ready', async () => {
            console.log('connection established');
            conn.shell(async (err, stream) => {
                if (err) throw err;

                stream
                    .on('close', () => {
                        conn.end();
                    })
                    .on('data', (_data: Buffer | string) => {
                        // only uncomment for debugging purposes
                        // console.log(data.toString());
                    });
                stream.end(await this.createCommand(commands));
            });
        }).connect(this.sshConfig);
    }

    private async createCommand(commandGroup: string[]): Promise<string> {
        return commandGroup.concat('exit\n').join('\n');
    }
}
