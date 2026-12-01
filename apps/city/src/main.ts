import './style.css';

import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';

import { TerrainEditor } from './editor.ts';
import { AREA, EDITS_SAVE_URL, loadEdits, loadRoads, loadSurface, loadTerrain, loadWalls, loadWeather, ORTHO_URL } from './load.ts';
import { Hud, type HudState } from './hud.ts';
import { Keymap } from './keys.ts';
import { Minimap } from './minimap.ts';
import { Walker } from './walker.ts';
import { type Ground, ScaleModels } from './scale.ts';
import { Atmosphere } from './sky/atmosphere.ts';
import { detailTexture, weatherTexture } from './sky/clouds.ts';
import { createEnvUniforms } from './sky/env.ts';
import { Calendar, type CalendarState } from './sky/calendar.ts';
import { blendSky, classifyClouds } from './sky/cloud-types.ts';
import { COVER_HOURS } from './sky/clouds.ts';
import { SHADOW_LAYER, SunShadow } from './sun-shadow.ts';
import { Roads } from './roads.ts';
import { surfaceType } from './terrain/surface.ts';
import { HAT } from './terrain/site.ts';
import { QuaysTool } from './tools/quays.ts';
import { RoadsTool } from './tools/roads.ts';
import { SculptTool } from './tools/sculpt.ts';
import { SurfaceTool } from './tools/surface.ts';
import { Modes } from './modes.ts';
import { Driver } from './vehicle/driver.ts';
import { surfaceAt } from './vehicle/surfaces.ts';
import { Walls } from './walls.ts';
import { WeatherPanel } from './weather-panel.ts';
import { AreaEdges } from './terrain/edges.ts';
import { GroundClass, NO_BODY, type TerrainData } from './terrain/format.ts';
import { TerrainEdits } from './terrain/edits.ts';
import { createTerrainGPU, syncEdits } from './terrain/gpu.ts';
import { type HeightLayers, TerrainSampler } from './terrain/height.ts';
import { fromLambert93 } from './terrain/lambert93.ts';
import { TerrainLod } from './terrain/lod.ts';
import { checkParity } from './terrain/parity.ts';
import { createLook, createTerrainDebug, createTerrainMaterial, createWaterMaterial } from './terrain/materials.ts';

/** How much the sky lights what the sun does not reach: shade about a quarter to a third of sunlit ground, as on a clear day. */
const SKYLIGHT = 0.8;
const GROUND_NAMES: Record<number, string> = {
  [GroundClass.Sea]: 'sea bed',
  [GroundClass.Shore]: 'shore',
  [GroundClass.Land]: 'land',
  [GroundClass.Steep]: 'steep'
};
/** The first view, Lambert-93 metres: over the estuary, looking north-west at the town and the port. */
const START = { target: { x: 306_700, y: 6_698_500 }, camera: { x: 308_400, y: 6_695_600, up: 1150 } };

const loading = document.getElementById('loading')!;

/**
 * Where the clock starts: `?calendar=fast&pace=7` picks the mode; `?at=<ISO time>` a moment in one
 * of the real months; otherwise today's day and time of day in this season's month.
 */
function startState(calendar: Calendar): CalendarState {
  const params = new URLSearchParams(location.search);
  const state: CalendarState = { mode: params.get('calendar') === 'fast' ? 'fast' : 'year', hours: 0, pace: Number(params.get('pace') ?? 7) };
  const at = params.get('at');
  const t = at ? Date.parse(at) : Date.now();
  let k = calendar.months.findIndex((m) => t >= m.startMs && t < m.startMs + m.hours * 3_600_000);
  let into = 0;
  if (k >= 0) into = (t - calendar.months[k]!.startMs) / 3_600_000;
  else {
    const now = new Date(t);
    k = [0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 0][now.getUTCMonth()]!;
    into = Math.min((now.getUTCDate() - 1) * 24 + now.getUTCHours() + now.getUTCMinutes() / 60, calendar.months[k]!.hours - 1);
  }
  // Fast seasons: the same date, on the orbit's faster clock, at the same time of day.
  state.hours = calendar.seasonStart(state, k) + (state.mode === 'year' ? into : Math.floor(into / 24 / state.pace) * 24 + (into % 24));
  return state;
}

/** One quad per still-water level, over the cells at that level: the still water's surfaces. */
function stillWaterGeometry(data: TerrainData): THREE.BufferGeometry {
  const { count, cell } = data.header.base;
  const half = data.header.size / 2;
  const boxes = new Map<number, { level: number; i0: number; i1: number; j0: number; j1: number }>();
  for (let J = 0; J < count; J++) {
    for (let I = 0; I < count; I++) {
      const level = data.body[J * count + I]!;
      if (level <= NO_BODY) continue;
      const key = Math.round(level * 100);
      const box = boxes.get(key);
      if (!box) boxes.set(key, { level, i0: I, i1: I, j0: J, j1: J });
      else {
        box.i0 = Math.min(box.i0, I);
        box.i1 = Math.max(box.i1, I);
        box.j0 = Math.min(box.j0, J);
        box.j1 = Math.max(box.j1, J);
      }
    }
  }
  const position: number[] = [];
  const level: number[] = [];
  const index: number[] = [];
  for (const b of boxes.values()) {
    const e0 = b.i0 * cell - cell;
    const e1 = (b.i1 + 1) * cell + cell;
    const n0 = b.j0 * cell - cell;
    const n1 = (b.j1 + 1) * cell + cell;
    const v = position.length / 3;
    for (const [e, n] of [[e0, n0], [e1, n0], [e1, n1], [e0, n1]] as const) {
      position.push(e - half, 0, half - n);
      level.push(b.level);
    }
    // Counter-clockwise seen from above, like the sea's plane: facing up.
    index.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('aLevel', new THREE.Float32BufferAttribute(level, 1));
  g.setIndex(index);
  return g;
}

async function main(): Promise<void> {
  const downloads = Promise.all([loadTerrain(), loadWeather(), loadEdits(), loadWalls(), loadRoads(), loadSurface()]);
  // The clouds' fields, made once from fixed seeds (the same bytes for the GPU and the CPU), while the files come in.
  await new Promise((r) => setTimeout(r, 0));
  const cloudField = weatherTexture();
  const cloudDetail = detailTexture();
  const [{ data, bytes }, weather, editsFile, wallsFile, builtRoads, builtSurface] = await downloads;
  const sampler = new TerrainSampler(data);
  const edits = new TerrainEdits(sampler, AREA);
  edits.pack = data.header.stats.buildId;
  // What the last build laid, then whatever was saved since on top.
  edits.loadBuiltSurface(builtSurface);
  edits.roads = edits.builtRoads = builtRoads;
  if (editsFile) edits.load(editsFile);
  sampler.edits = edits;
  const size = data.header.size;
  const half = size / 2;
  const layers: HeightLayers = { noise: true, patches: true, edits: true };

  const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  // Khronos PBR Neutral: keeps colours and a gentle toe, where ACES crushed shade towards black.
  renderer.toneMapping = THREE.NeutralToneMapping;
  document.getElementById('app')!.append(renderer.domElement);
  const labels = new CSS2DRenderer();
  labels.setSize(window.innerWidth, window.innerHeight);
  labels.domElement.className = 'labels';
  document.getElementById('app')!.append(labels.domElement);

  const scene = new THREE.Scene();
  const haze = new THREE.Color(0xa9bfd6);
  scene.background = haze;
  scene.fog = new THREE.FogExp2(haze, 0.000045);
  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 90_000);

  const gpu = createTerrainGPU(data, renderer.capabilities.maxTextureSize);
  if (new URLSearchParams(location.search).has('parity')) {
    const r = checkParity(renderer, gpu, sampler);
    const mm = (m: number) => `${(m * 1000).toFixed(3)} mm`;
    console.info(
      `parity: ${r.points} points, GPU vs CPU worst difference: height ${mm(r.height)}, ` +
        `base ${mm(r.base)}, noise ${mm(r.noise)}, patch ${mm(r.patch)}`
    );
  }
  const look = createLook(size);
  const debug = createTerrainDebug();
  const shadow = new SunShadow(look.uSunDirection.value);
  const env = createEnvUniforms(cloudField, cloudDetail);
  const terrainMaterial = createTerrainMaterial(gpu, look, debug, shadow.uniforms, env);
  syncEdits(gpu, edits);
  const lod = new TerrainLod(data, terrainMaterial);
  scene.add(lod.mesh);

  const water = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), createWaterMaterial(gpu, look, env));
  water.frustumCulled = false;
  water.renderOrder = 1;
  scene.add(water);
  const stillWater = new THREE.Mesh(stillWaterGeometry(data), createWaterMaterial(gpu, look, env, true));
  stillWater.frustumCulled = false;
  stillWater.renderOrder = 1;
  scene.add(stillWater);
  /** The terrain alone (hand edits in), true scale: what walls and roads are laid on. */
  const terrain = (e: number, n: number) => sampler.height(e, n);
  const wallLayer = new Walls(wallsFile, half, look, shadow.uniforms);
  wallLayer.setEdits(edits.walls, terrain);
  const walls = wallLayer.group;
  const wallGround = wallLayer.ground;
  scene.add(walls);
  const roadLayer = new Roads(half, shadow.uniforms, terrain);
  // The terrain opens at tunnel portals: the road layer keeps the holes up to date.
  terrainMaterial.uniforms.uHoleA!.value = roadLayer.holes.a;
  terrainMaterial.uniforms.uHoleB!.value = roadLayer.holes.b;
  terrainMaterial.uniforms.uHoleCount = roadLayer.holes.count;
  roadLayer.set(edits.roads);
  scene.add(roadLayer.group);

  // three's lights, for ordinary meshes: the atmosphere sets them to match the shaders' own light.
  const sunLight = new THREE.DirectionalLight();
  const hemisphere = new THREE.HemisphereLight(0xffffff, 0xffffff, SKYLIGHT * Math.PI);
  scene.add(sunLight, hemisphere);
  const atmosphere = new Atmosphere(look, env, scene, { sun: sunLight, hemisphere }, cloudField);
  scene.add(atmosphere.group);

  const edges = new AreaEdges(sampler, look);
  edges.setLayers(layers, look.uRelief.value);
  scene.add(edges.group);

  const world = (e: number, n: number, y: number) => new THREE.Vector3(e - half, y, half - n);
  /** Ground height in world units (relief applied) at area coordinates, and under a world x, z. */
  const groundAt: Ground = (e, n) => Math.max(sampler.height(e, n, layers), wallGround.at(e, n), roadLayer.ground.at(e, n)) * look.uRelief.value;
  /**
   * The ground at world x, z; for a point at height y over a tunnel's floor and under its ceiling
   * (6 m up: tunnels only run 9 m or more under the hill), that floor.
   */
  const groundAtWorld = (x: number, z: number, y?: number) => {
    const top = groundAt(x + half, half - z);
    if (y === undefined) return top;
    const floor = roadLayer.tunnels.at(x + half, half - z) * look.uRelief.value;
    return Number.isFinite(floor) && y < floor + 6 * look.uRelief.value && y > floor - 3 ? floor : top;
  };

  const scale = new ScaleModels(half, renderer.capabilities.getMaxAnisotropy(), data.header.origin);
  scene.add(scale.group);
  const placeScale = () => {
    scale.place(groundAt);
    shadow.update(renderer, scene, scale.bounds());
  };
  placeScale();

  const controls = new MapControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.zoomToCursor = true;
  controls.screenSpacePanning = false;
  controls.minDistance = 3;
  controls.maxDistance = 30_000;
  // Past horizontal, the camera goes below its pivot: the view tilts up into the sky.
  controls.maxPolarAngle = Math.PI * 0.92;
  const resetView = () => {
    const { origin } = data.header;
    const t = { e: START.target.x - origin.x, n: START.target.y - origin.y };
    const c = { e: START.camera.x - origin.x, n: START.camera.y - origin.y, up: START.camera.up };
    const relief = look.uRelief.value;
    controls.target.copy(world(t.e, t.n, sampler.height(t.e, t.n) * relief));
    camera.position.copy(world(c.e, c.n, sampler.height(c.e, c.n) * relief + c.up));
    controls.update();
  };
  resetView();
  const goToScale = () => {
    const view = scale.view(groundAt);
    controls.target.copy(view.target);
    camera.position.copy(view.camera);
    controls.update();
  };

  let ortho: THREE.Texture | null = null;
  const apply = (state: HudState, key: keyof HudState) => {
    if (key === 'ortho' && state.ortho && !ortho) {
      ortho = new THREE.TextureLoader().load(ORTHO_URL, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = renderer.capabilities.getMaxAnisotropy();
        t.needsUpdate = true;
      });
      debug.tOrtho.value = ortho;
    }
    debug.uOrthoOn.value = state.ortho ? 1 : 0;
    debug.uLodTint.value = state.lodTint ? 1 : 0;
    debug.uPatchTint.value = state.patchTint ? 1 : 0;
    gpu.uniforms.uNoiseOn.value = state.noise ? 1 : 0;
    gpu.uniforms.uPatchOn.value = state.patches ? 1 : 0;
    gpu.uniforms.uEditOn.value = state.edits ? 1 : 0;
    terrainMaterial.wireframe = state.wireframe;
    water.visible = state.water;
    stillWater.visible = state.water;
    scale.group.visible = state.scale;
    atmosphere.cloudsOn = state.clouds;
    edges.group.visible = state.edges;
    roadLayer.show(state.roads);
    wallLayer.show(state.walls);
    walls.scale.y = state.relief;
    roadLayer.group.scale.y = state.relief;
    look.uWaterLevel.value = state.tide;
    look.uRelief.value = state.relief;
    if (key === 'noise' || key === 'patches' || key === 'relief' || key === 'edits') {
      layers.noise = state.noise;
      layers.patches = state.patches;
      layers.edits = state.edits;
      edges.setLayers(layers, state.relief);
      placeScale();
    }
  };
  // The editor paints the hand-edit layer; whatever stands on the ground stands again after.
  let editor: TerrainEditor | null = null;
  // Keys by their place on the keyboard, named by its layout (keys.ts); walking (walker.ts).
  const keymap = new Keymap();
  let toggleWalk = () => {};
  let toggleDrive = () => {};
  const minimap = new Minimap(data, half);
  const hud = new Hud(
    data.header,
    bytes,
    apply,
    {
      reset: resetView,
      scale: goToScale,
      walk: () => toggleWalk(),
      drive: () => toggleDrive(),
      tool: (id) => (id ? editor?.open(id) : editor?.toggle(false)),
      activeTool: () => editor?.current ?? null
    },
    keymap,
    minimap.root
  );
  apply(hud.state, 'scale');

  // The clock: the four real months played as a year, or as fast seasons (calendar.ts).
  const calendar = new Calendar(weather);
  const sim = { ...startState(calendar), speed: Number(new URLSearchParams(location.search).get('speed') ?? 60) };
  const panel = new WeatherPanel(weather, calendar, sim, {
    season: (k) => {
      // The same moment of the day, at the start of that season.
      const tod = calendar.at(sim).clockMs % 86_400_000;
      sim.hours = calendar.seasonStart(sim, k) + tod / 3_600_000;
    },
    mode: (mode, pace) => {
      // The same date and time of day in the other mode, as near as it has it.
      const season = calendar.at(sim).season;
      const tod = (calendar.at(sim).clockMs % 86_400_000) / 3_600_000;
      sim.mode = mode;
      sim.pace = pace;
      sim.hours = calendar.seasonStart(sim, season) + tod;
    },
    seek: (h) => (sim.hours = h),
    speed: (v) => (sim.speed = v)
  }, hud.slots);
  /** How wet the ground is: the last six hours' rain, the latest counting most. */
  const wetnessAt = (hours: number) => {
    let sum = 0;
    for (let k = 0; k < 6; k++) {
      const c = calendar.at({ ...sim, hours: Math.max(hours - k, 0) }).conditions;
      sum += (c.precipitation + c.snowfall * 10) * (1 - k / 6);
    }
    return Math.min(sum / 1.5, 1);
  };
  editor = new TerrainEditor(
    edits,
    sampler,
    {
      pick: () => {
        const hit = pointerInside ? pick() : null;
        return hit ? { e: hit.x + half, n: half - hit.z, h: hit.y / look.uRelief.value, x: hit.x, z: hit.z } : null;
      },
      setPanning: (on) => (controls.mouseButtons.LEFT = on ? THREE.MOUSE.PAN : null),
      changed: () => {
        edges.setLayers(layers, look.uRelief.value);
        wallLayer.setEdits(edits.walls, terrain);
        roadLayer.set(edits.roads);
        placeScale();
        hud.menu.refresh();
      },
      brush: debug.uBrush.value
    },
    renderer.domElement,
    EDITS_SAVE_URL,
    keymap,
    (host) => [new SculptTool(host), new SurfaceTool(host), new QuaysTool(host, wallLayer, terrain), new RoadsTool(host, roadLayer, terrain, (e, n) => sampler.waterLevel(e, n, HAT), data.header.origin)]
  );
  const lastKey = new THREE.Vector3();
  const shadowBox = new THREE.Box3();
  let wasMoving = false;
  const coverSeries = new Float32Array((2 * COVER_HOURS + 1) * 3);
  let panelTime = 1;
  // For driving the viewer from a script in development (screenshots, checks): window.city.
  if (import.meta.env.DEV) Object.assign(window, { city: { camera, controls, scene, atmosphere, sim } });

  // The movement keys move the map view over the ground, faster the higher it is.
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const move = new THREE.Vector3();
  const moveWithKeys = (dt: number) => {
    const ahead = Number(keymap.held('forward')) - Number(keymap.held('back'));
    const side = Number(keymap.held('right')) - Number(keymap.held('left'));
    if (ahead === 0 && side === 0) return;
    camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    right.crossVectors(forward, camera.up).normalize();
    const speed = Math.max(camera.position.distanceTo(controls.target), 30) * (keymap.held('run') ? 2.5 : 0.8);
    move.copy(forward).multiplyScalar(ahead).addScaledVector(right, side).normalize().multiplyScalar(speed * dt);
    camera.position.add(move);
    controls.target.add(move);
  };

  // Walking: the walker stands where the map view's pivot is, facing the way the view looks.
  const walker = new Walker(camera, renderer.domElement, {
    ground: (x, z, y) => groundAtWorld(x, z, y),
    water: (x, z) => {
      const e = x + half;
      const n = half - z;
      return sampler.waterLevel(e, n, look.uWaterLevel.value) * look.uRelief.value;
    },
    // The scale models, and the car where it is parked.
    obstacles: () => (driver.placed ? [...scale.obstacles(), carBox()] : scale.obstacles()),
    // The map is the disc in the square.
    inside: (x, z) => Math.hypot(x, z) < half - 2
  }, keymap);
  scene.add(walker.body);
  walker.body.traverse((o) => o.layers.enable(SHADOW_LAYER));

  // Driving (vehicle/): the car on the same ground, its tyres on the roads or what lies off them.
  const waterAtWorld = (x: number, z: number) => sampler.waterLevel(x + half, half - z, look.uWaterLevel.value) * look.uRelief.value;
  let wetness = 0;
  const driver = new Driver(
    camera,
    renderer.domElement,
    {
      ground: groundAtWorld,
      water: waterAtWorld,
      surface: (x, z) =>
        surfaceAt(
          {
            terrain: (e, n) => sampler.height(e, n, layers),
            wall: (e, n) => wallGround.at(e, n),
            road: (e, n) => {
              const height = roadLayer.ground.at(e, n);
              return { height, band: roadLayer.ground.found };
            },
            painted: (e, n) => sampler.surface(e, n, layers),
            groundClass: (e, n) => sampler.groundClass(e, n),
            water: (e, n) => sampler.waterLevel(e, n, look.uWaterLevel.value),
            wetness: () => wetness
          },
          x + half,
          half - z
        ),
      obstacles: () => scale.obstacles(),
      inside: (x, z) => Math.hypot(x, z) < half - 3
    },
    keymap,
    groundAtWorld
  );
  scene.add(driver.model.group);
  /** The parked car as a box the walker cannot walk into. */
  const carBox = () => {
    const yaw = driver.yaw;
    const c = Math.abs(Math.cos(yaw));
    const s = Math.abs(Math.sin(yaw));
    const p = driver.car.position;
    return { x: p.x, z: p.z, hx: c * 0.9 + s * 2.2, hz: s * 0.9 + c * 2.2 };
  };
  if (import.meta.env.DEV) Object.assign((window as unknown as { city: object }).city, { driver, roads: roadLayer, walls: wallLayer, edits, editor, sampler, half, groundAtWorld });
  if (import.meta.env.DEV) Object.assign((window as unknown as { city: object }).city, { walker });
  const modes = new Modes({
    camera,
    controls,
    hud,
    keymap,
    walker,
    driver,
    roads: () => roadLayer.network,
    half,
    ground: groundAtWorld,
    water: waterAtWorld,
    stopEditing: () => editor?.toggle(false)
  });
  toggleWalk = () => modes.toggleWalk();
  toggleDrive = () => modes.toggleDrive();

  // What the cursor points at: march the ray over the CPU height function, then bisect.
  const pointer = new THREE.Vector2();
  let pointerMoved = false;
  let pointerInside = false;
  renderer.domElement.addEventListener('pointermove', (e) => {
    pointer.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    pointerMoved = true;
    pointerInside = true;
  });
  renderer.domElement.addEventListener('pointerleave', () => {
    pointerInside = false;
    hud.setPointed(null);
  });
  const raycaster = new THREE.Raycaster();
  const probe = new THREE.Vector3();
  const pick = (): THREE.Vector3 | null => {
    raycaster.setFromCamera(pointer, camera);
    const { origin, direction } = raycaster.ray;
    const above = (t: number) => {
      probe.copy(origin).addScaledVector(direction, t);
      return probe.y - groundAtWorld(probe.x, probe.z);
    };
    let t = 0;
    let gap = above(t);
    if (gap < 0) return null;
    for (let k = 0; k < 600 && t < 60_000; k++) {
      const step = Math.max(gap * 0.6, 0.5);
      const g = above(t + step);
      if (g < 0) {
        let lo = t;
        let hi = t + step;
        for (let b = 0; b < 24; b++) {
          const mid = (lo + hi) / 2;
          if (above(mid) < 0) hi = mid;
          else lo = mid;
        }
        probe.copy(origin).addScaledVector(direction, hi);
        const e = probe.x + half;
        const n = half - probe.z;
        return e >= 0 && n >= 0 && e <= size && n <= size ? probe.clone() : null;
      }
      t += step;
      gap = g;
    }
    return null;
  };

  const resize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    labels.setSize(window.innerWidth, window.innerHeight);
  };
  window.addEventListener('resize', resize);

  const clock = new THREE.Timer();
  let frames = 0;
  let fpsTime = 0;
  let fps = 0;
  loading.remove();

  renderer.setAnimationLoop((now) => {
    clock.update(now);
    const dt = Math.min(clock.getDelta(), 0.1);
    look.uTime.value = clock.getElapsed();

    sim.hours += (dt * sim.speed) / 3600;
    const moment = calendar.at(sim);
    const { conditions } = moment;
    // The clouds: each hour's kinds, blended between the hours around now; and the cover of the
    // hours either side, for the air upwind and downwind (clouds.ts, coverAt).
    const at = (h: number) => classifyClouds(calendar.at({ ...sim, hours: Math.max(h, 0) }).conditions);
    const hour = Math.floor(sim.hours);
    const sky = blendSky(at(hour), at(hour + 1), sim.hours - hour);
    for (let k = -COVER_HOURS; k <= COVER_HOURS; k++) {
      const s = k === 0 ? sky : at(sim.hours + k);
      coverSeries.set([s.low.genus ? s.low.cover : 0, s.mid.genus ? s.mid.cover : 0, s.high.genus ? s.high.cover : 0], (k + COVER_HOURS) * 3);
    }
    atmosphere.update(
      {
        orbitMs: moment.orbitMs,
        clockMs: moment.clockMs,
        conditions,
        sky,
        series: coverSeries,
        drift: calendar.drift(sim),
        wetness: wetnessAt(sim.hours)
      },
      camera,
      dt,
      scale.spot
    );
    renderer.toneMappingExposure = atmosphere.exposure;
    if (hud.state.followTide && Math.abs(conditions.tide - look.uWaterLevel.value) > 0.002) {
      look.uWaterLevel.value = conditions.tide;
      hud.showTide(conditions.tide);
    }
    scale.setWind(env.uWind.value.x, env.uWind.value.y, conditions.wind, conditions.gust, clock.getElapsed());
    wetness = wetnessAt(sim.hours);
    // Shadows: the scale models', and the walker's and the car's, which move. The depth map is
    // fitted to what casts near the camera, and redrawn every frame while something moves there,
    // else only when the light does.
    const key = look.uSunDirection.value;
    const casters = shadowBox.makeEmpty();
    const near = (o: THREE.Object3D) => o.visible && o.getWorldPosition(probe).distanceTo(camera.position) < 400;
    if (walker.active && walker.body.visible) casters.expandByObject(walker.body);
    if (driver.placed && near(driver.model.group)) casters.expandByObject(driver.model.group);
    const moving = !casters.isEmpty();
    if (scale.group.visible && (!moving || near(scale.group))) casters.union(scale.bounds());
    const shadowed = !casters.isEmpty() && key.y > 0.03 && atmosphere.key !== 'none';
    shadow.uniforms.uSunShadowOn.value = shadowed ? 1 : 0;
    // (Still: only once the light has moved a tenth of a degree.)
    if (shadowed && (moving || wasMoving || key.distanceToSquared(lastKey) > 3e-6)) {
      shadow.update(renderer, scene, casters);
      lastKey.copy(key);
    }
    wasMoving = moving;
    panelTime += dt;
    if (panelTime > 0.25) {
      panelTime = 0;
      panel.show({ moment, hours: sim.hours, sun: atmosphere.sun, moon: atmosphere.moon, key: atmosphere.key, clouds: atmosphere.clouds }, hud.shown.values.weather);
    }

    const night = 1 - Math.min(Math.max((atmosphere.sun.altitude + 4) / 10, 0), 1);
    if (driver.placed) driver.update(dt, night);
    if (driver.active) hud.setDashboard(driver.dashboard());
    if (walker.active) walker.update(dt);
    if (walker.active) minimap.update(dt, walker.feet.x, walker.feet.z, walker.yaw, roadLayer.roads, wallLayer.data);
    else if (driver.active) minimap.update(dt, driver.car.position.x, driver.car.position.z, driver.yaw, roadLayer.roads, wallLayer.data);
    if (!walker.active && !driver.active) {
      moveWithKeys(dt);
      controls.update(dt);
    }
    editor.update(dt);
    // Undo and redo change the walls and the roads too: laid again when they do (a no-op otherwise).
    wallLayer.setEdits(edits.walls, terrain);
    roadLayer.set(edits.roads);
    roadLayer.update(clock.getElapsed());
    syncEdits(gpu, edits);
    lod.editLow = edits.low;
    lod.editHigh = edits.high;

    // The pivot rests on the ground, and rises only as far as it must to keep the camera above
    // the ground when the view looks up. The camera never goes under.
    // (Walking, the walker keeps its own feet on the ground.)
    const groundAtCamera = groundAtWorld(camera.position.x, camera.position.z);
    if (!walker.active && !driver.active) {
      // The pivot stays over the map's disc; the camera comes back with it.
      const out = Math.hypot(controls.target.x, controls.target.z) / half;
      if (out > 1) {
        const dx = controls.target.x / out - controls.target.x;
        const dz = controls.target.z / out - controls.target.z;
        controls.target.x += dx;
        controls.target.z += dz;
        camera.position.x += dx;
        camera.position.z += dz;
      }
      const groundAtTarget = groundAtWorld(controls.target.x, controls.target.z);
      const above = camera.position.y - controls.target.y;
      const pivot = Math.max(groundAtTarget, groundAtCamera + 1.7 - above);
      controls.target.y += (pivot - controls.target.y) * 0.2;
      if (camera.position.y < groundAtCamera + 1.7) camera.position.y = groundAtCamera + 1.7;
    }
    camera.updateMatrixWorld();

    lod.update(camera, camera.position.y - groundAtCamera, look.uRelief.value);
    renderer.render(scene, camera);
    scale.update(camera);
    labels.render(scene, camera);

    if (pointerMoved && pointerInside && hud.pointing) {
      pointerMoved = false;
      const hit = pick();
      if (hit) {
        const e = hit.x + half;
        const n = half - hit.z;
        const x = data.header.origin.x + e;
        const y = data.header.origin.y + n;
        const { lon, lat } = fromLambert93(x, y);
        const b = data.header.block;
        const patched = data.blocks[Math.floor(n / b.size) * b.count + Math.floor(e / b.size)] !== 0;
        const height = hit.y / look.uRelief.value;
        const surface = sampler.waterLevel(e, n, look.uWaterLevel.value);
        const still = sampler.bodyLevel(e, n) > NO_BODY;
        hud.setPointed({
          x,
          y,
          lon,
          lat,
          height,
          ground: surfaceType(sampler.surface(e, n, layers))?.label.toLowerCase() ?? GROUND_NAMES[sampler.groundClass(e, n)] ?? '?',
          patched,
          water: surface > height ? { depth: surface - height, level: surface, still } : null
        });
      } else {
        hud.setPointed(null);
      }
    }

    frames++;
    fpsTime += dt;
    if (fpsTime > 0.5) {
      fps = frames / fpsTime;
      frames = 0;
      fpsTime = 0;
      if (hud.showingStats) hud.setFrame({
        fps,
        nodes: lod.nodes,
        triangles: lod.triangles,
        altitude: camera.position.y - groundAtCamera
      });
    }
  });
}

main().catch((error: unknown) => {
  console.error(error);
  loading.textContent = error instanceof Error ? error.message : String(error);
});
