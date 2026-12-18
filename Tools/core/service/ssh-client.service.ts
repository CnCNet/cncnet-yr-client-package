import { Client } from 'ssh2';

import type { ISshConfig } from '#/interface/ssh-config.interface.ts';

export class SshClientService {
    private readonly sshConfig: ISshConfig;

    constructor(sshConfig: ISshConfig) {
        this.sshConfig = sshConfig;
    }

    public async executeCommands(commands: string[]): Promise<void> {
        const conn = new Client();
        try {
            await new Promise<void>((resolve, reject) => {
                conn.on('error', reject);
                conn.once('close', () => reject(new Error('SSH connection closed before command completion')));
                conn.once('ready', () => {
                    conn.exec(commands.join(' && '), (error, stream) => {
                        if (error) {
                            reject(error);
                            return;
                        }

                        stream.on('error', reject);
                        stream.stderr.on('error', reject);
                        stream.once('close', (code: number | null, signal?: string) => {
                            if (code === 0) resolve();
                            else reject(new Error(`SSH command failed: ${signal || code || 'missing exit status'}`));
                        });
                        stream.resume();
                        stream.stderr.resume();
                    });
                });
                conn.connect(this.sshConfig);
            });
        } finally {
            conn.end();
        }
    }
}
