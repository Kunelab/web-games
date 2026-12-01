/**
 * The weather's uniforms that ground, water and sky shaders read: the cloud layers (their field,
 * kind and shape, for drawing them and their shadows), the wind, the swell and how wet the ground is.
 */
import * as THREE from 'three';

import { cloudGLSL, COVER_HOURS, cutTable, DETAIL_SIZE, WEATHER_SIZE } from './clouds.ts';

export interface EnvUniforms {
  tCloudWeather: THREE.IUniform<THREE.Texture>;
  tCloudDetail: THREE.IUniform<THREE.Texture>;
  uCloudUv: THREE.IUniform<THREE.Vector4[]>;
  uCloudBig: THREE.IUniform<THREE.Vector2[]>;
  uCloudDrift: THREE.IUniform<THREE.Vector4[]>;
  /** Cover per layer at each hour around now (clouds.ts, COVER_HOURS). */
  uCoverSeries: THREE.IUniform<Float32Array>;
  uCloudCuts: THREE.IUniform<Float32Array>;
  /** Per layer: where the air moves (x, z) and hours per metre. */
  uCloudAdvect: THREE.IUniform<THREE.Vector3[]>;
  uCloudBase: THREE.IUniform<THREE.Vector3>;
  uCloudThick: THREE.IUniform<THREE.Vector3>;
  uCloudScale: THREE.IUniform<THREE.Vector3>;
  uCloudForm: THREE.IUniform<THREE.Vector3>;
  uCloudErode: THREE.IUniform<THREE.Vector3>;
  uCloudDensity: THREE.IUniform<THREE.Vector3>;
  uCloudShadowStrength: THREE.IUniform<THREE.Vector3>;
  /** Opacity of the high, flat layer (cirrus). */
  uCloudOpacity: THREE.IUniform<THREE.Vector3>;
  uCloudAnvil: THREE.IUniform<number>;
  uCloudShadowOn: THREE.IUniform<number>;
  /** Where the 10 m wind blows to, world x and z, m/s. */
  uWind: THREE.IUniform<THREE.Vector2>;
  /** The swell: where it travels to (world x, z), its height (m) and period (s). */
  uSwell: THREE.IUniform<THREE.Vector4>;
  /** 0 dry to 1 soaked, from the last hours' rain. */
  uWetness: THREE.IUniform<number>;
}

export function createEnvUniforms(weather: Uint8Array, detail: Uint8Array): EnvUniforms {
  const field = new THREE.DataTexture(weather, WEATHER_SIZE, WEATHER_SIZE, THREE.RedFormat, THREE.UnsignedByteType);
  field.wrapS = field.wrapT = THREE.RepeatWrapping;
  field.magFilter = THREE.LinearFilter;
  field.minFilter = THREE.LinearFilter;
  field.generateMipmaps = false;
  field.unpackAlignment = 1;
  field.needsUpdate = true;
  const billows = new THREE.Data3DTexture(detail, DETAIL_SIZE, DETAIL_SIZE, DETAIL_SIZE);
  billows.format = THREE.RedFormat;
  billows.type = THREE.UnsignedByteType;
  billows.wrapS = billows.wrapT = billows.wrapR = THREE.RepeatWrapping;
  billows.magFilter = THREE.LinearFilter;
  billows.minFilter = THREE.LinearFilter;
  billows.generateMipmaps = false;
  billows.unpackAlignment = 1;
  billows.needsUpdate = true;
  const v3 = () => new THREE.Vector3();
  return {
    tCloudWeather: { value: field },
    tCloudDetail: { value: billows },
    uCloudUv: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
    uCloudBig: { value: [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()] },
    uCloudDrift: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
    uCoverSeries: { value: new Float32Array((2 * COVER_HOURS + 1) * 3) },
    uCloudCuts: { value: cutTable(weather) },
    uCloudAdvect: { value: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 0)] },
    uCloudBase: { value: v3() },
    uCloudThick: { value: v3() },
    uCloudScale: { value: new THREE.Vector3(2000, 2000, 9000) },
    uCloudForm: { value: v3() },
    uCloudErode: { value: v3() },
    uCloudDensity: { value: v3() },
    uCloudShadowStrength: { value: v3() },
    uCloudOpacity: { value: v3() },
    uCloudAnvil: { value: 0 },
    uCloudShadowOn: { value: 1 },
    uWind: { value: new THREE.Vector2(3, 0) },
    uSwell: { value: new THREE.Vector4(1, 0, 0.5, 8) },
    uWetness: { value: 0 }
  };
}

/** Needs noiseGLSL before it (for the shaders that also use it). */
export const envGLSL = /* glsl */ `
${cloudGLSL}
uniform vec2 uWind;
uniform vec4 uSwell;
uniform float uWetness;
`;
