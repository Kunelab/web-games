/**
 * The sky over the area at a given moment: the Sun and the Moon where they really were, the sky's
 * colours from day to night, three cloud layers drifting on the real wind, rain or snow when it
 * fell, and the light all of that leaves on the ground. One update a frame writes the shared
 * uniforms (Look for the terrain and water, EnvUniforms for clouds and wind) and three's lights.
 */
import { SITE } from '../terrain/site.ts';
import * as THREE from 'three';

import { noiseGLSL } from '../terrain/glsl.ts';
import type { Look } from '../terrain/materials.ts';
import { moonPosition, type MoonState, skyDirection, type SkyPosition, sunPosition } from './astro.ts';
import type { CloudSky } from './cloud-types.ts';
import { advanceMotion, CLOUD_DRIFT, type CloudState, cloudShadow, newMotion, shadowStrength, shapesOf } from './clouds.ts';
import { envGLSL, type EnvUniforms } from './env.ts';
import type { Conditions } from './weather.ts';

const RAD = Math.PI / 180;
const CLOUD_SHEET = 80_000;
const SKY_RADIUS = 60_000;
const RAIN_BOX = new THREE.Vector3(70, 40, 70);
const RAIN_DROPS = 9000;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const luminance = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/** Zenith and horizon colours (linear) by the Sun's altitude, degrees. */
const SKY_KEYS: [number, [number, number, number], [number, number, number]][] = [
  [-18, [0.0016, 0.0024, 0.0065], [0.004, 0.0055, 0.011]],
  [-10, [0.005, 0.009, 0.026], [0.018, 0.022, 0.045]],
  [-4, [0.028, 0.048, 0.125], [0.19, 0.13, 0.14]],
  [0, [0.075, 0.13, 0.31], [0.68, 0.37, 0.2]],
  [5, [0.115, 0.23, 0.5], [0.78, 0.56, 0.39]],
  [15, [0.155, 0.315, 0.67], [0.62, 0.7, 0.82]],
  [40, [0.15, 0.33, 0.75], [0.58, 0.7, 0.86]],
  [90, [0.13, 0.3, 0.74], [0.56, 0.69, 0.86]]
];

function skyKeys(altitude: number, zenith: THREE.Color, horizon: THREE.Color): void {
  const keys = SKY_KEYS;
  let k = 0;
  while (k < keys.length - 2 && altitude > keys[k + 1]![0]) k++;
  const [a0, z0, h0] = keys[k]!;
  const [a1, z1, h1] = keys[k + 1]!;
  const t = Math.min(Math.max((altitude - a0) / (a1 - a0), 0), 1);
  zenith.setRGB(z0[0] + (z1[0] - z0[0]) * t, z0[1] + (z1[1] - z0[1]) * t, z0[2] + (z1[2] - z0[2]) * t);
  horizon.setRGB(h0[0] + (h1[0] - h0[0]) * t, h0[1] + (h1[1] - h0[1]) * t, h0[2] + (h1[2] - h0[2]) * t);
}

/** Sunlight after the air it crosses (Kasten–Young air mass): white overhead, red at the horizon. */
function sunlight(altitude: number, out: THREE.Color): THREE.Color {
  const alt = Math.max(altitude, -1);
  const mass = 1 / (Math.sin(alt * RAD) + 0.50572 * (alt + 6.07995) ** -1.6364);
  return out.setRGB(Math.exp(-0.032 * mass), Math.exp(-0.075 * mass), Math.exp(-0.17 * mass));
}

export interface SkyMoment {
  /** UTC milliseconds of the orbit (the season, the Moon's phase) and of the day's clock (calendar.ts). */
  orbitMs: number;
  clockMs: number;
  conditions: Conditions;
  /** The clouds of the moment, blended between the hours around it. */
  sky: CloudSky;
  /** Cover per layer at each hour around now (clouds.ts, coverAt). */
  series: Float32Array;
  /** Where the 100 m wind has carried the air since the calendar began, metres east and north. */
  drift: { e: number; n: number };
  /** 0–1, from the last hours' rain. */
  wetness: number;
}

export class Atmosphere {
  readonly group = new THREE.Group();
  sun: SkyPosition = { azimuth: 0, altitude: 0 };
  moon: MoonState = { azimuth: 0, altitude: 0, illumination: 0, waxing: true, distance: 384_400 };
  /** Which body lights the scene: the Sun by day, the Moon by night, none when both are down. */
  key: 'sun' | 'moon' | 'none' = 'sun';
  readonly cloudState: CloudState;
  /** Per layer, the air's offset at the last frame, world metres (the motion moves on from it). */
  private readonly lastOffsets: ({ x: number; z: number } | undefined)[] = [];
  /** The clouds this moment's weather makes. */
  clouds: CloudSky | null = null;

  private readonly sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  /** The low and mid layers, ray-marched inside a box around their heights. */
  private readonly cloudVolume: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  /** Cirrus: a thin veil high up, a sheet is enough. */
  private readonly cirrus: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly volumeUniforms = {
    uBox: { value: new THREE.Vector2(500, 3000) },
    uReach: { value: CLOUD_SHEET / 2 },
    uFogColor: { value: new THREE.Color() },
    uFogDensity: { value: 0 }
  };
  private readonly rain: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly skyUniforms = {
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uSunTrue: { value: new THREE.Vector3(0, 1, 0) },
    uSunDisc: { value: new THREE.Color() },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uMoonBright: { value: 0 },
    uStars: { value: 0 },
    uHaze: { value: 0 }
  };
  private readonly rainUniforms = {
    uFall: { value: new THREE.Vector3(0, -7, 0) },
    uStreak: { value: 0.025 },
    uRainTime: { value: 0 },
    uIntensity: { value: 0 },
    uRainColor: { value: new THREE.Color() }
  };
  private readonly sunDir = new THREE.Vector3();
  private readonly moonDir = new THREE.Vector3();
  private readonly tmp = new THREE.Color();
  private rainClock = 0;
  /** Light let through the clouds where the models stand, for three's lights. */
  cloudLightAtSpot = 1;
  /** Clouds drawn and casting shadows; off, the sky keeps its colours but the ground is clear. */
  cloudsOn = true;

  constructor(
    private readonly look: Look,
    readonly env: EnvUniforms,
    private readonly scene: THREE.Scene,
    private readonly lights: { sun: THREE.DirectionalLight; hemisphere: THREE.HemisphereLight },
    /** The cloud field's bytes, the same the GPU reads, for the models' shadows. */
    private readonly field: Uint8Array
  ) {
    this.cloudState = {
      motion: CLOUD_DRIFT.map(() => newMotion()),
      shapes: [],
      series: env.uCoverSeries.value,
      advect: CLOUD_DRIFT.map(() => ({ x: 1, z: 0, rate: 0 })),
      cuts: env.uCloudCuts.value
    };
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), this.skyMaterial());
    this.sky.scale.setScalar(SKY_RADIUS);
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    this.group.add(this.sky);

    // After the water: seen from above, the clouds are in front of it; from below they never meet.
    this.cloudVolume = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.volumeMaterial());
    this.cloudVolume.frustumCulled = false;
    this.cloudVolume.renderOrder = 2;
    this.cloudVolume.name = 'clouds';
    this.cirrus = new THREE.Mesh(new THREE.PlaneGeometry(CLOUD_SHEET, CLOUD_SHEET).rotateX(-Math.PI / 2), this.cirrusMaterial());
    this.cirrus.frustumCulled = false;
    this.cirrus.renderOrder = 2;
    this.cirrus.name = 'cirrus';
    this.group.add(this.cloudVolume, this.cirrus);

    this.rain = this.createRain();
    this.group.add(this.rain);
  }

  /** Moves everything to `moment`; `dt` (real seconds) only drives the falling rain. */
  update(moment: SkyMoment, camera: THREE.Camera, dt: number, spot: THREE.Vector3): void {
    const c = moment.conditions;
    const { lat, lon } = SITE;
    this.sun = sunPosition(moment.orbitMs, lat, lon, moment.clockMs);
    this.moon = moonPosition(moment.orbitMs, lat, lon, moment.clockMs);
    skyDirection(this.sun, this.sunDir);
    skyDirection(this.moon, this.moonDir);

    // Clouds: cover from the data, drift from the wind since the month began.
    const env = this.env;
    // Which clouds, how high, how thick, what shape: from the hours' weather.
    this.clouds = moment.sky;
    const shapes = shapesOf(this.clouds);
    this.cloudState.shapes = shapes;
    this.cloudState.series.set(moment.series);
    // Each layer's air moves with the 100 m wind, faster and veered higher up.
    const windTo = (c.wind100From + 180) * RAD;
    CLOUD_DRIFT.forEach((layer, k) => {
      const turn = windTo + layer.veer * RAD;
      const speed = Math.max(c.wind100 * layer.drift, 2);
      const a = this.cloudState.advect[k]!;
      a.x = Math.sin(turn);
      a.z = -Math.cos(turn);
      a.rate = 1 / (speed * 3600);
      env.uCloudAdvect.value[k]!.set(a.x, a.z, a.rate);
    });
    CLOUD_DRIFT.forEach((layer, k) => {
      const veer = layer.veer * RAD;
      const e = moment.drift.e * layer.drift;
      const n = moment.drift.n * layer.drift;
      // Veering is clockwise seen from above: east turns south.
      const de = e * Math.cos(veer) + n * Math.sin(veer);
      const dn = -e * Math.sin(veer) + n * Math.cos(veer);
      // A feature drifting east sits further east as time goes on: the noise is read upwind.
      // Moved by the change since the last frame, at this moment's scale (CloudMotion).
      const last = this.lastOffsets[k];
      const m = this.cloudState.motion[k]!;
      const shape = shapes[k]!;
      if (last) advanceMotion(m, k, -de - last.x, dn - last.z, shape.scale, shape.thickness);
      else advanceMotion(m, k, -de, dn, shape.scale, shape.thickness);
      this.lastOffsets[k] = { x: -de, z: dn };
      env.uCloudUv.value[k]!.set(m.a.x, m.a.z, m.b.x, m.b.z);
      env.uCloudBig.value[k]!.set(m.big.x, m.big.z);
      env.uCloudDrift.value[k]!.set(m.warp.x, m.warp.z, m.small.x, m.small.z);
    });
    env.uCloudBase.value.set(shapes[0]!.base, shapes[1]!.base, shapes[2]!.base);
    env.uCloudThick.value.set(shapes[0]!.thickness, shapes[1]!.thickness, 0);
    env.uCloudScale.value.set(shapes[0]!.scale, shapes[1]!.scale, shapes[2]!.scale);
    env.uCloudForm.value.set(shapes[0]!.form, shapes[1]!.form, 0);
    env.uCloudErode.value.set(shapes[0]!.erosion, shapes[1]!.erosion, 0);
    env.uCloudDensity.value.set(shapes[0]!.density, shapes[1]!.density, 0);
    env.uCloudShadowStrength.value.set(shadowStrength(shapes[0]!), shadowStrength(shapes[1]!), 0);
    env.uCloudOpacity.value.set(0, 0, this.clouds.high.genus === 'cirrostratus' ? 0.35 : 0.55);
    env.uCloudAnvil.value = shapes[0]!.anvil;
    const low = this.clouds.low;
    const overcast = Math.min(c.cloudLow * 0.9 + c.cloudMid * 0.6 + c.cloudHigh * 0.15, 1);

    // Wind and sea: blowing from θ means moving towards θ + 180°; world z points south.
    const to = (c.windFrom + 180) * RAD;
    env.uWind.value.set(Math.sin(to) * c.wind, -Math.cos(to) * c.wind);
    const swellTo = (c.waveFrom + 180) * RAD;
    env.uSwell.value.set(Math.sin(swellTo), -Math.cos(swellTo), c.waveHeight, Math.max(c.wavePeriod, 2));
    env.uWetness.value = moment.wetness;

    // The sky's colours.
    const zenith = this.skyUniforms.uZenith.value;
    const horizon = this.skyUniforms.uHorizon.value;
    skyKeys(this.sun.altitude, zenith, horizon);
    const moonUp = smoothstep(-2, 6, this.moon.altitude) * this.moon.illumination;
    const night = 1 - smoothstep(-12, -4, this.sun.altitude);
    zenith.r += night * moonUp * 0.006;
    zenith.g += night * moonUp * 0.009;
    zenith.b += night * moonUp * 0.02;
    horizon.r += night * (moonUp * 0.01 + 0.006); // the town's glow on the haze
    horizon.g += night * (moonUp * 0.013 + 0.004);
    horizon.b += night * (moonUp * 0.022 + 0.002);
    const grey = luminance(horizon) * 0.8 + luminance(zenith) * 0.2;
    const rainy = Math.min(c.precipitation / 3, 1);
    zenith.lerp(this.tmp.setScalar(grey * 0.95), overcast * 0.85).multiplyScalar(1 - 0.35 * rainy);
    horizon.lerp(this.tmp.setScalar(grey), overcast * 0.85).multiplyScalar(1 - 0.3 * rainy);

    this.skyUniforms.uSunTrue.value.copy(this.sunDir);
    sunlight(this.sun.altitude, this.skyUniforms.uSunDisc.value).multiplyScalar(12);
    this.skyUniforms.uMoonDir.value.copy(this.moonDir);
    const day = smoothstep(-10, 4, this.sun.altitude);
    this.skyUniforms.uMoonBright.value = 1.4 - 1.0 * day;
    this.skyUniforms.uStars.value = (1 - smoothstep(-14, -5, this.sun.altitude)) * (1 - overcast) * (1 - 0.6 * moonUp);
    this.skyUniforms.uHaze.value = Math.min(overcast, 1);

    // The key light: the Sun, or the Moon once the Sun is well down.
    const key = this.look.uSunDirection.value;
    const keyColor = this.look.uSunColor.value;
    if (this.sun.altitude > -3) {
      this.key = 'sun';
      key.copy(this.sunDir);
      sunlight(this.sun.altitude, keyColor).multiplyScalar(2.7 * smoothstep(-3, 2, this.sun.altitude));
    } else if (this.moon.altitude > -2) {
      this.key = 'moon';
      key.copy(this.moonDir);
      keyColor.setRGB(0.62, 0.72, 0.95).multiplyScalar(0.085 * this.moon.illumination ** 1.3 * smoothstep(-2, 4, this.moon.altitude));
    } else {
      this.key = 'none';
      key.set(0, 1, 0);
      keyColor.setRGB(0, 0, 0);
    }
    // Overcast: the light comes from the whole sky instead.
    const ambient = this.look.uSkyColor.value;
    ambient.copy(zenith).multiplyScalar(0.4).add(this.tmp.copy(horizon).multiplyScalar(0.6)).multiplyScalar(1.15 + 0.5 * overcast);
    this.look.uGroundColor.value
      .copy(ambient)
      .multiply(this.tmp.setRGB(0.42, 0.33, 0.24))
      .add(this.tmp.copy(keyColor).multiplyScalar(Math.max(key.y, 0) * 0.04));

    // three's lights, for ordinary meshes, matched to the shaders' (three's diffuse divides by π).
    env.uCloudShadowOn.value = this.cloudsOn ? 1 : 0;
    this.cloudLightAtSpot = this.cloudsOn ? cloudShadow(this.field, this.cloudState, spot.x, spot.y, spot.z, key) : 1;
    this.lights.sun.color.copy(keyColor).multiplyScalar(Math.PI * this.cloudLightAtSpot);
    this.lights.sun.position.copy(key);
    this.lights.hemisphere.color.copy(ambient);
    this.lights.hemisphere.groundColor.copy(this.look.uGroundColor.value);

    // Haze: thicker when it is damp, raining or foggy; the same colour as the horizon.
    const fog = this.scene.fog as THREE.FogExp2;
    const damp = smoothstep(80, 100, c.humidity);
    const foggy = c.code === 45 || c.code === 48 ? 1 : 0;
    fog.density = 0.000045 * (1 + 2 * damp) * (1 + 3 * rainy) * (1 + 14 * foggy);
    fog.color.copy(horizon);
    (this.scene.background as THREE.Color).copy(horizon);

    // Rain or snow, around the camera, slanted by the wind.
    const snow = c.snowfall > 0.02 && c.temperature < 2;
    const falling = Math.max(c.precipitation, snow ? c.snowfall * 10 : 0);
    const r = this.rainUniforms;
    r.uIntensity.value = falling > 0.05 ? Math.min(0.08 + falling / 4, 1) : 0;
    this.rain.visible = r.uIntensity.value > 0 && camera.position.y < (low.genus ? low.base : 1500);
    const speed = snow ? 1.2 : 7.5;
    r.uFall.value.set(env.uWind.value.x * (snow ? 0.8 : 0.35), -speed, env.uWind.value.y * (snow ? 0.8 : 0.35));
    r.uStreak.value = snow ? 0.02 : 0.03;
    this.rainClock = (this.rainClock + dt) % 10_000;
    r.uRainTime.value = this.rainClock;
    r.uRainColor.value.copy(ambient).multiplyScalar(snow ? 1.6 : 0.9).add(this.tmp.copy(keyColor).multiplyScalar(0.1));

    // Everything follows the camera; the noise is read in world space, so nothing slides.
    this.sky.position.copy(camera.position);
    // The volume's box hugs the layers' heights: inside it, its far faces start the march.
    const layers = shapes.slice(0, 2).filter((l) => l.genus);
    this.cloudVolume.visible = this.cloudsOn && layers.length > 0;
    if (layers.length > 0) {
      const bottom = Math.min(...layers.map((l) => l.base));
      const top = Math.max(...layers.map((l) => l.base + l.thickness));
      this.volumeUniforms.uBox.value.set(bottom, top);
      this.cloudVolume.scale.set(CLOUD_SHEET, top - bottom, CLOUD_SHEET);
      this.cloudVolume.position.set(camera.position.x, (top + bottom) / 2, camera.position.z);
      const inside = camera.position.y > bottom && camera.position.y < top;
      this.cloudVolume.material.side = inside ? THREE.BackSide : THREE.FrontSide;
    }
    this.volumeUniforms.uFogColor.value.copy(fog.color);
    this.volumeUniforms.uFogDensity.value = fog.density;
    this.cirrus.visible = this.cloudsOn && this.clouds.high.genus !== null;
    this.cirrus.position.set(camera.position.x, this.clouds.high.base, camera.position.z);
    // Far before near: both sit straight above (or below) the camera, so three's sorting by depth
    // along the view cannot order them (looking a little down, the cirrus sorted nearer and was
    // drawn over the cumulus). The layer further from the camera's height goes first.
    const volumeHeight = this.cloudVolume.position.y;
    const cirrusFirst = Math.abs(this.clouds.high.base - camera.position.y) > Math.abs(volumeHeight - camera.position.y);
    this.cirrus.renderOrder = cirrusFirst ? 2 : 3;
    this.cloudVolume.renderOrder = cirrusFirst ? 3 : 2;
  }

  /** Eye adaptation: brighter exposure as the light fails, so a moonlit night still reads. */
  get exposure(): number {
    const day = smoothstep(-10, 4, this.sun.altitude);
    return 3.2 + (1 - 3.2) * day;
  }

  private skyMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: this.skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vDir = world.xyz - cameraPosition;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: /* glsl */ `
        #include <common>
        ${noiseGLSL}
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uSunTrue;
        uniform vec3 uSunDisc;
        uniform vec3 uMoonDir;
        uniform float uMoonBright;
        uniform float uStars;
        uniform float uHaze;
        varying vec3 vDir;

        // Real angular radii: the Sun 0.27°, the Moon 0.26°; drawn a little larger, as the eye sees them.
        const float SUN_R = 0.0068;
        const float MOON_R = 0.0072;

        void main() {
          vec3 dir = normalize(vDir);
          float up = dir.y;
          vec3 color = mix(uHorizon, uZenith, pow(clamp(up, 0.0, 1.0), 0.5));
          // Below the horizon: the haze, darkening a little.
          if (up < 0.0) color = uHorizon * mix(1.0, 0.75, clamp(-up * 4.0, 0.0, 1.0));

          // The glow around the Sun, wide and warm, weaker through cloud.
          float cs = dot(dir, uSunTrue);
          float glow = pow(max(cs, 0.0), 6.0) * 0.18 + pow(max(cs, 0.0), 80.0) * 0.6;
          color += uSunDisc * 0.06 * glow * (1.0 - 0.8 * uHaze) * smoothstep(-0.12, 0.02, uSunTrue.y);
          float disc = smoothstep(cos(SUN_R * 1.15), cos(SUN_R), cs) * step(0.0, up);
          color += uSunDisc * disc * (1.0 - 0.9 * uHaze);

          // The Moon: a sphere lit by the Sun, so its phase and its tilt are the real ones.
          float cm = dot(dir, uMoonDir);
          if (cm > cos(MOON_R) && up > 0.0) {
            vec3 right = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
            vec3 top = cross(right, uMoonDir);
            vec2 uv = vec2(dot(dir, right), dot(dir, top)) / sin(MOON_R);
            float z = sqrt(max(1.0 - dot(uv, uv), 0.0));
            vec3 normal = right * uv.x + top * uv.y - uMoonDir * z;
            float lit = max(dot(normal, uSunTrue), 0.0);
            float maria = 0.75 + 0.25 * gradientNoise(uv * 2.3 + 4.0, 3u) + 0.12 * gradientNoise(uv * 6.0, 5u);
            float edge = smoothstep(1.0, 0.92, length(uv));
            color = mix(color, color + vec3(0.95, 0.93, 0.88) * lit * maria * uMoonBright, edge * (1.0 - 0.85 * uHaze));
          }

          // Stars: one at most per cell of a fine grid on the sky, twinkling a little.
          if (uStars > 0.01 && up > 0.0) {
            vec3 cell = floor(dir * 420.0);
            uint h = pcg(uint(int(cell.x) + 1000) + pcg(uint(int(cell.y) + 1000) + pcg(uint(int(cell.z) + 1000))));
            float pick = float(h & 1023u) / 1023.0;
            if (pick > 0.985) {
              vec3 centre = (cell + 0.5 + 0.3 * vec3(float((h >> 10) & 15u), float((h >> 14) & 15u), float((h >> 18) & 15u)) / 15.0 - 0.15) / 420.0;
              float d = length(dir - normalize(centre)) * 420.0;
              float bright = pow((pick - 0.985) / 0.015, 3.0) * 3.0 + 0.15;
              color += vec3(0.85, 0.9, 1.0) * bright * smoothstep(0.35, 0.0, d) * uStars * smoothstep(0.0, 0.15, up);
            }
          }
          gl_FragColor = vec4(color, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `
    });
  }

  private cirrusMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
      defines: { SHEET_HALF: (CLOUD_SHEET / 2).toFixed(1) },
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        ...this.env,
        uSunDirection: this.look.uSunDirection,
        uSunColor: this.look.uSunColor,
        uSkyColor: this.look.uSkyColor
      },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        #include <fog_pars_vertex>
        varying vec3 vWorld;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          vec4 mvPosition = viewMatrix * world;
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        #include <fog_pars_fragment>
        ${envGLSL}
        uniform vec3 uSunDirection;
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;
        varying vec3 vWorld;

        void main() {
          #include <logdepthbuf_fragment>
          float t = cloudCut(2, vWorld.xz);
          if (t > 5.0) discard;
          // Streaks of ice: thin, bright, lit through.
          float d = smoothstep(t, t + 0.08, cloudRaw(2, vWorld.xz));
          if (d < 0.004) discard;
          vec3 L = uSunDirection;
          vec3 view = normalize(vWorld - cameraPosition);
          float forward = pow(max(dot(view, L), 0.0), 6.0);
          vec3 color = uSunColor * (max(L.y, 0.0) * 0.8 + forward * 0.6 + 0.1) + uSkyColor * 0.9;
          float fade = 1.0 - smoothstep(SHEET_HALF * 0.6, SHEET_HALF * 0.95, length(vWorld.xz - cameraPosition.xz));
          gl_FragColor = vec4(color, d * uCloudOpacity.z * fade);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `
    });
  }

  /**
   * The low and mid layers as volumes: each pixel marches its ray through the layers it crosses,
   * nearest first, gathering the light the cloud scatters towards the eye (the sun's, through
   * the cloud between, with a forward glow; the sky's from above, the ground's from below) and
   * how much of what is behind it lets through.
   */
  private volumeMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      uniforms: {
        ...this.env,
        ...this.volumeUniforms,
        uSunDirection: this.look.uSunDirection,
        uSunColor: this.look.uSunColor,
        uSkyColor: this.look.uSkyColor,
        uGroundColor: this.look.uGroundColor
      },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying vec3 vWorld;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        ${envGLSL}
        uniform vec3 uSunDirection;
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;
        uniform vec3 uGroundColor;
        uniform vec2 uBox;
        uniform float uReach;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec3 vWorld;

        // Henyey-Greenstein, scaled so scattering evenly is 1.
        float hg(float c, float g) {
          float g2 = g * g;
          return (1.0 - g2) / pow(1.0 + g2 - 2.0 * g * c, 1.5);
        }

        // The light that reaches a point through its layer, towards the light.
        float towardsLight(int layer, vec3 p, vec3 L) {
          float span = max(uCloudThick[layer], 600.0);
          float sum = 0.0;
          float prev = 0.0;
          for (int k = 0; k < 5; k++) {
            float t = span * (k == 0 ? 0.03 : k == 1 ? 0.08 : k == 2 ? 0.16 : k == 3 ? 0.3 : 0.55);
            sum += cloudVolume(layer, p + L * t) * (t - prev);
            prev = t;
          }
          return exp(-sum * uCloudDensity[layer]);
        }

        void march(int layer, float t0, float t1, int steps, vec3 ro, vec3 rd, float jitter,
                   inout vec3 color, inout float T, inout float tSum, inout float wSum) {
          if (t1 <= t0 || uCloudThick[layer] < 1.0) return;
          float dt = (t1 - t0) / float(steps);
          vec3 L = uSunDirection;
          float cosT = dot(rd, L);
          float phase = min(mix(hg(cosT, 0.6), hg(cosT, -0.2), 0.3), 3.0);
          // Light from the sky comes down through the cloud above: deep in a thick deck, little is left.
          float columnDepth = uCloudDensity[layer] * uCloudThick[layer] * 0.03;
          float lightUp = smoothstep(-0.06, 0.03, L.y);
          for (int k = 0; k < 64; k++) {
            if (k >= steps || T < 0.02) break;
            float t = t0 + (float(k) + jitter) * dt;
            vec3 p = ro + rd * t;
            float d = cloudVolume(layer, p);
            if (d <= 0.002) continue;
            float h = clamp((p.y - uCloudBase[layer]) / max(uCloudThick[layer], 1.0), 0.0, 1.0);
            // Dark edges where the cloud is thin and the light has nothing to scatter off yet.
            float powder = 1.0 - 0.6 * exp(-d * 4.0);
            vec3 sun = uSunColor * towardsLight(layer, p, L) * phase * powder * lightUp * 0.55;
            vec3 ambient = uSkyColor * exp(-columnDepth * (1.0 - h)) * 0.8 + uGroundColor * (1.0 - h) * 0.25;
            float a = 1.0 - exp(-d * uCloudDensity[layer] * dt);
            color += T * a * (sun + ambient);
            tSum += T * a * t;
            wSum += T * a;
            T *= 1.0 - a;
          }
        }

        // The stretch of the ray inside a layer's heights, within [lo, hi].
        vec2 band(int layer, vec3 ro, vec3 rd, float lo, float hi) {
          float b0 = uCloudBase[layer];
          float b1 = b0 + uCloudThick[layer];
          if (abs(rd.y) < 1e-5) return ro.y > b0 && ro.y < b1 ? vec2(lo, hi) : vec2(1.0, 0.0);
          float ta = (b0 - ro.y) / rd.y;
          float tb = (b1 - ro.y) / rd.y;
          return vec2(max(min(ta, tb), lo), min(max(ta, tb), hi));
        }

        void main() {
          #include <logdepthbuf_fragment>
          vec3 ro = cameraPosition;
          vec3 rd = normalize(vWorld - ro);
          bool inside = ro.y > uBox.x && ro.y < uBox.y;
          float start = inside ? 0.0 : distance(vWorld, ro);
          float exitY = rd.y > 1e-5 ? (uBox.y - ro.y) / rd.y : rd.y < -1e-5 ? (uBox.x - ro.y) / rd.y : 1e9;
          // Beyond 30 km the haze has the clouds anyway: the steps go where they show.
          float end = min(min(exitY, uReach / max(length(rd.xz), 1e-4)), 30000.0);
          // A different start in each pixel (interleaved gradient noise) turns step banding into a
          // fine pattern; plain random starts read as grain inside dense cloud.
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

          vec3 color = vec3(0.0);
          float T = 1.0;
          float tSum = 0.0;
          float wSum = 0.0;
          vec2 a = band(0, ro, rd, start, end);
          vec2 b = band(1, ro, rd, start, end);
          if (a.x <= b.x) {
            march(0, a.x, a.y, uCloudThick.x > 2500.0 ? 64 : 48, ro, rd, jitter, color, T, tSum, wSum);
            march(1, b.x, b.y, 24, ro, rd, jitter, color, T, tSum, wSum);
          } else {
            march(1, b.x, b.y, 24, ro, rd, jitter, color, T, tSum, wSum);
            march(0, a.x, a.y, uCloudThick.x > 2500.0 ? 64 : 48, ro, rd, jitter, color, T, tSum, wSum);
          }
          float alpha = 1.0 - T;
          if (alpha < 0.003) discard;
          // Haze between the eye and the cloud, and a soft end where the box does.
          float dist = wSum > 0.0 ? tSum / wSum : start;
          float haze = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
          color = mix(color, uFogColor * alpha, haze);
          float fade = 1.0 - smoothstep(uReach * 0.6, uReach * 0.95, dist * length(rd.xz));
          gl_FragColor = vec4(color * fade, alpha * fade);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `
    });
  }

  private createRain(): THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial> {
    const g = new THREE.BufferGeometry();
    const seeds = new Float32Array(RAIN_DROPS * 2 * 4);
    const ends = new Float32Array(RAIN_DROPS * 2);
    let s = 99;
    const random = () => ((s = (Math.imul(s, 1_103_515_245) + 12_345) >>> 0) / 2 ** 32);
    for (let k = 0; k < RAIN_DROPS; k++) {
      const seed = [random(), random(), random(), random()];
      seeds.set(seed, k * 8);
      seeds.set(seed, k * 8 + 4);
      ends[k * 2 + 1] = 1;
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAIN_DROPS * 2 * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    g.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
    const rain = new THREE.LineSegments(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { ...this.rainUniforms, uBox: { value: RAIN_BOX } },
        vertexShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          attribute vec4 aSeed;
          attribute float aEnd;
          uniform vec3 uBox;
          uniform vec3 uFall;
          uniform float uStreak;
          uniform float uRainTime;
          uniform float uIntensity;
          varying float vShow;
          void main() {
            // Each drop falls through a box that wraps around the camera, so the rain never runs out.
            vec3 p = aSeed.xyz * uBox + uFall * uRainTime * (0.85 + 0.3 * aSeed.w);
            p = mod(p - cameraPosition, uBox) - uBox * 0.5 + cameraPosition;
            p -= uFall * uStreak * aEnd;
            vShow = step(aSeed.w, uIntensity);
            vec4 mvPosition = viewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mvPosition;
            #include <logdepthbuf_vertex>
          }
        `,
        fragmentShader: /* glsl */ `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          uniform vec3 uRainColor;
          varying float vShow;
          void main() {
            #include <logdepthbuf_fragment>
            if (vShow < 0.5) discard;
            gl_FragColor = vec4(uRainColor, 0.32);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `
      })
    );
    rain.frustumCulled = false;
    rain.visible = false;
    return rain;
  }
}
