import { parseArgs } from 'node:util';
import type { ParseArgsOptionsConfig } from 'node:util';

export class AbstractOptionValues {
    token!: string;
    help?: boolean;

    protected static parseOptions(command: string, names: string[]) {
        const flags = ['token', ...names];
        const options: ParseArgsOptionsConfig = { help: { type: 'boolean', short: 'h' } };
        for (const name of flags) options[name] = { type: 'string' };
        const { values } = parseArgs({ options });

        if (values.help) {
            console.log(`Usage: ${command} [options]\n\nOptions:`);
            for (const name of flags) console.log(`  --${name} <${name}>`);
            console.log('  -h, --help  Show help');
            return { help: true };
        }

        return values;
    }
}
