# To do

The goal, as set out so far: a photorealistic cyberpunk city on the real Saint-Nazaire estuary,
very dense and very vertical, with GTA-level interactivity. First a beautiful world to walk and
drive around, gameplay later. Up to 2 million unique NPCs living deterministic routines, with
the vehicles, transport and clothing that go with them. Order agreed: terrain → driving →
weather, buildings, textures → the rest.

## 1. 3D assets: research to sort out

Saved from a conversation with another assistant (Gemini). **Nothing here is checked yet.** The
pasted text had no links: find each model on Sketchfab by its name and author. Check the licence
on the model's own page before using it: CC-BY needs credit, and CC-BY-NC rules out any
commercial use.

### Candidate models

**Cars (cyberpunk and retrofuturistic)**
- (FREE) Cyberpunk Hovercar, Lionsharp Studios (Sketchfab): about 86.9k triangles, glb/gltf,
  Substance PBR. For a hero, police or flying traffic vehicle.
- Cyberpunk car, 4d_Bob (Sketchfab): retrofuturistic, inspired by Cyberpunk 2077, said to be free
  to use.
- Custom Cyberpunk Car, Jumping Jax (Sketchfab): CC-BY, glb/gltf, a modified cyberpunk street car.
- Cyberpunk Car (Rigged), badaf (Sketchfab): CC-BY, about 4.6k triangles, wheels and suspension
  rigged in Blender. Light enough for dozens of background cars.
- (FREE) Lamborghini Terzo Millennio, SDC PERFORMANCE (Sketchfab): **CC-BY-NC (non-commercial)**,
  a futuristic hypercar.
- Sketchfab's "Hover Cars" collections: flying cars, hovertrams and speeders, for aerial lanes.

**Motorcycles**
- Cyberpunk Bike, Roman Red (Sketchfab): detailed concept bike (Akira, Cyberpunk), free.
- Cyberpunk Motorbike 3D Asset, jonas_hilschmann (Sketchfab): gritty dystopian bike, free.
- Futuristic Cyberpunk Neon Motorcycle, Nullified / fdehell (Sketchfab): neon-lit, about 346k
  vertices. A hero vehicle, or decimated for the web.
- Futuristic Cyberpunk Motorcycle, inked3D (Sketchfab): made for real-time rendering, free.

**Buses, metro, trains**
- CL1M17 – Futuristic Electric City Bus, Creator Lord (Sketchfab): CC-BY, panoramic windows,
  vertical LED lighting.
- Futuristic bus, JK 3D (Sketchfab): free, cyberpunk style.
- Sci-fi Mega Futuristic Bus [FREE] (Sketchfab): a heavy, industrial transit bus.
- Modular futuristic train, Just8 (Sketchfab): modular suspended or monorail train, for elevated
  transit.
- Metro futuristic, abhayexe (Sketchfab): free metro train.
- A metro/subway station interior, in btwlad's Cyberpunk collection (Sketchfab).

**Human bodies (rigged, for simulation)**

A single skeleton shared by every NPC matters more than any one mesh, so that every NPC uses the
same animation clips (walk, sit in a bus or the metro, drive, idle).
- Human Models Set – Male/Female (Rigged), lzyassoul (Sketchfab): CC-BY, glb/gltf, low poly
  (crowds) and high poly.
- Joe | Realistic Human 3D Model, Arjun P Krishna (Sketchfab): CC-BY, about 53.4k triangles, PBR,
  topology clean enough for rigging or Mixamo.
- Realistic Rigged Male Character, PikkmeStudios (Sketchfab): CC-BY, realistic, rigged.
- MakeHuman (open source, CC0 core assets): varied bodies (age, weight, height, sex, clothes) on
  one humanoid rig, exported through Blender to glb.
- Mixamo (Adobe, free, royalty-free): motion-capture animations (walk, run, sit, drive, idle,
  talk) and automatic rigging of any T-pose mesh.
- Avaturn: realistic avatars on Mixamo-compatible rigs, with facial blendshapes.
- Renderpeople Free 3D People: photoscanned humans (free sample pack).
- OSCAR CREATIVO Cyberpunk Characters Collection (Sketchfab): 84 cyberpunk characters, many of
  them rigged or animated.

**City and neon props**
- Cyberpunk City, abhayexe (Sketchfab): CC-BY 4.0, glb/gltf, about 173k triangles, 2K PBR.
- CatBYTE Studio's Cyberpunk collection: modular Hong Kong "monster" blocks, brutalist
  buildings, drones, street props.
- Fab.com cyberpunk environments: higher-end Unreal/Blender city kits (mostly paid, e.g.
  Dystopian City Environment).

**Notes from that conversation**
- Licences: most are said to be CC-BY 4.0 (commercial use with credit). The Lamborghini, and a
  Ready Player Me sample it mentioned, are CC-BY-NC.
- Performance: 100–350k-triangle vehicles will choke WebGL in traffic. Keep one hero LOD, plus
  decimated, Draco- or meshopt-compressed glb versions (or instanced meshes) for traffic and
  crowds.

### Generating our own models (the pipeline it proposed)

The idea: don't ship 2 million models (≈4 TB, inconsistent scale, topology and rigs). Assemble
them from ~80–150 clean modular parts, the way big open-world games do.

**NPCs**
1. One master humanoid and its rig: MakeHuman or MPFB2 (a Blender plugin, CC0), with the same
   skeleton on every body (e.g. Mixamo's humanoid), so all NPCs share one animation library.
2. Morph targets for variety: height, weight, muscle, age; jaw, nose, face.
3. Modular clothing and cyberware slots: hair, jacket, shirt, trousers, shoes, visor or glasses,
   cyber-arm, backpack. Clothes fit any body by transferring the master body's skin weights and
   a Shrinkwrap / Surface Deform in Blender, so they follow the rig and the morphs without
   clipping.
4. Combinations and shader variation: 4 body presets × 15 hairstyles × 20 tops × 15 bottoms ×
   10 shoes × 15 accessories × 50 colour and wear variants ≈ 13.5 million combinations from about
   80 assets.
5. Running 2 M NPCs on the web: all agents as light simulation data (ECS, typed arrays, Web
   Workers for routines, transit, schedules). Only the ~500–3,000 visible ones are drawn: a
   skinned mesh up close; further away, LODs with vertex animation textures (VAT) and
   InstancedMesh / BatchedMesh.

**Vehicles**
1. 5–10 normalised base bodies (saloon, coupé, van, truck, sports bike, city bus, metro car),
   with standard wheel wells, door hinges and seat anchors.
2. Kitbashing: bumpers, spoilers, roof racks, exhausts, rims, light bars, cyber-pipes and
   sensors swapped onto standard sockets (empty nodes in glTF).
3. One shared material system: per-vehicle paint, metalness and roughness, procedural grime and
   rust masks, emissive trim colour, a decal atlas. No unique textures per car.

**The AI "asset factory" (offline, at build time, never at runtime)**
- Image- or text-to-3D for modular parts and props: Hunyuan3D 2 and TRELLIS (open weights, can
  run locally), Tripo3D, Meshy, Rodin. Feed them reference images to keep one style.
- AI tileable PBR materials (carbon fibre, weathered concrete, neon signs, techwear fabrics), so
  everything lights the same and shares one texel density.
- A Blender (bpy) script that takes any raw mesh (Sketchfab, real car, AI) and:
  1. normalises the scale (1 unit = 1 m) and the forward axis;
  2. remeshes and decimates it into LOD0, LOD1, LOD2;
  3. transfers the master rig's weights (clothes, characters);
  4. exports glb with Draco or meshopt geometry and KTX2 textures.
- Animations: locomotion and routine clips from Mixamo, or AI motion generators (HY-Motion,
  Rokoko), retargeted once onto the master rig.

Its open question, answered: the engine is three.js (WebGL). Next step there: prototype the
Blender normaliser and modular assembler on one or two downloaded models plus MakeHuman, or the
runtime combiner in three.js first.

## 2. What the project still needs

The game moves to **Unreal Engine 5**, in `~/workspace/city` (decided 2026-11-30). Its README has
the plan. The items below hold for either engine; for UE, read "the viewer" as the game. This
pipeline stays the source of truth for the ground, and `pnpm export:ue` feeds the UE project.

### The city itself
- [ ] Buildings. Very vertical, dense, cyberpunk, grown from the real city: BD TOPO's 102,000
      footprints (`batiment`, already downloaded) as the ground floor, then towers,
      megastructures and walkways over them. Generated from seeds like everything else, with
      LOD and instancing, colliders for the walker and the car, and some interiors later.
- [ ] Road network as a graph. Started: roads are built by hand in the viewer (Tools → Build
      roads, `src/terrain/road-design.ts`) as French profiles with lanes, directions, speed
      limits, bike lanes, pavements, crossings and traffic lights, joined end to side, and
      `src/terrain/road-network.ts` answers which lane is where, the light ahead and the
      junctions, with junctions paved and controlled (give way, STOP, lights taking turns),
      roundabouts, signs, bridges (the Saint-Nazaire bridge too) and tunnels. Still to do: turn
      lanes and paths lane to lane across junctions (for traffic), interchanges, street
      furniture and street lights. IGN's roads (`troncon_de_route`) are no longer drawn; they
      could seed a first network to edit.
- [ ] Bridges and tunnels: the Saint-Nazaire bridge deck and its approaches. The build leaves
      out IGN's bridge sections, so the car cannot cross the estuary.
- [ ] Port and industry: moving ships, cranes, the Chantiers de l'Atlantique shipyard, the
      submarine base, the Donges refinery. They are pollution sources for the plume engine.
- [ ] Vegetation: trees and hedges (BD TOPO vegetation zones, or the LiDAR's own classes),
      instanced, moving in the wind like the scale-model tree.
- [ ] Public transport: buses, tram or metro on elevated tracks; real routes if open data allows
      (STRAN's GTFS).

### People: 2 million unique NPCs
- [ ] Routine generator: deterministic from a seed plus role templates, about 32 bytes stored per
      NPC. Month-long schedules; groups (couples, crews) with meeting points ("the boat leaves
      when all are aboard, or at the deadline").
- [ ] Event layer: interruptions that delay and reshuffle the day (fixed, flexible and optional
      activities), injuries and time off, deaths with replacement and mourning, relatives who
      may seek revenge if they recognise the player.
- [ ] Simulation levels: far away, schedules only (where each NPC is, computed when needed);
      near, agents walking the road and pavement graph; in view, animated people. Runs in Web
      Workers on typed arrays, with savable state. Budget: under 1 GB of memory, aim for
      ~250 MB.
- [ ] Character generator (section 1): one rig, morph targets, modular clothes, colour variants;
      skinned meshes near, VAT and instancing far.
- [ ] Animation library: walk, run, sit, drive, ride, idle, talk; a crowd that avoids people and
      cars.

### Vehicles
- [ ] Vehicle generator (section 1): base bodies plus kits plus a shared paint material; cars,
      vans, trucks, motorbikes, buses, metro.
- [ ] Traffic: AI drivers on the road graph, parking, buses on routes; the same simulation levels
      as the NPCs. The lights already cycle (`signalState`), crossing roads in turn.
- [ ] The car that exists (`src/vehicle/`): collide with buildings and other vehicles, damage, get
      into any parked vehicle, motorbikes (two-wheeler physics), a manual gearbox option, a gear
      and engine sound per vehicle.

### Weather, pollution, sea
- [ ] Plume engine: a lighter, faster port of `~/workspace/ellonav3/plumeengine` (Rust, Gaussian
      and puff dispersion) to WebAssembly, for pollution, smoke and fire from the refinery, the
      shipyard and traffic, carried by the real wind.
- [ ] Sea: waves from the real swell, boats' wakes, buoyancy for boats and anything that falls
      in.
- [ ] Rain on surfaces (puddles, wet tarmac reflections), snow cover in January.

### Looking photorealistic
- [ ] Ground materials: textures and detail instead of flat class colours (tarmac, grass,
      mudflats, sand, rock), blended by slope and wetness.
- [ ] Lighting: cascaded sun shadows for terrain and buildings (today only the scale models, the
      walker and the car cast any); ambient occlusion; night lighting, neon, street lights; bloom,
      anti-aliasing (TAA), reflections in water and wet streets.
- [ ] Clouds: temporal reprojection so the ray-marching noise stops showing inside clouds; light
      shafts.
- [ ] Probably WebGPU, once buildings, crowds and traffic need compute and indirect drawing.

### Streaming and storage
- [ ] Stream the world in tiles: terrain detail, buildings, roads and NPC data by area around the
      player, not all at once (the terrain pack is 8 MB today; a city will be far more).
- [ ] Deploy the viewer: the terrain pack, walls and roads are not in git. They need a build
      step on the server or files stored somewhere.

### Code (left over from the 2026-11-29 review)
- [ ] Split the rest of `scripts/terrain/build.ts` into stages (edits, structures, still water,
      walls, patches, classes, writing), sharing one build context.
- [ ] The viewer's edits save writes every edited tile (~44 MB). Save the strokes only (~1 MB) and
      replay them in the viewer; share the brush code (`edits.ts`, `editor.ts`, `strokes.ts`).
- [ ] One spatial hash and point-to-segment distance for walls, roads and the car
      (`src/walls.ts`, `src/roads.ts`, `scripts/terrain/walls.ts`).
- [ ] World ↔ area coordinate helpers (`e - half`, `half - n` is written out in a dozen places).
- [ ] The terrain vertex shader evaluates the height 5 times per vertex: measure 3.
