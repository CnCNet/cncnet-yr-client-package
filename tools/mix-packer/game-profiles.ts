import type { NameFormat } from './mix/name-format.ts';

interface GameProfile {
    id: string;
    nameFormat: NameFormat;
    xccGameId: number;
}

export const gameProfiles = [
    {
        id: 'td', //
        nameFormat: 'rol1',
        xccGameId: 0,
    },
    {
        id: 'ra1', //
        nameFormat: 'rol1',
        xccGameId: 1,
    },
    {
        id: 'ts', //
        nameFormat: 'padded-crc32',
        xccGameId: 2,
    },
    {
        id: 'yr', //
        nameFormat: 'padded-crc32',
        xccGameId: 5,
    },
] as const satisfies readonly GameProfile[];

export function getGameProfile(game: string): GameProfile {
    const profile = gameProfiles.find(({ id }) => id === game);
    if (!profile) {
        const availableGames = gameProfiles.map(({ id }) => id).join(', ');
        throw new Error(`Unknown game '${game}'. Available games: ${availableGames}.`);
    }
    return profile;
}
