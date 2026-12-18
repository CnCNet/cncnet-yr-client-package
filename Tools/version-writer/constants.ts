import * as path from 'node:path';

export function createConstants(workingDir: string) {
    const currentDir = import.meta.dirname;
    const resolvedWorkingDir = path.resolve(workingDir);
    const repoPath = path.resolve(currentDir, '../..');
    const versionFileWriterPath = path.resolve(repoPath, 'Tools', 'VersionFileWriter');
    const updateServerScriptsPath = path.resolve(repoPath, 'Miscellaneous', 'UpdateServerScripts');
    const versionWriterBinary = path.resolve(versionFileWriterPath, 'VersionWriter.exe');
    const runnerBinary = path.resolve(resolvedWorkingDir, 'VersionWriter.runtime.exe');
    const versionConfigPath = path.resolve(resolvedWorkingDir, 'versionconfig.ini');
    // The version config and the update server scripts are kept outside the client folder.
    // VersionWriter and the update server expect them next to the client files, so they are
    // copied into the working directory before VersionWriter runs.
    const stagedFiles = [
        { source: path.resolve(versionFileWriterPath, 'VersionConfig.ini'), target: versionConfigPath },
        {
            source: path.resolve(updateServerScriptsPath, 'preupdateexec'),
            target: path.resolve(resolvedWorkingDir, 'preupdateexec'),
        },
        {
            source: path.resolve(updateServerScriptsPath, 'updateexec'),
            target: path.resolve(resolvedWorkingDir, 'updateexec'),
        },
    ];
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
            stagedFiles,
            winePrefixPath,
        },
    };
}
