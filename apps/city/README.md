# city

The 3D city's ground and sky: a disc 20.3 km across of the real Saint-Nazaire estuary (Pornichet
to Donges, the Brière to the south bank), rebuilt on demand from a few MB, under four real months
of its weather, viewed in three.js. The ground can be reshaped by hand in the viewer.

## Run it

From a fresh clone, one command installs the packages, downloads the sources and builds the
terrain (it needs Node 22, and gets pnpm through corepack if it is missing):

```bash
node apps/city/scripts/setup.mjs   # or pnpm city:setup; --rebuild, --no-build, --dev
```

Or step by step:

```bash
cd apps/city
pnpm terrain:fetch   # once: ~1.5 GB of IGN LiDAR tiles (the 384 km tiles that reach the disc) + EMODnet + aerial photo + IGN BD TOPO (water, buildings, tanks, quays, roads) into data/raw
pnpm terrain:build   # ~80 s, 12 GB of RAM: writes public/terrain/saint-nazaire.terrain (10 MB) and its walls, with the hand edits
pnpm dev             # http://localhost:5180
```

The game itself is moving to Unreal Engine 5, in `~/workspace/city` (decided 2026-11-30); this
pipeline stays the source of truth for the ground. `pnpm export:ue` writes what that project
imports into `../city/Import` (a 16-bit heightmap every 2 m, the ground types' weights, the
disc's holes, the quays, a manifest; about 70 s, `--out=` and `--spacing=` to change).

The terrain outputs are git-ignored; anyone who wants the viewer runs the two commands. The
weather (`public/weather/saint-nazaire.json`, 320 kB) is committed; `pnpm weather:fetch`
fetches it again. Open `http://localhost:5180/?parity` to check the GPU and CPU height functions
agree (the console reports the worst difference; 0.16 mm on a Radeon R9).

Controls: left drag pans, right drag turns (past horizontal it tilts up into the sky), the wheel
zooms to the cursor, WASD/arrows move, Shift goes faster, T opens the tools.

The screen keeps to a menu bar at the top left (Go, View, Time, Tools, Show), a clock at the top
right and a line of keys at the bottom. View holds the layers (Terrain layers and Debug are
submenus), Time the calendar, the speed and the water level; Show puts up or takes down the
weather details, what is under the cursor, the statistics, the clock, the keys line and the
minimap, and this browser remembers it. While walking or driving the **minimap** sits at the top
right (`src/minimap.ts`): the land from above, turned so the way you face is up, with the roads
and the quays, zooming out as you go faster (about 140 m around you on foot, half a kilometre at
motorway speed).
`?at=2026-01-08T16:00Z&speed=0` opens at a given moment, paused.

## What the viewer shows

- **Scale models** on a quay esplanade by the harbour: a person (1.75 m), a street tree (14 m)
  and a 40-floor tower (150 m), with their shadows. "Go to the scale models" frames them.
- **Time and weather** (`src/sky/calendar.ts`), two ways to try:
  - *Real year*: January, April, July and October 2026 in turn, as they were, joined by 2-day
    bridges where the weather blends from one month's last day into the next one's first, the
    date slides on (so the Sun's path and the Moon's phase catch up; the Moon hurries through
    its phases in those two days) and the tide follows a model of the gauge, set on its real
    readings at both ends.
  - *Fast seasons* ×3, ×7 or ×30: the Earth still turns once a game day, but the Sun and the
    Moon go along their orbits that many times faster, so seasons and moon phases go by quickly
    while sunrise, noon and sunset keep the clock. Each game day takes the weather of its date
    from the real month (blended between months the data does not cover) and its tide from the
    model, which the faster Moon drives.

  The tide model is fitted to the gauge's four months (the Moon's passes, their strength with the
  phase): 0.33 m RMS. Scrub with the slider, play at up to an hour a second. Everything follows:
  - the Sun and the Moon where they were (almanac formulas), the Moon's real phase, stars at
    night, moonlight when the Moon is up, sunsets reddened by the air they cross;
  - clouds of the kind the hour's weather makes (`src/sky/cloud-types.ts`), as volumes with flat
    bases and billowing tops, covering as much sky as ERA5 says, drifting on the real wind, with
    their shadows crossing the ground. The base of low cloud is where rising air condenses (125 m
    per degree between the air and its dew point); cumulus grows where the boundary layer mixes up
    to it and stops at its top; a full low deck is stratocumulus, steady rain under it
    nimbostratus, a very low damp base stratus; rain in gusts well above the mean wind (the
    reanalysis never codes showers or thunder) makes towering cumulus or cumulonimbus with an
    anvil; the middle layer is altocumulus or altostratus, the high one cirrus or cirrostratus.
    The panel lists them with their heights. Each hour's clouds blend into the next; and the
    cover over a point is the cover of the air there, so a change in the weather crosses the area
    with the wind, from upwind, instead of appearing overhead;
  - the wind: it drives the clouds, the water's chop and the tree's sway; the swell comes in
    with the real wave height and period;
  - rain or snow when it fell, wet ground after it, haze when it is damp or foggy;
  - the tide: the Saint-Nazaire tide gauge's own readings, every 10 minutes.
- **The sea only reaches what it can reach.** Water and wet sand appear only where the sea gets
  in: hollows behind dikes, quays and sluices stay dry however high the tide (the Brière marshes,
  the Montoir lowlands, the south bank's polders: 82 km² below the highest tide). They are
  coloured as meadow, not as the shore's sand.
- **Still water** keeps its own level whatever the tide: the port basins (+2.69 m, the level the
  LiDAR saw, over a bed dredged 15 m below it), ponds, reservoirs and canals (shallow). Pointing
  at water shows its depth.
- **Quays** along the port's basins and the canal, and at the deep-water berths: stone walls 4 m
  thick from below the bed to the ground on top, weedy below the highest tide, their coping
  running on 2 m over the quay. The ground is level with the coping right up to it, and narrow
  piers and slots between two walls are decked in concrete you can walk and drive on.
- **Roads built by hand** (Tools → Build roads), as French roads are: autoroutes 2×3 and 2×2,
  voie express, bretelle (one way), route nationale, départementale, rue with its pavements and
  kerbs, chemin. Each on a deck 30 cm above the ground graded under it and eased back into the
  land (embankments and cuttings at 2 in 3), its lanes 3–3.5 m, hard shoulders, verges,
  markings (39/13 m dashes on fast roads, 3/10 m on others, continuous edges), barriers
  (glissières), a central separation (painted, a double rail or a concrete GBA) and bike lanes
  if asked. Laid out as straights and circular curves of the profile's radius, banked a little
  into them. Its slope holds a grade from 0, 1, 2, 3, 5, 8 and 13° over 60 m or more, no steeper
  than the profile allows (an autoroute 3°), with rounded crests and dips; **Stunt** drops the
  rule: up to 35°, curves banked up to 40°. Click a road to put a pedestrian crossing or traffic
  lights on it (with stop lines; the lights cycle green 30 s, amber 3 s, and roads crossing at
  right angles take turns). A road started or ended on another is joined to it, at its height.
  - *Junctions* (`src/terrain/junctions.ts`): wherever a road ends on another or two cross at the
    same level, the junction is paved over them with rounded corners, their lines and barriers
    opened through it. The better road keeps priority; the other gives way (dashed line, painted
    triangle, Cédez le passage sign), or stops (STOP line, sign and lettering) as set in Priority
    mode; Lights mode puts traffic lights on every arm, roads across each other taking turns, with
    pedestrian lights at a crossing beside them (green while the cars are red). Lane arrows show
    the turns each arm offers.
  - *Roundabouts* (Rond-point mode): a ring turning anticlockwise round a raised island with its
    paved apron, one lane or two from 24 m; roads drawn onto it give way at a flared entry, with
    the roundabout sign ahead.
  - *Signs and markings*: speed limits after each start (130, 110, 90, 80, 50, 30 by type), the
    crossing sign, bike symbols on bike lanes.
  - *Bridges and tunnels*: where the grades leave a road 6 m over the land or crossing water (7 m
    clear of the highest tide), it becomes a bridge on a girder and piers, with parapets; where
    they leave it 9 m under a hill, a tunnel: a lit tube, a head wall over each portal, the
    hillside opened there; the ground is left alone under and over them, and the walker and the
    car stay inside (a point under a tunnel's ceiling stands on its floor). The **Saint-Nazaire
    bridge** button builds the bridge on its own line (IGN's D213), bigger than the real one: a
    dual carriageway with bike lanes, the deck 80 m over the channel (61 m in life), a 600 m
    cable-stayed main span (404 m) between inverted-Y pylons with fans of stays, approach
    viaducts on piers.
  For whoever moves on them, `src/terrain/road-network.ts` says which lane a point is in, which
  way it runs and its speed limit, the light ahead and what it shows, the junctions with their
  arms and who gives way, stops or waits at each. IGN's roads are no longer drawn (the build
  still levels the ground under them).
- **Driving** (E, or Go → Drive): a car in the nearest lane of a road within 1.5 km of the
  view's pivot, facing the way it runs (else on dry ground), or beside you when walking (E again
  to get in or out). W/Z throttle, S brake and, held when stopped, reverse; A/D (Q/D) steer,
  Space handbrake, V the driver's seat or the chase camera, F the map. A gamepad works too
  (stick, triggers, A for the handbrake). It grips by what it drives on: a road's tarmac,
  shoulder or verge, painted ground, the ground's class; and stops against barriers. The
  automatic box shifts on the road speed (a spinning or airborne wheel no longer shifts it up and
  straight back down), shifts down only into a gear that lands well under the next shift up,
  holds a gear 0.8 s, and kicks down when floored below 4,500 rpm.
- **The engine heard** (`src/vehicle/engine-worklet.ts`): a small petrol three-cylinder, like a
  1.0 litre Yaris's, made pulse by pulse in an AudioWorklet: a firing every 240° of crank, each a
  pressure pulse with its cylinder's own strength and timing and a little chance in it, ringing
  in the exhaust pipe and out through the silencer, which opens with the load; the intake
  breathes under load. Only the firing rate follows the revs, the resonances stay put, so it
  thuds rather than buzzes. And it is rough as a small engine is: combustion varies from firing
  to firing (most at idle, where one now and then burns weak), the idle wanders, each pulse
  barks, the three-cylinder throbs once a turn and its valves tick. The tyres squeal when they
  slide.
- **Shadows** of what moves: the character and the car cast the sun's shadow on the ground, the
  quays and the decks, redrawn every frame around them.
- **Walking** (F): first person on the ground, or from behind the character (V). Click to take
  the mouse, WASD (ZQSD on AZERTY) to walk, Shift to run, Ctrl to sprint across the map, Space
  to jump. Steps over half a metre (quays, cliffs) need a jump; deeper than the chest you swim.
  The walk starts at the map view's pivot, or the nearest dry ground to it.
- **Keys** (the Keys button in the help bar): every action can be rebound; keys are bound by
  their place on the keyboard and shown by what their keycap says (learned as they are pressed,
  or from Chrome's keyboard map), so AZERTY reads ZQSD. Kept in this browser.
- **The Sun on the water**: a disc its own size on calm water, glitter on the chop up close, and
  from afar a soft glare spread by the wind's wave slopes (Cox and Munk).
- **The tools** (T, or the Tools menu), one panel with one undo/redo and one Save for all:
  - *Sculpt*: Raise, Lower, Flatten (to where the stroke starts or a typed level, taking the
    noise away), Smooth and Restore brushes, radius and strength.
  - *Terrain type*: paints what the ground is made of, a metre at a time: grass, field, sand,
    mud, rock, gravel, concrete, tarmac, or Auto (back to the build's own class). The car grips
    accordingly.
  - *Fix quays*: pick a wall to delete it or turn it round (its top on the other side), draw a
    missing one corner by corner (its high side read from the ground, or flipped), or erase part
    of one with a brush. The viewer shows the walls as they will stand; the build squares the
    ground against them and decks them.
  - *Build roads*: above.

  In `pnpm dev`, Save writes `public/terrain-edits/saint-nazaire.json` (elsewhere it downloads
  it). The save holds every brush dab, paint stroke, quay fix and road; `pnpm terrain:build` adds
  them to `terrain-edits/saint-nazaire.strokes.gz` (kept in git) and replays all of them on the
  ground it builds, every time, like Flight Simulator's terraforming: never baked, so they hold
  whatever the pipeline becomes (a road's stroke grades its ground; a deleted wall goes wherever
  the build finds it again). It writes the paint and the roads for the viewer
  (`public/terrain/saint-nazaire-surface.bin`, `-roads.json`). The first 2,707 tiles of edits,
  made before strokes, stay baked in `terrain-edits/saint-nazaire.edits`. The viewer's file is
  put aside in `data/edits-backup/`.

## How the ground is stored

The map is a disc (radius 10,136 m, centred on Lambert-93 309,000 / 6,699,000) kept as the square
around it, so every grid stays square. The build reads the ground 300 m past the rim, takes
anything further as high ground so the sea cannot come round the edge, and eases everything past
the rim to one flat level that costs nothing to store; the viewer draws only the disc, its rim as
a cut wall. It grew from the first 14 km square by 3,136 m each way (49 edit tiles, 56 patch
blocks), and the edits' files say which corner they count from, so the build moves older ones
onto the new grid on its own.

```
height(e, n) = base(e, n) + roughness(e, n) × noise(seed, e, n) + patch(e, n)
```

built from the real ground with the baked hand edits in it; edits painted since the last build
come on top in the viewer (`× keep + delta`, every metre, until the next build bakes them).

| Layer | What it holds | Size (gzip) |
|---|---|---|
| Base | the real relief averaged every 8 m, read back as a smooth cubic B-spline, to 2 cm | 3.4 MB |
| Roughness | how bumpy the real ground is below 8 m, per base cell, 16 levels; it scales the seeded noise | 1.2 MB |
| Noise | the seeded detail, octaves of 8, 4, 2 and 1 m | 0 |
| Patches | the second pass: blocks of 56 m where the ground is more than 1.25 m away from the base keep their difference every 2 m (every block a quay passes through too, so its step stays sharp) | 2.9 MB |
| Classes | sea, shore, land, steep per base cell, for materials | 0.03 MB |
| Spill | per base cell, the sea level that must be topped to reach it, where something stands in between | 0.5 MB |
| Still water | per base cell, the level of the basin, pond or canal there | 0.05 MB |

8.1 MB in all for the disc (322 km²), against 822 MB for the same LiDAR at 1 m as 16-bit. Each
grid is predicted from its neighbours (LOCO-I's median edge predictor), the residuals zigzagged,
16-bit ones split into byte planes, then gzipped (pack format 4; it was 10.0 MB in format 3). The
quays and decks take 18 kB and the roads 336 kB (`src/terrain/codec.ts`: zigzag varint
differences); the hand edits 1.25 MB. The build is reproducible: the same inputs give the same
files.

The hand edits live in `terrain-edits/saint-nazaire.edits` (1.25 MB for 2,707 tiles of 64 m, 7 km²;
the viewer's save of the same edits was 44.6 MB). Per tile, every 2 m after a light 1-2-1 blur:
`ground = keep × real + (1 − keep) × ref + d`, `d` to the centimetre, `keep` in 16 levels, and
`ref` (an 8 m reference surface, kept in the file so the edits never move when the build changes)
every 8 m. Against what was painted, the baked terrain is within 1 cm at the median, 7–8 cm at
p90 and 40–58 cm at p99 (sharp edges) on edited land. `src/terrain/height.ts` is the
CPU function (physics, camera, build) and `src/terrain/glsl.ts` its GPU twin; they must change
together.

The patch rule is a trade-off, measured on the first 14 km square before the hand edits and the deeper water
(`--threshold=1.25 --step=2` are now the defaults; with the edits and the water, 1 m gives 7.4 MB,
1.25 m 5.8 MB and 1.5 m 5.3 MB):

| Threshold | Patch spacing | Pack | Blocks patched | Error p95 / p99 in patches | Error p95 / p99 elsewhere |
|---|---|---|---|---|---|
| 0.5 m | 1 m | 43.4 MB | 35% | 2 / 7 cm | 12 / 26 cm |
| 0.5 m | 2 m | 16.3 MB | 35% | 12 / 26 cm | 12 / 26 cm |
| 1 m | 1 m | 12.7 MB | 8.7% | 5 / 18 cm | 23 / 51 cm |
| **1 m** | **2 m** | **6.7 MB** | 8.7% | 21 / 56 cm | 23 / 51 cm |
| 1.5 m | 2 m | 4.8 MB | 2.9% | 37 / 84 cm | 26 / 62 cm |

(Sizes before the spill was added: add 0.34 MB.) Detail over 0.5 m is everywhere on real land
(road embankments, kerbs, the bocage's banks and ditches), so a tighter rule costs a lot.
`--debug` writes maps of the patched blocks and of the sea at the highest tide next to the report
in `data/`.

### Water

Over the estuary the LiDAR saw the water surface at flight time (about −2 m, near low tide), not the
bed. Every sample at or below −1.5 m connected to the open sea is replaced by EMODnet's bathymetry
(about 115 m), on its lowest astronomical tide: −3.10 m IGN69 at Saint-Nazaire (Shom). (EMODnet's
coarse cells are no use on the mudflats: they read 0.6 to 3.3 m below the LiDAR there.) Upstream
of the mouth EMODnet has no survey of the channel and reads 0–3 m: where it claims under 5 m in
water that stays wet at low tide, 30–80 m or more off the shore, the bed eases down to the
fairway's −16 m (about 13 m below chart datum). The fairway itself is dredged along the cheapest
way through the low-tide channel, kept to its middle, from the deepest water on the sea's edge
to the estuary's exit east: 15.6 km, 250 m wide, sides rising 1 in 5. The bed is never deeper
than 3% from a beach allows within 150 m of it, nor than 3 m per metre from a quay or a cliff
(a steep stretch of 10 m or more) allows, whichever is shallower; along IGN's quays it is
dredged to −16 m out to 100–160 m. IGN's man-made water the sea reaches that the LiDAR flew over
at a higher tide (a port basin seen at +0.2 m) is taken for sea too.

Still water comes from IGN BD TOPO's water surfaces that the sea does not reach: port basins
(dry docks excepted), ponds, reservoirs, canals and rivers, marshes not. Each keeps the level the
LiDAR saw on it (the most common height inside), over a bed: 15 m deep in the port, 4 m in
reservoirs, 3.5 m in canals, 2.5 m elsewhere, sloping in from the banks. Ponds and reservoirs
under 0.5 ha and canals under 0.25 ha are left as ground: IGN maps every ditch and farm pond, and
from any height they read as spots of water over the land (196 bodies kept of 2,637 over the disc). Ground under the water is dredged after
the hand edits, unless it is already deeper; ground standing out of the water is kept. Still
water is closed to the sea's flood (its locks are not in the bare-earth model).

The spill comes from a priority flood over 2 m cells from that water: each cell gets the lowest
sea level that reaches it. A gate or sluice the bare-earth model leaves out can be drawn in as a
barrier in `scripts/terrain/config.ts` (none was needed here).

### Curation

After the projects that rebuilt whole countries (Denmark's and Britain's mapping agencies, Build
The Earth, Arnis, Flight Simulator), the build curates the ground on its own
(`scripts/terrain/curate.ts`), leaving alone what a person shaped:

- **Structures the bare-ground model kept**: a BD TOPO building or tank whose ground stands
  1.5 m or more above a ring 2–5 m around it is filled from that ring (a plane fitted to it).
  144 here, the refinery's and Montoir's tanks, shipyard halls; footprints a person edited are
  skipped.
- **Walls** (`scripts/terrain/walls.ts`): BD TOPO quays, every 2 m moved onto the steepest drop
  within 5 m (the vector and the LiDAR disagree by that much). Kept only along the port's basins
  and the canal (within 20 m of IGN's outline) and where the water at their foot is deeper than
  -5 m (berths): a beach's sea wall, a slipway or a garden's retaining wall becomes ground again.
  Runs that carry on from one another across a gap under 5 m are joined, and an end short of
  another wall is carried on to it. A wall's top is the ground 4–8 m behind it (past the blur of
  a hand edit's edge), the ground squared to it out to 2 m past the coping and eased down to it
  where up to 2 m above, over 8 m more; two walls closer than 5 m get a concrete deck between
  them. Blocks a quay passes through keep every 2 m of the ground, so the step stays inside the
  wall; the coping and decks are then lifted just clear of the ground as the pack rebuilds it.
  11.8 km of quay, 103 deck pieces.
- **Still water's edges**: the flat surface the LiDAR saw just outside IGN's outline, at the
  water's level, is taken into the water (85 ha).
- **Roads**: BD TOPO's road sections on the ground (18,602; bridges and tunnels left alone) are
  levelled across their width, smoothed along (a 6 m Gaussian), met at one height at every
  junction, and eased back into the ground over 4 m of verge; the seeded noise fades out where
  roads cover the cells. Along roads the bumpiness over 2 m went from 4.0 to 0.6 cm (median) and
  20 to 3.7 cm (p95), the tilt across from 1.7% to 0.9%.
- **Spikes**: a sample 2.5 m beyond all its neighbours is smoothed, unless a hand shaped it.

Everything it did is listed in `data/saint-nazaire-qa.json` for a person to look over (the
highest structures, the walls, the spikes, still water at odd levels).

### Weather

`pnpm weather:fetch` takes January, April, July and October 2026, hour by hour: ERA5 reanalysis
through Open-Meteo (temperature, humidity, rain, snow, cloud cover by layer, wind at 10 and 100 m,
gusts, pressure), Open-Meteo Marine off the estuary's mouth (waves, currents, sea temperature) and
the Shom tide gauge in the harbour every 10 minutes, put on IGN69 with the gauge's own datum
(chart datum −3.16 m). All four months have complete gauge records. January has a storm (gusts
27 m/s, waves 5.7 m) and some snow; July a 38 °C heatwave.

## Code layout

- `scripts/terrain/`: `fetch.ts` downloads; `build.ts` runs the stages in order, with the
  settings in `settings.ts` and the area in `config.ts`; stages and helpers: `stages/bed.ts` (sea
  bed and fairway), `stages/spill.ts` (the sea's flood), `stages/base.ts` (the B-spline fit),
  `curate.ts` (structures, roads, spikes), `walls.ts`, `roads.ts`, `hydro.ts` (still water),
  `bake.ts` and `strokes.ts` (hand edits), `grid.ts` (grid helpers shared by all).
- `src/terrain/`: the pack (`format.ts`), its CPU height function (`height.ts`) and GPU twin
  (`glsl.ts`, `gpu.ts`), the LOD, the shaders, and the small files' formats (`walls-format.ts`,
  `roads-format.ts`, both on `codec.ts`; `site.ts` holds the constants of the place).
- `src/`: `main.ts` sets the scene up and runs the frame; `load.ts` fetches; `hud.ts` the menu
  bar (`ui/menu.ts`), the clock, the cards and the keys line; `weather-panel.ts` the Time menu,
  the clock and the weather card; `modes.ts` switches between the map, walking (`walker.ts`) and
  driving (`vehicle/`: `car.ts` the simulation, `car-model.ts`, `driver.ts` the controls and
  cameras, `surfaces.ts`, `engine-sound.ts` and `engine-worklet.ts`); `editor.ts` the tools'
  panel and `tools/` the tools (`sculpt.ts`, `surface.ts`, `quays.ts`, `roads.ts`); `roads.ts`
  draws the roads; `walls.ts` the quays; `stand.ts` what stands on the ground and can be stood
  on; `minimap.ts`; `sky/` the weather and the sky.
- `src/terrain/` also: `road-design.ts` (profiles, layout, plan, grades, bridges and tunnels,
  roundabouts, the Saint-Nazaire bridge, grading), `junctions.ts` (where roads meet),
  `road-network.ts` (lanes, lights, junctions), `wall-edits.ts` (quay fixes), `surface.ts` and
  `surface-format.ts` (painted ground); `src/road-signs.ts` draws the signs and painted symbols.
- `scripts/setup.mjs`: everything from a fresh clone in one command.
- `scripts/dev/`: checks to run by hand: `car-test.ts` (the car on flat ground: 0–100 km/h,
  braking, cornering), `same-build.ts <dir>` (a build's files against a reference copy).

## Known limits

- Where IGN has no quay line, or the drop is under 1.2 m, a vertical edge still comes out as a
  slope; the 8 m ground classes show as steps of colour on the mudflats.
- A junction is plain paving inside (no lines through it), and the network has no lane-to-lane
  paths across junctions yet; interchanges are drawn by hand, slip road by slip road. A
  roundabout entry takes one road. Tunnels come only where a road runs 9 m under the ground: in
  this flat country, set its steepest grade low. The terrain is opened at the portals but not
  shaded inside tunnels' approaches. Sign backs are square.
- A quay drawn by hand stands on the ground as it is until the next build squares the ground
  against it and decks it.
- The car's collisions are its corners and bumpers against the ground, walls and the scale
  models; it does not hit buildings (there are none yet).
- Structures without a BD TOPO footprint (bridge pylons) stay as ground.
- Hand edits change the spill only once baked: a dike raised in the viewer keeps the sea out after
  `pnpm terrain:build`.
- IGN's water polygons and the LiDAR do not always agree by a few metres: a still-water edge can
  stop short of a quay, or a pond take a sliver of its bank.
- Light: Khronos PBR Neutral tone mapping and a sky light that leaves shade about a quarter of
  sunlit ground, as on a clear day (ACES crushed shade to near black).
- Clouds are ray-marched at full resolution without frame-to-frame blending: inside a dense
  cloud the step pattern shows. Anything standing inside a cloud layer (a tower above a low
  stratus base) is drawn as if in front of it. The low/middle layers and the high veil are
  sorted as two blocks by height from the camera, not cloud by cloud. Only the scale models, the
  character and the car cast sun shadows, and rain falls only around the camera.

## Sources

- Relief: IGN LiDAR HD, bare-ground model (MNT), Licence Ouverte 2.0
- Bathymetry: EMODnet Bathymetry Consortium, DTM, CC BY 4.0
- Aerial photo: IGN BD ORTHO, Licence Ouverte 2.0
- Water surfaces, buildings, tanks, quays and walls: IGN BD TOPO, Licence Ouverte 2.0
- Weather: ERA5 (Copernicus) via Open-Meteo, CC BY 4.0
- Sea state: Open-Meteo Marine, CC BY 4.0
- Tide: Shom / Grand Port Maritime Nantes Saint-Nazaire, REFMAR tide gauge 37
