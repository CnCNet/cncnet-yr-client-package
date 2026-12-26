import type { MixLayout } from './mix/mix-archive.ts';
import type { NameFormat } from './mix/name-format.ts';

interface GameProfileDefinition {
    readonly id: string;
    readonly nameFormat: NameFormat;
    readonly xccGameId: number;
    readonly layout: MixLayout;
    readonly supportedLayouts: readonly [MixLayout, ...MixLayout[]];
}

export const gameProfiles = [
    {
        id: 'td',
        nameFormat: 'rol1',
        xccGameId: 0,
        layout: 'classic',
        supportedLayouts: [
            'classic', //
        ],
    },
    {
        id: 'ra1',
        nameFormat: 'rol1',
        xccGameId: 1,
        layout: 'extended',
        supportedLayouts: [
            'classic', //
            'extended',
        ],
    },
    {
        id: 'ts',
        nameFormat: 'padded-crc32',
        xccGameId: 2,
        layout: 'extended',
        supportedLayouts: [
            'classic', //
            'extended',
        ],
    },
    {
        id: 'yr',
        nameFormat: 'padded-crc32',
        xccGameId: 5,
        layout: 'extended',
        supportedLayouts: [
            'classic', //
            'extended',
        ],
    },
] as const satisfies readonly GameProfileDefinition[];

export type GameProfile = (typeof gameProfiles)[number];
export type GameId = GameProfile['id'];

export function getGameProfile(game: string): GameProfile {
    const profile = gameProfiles.find(({ id }) => id === game);
    if (!profile) {
        const availableGames = gameProfiles.map(({ id }) => id).join(', ');
        throw new Error(`Unknown game '${game}'. Available games: ${availableGames}.`);
    }
    return profile;
}
