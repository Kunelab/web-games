  # Autobattler (working title): what is decided

  Design stage, started 2026-10-29, redrawn 2026-10-31 after a brainstorm. This
  file holds only what has been chosen.

  ## The game

  A roguelite autobattler played against the game (PvE), alone or in co-op. The
  player buys characters in a shop, merges copies into stronger ones, equips them
  with items and places them on a board where they fight on their own, as in
  Teamfight Tactics (TFT) or Auto Chess. A run is split into acts, with a town at
  the start of each act, in the spirit of Slay the Spire and Across the Obelisk.

  ## References

  | Game               | What is taken from it                                          |
  | ------------------ | -------------------------------------------------------------- |
  | Teamfight Tactics  | Shop, merging, items from components, mana, interest, the feel |
  | Auto Chess         | A board where the team fights on its own                       |
  | Slay the Spire     | A run in acts along a branching path                           |
  | Across the Obelisk | Towns, and characters and items unlocked between runs          |
  | Element TD         | Elements stored as a resource, spent or fused                  |

  ## Players

  - Solo and co-op from the start: **1 to 5 players** in the same run.
  - Each player has their own board, their own upgrades and their own sets.
  - Each round, a player can make **one trade** with another player, one for one
    and like for like: a component for a component, an item for an item, a
    character for a character. A character can only go to a player who has it
    unlocked. Elements and gold cannot be traded.
  - Ordinary fights: each player fights their own copy of the PvE enemies, so
    balance is the same from 1 to 5 players.
  - Act bosses are **shared**: the boss appears on every board, and its health is
    one pool shared by all boards. Its minions' health is not shared. The boss's
    health is multiplied by the number of players, so a solo boss has the least.
    The players choose which board takes on which part of the enemy.
  - Only the group's outcome counts in a boss fight. It ends as a win for
    everyone the moment the boss's shared health runs out, even on a board that
    was losing to minions.
  - Each player uses their own collection: permanent characters, the daily
    rotation and their own bans.
  - The difficulty is chosen by **vote**, among those every player has unlocked.
  - A player who has not yet cleared act 1 cannot join a full run.
  - The group shares **one health pool**. When it reaches 0, everyone loses the
    run. A round's damage is the **average** of every board's loss, a winning
    board counting as 0.
  - The path is chosen by **vote**.
  - The shop phase ends when everyone presses **ready**. Once the first player is
    ready, a timer starts for the others. Solo has no timer.
  - If a player disconnects, the game stops and waits for them to resync, as in
    Mafia.

  ## Saving

  The game state is saved after every combat. Any player can load the last save.

  ## A run

  ### Structure

  - A run is made of **5 acts**. Each act starts in a **town**.
  - Inside an act the loop is: **path → combat → shop → path → combat → shop …**
  - At each step the path offers **2 to 4 choices**. Each shows its kind of
    fight, its estimated difficulty and its reward.
  - Kinds of fight: normal, elite, mini-boss, bonus round, boss, and more.
  - A **bonus round** is a limited fight: waves of monsters that grow steeply
    harder, with no healing between waves. The goal is to deal as much damage as
    possible or to survive as long as possible, and how well the board does sets
    the reward.
  - A harder fight gives a better reward. A fight won cleanly adds a bonus:
    gold, an element or a component. A win is clean if no character died **or**
    it was won within a time limit. Either one earns the bonus, and they don't
    add up, so both a sturdy board and a fast-killing one can get it.
  - The placement screen shows the exact enemy board: who, and where.
  - Act 1 starts in a **neutral town**. At the end of each act the path leads to
    **3 different towns**, each with a random element. An element never repeats
    in a run. Later acts can also offer **hybrid-element** towns.
  - A town's element sets the biome, including how the terrain looks.
  - The first run a player ever plays is **act 1 only**.

  ### Losing

  - A **health pool** of **100**, as in TFT. The run goes on while there is
    health left. In co-op the pool is shared by the whole group.
  - A lost fight costs (act × 4 + number of surviving enemies) ÷ number of
    players, rounded up. In co-op each losing board pays this, so a
    round's damage is the average over all boards.

  ### Enemies

  - Normal and elite fights: the same characters and items as the player, built
    and placed by the AI.
  - Mini-bosses and bosses: monsters of their own, by biome and element.
  - Separate monster families for every fight may come later.

  ### Seed

  Each run draws random modifiers from its seed:

  - a bonus for the player: combat or economy;
  - a bonus for the PvE monsters: health, armour, attack or mana.

  ### Rounds

  A round can carry a bonus: damage or survival.

  ### Combat

  - Fully automatic, as in TFT, about 30 to 45 seconds.
  - **Deterministic**: a fight's result follows entirely from its seed and the
    two boards. Benchmarks, replays, skipping and co-op resync rely on it.
  - The board is a **hex grid of 9 × 6** (54 hexes).

  ## The shop

  - A shop comes after every combat. It sells **characters** and **item
    components**, and nothing else.
  - The shop pool is **not limited**: there is no cap on copies of a character.

  ### Economy

  - **Income**: act number + 4 gold per round (5 in act 1, 9 in act 5).
  - **Interest**: +1 gold per 10 unspent gold, up to +5 at 50 gold. Augments can
    raise the cap.
  - **Reroll**: 2 gold.
  - **Selling** refunds the full price. A merged character refunds the gold of
    all its copies.
  - No win or loss streak bonus.

  ### Levels

  - Each level gives +1 population, one more character on the board, up to
    **20** for now. A player should not be above level 6 (6 characters) by the
    end of act 1.
  - **XP**: +2 after every combat, and 3 gold buys 3 XP.
  - Level 2 costs 2 XP. Each next level costs the previous cost × 1.4, rounded
    up, + 2: 2, 5, 9, 15, 23, 35, 51, 74, 106…
  - This curve is kept on purpose. By XP alone, a run tops out around level
    10–11 (level 20 needs 11,221 XP in total). The rest comes from augments that
    give gold, XP or extra board slots.

  ### Bench

  9 slots, which can be upgraded permanently to 16. Elements and components go to
  an unlimited inventory.

  ## Characters

  - **Rarity** from 1 to 7. A character costs its rarity in gold (1 to 7).
    The shop's odds of each rarity depend on the player's level, as in TFT.
  - **Stars**: a character starts at 0 stars. Copies merge: 3 copies make a 1★,
    9 a 2★, 27 a 3★.
  - **Traits**, as in TFT: each character has **1 to 3 traits**, and having
    enough of one on the board gives a bonus. These are the **sets**.
  - **Role**: each character has one role, such as tank, bruiser, assassin, mage
    or marksman. The role sets how the character gains mana and how it picks
    targets in combat.
  - **Mana** works as in TFT: a tank gains mana by taking damage, an attacker by
    attacking, and everyone regenerates a little passively.
  - **Spells**: each character has 1 base spell, plus 1 more unlocked
    permanently by winning with that character on the board. Elements can boost
    or change a spell.
  - Some characters only appear in the shop under a condition, even once
    unlocked.

  ## Items

  - Items are built from **components**, as in TFT.
  - An item is either **one component alone** or **two different components
    fused**. A component cannot be fused with itself. With 16 components that
    makes 136 items: 16 single plus 120 pairs.
  - A character carries at most **3 items**.
  - Items can be moved freely between characters until the fight starts.
  - Two kinds of reward act on an item:
    - a **reforger** turns it at random into another item from the pool;
    - a **breaker** takes it back to its components and elements.

  ## Elements

  Seven elements: **earth, fire, light, dark, water, leaf, wind**.

  - Elements are a **resource**, stored like items until spent, as in Element TD.
  - They are earned from quests, and sometimes from combat.
  - Any element can be put on any character, item or augment, and moved or
    swapped freely during the shop phase. Fusing two into a hybrid is permanent.
    Putting one on can:
    - give a character a passive, such as +10% health, +10% armour or +10% mana
      regeneration;
    - upgrade an item or an augment;
    - boost or change a spell;
    - be fused with another element into a **hybrid element** with its own
      effects (7 elements give 21 hybrids).
  - Owning certain elements or sets unlocks, for the current run only, the
    conditional characters and items that need them.

  ## Resources

  - In a run: **characters, items, elements and gold**. They are spent on
    anything that strengthens the board, for this run only, and are lost when it
    ends.
  - Between runs: **gems**, the only thing a run carries over. They pay for the
    permanent unlocks, which require playing, and farming a little, at every
    difficulty.

  ### Gems

  - One kind of gem per difficulty. Gems get names of their own, not the
    difficulty names.
  - Gems are earned **per act cleared**, so a lost run still pays. Every player
    in a co-op run earns their own.
  - Each difficulty drops a mix, mostly its own kind:

  | Difficulty | Easy gem | Normal gem | Hard gem | Very hard gem |
  | ---------- | -------- | ---------- | -------- | ------------- |
  | Easy       | 80%      | 20%        |          |               |
  | Normal     | 20%      | 70%        | 10%      |               |
  | Hard       | 5%       | 25%        | 65%      | 5%            |
  | Very hard  | 0%       | 10%        | 25%      | 65%           |

  - Gems are earned when an act is finished, so they are never lost. They are
    saved to the account and can be spent in any later run.
  - Gems are spent **in town**. An unlock takes effect in the current run at
    once, except a ban it grants, which can only be used from the next run.
  - Target: about 15 successful runs at each difficulty, plus 15 more at the
    hardest, unlock everything.

  ## Augments

  - Run augments close to TFT's, which elements can upgrade.
  - Every town offers **3 augments**. Each slot can be rerolled up to 3 times,
    and a player can buy up to **3 per town**.
  - An augment is paid with gold, characters or elements.
  - Up to 15 from towns and up to 15 more from elsewhere (rare): 30 at most in a
    run, usually 20 to 25.
  - Many augments give gold, XP or board slots, which is how a run grows past
    the XP curve.

  ## Towns

  A town opens every act. It sells upgrades that last for this run or for good,
  paid with a mix of resources (gems for the lasting ones), and offers **quests**
  in four difficulties: easy, normal, hard, very hard. Examples:

  - reroll, and lock the shop once;
  - sell a component; sell a character;
  - own certain elements; own certain sets;
  - have a 2★ character carrying 1 item die;
  - more to come.

  ## Between runs

  ### Characters: permanent, daily rotation, bans

  - On a player's first game, **35 characters** are permanently unlocked.
  - Every day, **35 more** are drawn at random from the rest and are available
    that day. The draw is the same for every player. Characters whose conditions cannot be met are not drawn.
  - Unlocking a character permanently costs gems, and gives the player
    **1 ban**.
  - Every **2** permanent unlocks reduce the daily rotation by **1**.
  - Example: after 4 unlocks a player has 39 permanent characters, 33 in the
    rotation and 4 bans.
  - A ban keeps a character out of the shop. Bans are chosen at the start of a
    game, can be changed every time, and are remembered.

  ### Item components

  - A player starts with **8 components** plus **8 that rotate**.
  - Unlocking 1 component gives 1 component ban.

  ### Permanent augments

  - About **20** permanent augments, each with levels. Examples:
    - start with +1, +2 or +3 gold;
    - start with 1 or 2 components;
    - start with a character of rarity 1, 2 or 3;
    - unlock a character or an item permanently.
  - A player has **2** equipped at a time.

  ## Difficulty

  Four levels: easy, normal, hard, very hard.

  - Clearing act 1 opens the full run. Winning a run on a difficulty opens the
    next one.

  - Difficulty is measured against a **reference curve**: the army a player
    should have at each stage of the run.
  - The curve comes from benchmarks: an automatic player plays the game and the
    acts, buys and merges, and checks that each difficulty can be beaten. The
    values are then tuned by hand during playtesting.
  - Example, for a reference army worth 50 gold and 5 components:

  | Difficulty | Enemy army               |
  | ---------- | ------------------------ |
  | Easy       | 40 gold and 3 components |
  | Normal     | 45 gold and 4 components |
  | Hard       | 50 gold and 5 components |
  | Very hard  | 55 gold and 6 components |

  - Each step up also gives the enemy AI better character combinations, better
    placement and a better read of the game.

  ## Balance benchmarks

  Automatic fights between armies of set value, to read win rates and spot items
  or characters that are too strong, too weak or bugged:

  - 10 gold and 0 components;
  - 60 gold and 10 components;
  - 600 gold and 50 components.

  ## Version 1 content

  - **120 characters**, each with 1 to 3 traits, 2 spells and a role.
  - **16 item components**, all at once, and the **136 items** they make.
  - **7 elements** and **21 hybrids**.
  - About **100 run augments** and **20 permanent augments**.

  ## Quality of life

  1. Shop lock, kept between rounds.
  2. Highlight of shop characters that complete a merge or a trait.
  3. A recipe book for items and hybrid elements, with a "what can I build now"
    view.
  4. Fight replay and a damage meter: who dealt, took and healed what.
  5. In co-op, every player's board visible, with pings ("I need a tank").
  6. Undo of the last purchase or sale within the shop phase.
  7. A trait tracker showing what each next threshold needs.
  8. A run summary and history: final board, best character, timeline.

  ## Presentation

  - **Target**: 3D in the browser, with very short loading, attack and spell
    animations, and smooth movement, close to TFT.
  - **During early development**: 2D, with portrait frames and minimal
    animations. They must make it easy to read who is targeting whom, each
    character's health and the items each one carries.
