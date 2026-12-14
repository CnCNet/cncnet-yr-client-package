import * as path from 'node:path';

export function createConstants(workingDir: string) {
    const currentDir = import.meta.dirname;
    const resolvedWorkingDir = path.resolve(workingDir);
    const versionWriterBinary = path.resolve(currentDir, 'bin/VersionWriter.exe');
    const runnerBinary = path.resolve(resolvedWorkingDir, 'VersionWriter.runtime.exe');
    const versionConfigPath = path.resolve(resolvedWorkingDir, 'versionconfig.ini');
    const winePrefixPath = path.resolve(currentDir, '.wine');

    return {
        commands: {
            mono: 'mono',
            wine: 'wine',
        },
        paths: {
            versionWriterBinary,
            runnerBinary,
            workingDir: resolvedWorkingDir,
            versionConfigPath,
            winePrefixPath,
        },
    };
}
