import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { RENDER } from '../config/gameConfig';

/**
 * Owns the renderer, scene, sky, image-based lighting and the sun.
 * The sun's shadow camera follows the bike so a small, sharp shadow map covers the action.
 */
export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly sun: THREE.DirectionalLight;
  readonly sunDir = new THREE.Vector3();
  private readonly sky: Sky;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private readonly shadowSize: number;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    const mobile = window.matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? RENDER.mobileMaxPixelRatio : RENDER.maxPixelRatio));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = RENDER.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    // Late-afternoon desert sun.
    // Sun ahead of the camera and on its side of the track, so the visible side of the bike is lit.
    const elevation = THREE.MathUtils.degToRad(24);
    this.sunDir.set(0.55, Math.sin(elevation), 0.62).normalize();

    this.sky = new Sky();
    this.sky.scale.setScalar(4500);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 6;
    u.rayleigh.value = 1.6;
    u.mieCoefficient.value = 0.006;
    u.mieDirectionalG.value = 0.86;
    u.sunPosition.value.copy(this.sunDir).multiplyScalar(4000);
    if (u.cloudCoverage) u.cloudCoverage.value = 0.32;
    if (u.cloudDensity) u.cloudDensity.value = 0.35;
    this.scene.add(this.sky);

    this.scene.fog = new THREE.FogExp2(0xe3c7a4, RENDER.fogDensity);

    // Image-based lighting from the sky for metals and clear-coat paint.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(4500);
    Object.assign(envSky.material.uniforms.turbidity, { value: 6 });
    envSky.material.uniforms.rayleigh.value = 1.6;
    envSky.material.uniforms.sunPosition.value.copy(this.sunDir).multiplyScalar(4000);
    if (envSky.material.uniforms.cloudCoverage) envSky.material.uniforms.cloudCoverage.value = 0;
    envScene.add(envSky);
    // Warm ground bounce in the environment map.
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshBasicMaterial({ color: 0x8a6440 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -10;
    envScene.add(ground);
    this.envTarget = pmrem.fromScene(envScene, 0.02);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.55;
    ground.geometry.dispose();
    (ground.material as THREE.Material).dispose();
    envSky.geometry.dispose();
    envSky.material.dispose();
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xb8d4ff, 0x8a5a32, 0.45);
    this.scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xffdcae, 3.1);
    this.sun.castShadow = true;
    this.shadowSize = mobile ? RENDER.mobileShadowMapSize : RENDER.shadowMapSize;
    this.sun.shadow.mapSize.set(this.shadowSize, this.shadowSize);
    const e = RENDER.shadowExtent;
    Object.assign(this.sun.shadow.camera, { left: -e, right: e, top: e, bottom: -e, near: 1, far: 160 });
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 2;
    this.scene.add(this.sun, this.sun.target);
  }

  get maxAnisotropy() {
    return Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
  }

  /** Keep the shadow frustum centred just ahead of the bike; snap to texels to avoid shimmering. */
  followShadow(x: number, y: number) {
    const e = RENDER.shadowExtent;
    const texel = (2 * e) / this.shadowSize;
    const cx = Math.round((x + 8) / texel) * texel;
    const cy = Math.round(y / texel) * texel;
    this.sun.target.position.set(cx, cy, 0);
    this.sun.position.set(cx + this.sunDir.x * 80, cy + this.sunDir.y * 80, this.sunDir.z * 80);
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h);
  }

  render(camera: THREE.Camera) {
    // The sky dome follows the camera so it's never clipped.
    this.sky.position.copy(camera.position);
    this.renderer.render(this.scene, camera);
  }

  dispose() {
    this.envTarget?.dispose();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.renderer.dispose();
  }
}
