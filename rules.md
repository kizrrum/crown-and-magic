# Crown & Magic — the rules in plain words

**English** · [Русский](rules.ru.md)

These are the complete rules for players. They are written in simple language, and any word you meet for the first time is explained in the glossary at the end.

Technical details for grown-ups and programmers are in [`README.md`](README.md).

---

## 1. What kind of game is this?

Crown & Magic is a turn-based strategy game for one player against the AI or for **two players** (on one computer in two browser windows, or over the network via an invite link).

You have a **hero**, a little gold and a small army. Your opponent has the same. You take turns on a big map:

- travelling from tile to tile;
- capturing mines to earn gold;
- opening treasure chests;
- visiting shrines to find artifacts;
- building a barracks and recruiting soldiers;
- fighting monsters and each other.

**The goal:** destroy your opponent's army in battle. If your whole army dies to monsters, you lose and your opponent wins — even if they never fought you.

---

## 2. Getting started

1. A grown-up starts the game on a computer (the command is at the end of these rules, in "For grown-ups"). The game opens in the browser at `http://localhost:3000/`.
2. **Window 1:** open `http://localhost:3000/`. Pick a banner colour (for example "Blue") and press **Create room**.
3. A room code appears (for example `cm-4821`) together with an invite link. Press **Copy invite link**.
4. **Window 2:** open that link in a second window — ideally in another browser or in a private window, so the two windows do not get in each other's way. You can also just type the room code in the second window and press **Join**.
5. As soon as the second player joins, the game starts: the lobby closes and you see the map.

A few things worth knowing from the start:

- **A room** is one game with its own code. A room holds exactly two players.
- **F5** (reload) in the same tab returns you to **the very same game** in your seat. Nothing is lost.
- **A new tab or a private window** is a **new player**. They cannot enter a room where the game has already started.
- To start **a new game**, simply press **Create room** and get a new code. An old code of a running game will not do (see section 15).
- **Playing alone?** Press **Play vs AI** in the lobby and choose a difficulty — **Easy**, **Normal** or **Hard** (section 12 explains what changes). The game starts at once and a bot takes the second seat (it always plays red, so you cannot pick red). It makes its moves after your **End turn**, and the log shows what it did as "AI turn: … · now p1 to move".
- **Want to watch?** Every game in progress is listed in the lobby under **Live games**. Press **Watch** to open it as a spectator: you see the map without fog of war and the active player's hero, army, mana, gold and mines, but you cannot make any moves.
---

## 3. The map and what is on it

The map is big: **24 tiles wide and 18 tiles high**. It does not fit on the screen — you see a 16×12 tile window, and the camera follows your hero (see section 14 for moving the camera).

The map is **mirror-symmetric**: whatever is on your side is also on your opponent's side, so the chances are even.

You always see your hero and what is next to them. Distant tiles are hidden by the fog of war (section 13).

What you find on the map:

| What it is | How many | What it is for |
| --- | --- | --- |
| **Hero** | 2 (one per player) | Your main piece. The hero travels the map and leads the army into battle. One hero starts near the top-left corner, the other near the bottom-right. |
| **Town** | 2 | Your starting home with a flag. It is your base on the map, and it also reveals part of the map around it. |
| **Forest** | 8 tiles | You **cannot** walk through forest. Forest is a wall. |
| **Mine** | 6 | Step on a mine and it becomes yours, paying gold at the end of each of your turns. |
| **Chest** | 4 | Step on a chest to open it and choose a reward: gold or a hero level. |
| **Shrine** | 4 | Step on a shrine to receive a permanent artifact (section 9). |
| **Monsters** | 12 tiles | Click a monster tile to start a battle. Win and the monster disappears, leaving the tile to you. |

**The monster stacks are:**

- 4 tiles with lone goblins (3 goblins each);
- 2 tiles with archers (2 archers each);
- 2 tiles with "5 goblins + 2 archers" — they guard the mines;
- 2 tiles with "3 goblins + 3 goblins + 2 archers" — guards of the passages;
- 2 tiles with a strong stack of "4 goblins + 2 cavalry + 1 mage".

**Monsters never move around the map.** They stand on their tiles and wait for someone to attack them. In battle they fight on their own (the server plays for them).

If you tick **Random map** in the lobby, the game builds a fresh mirror-symmetric 24×18 layout before the start: the towns and heroes stay in their corners, while forests, mines, chests, shrines and monster stacks are placed anew. The generator checks that every walkable tile can be reached from your hero, so a random map is never cut in half.

---

## 4. Your hero and the panels on the screen

Next to the map (in the side column) you find panels with useful information.

**The "Hero" panel:**

- **Portrait** in your colour.
- **Gold** — how much money you have.
- **Mines** — how many mines you hold.
- **Income** — `+100 / turn` per mine (with two mines you get +200 gold at the end of your turn).
- **Moves** — `X/8`: how many movement points your hero has left this turn.
- **Army** — your stacks with icons and creature counts. At the bottom — `Total: N` (all creatures together). In battle the panel shows the current stacks with the note "in battle — current losses".
- **HP** and **Mana** — the hero's health and mana bars.
- **Level**, **XP** and **Bonus** — the hero's level, experience progress and the attack/defense bonus their soldiers get in battle.
- **Skills** and **Artifacts** — what your hero has learned and found so far.

Note: in this version the hero's **HP bar does not go down** — heroes are never wounded on the map. A game ends when the hero's **whole army** dies in battle, so keep an eye on your soldiers rather than on the hero's HP.

**The "Status" panel:**

- the **Your turn** badge (green) or **Opponent's turn** badge (grey);
- your number: `p1` (first player) or `p2` (second);
- whose turn it is, your gold, where your hero stands, how many mines you own, whether you have a barracks, how many actions you have taken and how much mana you have.

**The minimap** is a small copy of the whole map. Unexplored tiles are black; on explored tiles you see mines, towns, chests and shrines under a veil, while monsters and the opponent's hero show up only on visible tiles; your own hero is always visible. A white frame marks the part of the map you are looking at. **Clicking the minimap moves the camera, not your hero!**

**The "Events" panel** (in the side column, or below on narrow screens) records everything that happens: whose turn it is, who did what, and why the game said "no".

**In the header:** the **Rules** button opens the built-in rules screen, the **RU/EN** switch changes the interface language (your choice is remembered in the browser; on your first visit the language is picked from your browser settings), and the **🔊 / 🔇** button turns sound on and off.

---

## 5. Moving around the map

Players take turns. During your turn you can:

- move your hero around the map;
- build a barracks or a Mage Guild;
- recruit soldiers;
- choose a chest reward;
- pick a skill after a level-up.

When you are done, press **End turn** and the turn passes to your opponent.

### Hero movement

- A hero has **8 movement points** every turn.
- **One click on a tile** sends the hero there. A single click can go no further than **5 tiles** and no further than the movement points you have left.
- Every tile travelled costs **1 point**. Distance is counted **along the grid**: only right, left, up and down — never diagonally.

**Example.** Your hero stands on (1,1) and you click (3,2). That is 2 steps right plus 1 step down = **3 tiles**, so 5 of your 8 points are left. You can keep walking this turn until the points run out.

Another example: with 2 points left you can only click a tile at most 2 tiles away. Click further and the game answers "Not enough movement points" (the code `not_enough_moves` appears in the browser console).

At the start of your next turn (after **End turn**) your movement is back to **8/8**.

### Where you can and cannot go

- **Forest** — no. Forest is impassable.
- **Empty tile** — yes.
- **Mine** — yes. It immediately becomes yours (even if it belonged to your opponent!).
- **Chest** — yes. The chest opens and you have to pick a reward.
- **Shrine** — yes. You receive an artifact (section 9).
- **Monster** — yes. A battle starts. Your hero stays put for now; if you win, they take the monster's tile and the monster is gone.
- **Opponent's hero** — yes. A PvP battle between your armies starts.

Only the **destination** matters. Tiles in between do not block you — the hero "jumps" over them, counting tiles as if walking in a straight grid line. You cannot click forest itself, a tile outside the map, or a tile that is too far away.

**Hints on the map:** reachable tiles are highlighted with a light square. Hovering over a monster or the opponent's hero within reach shows a red frame. If you are unsure whether a move is allowed, just try it: the server checks every move anyway.

**While an animation is playing** (the hero walks, soldiers strike) the buttons do not respond — wait a second until it finishes. That is not a bug but a rule: watch the show first, then make the next move.

---

## 6. Gold, mines, barracks and soldiers

At the start of a game each player has:

- **500 gold**;
- **10 pikemen**;
- **0 mines**;
- **no** barracks;
- **9 mana** (the maximum);
- **8 movement points**;
- hero **level 1** (0 XP).

### Mines and gold

Step on a mine with your hero and it becomes yours (your flag appears on the tile). At the end of each of your turns (when you press **End turn**) every mine you own pays **+100 gold**.

A mine can be taken back: if your opponent's hero steps on your mine, it becomes theirs. Mines are small fortresses worth holding on to.

### Barracks and Mage Guild

The **Build barracks (-200)** button builds a barracks for 200 gold. A player can have **one** barracks, and it can be built at any moment of your turn on the map (when it is your turn and no battle is running).

Without a barracks you cannot recruit soldiers.

The **Build Mage Guild (-250)** button (250 gold, available after the barracks) adds the second town building and unlocks the second-circle spells — **Lightning** and **Haste** (section 11).

### Recruiting soldiers

Once the barracks is built you can recruit at any moment of your turn on the map, as long as you have the gold:

| Button | Who it is | Cost | What it is good for |
| --- | --- | --- | --- |
| **Recruit pikeman (-50)** | Pikeman | 50 gold | Dependable melee fighter |
| **Recruit archer (-100)** | Archer | 100 gold | Shoots from a distance, 3 tiles |
| **Recruit cavalry (-150)** | Cavalry | 150 gold | Fast and the most initiative — acts first in battle |
| **Recruit mage (-200)** | Mage | 200 gold | Strikes far (4 tiles) and does not fear melee |

Every recruit adds **one** creature to the stack of that type. If you have no such stack yet, a new stack of one creature appears.

### End turn — the end of your turn

When you press **End turn**:

1. You get **+100 gold for every mine you own**.
2. You get **+2 mana** (never above 9).
3. Your movement points are restored to **8/8**.
4. The turn passes to your opponent.

**End turn** will not work if it is not your turn, if a battle is running, if the game is over, or if you have just opened a chest and have not picked a reward yet.
---

## 7. Chests, experience and hero levels

There are 4 chests on the map. When your hero steps on a chest, it opens and a reward panel appears with two buttons:

- **Gold (+300)** — you get 300 gold at once;
- **Experience (+1 level)** — your hero gains a level.

You must pick **exactly one** reward. Until you do, nothing else is allowed (not even **End turn**): the game says "Choose your chest reward first" (the code `reward_pending` shows up in the console).

**What does a level give?** Every level above the first gives **+1 attack and +1 defense** to all your soldiers in battle. The bonus applies from the next battle onwards (a battle already in progress does not change). Monsters never get the bonus; in PvP each player's stacks benefit only from their own hero's level.

Levels can be stacked: open two chests and take experience twice and your hero reaches level 3, giving their soldiers +2 attack and defense.

**Experience from battles.** Heroes also earn XP for winning battles. The level thresholds are 100, 250, 450 and 700 XP, then 300 XP per level — the XP bar in the hero panel shows how far you are from the next level.

**Every new level also lets you choose a skill** (section 8): the game offers two of them and you pick one.

---

## 8. Hero skills

When your hero reaches a new level, the game offers you **two skills** to choose from. A skill can be raised up to three ranks: **Basic**, **Advanced** and **Expert**. Once a skill reaches Expert it is no longer offered, so you keep collecting the others.

There are four skills:

| Skill | What it does |
| --- | --- |
| **Logistics** | +1 movement point per rank (Expert: +3 points per turn) |
| **Wisdom** | +3 maximum mana per rank, plus +1 mana regeneration at the end of your turn |
| **Leadership** | +10% Luck and Morale chance per rank |
| **Offense** | +1 attack to all your stacks per rank; from Advanced onwards also +1 initiative |

Your hero's skills are listed in the hero panel. The choice is permanent — a skill cannot be swapped later.

---

## 9. Shrines and artifacts

There are 4 shrines on the map. When your hero steps on a shrine, it grants a **permanent artifact** — you do not choose, the shrine gives you the next artifact you do not own yet. Artifacts work until the end of the game:

| Artifact | What it does |
| --- | --- |
| **Blade of Fury** | +2 attack for all your stacks in battle |
| **Titan's Shield** | +2 defense for all your stacks in battle |
| **Boots of Speed** | +2 maximum movement points (so 10 per turn instead of 8) |
| **Amulet of Luck and Valour** | +15% Luck and Morale chance |

Artifacts are shown in the hero panel. Monsters never own artifacts, so only the two heroes can count on them.

---

## 10. Luck and morale

Two dice rolls can turn a battle around — and both work only for **hero-owned** stacks (neutral monsters never get Luck or Morale):

- **Luck** — an attack has a base 15% chance to be lucky and deal **×1.5 damage** (rounded down, but never less than 1 creature killed).
- **Morale** — a stack has a base 15% chance to be inspired and **act a second time in the same round**. A stack can be inspired at most once per round.

Both chances are raised by **Leadership** (+10% per rank) and by the **Amulet of Luck and Valour** (+15%). The rolls are deterministic for the server — the game replays them from the same state instead of rolling dice at random — so a reload never changes the outcome.

The battle log and the floating labels above the battlefield show when Luck or Morale triggers.

---

## 11. Battle — the best part

### When a battle starts

- You clicked a tile with a **monster** — a battle against monsters (the server plays for them).
- You clicked a tile with the **opponent's hero** — a PvP battle (your opponent commands their own army).

A battle takes place on a field **8 tiles wide and 6 tiles high**. The attacker's stacks stand on the left, the defender's on the right: against monsters your stacks are on the left and the monsters on the right; if you were attacked, your stacks are on the right.

A **stack** is a group of identical creatures, for example "10 pikemen". On the field every stack has an icon, a dark plate with the creature count at the bottom and a health bar above it. The health bar shows how much of the stack is left compared to its size at the start of the battle.

### Turn order and rounds

- At the start of a battle the stacks line up by **initiative** — the number every creature type has. The higher the initiative, the earlier the stack acts.
- With equal initiative the attacker goes first, then the defender, then monsters.
- The turn-order bar at the top shows who acts after whom and which **round** you are in. The current stack is outlined in white and its tile is highlighted.

**Each stack performs one action per round.** After an action the turn passes to the next stack in the line. When every stack has acted, a **new round** begins (the round number goes up). In a new round every stack can act again, and retaliation and defense bonuses are reset.

In a battle against monsters the monsters act on their own (the server plays their turns automatically) — you just watch what they did.

In a PvP battle you act when the turn reaches your stack and wait when it reaches your opponent's stack.

### What a stack can do

On its turn a stack chooses **one** action:

| Action | How to do it | What happens |
| --- | --- | --- |
| **Move** | Click an empty tile no further than the stack can walk | The stack moves there. It is done for this round and will not attack until the next one. You cannot land on an occupied tile; occupied tiles in between do not matter — only the distance to the destination does. |
| **Attack** | Click an enemy within your range | The enemy loses creatures (see "How damage is counted"). If the enemy was adjacent and survived, it may retaliate (see "Retaliation"). |
| **Wait** | Press the **Wait** button | The stack skips its action. Handy when you want to delay. |
| **Defend (+2)** | Press the **Defend (+2)** button | The stack gets **+2 defense until the end of the current round**. |
| **Cast a spell** | Press **Fireball (3)**, **Heal (2)**, **Lightning (4)** or **Haste (2)**, then click the target | The current stack casts the spell (see "Spells and mana"). |

Hints on the field:

- tiles the stack can move to are highlighted;
- an enemy within attack range gets a red frame;
- in spell mode enemies are highlighted in orange (for Fireball and Lightning) and your own stacks in green (for Heal and Haste);
- clicking away from a valid target cancels the chosen spell;
- clicking your own stack outside spell mode does nothing.

### Your soldiers and the monsters

| Stack | Cost | Range | Moves per action | Initiative | Special |
| --- | --- | --- | --- | --- | --- |
| **Pikeman** | 50 | 1 (melee) | 3 tiles | 6 | Sturdy melee fighter |
| **Archer** | 100 | 3 tiles | 3 tiles | 8 | Shoots from afar — but cannot shoot when an enemy stands next to it (see below) |
| **Cavalry** | 150 | 1 (melee) | 5 tiles | 9 | The fastest and the first to act |
| **Mage** | 200 | 4 tiles | 3 tiles | 7 | Strikes far and hits hard in melee too |
| **Goblin** (monster) | not recruitable | 1 (melee) | 3 tiles | 4 | A plain melee monster |

**Range** and **movement** are counted along the grid: only up, down, left and right. For movement only the destination tile matters — occupied tiles in between do not block the way.

For the curious, the exact stats (health, damage, attack, defense):

| Stack | Health | Damage | Attack | Defense |
| --- | --- | --- | --- | --- |
| Pikeman | 5 | 5 | 5 | 5 |
| Archer | 4 | 5 | 6 | 3 |
| Cavalry | 8 | 6 | 6 | 5 |
| Mage | 4 | 6 | 6 | 3 |
| Goblin | 3 | 3 | 4 | 2 |

### How damage is counted

When a stack strikes an enemy, the enemy loses several creatures. At least **1 creature** dies if the blow lands.

The simple rule: the more creatures in your stack and the higher its attack and damage, the more enemies die. And the higher the enemy's defense and health, the fewer they lose.

For the curious, the exact formula:

```
losses = max(1, floor( creatures × damage × attack / (enemy_defense × enemy_health) ))
```

`floor` means "drop the fraction" and `max(1, …)` means "never less than 1". A hero above level 1 adds +1 attack and defense to their soldiers for every level after the first, and artifacts add their own bonuses on top.

When a stack is down to 0 creatures, it disappears from the field.

### Retaliation

- If you attack **in melee** (the enemy stands on a neighbouring tile — one tile up, down, left or right) and the enemy **survives**, it strikes back at once. This is **retaliation**. It is free: the enemy does not spend its turn on it.
- A stack can retaliate only **once per round**: if it has already retaliated this round, it does not do so again. In a new round it gets its one retaliation back.
- If you shoot from **a distance** (an archer from 3 tiles, for example), there is no retaliation.
- If the enemy dies from your blow, it obviously does not retaliate.
- An archer fighting in melee both strikes and retaliates at **half strength** (see below).

### Archers and melee

A regular **archer** shoots up to 3 tiles. But if **any living enemy** stands next to it (on a neighbouring tile), the archer is **blocked**:

- its range becomes **1** — it can only hit in melee;
- it strikes at **half strength**: the enemy's losses are halved (and still never less than 1);
- it retaliates at half strength as well;
- in the corner of its tile a dark circle with an orange rim and a red slash is drawn — that means "blocked".

So keep your archers away from enemies, or screen them with pikemen.

The **mage** is special: it can never be blocked. It always strikes at 4 tiles and hits at full strength in melee.

### Defend (+2)

The **Defend (+2)** button gives a stack **+2 defense until the end of the current round**. Every blow against it this round is weaker.

One nuance: if the stack acts **last** in the round, the round ends right after it defends and the bonus is gone at once. Defending pays off most for stacks that act early.

### Spells and mana

Every player has **mana** — one pool for the whole army, not one per stack.

- At the start of the game — **9 mana**, and you cannot store more than 9.
- At the end of your turn on the map (**End turn**) you get **+2 mana** (never above 9).
- In battle mana is spent on spells. What is left after the battle carries back to the map — spent mana does not come back.

| Spell | Cost | What it does |
| --- | --- | --- |
| **Fireball** | 3 mana | Destroys **3 creatures** in any enemy stack. Reaches any enemy on the field. |
| **Heal** | 2 mana | Adds **+2 creatures** to one of your stacks, never above what that stack had at the start of the battle. Reaches any of your stacks. |
| **Lightning** | 4 mana | Destroys **6 creatures** in any enemy stack. Needs a **Mage Guild**. |
| **Haste** | 2 mana | Gives an allied stack **+2 speed and +2 initiative** until the end of the battle. Needs a **Mage Guild**; one stack can be hasted only once. |

How to cast:

1. Press **Fireball (3)**, **Heal (2)**, **Lightning (4)** or **Haste (2)**.
2. Valid targets light up (enemies for Fireball and Lightning, your own stacks for Heal and Haste).
3. Click the target. The spell resolves, mana is spent and the current stack's action ends.
4. Changed your mind? Click away from a target and spell mode is cancelled.

If you do not have enough mana, the spell button is disabled; if a request still reaches the server, it answers `not_enough_mana`. Clicking an invalid target (Fireball on your own stack, Heal on an enemy) never reaches the server: the spell is simply cancelled and the log says "spell "…" cancelled". The server refusal `no_target` is only possible when a request bypasses the interface.

### The end of a battle

**Victory over monsters.** When every enemy stack is gone:

- you return to the map;
- your surviving soldiers stay in the army (the fallen do not);
- the monster disappears from its tile and your hero takes its place;
- the turn is still yours — you can keep playing this turn;
- the mana you spent stays spent, and your hero keeps the XP for the victory.

**Defeat by monsters.** If all your stacks die, the game is over: you lose ("Game over: defeat", and the log says "Game over: defeated by monsters"). In PvP your opponent gets the win even if they never fought you; against the AI the bot gets it.

**PvP battle.** Whoever loses their army loses the game. The winner sees the banner "Victory!" and the line "Game over: victory!", the loser sees "Defeat" and "Game over: defeat".

After the game ends a result screen appears with a **New game** button (in a game against the AI it is called **Rematch**). It starts a fresh game in the same room: the same players and the same colours, the map back to its starting state (monsters, chests, mines and shrines in place), gold, army, mana and levels reset. You cannot press "New game" while a game is still running.

---

## 12. AI opponents and three difficulty levels

When you press **Play vs AI**, the lobby lets you pick the difficulty; the choice is stored with the room and kept on a **Rematch**:

| Level | How the bot plays |
| --- | --- |
| **Easy** | Cautious and slow to react: it attacks only clearly weaker stacks and does not pick its skills deliberately. The default level. |
| **Normal** | Runs a tighter map game, uses chests and mines properly and prefers certain skills (Offense, Logistics). |
| **Hard** | Values targets by priority (hero, chest, mine, shrine, monster), keeps its archers and mages out of melee, casts spells when it has mana to spare and retreats when a fight is hopeless. |

On the map the bot plays like a player: it builds, recruits, moves its hero, takes mines and opens chests. In battle it commands its own stacks in the same initiative order as you. The bot always plays **red**, so the red banner is not available to you in a solo game.

---

## 13. Fog of war

At the start of a game almost the whole map is hidden by the **fog of war**. Every tile is in one of three states:

| State | How it looks | What you see on it |
| --- | --- | --- |
| **Unknown** | Plain darkness | Nothing |
| **Explored** | Darkened but distinguishable | Ground, forest, mines, towns, chests and shrines. Monsters and the opponent's hero are not shown |
| **Visible** | Bright | Everything that is there |

**What gives you sight** (tiles are counted along the grid, which gives a diamond around the source):

- your hero — **4 tiles**;
- each of your mines — **2 tiles**;
- your starting town — **3 tiles**.

**What is remembered:**

- Explored tiles are remembered for this tab and survive F5 or a reconnect.
- A new game (`game_start`, including "New game") resets the fog memory.
- When the game is over the fog is lifted completely — you see the whole map.

**Can you walk into the fog?** Yes. A hidden monster gets no red attack frame, but you can click a darkened tile. If a monster is there, a battle starts — the server always knows what stands there.

---

## 14. Map, camera and minimap

- The whole map is **24×18 tiles**. The screen shows a **16×12 tile window** (512×384 points).
- **The camera follows your hero.** After every move it returns to them.
- Want to look elsewhere? **Hold the left mouse button on the map and drag.** If you only twitch the mouse (less than 6 points), it counts as a click rather than a drag — your hero may walk. So drag with confidence.
- **Clicking the minimap** moves the camera to that spot on the map. Your hero stays where they are.
- While you are dragging the map, click-to-move is disabled, so you never send your hero somewhere by accident.

---

## 15. Lobby, rooms, colours and joining

### The lobby screen

Before a game starts you see the **lobby**:

- the **Room code** field;
- the **Create room** and **Join** buttons;
- the **Play vs AI** card with the difficulty switch (a solo game with the bot in the second seat);
- the **Random map** checkbox;
- the **Banner colour** palette: Blue, Red, Green, Gold;
- **Live games** — running games you can open as a spectator;
- the server stats: games played, wins and losses against the AI, active rooms, average game length and the colour leader;
- a hint about what to do next.

### Room codes

- A room code is **2 to 24 characters**: Latin letters, digits and the hyphen. It must start with a letter or a digit. Example: `cm-4821`.
- The **Create room** button invents a code like `cm-XXXX` (four digits) on its own and puts you into the new room at once.
- If you type a code by hand, upper and lower case both work — the game lowercases it for you. Spaces around it are ignored.
- If you type an invalid code (with Cyrillic letters, say, or too short), the game tells you "Room code: 2–24 characters, letters, digits and hyphen (e.g. cm-4821)" and sends nothing.

### The invite link

When you have created a room (or joined an empty room first) and are waiting for an opponent, the lobby shows:

- the room code;
- a ready-made **invite link** like `http://localhost:3000/?room=cm-4821`;
- the **Copy invite link** button.

Send the link to a friend (or open it in a second window). As soon as the second player joins, the game starts and the lobby closes for both of you; if the game has already started, a newcomer with that link cannot get in (see below).

### Banner colour

- There are four colours: **Blue, Red, Green, Gold**.
- The first player is **blue** by default, the second is **red**.
- You can pick a colour **before entering a room** (it is remembered and applied when you join) or **in the lobby after joining**, while you wait for an opponent.
- The opponent's colour is **locked** in the palette — you cannot take it. Try and the game says "That color is already taken by your opponent — pick another one."
- The colour is just yours: your hero, your flags on mines and your soldiers in battle are drawn in it. It does not affect the rules.
- In a game against the AI the bot always plays red, so red cannot be picked: the game answers that it is taken.

### How players join

1. The **first player** enters a room — gets `p1` and waits for the second. The lobby shows the code and the invite link.
2. The **second player** joins the same room with another `sessionId` — gets `p2`. The game starts at once, the lobby closes for both and the map opens.
3. A third player cannot enter the same room: there are only two seats.

### F5 and reconnecting

- If you press **F5** (or lose the connection for a second) in the **same tab**, you return to **your** game in your seat. The lobby does not open. The log shows "Returned to room <code>: you are p1" and "State restored: turn — p1" (or "…: game over").
- That works because every tab keeps its own secret `sessionId` in `sessionStorage` — it survives F5, but every tab has its own.
- **A new tab or a private window** is a new `sessionId`, that is, a **new player**. Opening a `?room=<code>` link of a game in progress there will not let you in.

### Watching a game (spectator mode)

- The **Live games** list in the lobby shows every running game with its room code, its colours and the current turn number; games against the AI are marked "vs AI" and show their difficulty.
- Press **Watch** (or open the link `?room=<code>&spectate=1`) to join as a spectator. You see the whole map without fog of war and the active player's hero, army, mana, gold and mines.
- A spectator cannot act: every action is refused with `spectator_readonly`. The **Back to lobby** button leaves the game — the players are not affected.

### If the room is already running

If you open `http://localhost:3000/?room=test` in a new window while the game in room `test` has already started:

- you cannot join — the server refuses with `room_already_started`;
- the code `test` stays in the code field (it is not lost);
- the browser address clears itself of `?room=test`;
- under the palette a message appears: "Room "test" is already in progress. Create a new room or enter another code."

If both seats are taken, the game is running already, so a third player sees the same "already in progress" message. A separate text for `room_full` ("Room "…" is full. Create a new room or enter another code.") exists for that reason code, but in a normal game it practically never happens: a room with two players starts immediately.

**What to do?** Press **Create room** to get a new code and a new game, or type the code of another room where no game has started yet.

### Starting a new game

- **The usual way:** **Create room** → a new code → send a new invite link.
- **If you do not mind losing the old game:** a grown-up can stop the server and delete the `data/` folder — then all rooms are forgotten and the old code can be used again. Do not do this if you still need the game.
- **New game** (in a game against the AI — **Rematch**) on the victory/defeat screen restarts the game in the same room with the same players (only after the game is over).

### Why the old code `test` cannot start a new game

A room code is the **name of a room**, not a "new game" button. If a game in room `test` has started, it stays running (as long as the server remembers it). Your old tab remembers its `sessionId` and can return to that game after F5. A new tab or a private window is a new player without the old `sessionId`, so it gets "the room is already in progress". A new game needs a new code.

---

## 16. Refusals and why buttons are grey

Every rule is checked by the **server** — the main program of the game. Even if a button was clicked, the server may answer "no". Then the **Events** panel shows a red line with a clear explanation, the same message pops up at the top for 2.5 seconds, and nothing in the game world changes. The technical reason code (for example `not_enough_moves`) is visible in the browser console.

What the frequent reasons mean (the table lists the technical codes from the console; the interface shows human phrases instead):

| Reason | What happened | What to do |
| --- | --- | --- |
| `animation_in_progress` | An animation is still running (or the server waits for it to be confirmed) | Wait a second until the buttons come back |
| `not_your_turn` | It is your opponent's turn | Wait for your turn |
| `not_enough_gold` | Not enough gold | Take more mines or wait for the end of the turn |
| `barracks_required` | No barracks | Build a barracks for 200 gold first |
| `already_built` | The barracks is already built | A second one is not needed |
| `mage_guild_required` | The spell needs the Mage Guild | Build the Mage Guild for 250 gold |
| `too_far` | Too far away | On the map — at most 5 tiles per click; in battle — no further than the stack can walk (usually 3, cavalry 5) |
| `impassable` | You cannot go there | It is forest |
| `out_of_bounds` | The tile is outside the map | Click a tile inside the map |
| `not_enough_moves` | Not enough movement points | Check the "Moves: X/8" line or end the turn |
| `out_of_range` | The enemy is too far to attack | Come closer or strike with another stack |
| `occupied` | The tile is taken | Pick an empty tile |
| `not_enough_mana` | Not enough mana for the spell | 3 for Fireball, 2 for Heal or Haste, 4 for Lightning |
| `already_hasted` | That stack is already hasted | One stack can be hasted only once per battle |
| `no_target` | Invalid target (only possible with a request that bypasses the interface) | Fireball and Lightning hit enemies only; Heal and Haste hit your own stacks only |
| `wrong_phase` | The action is not available now | For example building during a battle, or "New game" before the game is over |
| `reward_pending` | Your chest reward is not chosen yet | Press "Gold (+300)" or "Experience (+1 level)" first |
| `color_taken` | The colour is taken by your opponent | Pick another colour |
| `not_your_unit` / `wrong_unit` | The action belongs to another stack | Act with the stack that is outlined now |
| `no_pending_reward` | No chest is open, but you are choosing a reward | A reward is chosen only after the hero steps on a chest |
| `roomId is required` | The room code is empty | Enter a room code (2–24 characters) |
| `room_already_started` | The room is playing and you are a new player for it | Press "Create room" or enter another room's code |
| `room_full` | The room is full (rare: both seats are taken but the game has not started) | Create a new room |
| `already_in_room` | You are already in this room | Nothing to do — you are in the game |
| `no_room` | The room was not found (the server has forgotten it) | Create the room again |
| `spectator_readonly` | You are watching as a spectator | Spectators cannot act |

**Why are buttons grey (inactive)?** The game shows you what is not possible right now: not your turn, a battle is running, an animation is playing, not enough gold or mana, no barracks. That is not a bug — as soon as the condition is met, the button becomes active again.

If you are unsure what happened, look at the **Events** panel.

---

## 17. Frequently asked questions

**My friend cannot join: they see the lobby and "Room "…" is already in progress".**
Most likely they opened an old code or an old link of a game that has already started. Press **Create room**, copy the new invite link and open it in the second window (better in another window or a private one).

**Why does `http://localhost:3000/?room=test` not work?**
Because `test` is the name of a room. If a game in room `test` is running, a new player cannot get in: an address with `?room=test` means "join room test", not "start a new game". A new game needs a new code (the **Create room** button).

**I pressed F5 and came back. Is it the same game?**
Yes, if it is the same tab. You return to your seat in your game. A new tab or a private window is a new player, though.

**Why can't I pick the colour I want?**
Your opponent has taken it — the swatch is locked. Pick another one. Against the AI the bot always plays red.

**Why are the buttons grey and nothing responds?**
Check: is it your turn? Is an animation playing? Do you have enough gold and mana? Are you in a battle? Is a chest waiting for a reward choice? If everything looks fine and the button is still grey, look at the **Events** panel.

**What happens if my army dies to monsters?**
The game ends in your defeat: you see "Game over: defeat", and in PvP your opponent is declared the winner (even if they never fought you). You can press **New game** (in a game against the AI — **Rematch**) and try again.

**Can I win without ever fighting my opponent?**
Yes. If your opponent's army dies to monsters, the game ends with your victory — even if you never met. And of course you can destroy their army in a PvP battle; it helps to collect gold from mines, open chests, level up your hero and recruit a strong army first.

**Will monsters attack me on their own?**
No. Monsters stand still and wait. Only you attack them, by clicking a monster tile. In battle they fight back, of course.

**What does "blocked" mean for an archer?**
An enemy stands next to the archer. The archer can no longer shoot from a distance: it hits only in melee and at half strength. A dark circle with an orange rim and a red slash in the corner of its tile marks it.

**What do chests do?**
They let you choose between 300 gold and +1 hero level. Every level adds +1 attack and defense to your soldiers in future battles, and lets you pick a skill.

**What do shrines do?**
They give your hero a permanent artifact — one of four.

**Where can I see what happened on the map?**
In the **Events** panel (in the side column). Every refusal is written there too.

---

## 18. Glossary

- **Turn** — the time one player is acting. On the map a turn lasts until you press **End turn**. In battle a "turn" is one stack's action before the order moves on.
- **Round** — in battle: every stack has acted once.
- **Stack** — a group of identical creatures, for example 10 pikemen.
- **Initiative** — the number that decides who acts earlier in battle. Higher goes first.
- **Along the grid (Manhattan distance)** — counting only steps up, down, left and right. From (1,1) to (3,2) that is 2 steps right and 1 down, 3 tiles in total.
- **Mana** — the fuel for spells. Maximum 9, +2 at the end of your turn on the map.
- **Fog of war** — the veil hiding distant tiles. Tiles near your hero, mines and town are revealed.
- **Lobby** — the starting screen where you create a room, enter a code and pick a colour.
- **Room** — one game with its own code. It holds two players (in a game against the AI the bot takes the second seat).
- **Server** — the program that keeps the game and checks every rule.
- **Session (`sessionId`)** — the "name tag" of your tab. The server recognises you by it after F5.
- **Moves** — the hero's movement points. There are 8 per turn; every tile travelled along the grid costs 1.
- **Hero level** — the number that grows from chests and battles. Every level above the first gives +1 attack and defense to your soldiers in battle, and lets you pick a skill.
- **Skill** — a permanent hero upgrade with three ranks (Basic, Advanced, Expert).
- **Artifact** — a permanent item your hero gets at a shrine.
- **Luck** — a 15% chance for an attack to deal ×1.5 damage.
- **Morale** — a 15% chance for a stack to act a second time in the same round.
- **Defend** — +2 defense for a stack until the end of the round.
- **Retaliation** — the free strike a surviving stack makes against the first melee attack on it. Once per round.
- **Spectator** — a watcher: sees everything, can do nothing.
- **Bot (AI)** — the robot opponent in a solo game (the **Play vs AI** button). It moves by itself after your **End turn**.


---

## 19. Cheat sheet

- **Start:** 500 gold, 10 pikemen, 8 movement points, 9 mana, hero level 1.
- **Map:** 24×18 tiles; you see a 16×12 window. Tick "Random map" for a fresh symmetric layout.
- **Hero move:** up to 5 tiles per click, 8 movement points per turn; forest is impassable; tiles in between do not matter.
- **Mine:** +100 gold for each mine at the end of your turn; captured by simply stepping on it.
- **Barracks:** 200 gold, one per player. **Mage Guild:** 250 gold, unlocks Lightning and Haste.
- **Recruits:** pikeman 50, archer 100, cavalry 150, mage 200.
- **Chest:** +300 gold **or** experience (a level, and a skill choice). A level gives +1 attack and defense to your soldiers.
- **Shrine:** a permanent artifact — attack +2, defense +2, moves +2 or Luck/Morale chance +15%.
- **Skills:** Logistics (moves), Wisdom (mana), Leadership (Luck/Morale chance), Offense (attack, then initiative) — three ranks each.
- **End turn:** +100 per mine, +2 mana (maximum 9), moves back to 8.
- **Battle:** one stack — one action per round; initiative order: cavalry 9 → archer 8 → mage 7 → pikeman 6 → goblin 4.
- **Retaliation:** once per round, melee only, if the enemy survived.
- **Archer next to an enemy:** melee only and half strength. The mage is never blocked.
- **Defend (+2):** +2 defense until the end of the round.
- **Fireball:** 3 mana = −3 creatures to any enemy stack. **Lightning:** 4 mana = −6 creatures. **Heal:** 2 mana = +2 creatures to your stack (never above its starting size). **Haste:** 2 mana = +2 speed and +2 initiative for the battle.
- **Luck:** 15% chance of ×1.5 damage. **Morale:** 15% chance to act twice in a round.
- **Victory:** destroy your opponent's army or let the monsters do it. **Defeat:** your army is destroyed.
- **F5** in the same tab returns you to your game. A new tab or a private window is a new player and cannot enter a running room.
- **New game:** "Create room" → a new code → a new invite link.
- **After the game:** **New game** (in a game against the AI — **Rematch**) restarts the game in the same room with the same colours; the map returns to its starting state.

---

## 20. For grown-ups: how to run the game

You need [Node.js 20+](https://nodejs.org/). Four commands in a terminal:

```bash
git clone https://github.com/kizrrum/crown-and-magic.git
cd crown-and-magic
npm install
npm start
```

Then open `http://localhost:3000/`: one window is enough to play against the AI, two browser windows (a normal one and a private one, for example) to play together. Stop the server with `Ctrl+C` in the terminal. The file `data/rooms.json` keeps rooms between restarts, while the stats of finished games live outside the repository, in `~/.crown-and-magic/stats.json`. To start from a clean slate, stop the server and delete the `data/` folder.

These rules describe the current version of the game (big 24×18 map, procedural maps, chests and hero levels, cavalry and mages, hero skills, shrines and artifacts, Luck and Morale, three AI difficulties, spectator mode, a lobby with colours, the RU/EN language switch and "New game"/"Rematch"). Technical details are in [`README.md`](README.md).

