import * as fs from 'node:fs';
import * as path from 'node:path';

import { localDatabaseName } from './mix/constants.ts';

function isPackDirectory(name: string): boolean {
    return name.toLowerCase().endsWith('.pack');
}

function isInsidePack(root: string, directory: string): boolean {
    return path //
        .relative(root, directory)
        .split(path.sep)
        .some(isPackDirectory);
}

function readEntries(directory: string): fs.Dirent[] {
    return fs //
        .readdirSync(directory, { withFileTypes: true })
        .filter((entry) => {
            return !entry.name.startsWith('.');
        });
}

interface ArchivePath {
    source: string;
    destination: string;
}

function isLinkedFile(filePath: string, outputs: ReadonlyMap<string, ArchivePath>): boolean {
    const visited = new Set<string>();
    let link = filePath;
    while (true) {
        // Check each hop because an existing output may itself be a symbolic link.
        const target = fs.readlinkSync(link);
        const absolute = path.isAbsolute(target) ? target : path.dirname(link) + path.sep + target;
        const directory = resolveDirectoryThroughExistingParents(path.dirname(absolute));
        const resolved = path.join(directory, path.basename(absolute));
        const output = outputs.get(resolved.toLowerCase());
        if (output) {
            throw new Error(`Symbolic link '${filePath}' points to planned MIX output '${output.destination}'.`);
        }

        if (!fs.lstatSync(resolved).isSymbolicLink()) {
            // Let the OS check the original link before normalization can hide a missing directory before "..".
            return fs.statSync(filePath).isFile();
        }
        if (visited.has(resolved)) throw new Error(`Circular symbolic link '${filePath}'.`);
        visited.add(resolved);
        link = resolved;
    }
}

function getFiles(
    folderPath: string,
    archives: ReadonlyMap<string, string>,
    outputs: ReadonlyMap<string, ArchivePath>,
): string[] {
    const files: string[] = [];

    function collectFiles(directory: string): void {
        // readEntries skips dotfiles (including .gitkeep) and directories starting with a dot.
        for (const entry of readEntries(directory)) {
            const filePath = path.join(directory, entry.name);
            if (entry.isDirectory()) {
                const nestedArchive = archives.get(filePath);
                if (nestedArchive) files.push(nestedArchive);
                else collectFiles(filePath);
                continue;
            }

            const fileName = entry.name.toLowerCase();
            if (
                fileName.endsWith('.mix') ||
                fileName.endsWith('.md') ||
                fileName.endsWith('.csf.ini') ||
                fileName === localDatabaseName
            ) {
                continue;
            }

            if (entry.isFile() || (entry.isSymbolicLink() && isLinkedFile(filePath, outputs))) {
                files.push(filePath);
            }
        }
    }

    collectFiles(path.resolve(folderPath));
    return files.sort();
}

function getPackDirectories(folderPath: string): string[] {
    const packs: string[] = [];

    function collectPacks(directory: string): void {
        for (const entry of readEntries(directory)) {
            if (!entry.isDirectory()) continue;

            const child = path.join(directory, entry.name);
            collectPacks(child);
            if (isPackDirectory(entry.name)) {
                packs.push(child);
            }
        }
    }

    collectPacks(path.resolve(folderPath));
    return packs;
}

function containsPath(directory: string, target: string): boolean {
    const relative = path.relative(directory, target);
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

function resolveDirectoryThroughExistingParents(outDir: string): string {
    // The output directory may not exist yet. Resolve links in its existing parents.
    let ancestor = outDir;
    while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) {
        ancestor = path.dirname(ancestor);
    }

    return path.resolve(fs.realpathSync.native(ancestor), path.relative(ancestor, outDir));
}

function validateOutputDirectory(inDir: string, outDir: string): void {
    const realInDir = fs.realpathSync.native(inDir);
    const realOutDir = resolveDirectoryThroughExistingParents(outDir);
    if (
        (containsPath(inDir, outDir) && isInsidePack(inDir, outDir)) ||
        (containsPath(realInDir, realOutDir) && isInsidePack(realInDir, realOutDir))
    ) {
        throw new Error(`Invalid --outDir '${outDir}': output must be outside .pack directories within '${inDir}'.`);
    }
}

interface PackTarget {
    files: string[];
    destination: string;
}

export function getPackTargets(inDir: string, outDir: string): PackTarget[] {
    const packs = getPackDirectories(inDir);
    if (packs.length === 0) {
        throw new Error(`No .pack directories found in '${inDir}'.`);
    }

    validateOutputDirectory(inDir, outDir);

    const archives = new Map<string, string>();
    const outputs = new Map<string, ArchivePath>();
    for (const source of packs) {
        const { dir, name } = path.parse(source);
        const outputDir = isInsidePack(inDir, dir) ? dir : outDir;
        const destination = path.resolve(outputDir, name + '.mix');
        if (fs.statSync(destination, { throwIfNoEntry: false })?.isDirectory()) {
            throw new Error(`MIX output '${destination}' is a directory.`);
        }

        const key = path.join(resolveDirectoryThroughExistingParents(outputDir), name + '.mix').toLowerCase();
        const existing = outputs.get(key);
        if (existing) {
            throw new Error(`Conflicting MIX output '${destination}' for '${existing.source}' and '${source}'.`);
        }

        archives.set(source, destination);
        outputs.set(key, { source, destination });
    }

    return Array.from(archives, ([source, destination]) => ({
        files: getFiles(source, archives, outputs),
        destination,
    }));
}
