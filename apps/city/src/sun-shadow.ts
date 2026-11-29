/**
 * The sun's shadow on the ground, for the few things that stand on it. One depth map, fitted to
 * the casters as the sun sees them and redrawn only when they move; the terrain shader looks it up
 * through sunShadowGLSL. Casters are the meshes on SHADOW_LAYER; the terrain itself casts nothing.
 */
import * as THREE from 'three';

export const SHADOW_LAYER = 1;
const SIZE = 2048;
/** How far behind the casters, along the sun's rays, the ground can still be in their shadow. */
const REACH = 3000;
/** Depth bias in metres: enough for the depth map's precision, small enough to keep contact. */
const BIAS = 0.03;

export interface SunShadowUniforms {
  tSunShadow: THREE.IUniform<THREE.Texture | null>;
  uSunShadowMatrix: THREE.IUniform<THREE.Matrix4>;
  uSunShadowOn: THREE.IUniform<number>;
  uSunShadowBias: THREE.IUniform<number>;
}

export const sunShadowGLSL = /* glsl */ `
uniform sampler2D tSunShadow;
uniform mat4 uSunShadowMatrix;
uniform float uSunShadowOn;
uniform float uSunShadowBias;

// 1 in sunlight, 0 in shadow; nine taps soften the edge over a few texels.
float sunShadow(vec3 world) {
  if (uSunShadowOn < 0.5) return 1.0;
  vec3 p = (uSunShadowMatrix * vec4(world, 1.0)).xyz;
  if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 1.0;
  vec2 texel = 1.0 / vec2(textureSize(tSunShadow, 0));
  float lit = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      lit += step(p.z - uSunShadowBias, texture(tSunShadow, p.xy + vec2(x, y) * texel).r);
    }
  }
  return lit / 9.0;
}
`;

/** Clip space to texture space. */
const TO_TEXTURE = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

export class SunShadow {
  readonly uniforms: SunShadowUniforms;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly camera = new THREE.OrthographicCamera();
  private readonly casterMaterial = new THREE.MeshBasicMaterial({ colorWrite: false });

  /** `sunDirection` points towards the sun and is read on every update. */
  constructor(private readonly sunDirection: THREE.Vector3) {
    this.target = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthTexture: new THREE.DepthTexture(SIZE, SIZE) });
    this.camera.layers.set(SHADOW_LAYER);
    this.uniforms = {
      tSunShadow: { value: this.target.depthTexture },
      uSunShadowMatrix: { value: new THREE.Matrix4() },
      uSunShadowOn: { value: 0 },
      uSunShadowBias: { value: 0 }
    };
  }

  /** Draws the casters' depth as the sun sees them; `box` must hold them all. */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, box: THREE.Box3): void {
    const cam = this.camera;
    const centre = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    cam.position.copy(centre).addScaledVector(this.sunDirection, radius + 10);
    cam.up.set(0, 1, 0);
    cam.lookAt(centre);
    cam.updateMatrixWorld();

    // The frustum is the box's corners seen from the sun, stretched back to the ground behind.
    const seen = new THREE.Box3();
    const corner = new THREE.Vector3();
    for (let k = 0; k < 8; k++) {
      corner.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z);
      seen.expandByPoint(corner.applyMatrix4(cam.matrixWorldInverse));
    }
    cam.left = seen.min.x - 1;
    cam.right = seen.max.x + 1;
    cam.bottom = seen.min.y - 1;
    cam.top = seen.max.y + 1;
    cam.near = Math.max(-seen.max.z - 1, 0.1);
    cam.far = -seen.min.z + REACH;
    cam.updateProjectionMatrix();

    const previousTarget = renderer.getRenderTarget();
    const previousOverride = scene.overrideMaterial;
    scene.overrideMaterial = this.casterMaterial;
    renderer.setRenderTarget(this.target);
    renderer.render(scene, cam);
    renderer.setRenderTarget(previousTarget);
    scene.overrideMaterial = previousOverride;

    this.uniforms.uSunShadowMatrix.value.copy(TO_TEXTURE).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    this.uniforms.uSunShadowBias.value = BIAS / (cam.far - cam.near);
  }
}
