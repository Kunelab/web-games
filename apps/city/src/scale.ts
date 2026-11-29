/**
 * Three things everyone knows the size of, standing on dry ground by the harbour so the relief has
 * something to be read against: a person (1.75 m), a street tree (14 m) and a 40-floor tower (150 m).
 */
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

import { SHADOW_LAYER } from './sun-shadow.ts';

/**
 * Where the person stands, in area metres (east, north): the quay esplanade between the
 * Saint-Nazaire basin and the estuary, about 4.8 m up, above the highest tides, flat within 0.5 m
 * under all three models.
 */
/** Where the models stand, Lambert-93 metres. */
export const SCALE_SPOT = { x: 307_228, y: 6_698_890 };
const PERSON = { height: 1.75 };
const TREE = { de: -7, dn: 3, height: 14 };
/** The tower stands north of the person, so a view from the south has all three in line. */
const TOWER = { dn: 45, width: 40, floors: 40, floor: 3.75, bay: 4, plinth: 10 };
const TOWER_HEIGHT = TOWER.floors * TOWER.floor;

/** World height (relief applied) of the ground at area coordinates. */
export type Ground = (e: number, n: number) => number;

export interface View {
  camera: THREE.Vector3;
  target: THREE.Vector3;
}

const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

export class ScaleModels {
  readonly group = new THREE.Group();
  private readonly person = createPerson();
  private readonly tree: THREE.Group;
  private readonly tower: THREE.Group;
  /** Shared by the tree's materials: downwind direction (x, z), mean lean and gust sway at the top, m. */
  private readonly sway = {
    uSway: { value: new THREE.Vector4(1, 0, 0, 0) },
    uSwayTime: { value: 0 },
    uTreeBase: { value: 0 }
  };
  private readonly labels: { label: CSS2DObject; owner: THREE.Object3D; within: number }[] = [];

  /** SCALE_SPOT in area metres. */
  private readonly place0: { e: number; n: number };

  constructor(
    private readonly half: number,
    anisotropy: number,
    origin: { x: number; y: number }
  ) {
    this.place0 = { e: SCALE_SPOT.x - origin.x, n: SCALE_SPOT.y - origin.y };
    this.tree = createTree(this.sway);
    this.tower = createTower(anisotropy);
    this.group.name = 'scale models';
    this.group.add(this.person, this.tree, this.tower);
    this.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.layers.enable(SHADOW_LAYER);
    });
    this.label(this.person, `Person · ${PERSON.height} m`, PERSON.height + 0.35, 300);
    this.label(this.tree, `Tree · ${TREE.height} m`, TREE.height + 0.8, 1500);
    this.label(this.tower, `Tower · ${TOWER_HEIGHT} m, ${TOWER.floors} floors`, TOWER_HEIGHT + 8, Infinity);
  }

  /** Stands each model on the ground; call again when the ground or its exaggeration changes. */
  place(ground: Ground): void {
    const { e, n } = this.place0;
    this.sit(this.person, e, n, ground);
    this.sit(this.tree, e + TREE.de, n + TREE.dn, ground);
    this.sway.uTreeBase.value = this.tree.position.y;
    // The tower's plinth runs 10 m into the ground, so its base never floats on a slope.
    this.sit(this.tower, e, n + TOWER.dn, ground);
    this.group.updateMatrixWorld(true);
    this.box.setFromObject(this.group);
  }

  /** What a walker cannot go through: the tower's footprint and the tree's trunk, world x, z. */
  obstacles(): { x: number; z: number; hx: number; hz: number }[] {
    if (!this.group.visible) return [];
    return [
      { x: this.tower.position.x, z: this.tower.position.z, hx: TOWER.width / 2, hz: TOWER.width / 2 },
      { x: this.tree.position.x, z: this.tree.position.z, hx: 0.3, hz: 0.3 }
    ];
  }

  /** Where the person stands, in world coordinates. */
  get spot(): THREE.Vector3 {
    return this.person.position;
  }

  /** The tree leans downwind and sways with the gusts; `to` is where the wind blows, world x, z. */
  setWind(toX: number, toZ: number, speed: number, gust: number, time: number): void {
    const length = Math.hypot(toX, toZ) || 1;
    this.sway.uSway.value.set(toX / length, toZ / length, 0.004 * speed * speed, 0.0022 * gust * gust);
    this.sway.uSwayTime.value = time;
  }

  /** A box around all three, for fitting the shadow map. */
  /** Where the models stand, measured when they were last placed. */
  private readonly box = new THREE.Box3();

  bounds(): THREE.Box3 {
    return this.box;
  }

  /** A view from the south: the person and the tree in front, the tower behind. */
  view(ground: Ground): View {
    const { e, n } = this.place0;
    const at = (de: number, dn: number, up: number) =>
      new THREE.Vector3(e + de - this.half, ground(e + de, n + dn) + up, this.half - (n + dn));
    return { camera: at(26, -62, 14), target: at(0, 8, 0) };
  }

  /** Labels give way with distance, the smallest first, so they never pile up. */
  update(camera: THREE.Camera): void {
    for (const { label, owner, within } of this.labels) {
      label.visible = camera.position.distanceTo(owner.position) < within;
    }
  }

  private sit(model: THREE.Object3D, e: number, n: number, ground: Ground): void {
    model.position.set(e - this.half, ground(e, n), this.half - n);
    model.updateMatrixWorld(true);
  }

  private label(owner: THREE.Object3D, text: string, height: number, within: number): void {
    const element = document.createElement('div');
    element.className = 'scale-label';
    element.textContent = text;
    const label = new CSS2DObject(element);
    label.center.set(0.5, 1);
    label.position.y = height;
    owner.add(label);
    this.labels.push({ label, owner, within });
  }
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  return m;
}

/**
 * A standing adult, 1.75 m from soles to crown, in a high-visibility jacket so it can be found.
 * Legs and arms hang from pivots at the hips and shoulders (`userData.limbs`: left leg, right
 * leg, left arm, right arm), so it can walk.
 */
export function createPerson(): THREE.Group {
  const jacket = new THREE.MeshStandardMaterial({ color: srgb(0.95, 0.45, 0.1), roughness: 0.7 });
  const jeans = new THREE.MeshStandardMaterial({ color: srgb(0.17, 0.22, 0.33), roughness: 0.85 });
  const skin = new THREE.MeshStandardMaterial({ color: srgb(0.78, 0.58, 0.46), roughness: 0.6 });
  const dark = new THREE.MeshStandardMaterial({ color: srgb(0.1, 0.09, 0.08), roughness: 0.8 });

  const person = new THREE.Group();
  person.name = 'person';
  const leg = new THREE.CapsuleGeometry(0.075, 0.72, 4, 10);
  const shoe = new THREE.BoxGeometry(0.11, 0.08, 0.27);
  const arm = new THREE.CapsuleGeometry(0.052, 0.52, 4, 10);
  const hand = new THREE.SphereGeometry(0.048, 10, 8);
  const limbs: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    // The leg swings from the hip, 0.95 m up.
    const hip = new THREE.Group();
    hip.position.set(side * 0.1, 0.95, 0);
    hip.add(mesh(leg, jeans, 0, 0.515 - 0.95));
    hip.add(mesh(shoe, dark, 0, 0.04 - 0.95, 0.04));
    person.add(hip);
    limbs.push(hip);
  }
  for (const side of [-1, 1]) {
    // The arm swings from the shoulder, 1.49 m up.
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.235, 1.49, 0);
    const a = mesh(arm, jacket, 0, 1.2 - 1.49);
    a.rotation.z = side * 0.07;
    shoulder.add(a);
    shoulder.add(mesh(hand, skin, side * 0.02, 0.885 - 1.49));
    person.add(shoulder);
    limbs.push(shoulder);
  }
  person.userData.limbs = limbs;
  person.add(mesh(new THREE.BoxGeometry(0.34, 0.2, 0.2), jeans, 0, 0.97));
  const torso = mesh(new THREE.CapsuleGeometry(0.16, 0.3, 4, 12), jacket, 0, 1.24);
  torso.scale.set(1.2, 1, 0.75);
  person.add(torso);
  person.add(mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.1, 10), skin, 0, 1.56));
  const head = mesh(new THREE.SphereGeometry(0.11, 16, 12), skin, 0, 1.629);
  head.scale.y = 1.1;
  person.add(head);
  const hair = mesh(new THREE.SphereGeometry(0.115, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.45), dark, 0, 1.64, -0.01);
  hair.scale.y = 1.1;
  person.add(hair);
  return person;
}

/** Deterministic 0–1 hash of a position, rounded so a vertex shared by faces moves as one. */
function hash3(x: number, y: number, z: number): number {
  const v = Math.sin(Math.round(x * 1000) * 12.9898 + Math.round(y * 1000) * 78.233 + Math.round(z * 1000) * 37.719) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * Bends a material's vertices with the wind: the higher above the tree's foot, the further, as a
 * cantilever does; a slow sway of the whole tree and a quick flutter of the crown.
 */
function swaying<T extends THREE.Material>(material: T, sway: Record<string, THREE.IUniform>): T {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sway);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uSway;\nuniform float uSwayTime;\nuniform float uTreeBase;')
      .replace(
        '#include <project_vertex>',
        `vec4 swayWorld = modelMatrix * vec4(transformed, 1.0);
        float above = clamp((swayWorld.y - uTreeBase) / ${TREE.height.toFixed(1)}, 0.0, 1.2);
        float bend = above * above;
        float phase = uSwayTime * 1.3;
        float gusting = 0.6 * sin(phase) + 0.4 * sin(phase * 2.7 + 1.3);
        swayWorld.xz += uSway.xy * bend * (uSway.z + uSway.w * gusting);
        swayWorld.xz += uSway.xy * uSway.w * 0.05 * above * sin(uSwayTime * 7.0 + dot(swayWorld.xyz, vec3(1.3, 2.1, 0.7)));
        vec4 mvPosition = viewMatrix * swayWorld;
        gl_Position = projectionMatrix * mvPosition;`
      );
  };
  return material;
}

/** A broadleaf street tree, 14 m tall with a crown about 9 m across. */
function createTree(sway: Record<string, THREE.IUniform>): THREE.Group {
  const bark = swaying(new THREE.MeshStandardMaterial({ color: srgb(0.3, 0.24, 0.19), roughness: 0.95 }), sway);
  const leaves = [srgb(0.2, 0.32, 0.1), srgb(0.26, 0.38, 0.12), srgb(0.17, 0.28, 0.09)].map((color) =>
    swaying(new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true }), sway)
  );
  const tree = new THREE.Group();
  tree.name = 'tree';
  // The trunk starts a metre down, so it stays planted on uneven ground.
  tree.add(mesh(new THREE.CylinderGeometry(0.17, 0.3, 7.5, 12), bark, 0, 2.75));
  for (const [x, z, tilt] of [
    [1, 0.3, 0.6],
    [-1, 0.4, 0.55],
    [0.2, -1, 0.5]
  ] as const) {
    const branch = mesh(new THREE.CylinderGeometry(0.07, 0.12, 3.2, 8), bark, x * 0.7, 6.4, z * 0.7);
    branch.rotation.set(z * tilt, 0, -x * tilt);
    tree.add(branch);
  }
  const blobs: [number, number, number, number][] = [
    [0, 9.6, 0, 3.9],
    [2.1, 8.2, 0.9, 2.8],
    [-2.2, 8.4, -0.8, 2.9],
    [0.6, 11.5, -0.4, 2.5],
    [-0.8, 7.4, 2.0, 2.4],
    [1.1, 7.6, -2.1, 2.3]
  ];
  blobs.forEach(([x, y, z, r], k) => {
    const geometry = new THREE.IcosahedronGeometry(r, 1);
    const p = geometry.attributes.position!;
    for (let i = 0; i < p.count; i++) {
      const bump = 0.85 + 0.3 * hash3(p.getX(i), p.getY(i), p.getZ(i) + k);
      p.setXYZ(i, p.getX(i) * bump, p.getY(i) * bump, p.getZ(i) * bump);
    }
    geometry.computeVertexNormals();
    tree.add(mesh(geometry, leaves[k % leaves.length]!, x, y, z));
  });
  return tree;
}

/** The facade: a plinth, then 40 floors of 3.75 m, ten 4 m bays a side. 8 pixels a metre. */
function facadeTexture(anisotropy: number): THREE.CanvasTexture {
  const px = 8;
  const width = TOWER.width * px;
  const floorPx = TOWER.floor * px;
  const plinthPx = TOWER.plinth * px;
  const height = plinthPx + TOWER.floors * floorPx;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#9a968e';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#6f6b65';
  ctx.fillRect(0, height - plinthPx, width, plinthPx);

  let seed = 7;
  const random = () => ((seed = (seed * 1_103_515_245 + 12_345) >>> 0) / 2 ** 32);
  const bayPx = TOWER.bay * px;
  for (let f = 0; f < TOWER.floors; f++) {
    const top = height - plinthPx - (f + 1) * floorPx;
    // The lobby is glass to the ceiling; the floors above have a spandrel under the windows.
    const sill = f === 0 ? 2 : Math.round(0.9 * px);
    const head = Math.round(0.35 * px);
    for (let b = 0; b < TOWER.width / TOWER.bay; b++) {
      const x = b * bayPx + 2;
      const y = top + head;
      const w = bayPx - 4;
      const h = floorPx - head - sill;
      const shade = random();
      const glass = ctx.createLinearGradient(0, y, 0, y + h);
      glass.addColorStop(0, `hsl(210, 22%, ${46 + shade * 14}%)`);
      glass.addColorStop(1, `hsl(212, 28%, ${22 + shade * 10}%)`);
      ctx.fillStyle = glass;
      ctx.fillRect(x, y, w, h);
      if (f > 0 && random() < 0.18) {
        // Blinds half down.
        ctx.fillStyle = '#c9c1ae';
        ctx.fillRect(x, y, w, Math.round(h * (0.3 + 0.5 * random())));
      }
      ctx.fillStyle = '#3c3d3f';
      ctx.fillRect(x + w / 2 - 0.5, y, 1, h);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

/** A 150 m office tower, 40 × 40 m, its origin on the ground at its centre. */
function createTower(anisotropy: number): THREE.Group {
  const facade = new THREE.MeshStandardMaterial({ map: facadeTexture(anisotropy), roughness: 0.55, metalness: 0.05 });
  const roof = new THREE.MeshStandardMaterial({ color: srgb(0.45, 0.44, 0.42), roughness: 0.9 });
  const tower = new THREE.Group();
  tower.name = 'tower';
  const body = TOWER_HEIGHT + TOWER.plinth;
  tower.add(
    mesh(new THREE.BoxGeometry(TOWER.width, body, TOWER.width), [facade, facade, roof, roof, facade, facade], 0, body / 2 - TOWER.plinth)
  );
  // A parapet and the plant room on the roof.
  tower.add(mesh(new THREE.BoxGeometry(TOWER.width + 0.6, 1.2, TOWER.width + 0.6), roof, 0, TOWER_HEIGHT + 0.3));
  tower.add(mesh(new THREE.BoxGeometry(18, 5, 13), roof, -4, TOWER_HEIGHT + 2.5, 3));
  return tower;
}
