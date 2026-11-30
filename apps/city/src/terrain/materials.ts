/**
 * Terrain and water shading. Lighting is one sun plus sky and ground bounce, computed here rather
 * than through three's lights so the height function runs in the same shader. Colours are linear;
 * three's tone mapping, colour space and fog chunks finish them.
 *
 * Uniform objects are shared, never merged: UniformsUtils.merge would clone the textures.
 */
import * as THREE from 'three';

import { envGLSL, type EnvUniforms } from '../sky/env.ts';
import { sunShadowGLSL, type SunShadowUniforms } from '../sun-shadow.ts';
import type { TerrainGPU } from './gpu.ts';
import { surfaceGLSL } from './surface.ts';

export interface Look {
  uSunDirection: THREE.IUniform<THREE.Vector3>;
  uSunColor: THREE.IUniform<THREE.Color>;
  uSkyColor: THREE.IUniform<THREE.Color>;
  uGroundColor: THREE.IUniform<THREE.Color>;
  uWaterLevel: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
  uHalf: THREE.IUniform<number>;
  /** Vertical exaggeration, for reading a flat place: 1 is true scale. */
  uRelief: THREE.IUniform<number>;
}

export function createLook(areaSize: number): Look {
  return {
    // A low afternoon sun from the south-west: grazing light is what makes gentle relief read.
    uSunDirection: { value: new THREE.Vector3(-0.62, 0.42, 0.66).normalize() },
    uSunColor: { value: new THREE.Color(1.0, 0.92, 0.8).multiplyScalar(2.4) },
    uSkyColor: { value: new THREE.Color(0.52, 0.66, 0.86) },
    uGroundColor: { value: new THREE.Color(0.24, 0.21, 0.17) },
    uWaterLevel: { value: 0.4 },
    uTime: { value: 0 },
    uHalf: { value: areaSize / 2 },
    uRelief: { value: 1 }
  };
}

const lookGLSL = /* glsl */ `
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform float uWaterLevel;
uniform float uTime;
uniform float uHalf;
uniform float uRelief;
`;

export interface TerrainDebug {
  /** The editor's brush: world x, z, radius, and 1 when shown. */
  uBrush: THREE.IUniform<THREE.Vector4>;
  tOrtho: THREE.IUniform<THREE.Texture | null>;
  uOrthoOn: THREE.IUniform<number>;
  uLodTint: THREE.IUniform<number>;
  uPatchTint: THREE.IUniform<number>;
}

export function createTerrainDebug(): TerrainDebug {
  return {
    uBrush: { value: new THREE.Vector4(0, 0, 10, 0) },
    tOrtho: { value: null },
    uOrthoOn: { value: 0 },
    uLodTint: { value: 0 },
    uPatchTint: { value: 0 }
  };
}

export function createTerrainMaterial(
  gpu: TerrainGPU,
  look: Look,
  debug: TerrainDebug,
  shadow: SunShadowUniforms,
  env: EnvUniforms
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...gpu.uniforms,
      ...look,
      ...debug,
      ...shadow,
      ...env,
      uGrid: { value: 32 },
      // Tunnel portals (roads.ts): the hillside opened down to the road, in boxes along the tunnel.
      uHoleA: { value: Array.from({ length: 24 }, () => new THREE.Vector4()) },
      uHoleB: { value: Array.from({ length: 24 }, () => new THREE.Vector4()) },
      uHoleCount: { value: 0 }
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      #include <fog_pars_vertex>
      ${gpu.glsl}
      ${lookGLSL}
      uniform float uGrid;
      uniform vec3 uLodEye;   // camera x, height above the ground under it, camera z
      attribute vec4 aNode;   // e0, n0, side, range
      attribute vec4 aMeta;   // mid height, depth
      varying vec2 vArea;
      varying vec3 vNormalW;
      varying float vDepth;
      varying float vMorph;
      varying float vHeight;

      void main() {
        vec2 grid = position.xz * uGrid;
        float quad = aNode.z / uGrid;
        vec2 area = aNode.xy + grid * quad;
        // The same eye distance the node selection used (lod.ts), so the levels' edges meet.
        float dist = length(vec3(area.x - uHalf - uLodEye.x, uLodEye.y, uHalf - area.y - uLodEye.z));
        float range = aNode.w;
        float morph = clamp((dist - 0.7 * range) / (0.3 * range), 0.0, 1.0);
        // Odd vertices slide onto the even ones: the parent's grid, reached at the range's edge.
        area -= fract(grid * 0.5) * 2.0 * quad * morph;

        float h = terrainHeight(area);
        float eps = quad * (1.0 + morph);
        float hl = terrainHeight(area - vec2(eps, 0.0));
        float hr = terrainHeight(area + vec2(eps, 0.0));
        float hd = terrainHeight(area - vec2(0.0, eps));
        float hu = terrainHeight(area + vec2(0.0, eps));
        vNormalW = normalize(vec3((hl - hr) * uRelief / (2.0 * eps), 1.0, (hu - hd) * uRelief / (2.0 * eps)));
        vArea = area;
        vDepth = aMeta.y;
        vMorph = morph;
        vHeight = h;

        vec4 mvPosition = viewMatrix * vec4(area.x - uHalf, h * uRelief, uHalf - area.y, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      #include <fog_pars_fragment>
      ${gpu.glsl}
      ${lookGLSL}
      ${sunShadowGLSL}
      ${envGLSL}
      ${surfaceGLSL}
      uniform sampler2D tOrtho;
      uniform float uOrthoOn;
      uniform float uLodTint;
      uniform float uPatchTint;
      uniform vec4 uBrush;
      uniform vec4 uHoleA[24];
      uniform vec4 uHoleB[24];
      uniform int uHoleCount;
      varying vec2 vArea;
      varying vec3 vNormalW;
      varying float vDepth;
      varying float vMorph;
      varying float vHeight;

      vec3 classColor(int c, float h, float slope, vec2 p) {
        vec3 mud = vec3(0.09, 0.075, 0.055);
        vec3 sand = vec3(0.30, 0.25, 0.17);
        vec3 grass = vec3(0.075, 0.115, 0.04);
        vec3 field = vec3(0.15, 0.15, 0.07);
        vec3 rock = vec3(0.17, 0.155, 0.14);
        if (c == 0) return mix(mud, sand * 0.7, smoothstep(-6.0, -1.0, h));
        if (c == 1) return mix(mud * 1.4, sand, smoothstep(0.0, 2.5, h));
        if (c == 3) return rock;
        // Patchy fields: two broad noise layers, so the land is not one flat green.
        float patchy = gradientNoise(p / 230.0, 7u) + 0.5 * gradientNoise(p / 55.0, 8u);
        vec3 land = mix(grass, field, clamp(0.5 + patchy, 0.0, 1.0));
        return land * mix(1.0, 0.75, smoothstep(0.15, 0.5, slope));
      }

      vec3 levelTint(float d) {
        return mix(vec3(1.0, 0.35, 0.3), vec3(0.3, 0.6, 1.0), fract(d * 0.37));
      }

      void main() {
        #include <logdepthbuf_fragment>
        // The map is the disc inside the stored square.
        if (length(vArea - vec2(uHalf)) > uHalf) discard;
        // A tunnel's portal: the hill opened over its first metres, down to the road.
        for (int k = 0; k < 24; k++) {
          if (k >= uHoleCount) break;
          vec2 d = vArea - uHoleA[k].xy;
          float along = dot(d, uHoleA[k].zw);
          float across = dot(d, vec2(-uHoleA[k].w, uHoleA[k].z));
          if (abs(along) < uHoleB[k].x && abs(across) < uHoleB[k].y && vHeight > uHoleB[k].z) discard;
        }
        vec3 n = normalize(vNormalW);
        float slope = 1.0 - n.y;
        // Painted by hand: the nearest metre's surface, looked up a little off the pixel so its
        // edge frays like ground rather than stepping along the metre grid.
        int painted = paintedSurface(vArea + 0.6 * vec2(gradientNoise(vArea * 0.7, 21u), gradientNoise(vArea * 0.7, 22u)));
        vec3 albedo = uOrthoOn > 0.5
          ? texture(tOrtho, vArea / AREA_SIZE).rgb
          : painted > 1
            ? surfaceColor(painted, vArea, slope)
            : classColor(groundClass(vArea), vHeight, slope, vArea);

        // Wet just above the waterline, as the tide leaves it, where the sea gets in at all.
        float still = bodyAt(vArea);
        float level = still > -999.0 ? still : uWaterLevel;
        float reached = still > -999.0 ? 1.0 : step(spillAt(vArea), uWaterLevel);
        float wet = (1.0 - smoothstep(level, level + 0.8, vHeight)) * reached;
        // And everywhere after rain, the flat ground more than the slopes.
        wet = max(wet, uWetness * (1.0 - smoothstep(0.1, 0.5, slope)) * 0.8);
        albedo *= mix(1.0, 0.6, wet);

        vec3 world = vec3(vArea.x - uHalf, vHeight * uRelief, uHalf - vArea.y);
        float sun = max(dot(n, uSunDirection), 0.0);
        sun *= sunShadow(world) * cloudShadow(world, uSunDirection);
        vec3 ambient = mix(uGroundColor, uSkyColor, n.y * 0.5 + 0.5) * 0.8;
        vec3 color = albedo * (ambient + uSunColor * sun);

        if (uLodTint > 0.5) color = mix(color, levelTint(vDepth) * (0.6 + 0.4 * sun), 0.45 + 0.2 * vMorph);
        if (uPatchTint > 0.5 && patchIndex(vArea) >= 0) color = mix(color, vec3(1.0, 0.25, 0.05), 0.4);
        if (uBrush.w > 0.5) {
          // The brush: a ring at its rim and a faint wash inside, stronger where it bites most.
          float d = distance(world.xz, uBrush.xy);
          float r = uBrush.z;
          float width = max(0.12, r * 0.02);
          float ring = 1.0 - smoothstep(0.0, width, abs(d - r));
          float inside = 1.0 - smoothstep(0.0, r, d);
          vec3 tint = vec3(1.0, 0.62, 0.15);
          color = mix(color, tint * max(0.4, sun + 0.3), max(ring * 0.85, inside * inside * 0.18));
        }

        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `
  });
}

/**
 * The water: the sea, a flat plane at the tide's level over the area; or, with `still`, the still
 * water bodies, a quad per level whose height comes from its `aLevel` attribute. Depth comes from
 * the terrain function, so the shallows read through and the waterline needs no geometry.
 */
export function createWaterMaterial(gpu: TerrainGPU, look: Look, env: EnvUniforms, still = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: still ? { STILL: 1 } : {},
    fog: true,
    transparent: true,
    depthWrite: false,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...gpu.uniforms,
      ...look,
      ...env
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      #include <fog_pars_vertex>
      ${lookGLSL}
      varying vec3 vWorld;
      varying float vLevel;
      #ifdef STILL
      attribute float aLevel;
      #endif
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        #ifdef STILL
        vLevel = aLevel;
        #else
        vLevel = uWaterLevel;
        #endif
        world.y = vLevel * uRelief;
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
      ${gpu.glsl}
      ${lookGLSL}
      ${envGLSL}
      varying vec3 vWorld;
      varying float vLevel;

      // One train of waves: its direction (unit, world x z), wavenumber (rad/m) and slope.
      // Deep-water waves travel at sqrt(g / k).
      vec2 train(vec2 p, vec2 dir, float k, float slope, float t) {
        return dir * slope * cos(dot(p, dir) * k - sqrt(9.81 * k) * t);
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec2 area = vec2(vWorld.x + uHalf, uHalf - vWorld.z);
        if (length(area - vec2(uHalf)) > uHalf) discard;
        vec2 clamped = clamp(area, vec2(0.0), vec2(AREA_SIZE - 1.0));
        float ground = baseAt(clamped) + editAt(clamped).x;
        if (uPatchOn > 0.5) ground += patchAt(clamped);
        float depth = vLevel - ground;
        #ifdef STILL
        // Only in the cells of this body (a level per body).
        if (depth <= 0.0 || abs(bodyAt(clamped) - vLevel) > 0.02) discard;
        #else
        // Dry where the ground is above the sea, where a dike or a quay keeps the sea out, and in
        // the still water behind locks.
        if (depth <= 0.0 || uWaterLevel <= spillAt(area) || bodyAt(clamped) > -999.0) discard;
        #endif

        // Chop raised by the wind, running downwind, and the swell from the open sea where it is
        // deep enough to carry it. Faded with distance, where they would only shimmer as moiré.
        vec2 p = vWorld.xz;
        float t = uTime;
        float near = 1.0 - smoothstep(150.0, 1500.0, distance(cameraPosition, vWorld));
        float windSpeed = length(uWind);
        vec2 wd = windSpeed > 0.05 ? uWind / windSpeed : vec2(1.0, 0.0);
        vec2 across = vec2(-wd.y, wd.x);
        float chop = 0.004 + 0.0045 * windSpeed;
        vec2 slope = train(p, wd, 0.55, chop, t)
          + train(p, normalize(wd + 0.6 * across), 0.9, chop * 0.6, t)
          + train(p, normalize(wd - 0.5 * across), 1.45, chop * 0.45, t)
          + train(p, normalize(wd + 0.25 * across), 2.3, chop * 0.3, t);
        float omega = 6.2831853 / uSwell.w;
        float swellK = omega * omega / 9.81;
        slope += uSwell.xy * (min(uSwell.z, 5.0) * 0.5 * swellK) * cos(dot(p, uSwell.xy) * swellK - omega * t)
          * smoothstep(1.0, 8.0, depth);
        slope *= near;
        vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
        vec3 view = normalize(cameraPosition - vWorld);
        float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(n, view), 0.0), 5.0);

        // The Loire is silty: brown-green in the shallows, darker where deep.
        vec3 shallow = vec3(0.20, 0.17, 0.10);
        vec3 deep = vec3(0.05, 0.065, 0.055);
        float light = dot(uSkyColor, vec3(0.2126, 0.7152, 0.0722)) * 0.9
          + dot(uSunColor, vec3(0.2126, 0.7152, 0.0722)) * max(uSunDirection.y, 0.0) * 0.35;
        vec3 body = mix(shallow, deep, smoothstep(0.0, 10.0, depth)) * light * 1.6;
        vec3 sky = uSkyColor * 1.1;
        // The sun's image: a disc about its own size (half a degree) on calm water, and a path of
        // glitter where the chop's small facets catch it, wider as the wind rises. Near, the
        // glitter sparkles; far, where single facets are smaller than a pixel, it is their average.
        float toSun = max(dot(reflect(-uSunDirection, n), view), 0.0);
        float windy = clamp(windSpeed / 12.0, 0.0, 1.0);
        float disc = smoothstep(0.99996, 0.99999, toSun) * 30.0 * (1.0 - smoothstep(1.5, 5.0, windSpeed));
        float path = pow(toSun, mix(900.0, 120.0, windy));
        float facets = smoothstep(0.42, 0.62, gradientNoise(p * 2.3 + vec2(t * 0.9, -t * 0.6), 9u) + 0.35 * gradientNoise(p * 7.1 - t, 10u));
        // Far, the facets' average: a broad soft sheen spread by the wave slopes (Cox and Munk's
        // slope spread for this wind), kept dim so it reads as glare on the water, not a second sun.
        vec3 halfway = normalize(uSunDirection + view);
        float cosB = max(halfway.y, 0.05);
        float spread = 0.003 + 0.00512 * max(windSpeed, 1.0);
        float slopes = exp(-(1.0 - cosB * cosB) / (cosB * cosB * spread)) / (3.14159 * spread);
        float facing = 0.02 + 0.98 * pow(1.0 - max(dot(view, halfway), 0.0), 5.0);
        float sheen = 0.3 * facing * slopes / (4.0 * max(view.y, 0.08) * cosB * cosB * cosB * cosB);
        float glitter = mix(sheen, path * facets * 6.0, near);
        float spec = (disc + glitter) * cloudShadow(vWorld, uSunDirection);
        vec3 color = mix(body, sky, fresnel) + uSunColor * spec;
        float alpha = clamp(smoothstep(0.0, 1.5, depth) * 0.9 + fresnel, 0.15, 1.0);

        gl_FragColor = vec4(color, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `
  });
}
