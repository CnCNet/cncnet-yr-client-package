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
    return fs.readdirSync(directory, { withFileTypes: true }).filter((entry) => !entry.name.startsWith('.'));
}

function getFiles(folderPath: string, archives: ReadonlyMap<string, string>): string[] {
    const files: string[] = [];

    function collectFiles(directory: string): void {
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
                fileName === localDatabaseName ||
                fileName === '.gitkeep'
            ) {
                continue;
            }

            if (entry.isFile() || (entry.isSymbolicLink() && fs.statSync(filePath).isFile())) {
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
            if (isPackDirectory(entry.name)) packs.push(child);
        }
    }

    collectPacks(path.resolve(folderPath));
    return packs;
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

    const archives = new Map<string, string>();
    for (const source of packs) {
        const { dir, name } = path.parse(source);
        const outputDir = isInsidePack(inDir, dir) ? dir : outDir;
        const destination = path.resolve(outputDir, name + '.mix');
        archives.set(source, destination);
    }

    return Array.from(archives, ([source, destination]) => ({
        files: getFiles(source, archives),
        destination,
    }));
}
