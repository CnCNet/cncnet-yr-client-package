# Streamer feed reference (feed version 1)

The game runs a server accessible from: `ws://127.0.0.1:7531/` or `http://127.0.0.1:7531/`

In OBS, load the page with a `file:///` URL rather than "Local file".

Only local pages and programs can use it. Requests from websites are refused.

## WebSocket

On connecting, the page is sent a `hello`. After that the game sends only what the page asks for.
Ask by sending a JSON object with a `type`:

| Send | Get back |
|---|---|
| `{"type":"match"}` | information about the match, such as: map, game options, players |
| `{"type":"state"}` | for example: clock, money, power, superweapons |
| `{"type":"subscribe","details":true}` | from then on, `state` also carries each player's lists by type (units, miners, buildings, destroyed, lost). `false` stops it. |
| `{"type":"subscribe","events":true}` | from then on, the game sends `events` messages as things happen: kills, superweapons fired, defeats, game over. `false` stops it. |
| `{"type":"hide","sidebar":true,"bottomBar":true,"superWeaponTimers":true,"keepTop":0.04,"keepRight":0.16,"keepBottom":0}` | for a clean screen you can choose to hide the sidebar/bottom bar/superweapon timers. You can also resize the battlefield so overlays don't overlap the game.|

`keepTop`, `keepRight` and `keepBottom` are a share of the screen (0 to 0.4) and only work while the sidebar is
hidden. Hiding the sidebar and bottom bar only works for observers. A page's requests last while it is connected.

`{"type":"hide","minimap":true,"minimapCorner":"topRight","minimapSize":0.15}` keeps the game's radar on the
battlefield as a minimap while the sidebar is hidden. `minimapCorner` is `topLeft`, `topRight`, `bottomLeft` or
`bottomRight`; `minimapSize` is its width as a share of the screen's width (0 to 0.5, 0 for the radar's own
size). Left out, the streamer's own corner and size from RA2MD.INI are used (`ObserverMinimapCorner`,
`ObserverMinimapSize`). Clicking or dragging on it moves the view, as on the radar.

Limits:
- `state` and `match` are made at most 3 times a second. Asking more often gets the last one again.
- More than 30 messages a second from one page are ignored.

The usual pattern is in the default overlay:
1. On `hello`, ask for `match` and subscribe to events.
2. Then ask for `state` a couple of times a second.
3. Every `state` has a `matchVersion`, which goes up when someone is defeated or alliances change. When it
   changes, ask for `match` again to get the updated players.

## Plain HTTP (for tools that poll)

| URL | What |
|---|---|
| `GET /match` | the same as the `match` message |
| `GET /state` | the same as the `state` message |
| `GET /state/full` | `state` with the lists by type included |
| `GET /cameo/<ID>.png` | the cameo image of a unit, building or superweapon, by its INI ID, e.g. `/cameo/HTNK.png`. 404 if there is none. |

## Messages

Units, buildings and superweapons are given as an `id` (the INI ID, e.g. `HTNK`) and a `name` (the
name in the game's language, e.g. "Rhino Tank"). Players are referred to by their `index` in
`match.players`.

### hello

| Field | Meaning |
|---|---|
| `type` | `"hello"` |
| `version` | feed version, 1 |
| `game` | `"yr"` |
| `view` | `"observer"` or `"player"` |
| `replay` | true when watching a replay |
| `cameos` | `"/cameo/{id}.png"`, the cameo URL pattern |

### match

| Field | Meaning |
|---|---|
| `type`, `version` | `"match"`, 1 |
| `matchVersion` | changes when someone is defeated or alliances change |
| `view`, `replay` | as in hello |
| `map.name` | the map's name |
| `map.file` | the scenario file |
| `map.hash` | the map's hash |
| `mode` | the client's game mode, e.g. "Battle", "Standard" |
| `quickMatch` | true in a Quick Match game |
| `gameId` | the game's ID, when it has one |
| `options.credits` | starting credits |
| `options.unitCount` | starting units |
| `options.techLevel` | tech level |
| `options.gameSpeed` | game speed setting (0 is the fastest) |
| `options.bases` | bases on |
| `options.shortGame` | short game |
| `options.superWeapons` | `"all"`, `"strategic"` (nuclear silo, weather device, psychic dominator), `"tactical"` (iron curtain, chronosphere, genetic mutator) or `"none"` |
| `options.crates` | crates on |
| `options.mcvRedeploy` | MCV can redeploy |
| `options.bridgeDestroy` | bridges can be destroyed |
| `options.multiEngineer` | multi-engineer |
| `options.buildOffAlly` | can build off allies' bases |
| `options.ra2Mode` | RA2 mode |
| `players[]` | one per player (observers not included): |
| &nbsp;&nbsp;`index` | the player's number, used everywhere else |
| &nbsp;&nbsp;`name` | player name |
| &nbsp;&nbsp;`country` | country ID, e.g. `Americans`, `Russians`, `YuriCountry` |
| &nbsp;&nbsp;`countryName` | country name in the game's language |
| &nbsp;&nbsp;`side` | `"allied"`, `"soviet"`, `"yuri"` or `"other"` |
| &nbsp;&nbsp;`color` | `{r, g, b}`, the player's colour |
| &nbsp;&nbsp;`team` | team number, starting from 0. Allied players share one. |
| &nbsp;&nbsp;`ai` | true for an AI |
| &nbsp;&nbsp;`difficulty` | AI only: `"easy"`, `"medium"` or `"hard"` |
| &nbsp;&nbsp;`spawn` | start position number (observers, or the player's own) |
| &nbsp;&nbsp;`defeated` | true once defeated |
| &nbsp;&nbsp;`local` | true for the player at this computer |
| &nbsp;&nbsp;`allies` | the `index` of each player allied with this one |
| `spectators[]` | the observers' names |

### state

| Field | Meaning |
|---|---|
| `type`, `version` | `"state"`, 1 |
| `matchVersion` | as in match: ask for `match` again when it changes |
| `frame` | game frame |
| `fps` | frames per second of the game clock (the game speed) |
| `seconds` | time since the game started, in seconds: real time in a game (the game can run a little faster or slower than its speed setting), game time (`frame / fps`) when watching a replay |
| `screen` | `"game"`, `"menu"` (an in-game menu is open, and the game keeps running) or `"paused"` (replay paused) |
| `over` | true once everyone left is on one side |
| `players[]` | one per player: |
| &nbsp;&nbsp;`index` | the player (see match) |
| &nbsp;&nbsp;`defeated` | true once defeated |
| &nbsp;&nbsp;`superWeapons[]` | each superweapon with a timer: `id`, `name`, `secondsLeft`, `ready`, `paused` (e.g. no power). Ready ones first, then soonest. |

An observer gets the following for every player. A player only gets them for themselves.

| Field | Meaning |
|---|---|
| `credits` | money now |
| `incomePerMinute` | earned over the last minute of game time, smoothed. |
| `power.output`, `power.drain` | power made and used |
| `power.low` | true when drain is more than output |
| `kills` | units and buildings destroyed |
| `owned` | units, buildings, infantry and aircraft owned |
| `armyValue` | cost of the army: units, infantry, aircraft and ships, not miners or MCVs |
| `buildingValue` | cost of the buildings owned |
| `destroyedValue` | cost of what they have destroyed |
| `lostValue` | cost of what they have lost |
| `harvesters` | miners (ore trucks, chrono miners, slave miners) |
| `derricks` | buildings that pay their owner, e.g. oil derricks |
| `factories` | `barracks`, `warFactories`, `navalYards`, `airfields`: how many of each |
| `army` | `infantry`, `vehicles`, `aircraft`, `ships`: how many of each |
| `production[]` | what each queue is building: |
| &nbsp;&nbsp;`queue` | `"building"`, `"defense"`, `"infantry"`, `"vehicle"`, `"ship"` or `"aircraft"` |
| &nbsp;&nbsp;`id`, `name` | what is being built |
| &nbsp;&nbsp;`state` | `"building"`, `"onHold"`, `"noFunds"`, `"ready"` (waiting to be placed) or `"cancelled"` |
| &nbsp;&nbsp;`progress` | 0 to 1 |
| &nbsp;&nbsp;`queued[]` | what is queued after it: `id`, `name`, `kind`, `count`, `cost` |

With details turned on (`subscribe` with `details`, or `GET /state/full`), each player also has these
lists. Each entry has `id`, `name`, `kind` (`"building"`, `"infantry"`, `"vehicle"`, `"ship"` or
`"aircraft"`), `count` and `cost`.

| Field | Meaning |
|---|---|
| `units[]` | the army by type, cheapest first |
| `miners[]` | miners by type |
| `buildings[]` | buildings by type, in build order, defences last |
| `destroyed[]` | what they destroyed, by type, most costly in total first |
| `lost[]` | what they lost, by type, most costly in total first |

### events

Only sent after `{"type":"subscribe","events":true}`. The events of a game frame come in one message,
`{"type":"events", "version":1, "frame":..., "events":[...]}`, and each event is one of these:

| `event` | Fields |
|---|---|
| `"killed"` | `victim`: `player`, `id`, `name`, `kind`, `cost`. `killer`: `player` (null when no player's unit or building did it), and `id` and `name` of what killed it (in a player's view, only when it was theirs). Walls, spawned aircraft, missiles and other things the game doesn't score are left out. |
| `"superWeapon"` | `player`, `id`, `name`, and `cell` `{x, y}` where it was aimed (observers, or the player's own) |
| `"defeated"` | `player` |
| `"gameOver"` | `winners`: the `index` of each player left |

### screen (sent unasked)

When the game ends, every connected page is sent the last `state`, followed by
`{"type":"screen", "version":1, "screen":..., "result":...}`.

| Field | Meaning |
|---|---|
| `screen` | `"score"` (the score screen is up) or `"ended"` (no score screen: skipped, or the player left) |
| `result` | `"won"`, `"lost"` or `"left"`, for the player at this computer |

After that the game doesn't answer any more requests.

## The overlay's settings

Settings go at the end of the overlay's address, for example `overlay.html?theme=soviet&layout=top`.
`setup.html` builds the address for you.

| Setting | Meaning |
|---|---|
| `theme=allied` | `allied`, `soviet`, `yuri`, `glass`, or `side` (each player's boxes in their side's theme) |
| `layout=auto` | `top` (bar along the top) or `column` (on the right). `auto`: the top bar for two sides of up to three players, else the column. `top` also takes a free-for-all of up to six, three a side. |
| `keep=1` | `0`: the game keeps no space free, and the overlay covers the battlefield |
| `hide=sidebar,bottombar,timers` | which parts of the game's interface to hide, for observers. Hiding the sidebar also hides the bottom bar. `none` hides nothing. |
| `intro=0` | no introduction at the start of a game |
| `fights=1` | show fights |
| `scale=1` | the whole overlay's size, for a canvas other than 1920 x 1080 (`0.6667` for 1280 x 720) |
| `port=7531` | the feed's port, if changed in RA2MD.INI (`StreamerToolsPort` under `[Options]`) |
| `css=custom/my.css` | your own styles, loaded after the overlay's |
| `demo=1v1` | made-up players, without a game: `1v1`, `2v2`, `ffa`, or `player` (as a player sees it) |

## Changing the overlay

Put your own files in `Resources\Streamer\custom\`. Client updates never change that folder, but they
do replace `overlay.html`, `setup.html` and the other files here, so copy them rather than editing them.

To change colours, fonts and sizes, put a `.css` file in `custom\` and add `css=custom/<file>.css` to
the address. Each theme is a set of CSS variables on `.t-glass`, `.t-allied`, `.t-soviet` and `.t-yuri`
(`--bg`, `--edge`, `--text`, `--muted`, `--accent`, `--money`, `--good`, `--bad`, `--font`, `--radius`
and others), for example `.t-allied { --money: #fff; }`. The main element IDs are `#bar` (top bar),
`#strip-left` and `#strip-right` (production under the bar), `#column`, `#feed` (fights), `#alert`
(banner), `#intro` and `#victory`.

For bigger changes, copy `overlay.html` into `custom\` and edit it. It's a single file split into
sections marked `/* ===== ... ===== */`, with the styles first and the script after. The stats are
built in `buildBar`, `buildColumn` and `buildMine` and updated in `updateStats`, and messages from the
game are handled in `handle`.

To start from scratch, copy `example-overlay.html` into `custom\`. It's a short overlay that shows each
player's name and money.

In OBS, use the address of your copy (`file:///.../Resources/Streamer/custom/<file>.html`) with
"Local file" unticked.
