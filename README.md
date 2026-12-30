# Crown & Magic

**English** · [Русский](README.ru.md)

**A browser-based turn-based strategy game in the spirit of Heroes of Might and Magic.** Explore a 24×18 map, capture mines and chests, build a barracks and a Mage Guild, recruit pikemen, archers, cavalry and mages, level up your hero with skills and artifacts — and win tactical 8×6 battles against monsters, a friend online, or one of three AI opponents.

**Play online:** <https://heroes.murrzik.com/> — the permanent address, no installation needed. To run the game locally, see [Quick start](#quick-start) below.

Everything runs in the browser: no client to install, no sign-up, no build step. One link is enough.

`Node.js 20+` · `Express 4` · `Socket.IO 4` · `Vanilla JS` · `Canvas 2D`

## Game modes

| Mode | How to play |
| --- | --- |
| **Vs AI** | Press **Play vs AI** in the lobby and pick **Easy**, **Normal** or **Hard**. The server starts the game right away and the bot takes the second seat: it builds, recruits, moves its hero, fights and casts spells. |
| **Vs a friend** | Press **Create room** and send your friend the invite link (or the `cm-XXXX` code). They join through the link or by typing the code into the lobby. Refreshing the page (F5) puts you back into the same game. |
| **Spectator** | Games in progress are listed in the lobby under **Live games**. Press **Watch** to open one read-only: the fog of war is lifted and you see the active player's hero, army, mana, gold and mines. |

## What's inside

- **World and economy.** A 24×18 adventure map with forests, mines, chests, shrines, towns and neutral monster guards. Each of your mines pays +100 gold at the end of your turn. A chest lets you choose: +300 gold or a hero level (every level above the first gives your troops +1 attack and defense in battle).
- **Procedural maps.** Tick **Random map** in the lobby to generate a fresh, mirror-symmetric 24×18 layout: towns, heroes, forests, mines, chests, shrines and monster stacks are placed anew and checked for connectivity before the game starts. Leave it off to play the classic hand-made map.
- **Fog of war.** Explored land is remembered; what you see right now is defined by your hero (4 tiles), your mines (2 tiles) and your town (3 tiles). Exploration survives a page reload.
- **Camera and minimap.** The map is shown through a 16×12 tile window that you can drag with the mouse or move by clicking the 192×144 minimap.
- **Battle tactics.** Turn-based 8×6 fights resolved in initiative order. A surviving stack retaliates once per round against the first melee attack. An archer caught in melee cannot shoot and strikes at half strength. **Defend** gives +2 defense until the end of the round.
- **Magic.** **Fireball** (3 mana) kills 3 creatures in an enemy stack, **Heal** (2 mana) restores up to 2 creatures in one of your stacks (never above its starting size), **Lightning** (4 mana) kills 6, and **Haste** (2 mana) grants an allied stack +2 speed and +2 initiative for the rest of the battle. Mana regenerates by +2 at the end of your turn (maximum 9).
- **Luck and morale.** Every attack of a hero's stack has a 15% chance of **Luck** (×1.5 damage). A stack inspired by **Morale** acts a second time in the same round.
- **Hero skills.** Each new hero level lets you pick one of two skills: **Logistics** (+1 movement point per rank), **Wisdom** (+3 max mana per rank and +1 mana regeneration), **Leadership** (+10% Luck and Morale chance per rank) and **Offense** (+1 attack per rank, plus +1 initiative at ranks 2–3). Every skill has three ranks: Basic, Advanced and Expert.
- **Shrines and artifacts.** Stepping on a shrine grants a permanent artifact: **Blade of Fury** (+2 attack for all your stacks), **Titan's Shield** (+2 defense), **Boots of Speed** (+2 movement points) or **Amulet of Luck and Valour** (+15% Luck and Morale chance).
- **Army.** A barracks (200 gold), then recruits: **Pikeman** — 50 gold, dependable melee infantry; **Archer** — 100 gold, shoots at range 3; **Cavalry** — 150 gold, fast and first to act; **Mage** — 200 gold, range 4 with no melee penalty. A **Mage Guild** (250 gold, built after the barracks) unlocks the second-circle spells.
- **Three AI difficulties.** **Easy** plays cautiously and settles for easy targets; **Normal** runs a tighter map game and picks its skills; **Hard** weighs chests, mines and shrines by priority, keeps its ranged stacks safe, casts spells and retreats from hopeless fights.
- **Comfort.** English and Russian interface (the **RU/EN** switch in the header; on the first visit the language is picked from your browser — Russian for `ru-*` locales, English otherwise — and your own choice is stored in `localStorage` under `cm:lang`), clear error messages, a built-in rules screen, sound (WebAudio), HD Canvas rendering, three background particle densities and an adaptive two-column layout that also works on phones.

Full, plain-language rules for players: [`rules.md`](rules.md) ([на русском](rules.ru.md)).

## Quick start

You need [Node.js 20+](https://nodejs.org/). Four commands in a terminal:

```bash
git clone https://github.com/kizrrum/crown-and-magic.git
cd crown-and-magic
npm install
npm start
```

Open <http://localhost:3000> and choose a mode: **Play vs AI**, or **Create room** to play with a friend.

## Deploying to the cloud

The game needs no build step: the platform only has to install the dependencies and start the server.

- **Build command:** `npm install` (or `npm ci`)
- **Start command:** `npm start`
- **Port:** the server listens on `process.env.PORT || 3000` on `0.0.0.0` — just set `PORT` in your hosting settings.
- **Health check:** `GET /health` returns `200 OK` with the body `{"status":"ok"}`.
- **Optional environment variables:** `SNAPSHOT_PATH` — where rooms are saved, `SNAPSHOT_DISABLED=1` — turn saving off (rooms and stats), `SNAPSHOT_DEBOUNCE_MS` — write debounce delay, `GRACE_MS` — how long the server waits for players to come back before dropping a room.

> Game state lives in the process memory and is written to `data/rooms.json` from time to time, while the stats of finished games are stored **outside the repository**: `os.homedir()/.crown-and-magic/stats.json` (override with `STATS_PATH`). That is why `git clean`, wiping `data/` or rebuilding a container never erases accumulated stats, and an old `data/stats.json` is migrated to the new path on the first start. A single server instance is all you need in production. On platforms with an ephemeral filesystem the save files will not survive a redeploy — attach a persistent disk and point `STATS_PATH` / `SNAPSHOT_PATH` at it if you need them.

---

Step-by-step development log, protocol schemas and implementation details: [ARCHITECTURE.md](ARCHITECTURE.md) (in Russian).

## License

MIT — see [LICENSE](LICENSE).

<sub>Source: [github.com/kizrrum/crown-and-magic](https://github.com/kizrrum/crown-and-magic) · Authors: kizrrum & AI agent Cline</sub>

