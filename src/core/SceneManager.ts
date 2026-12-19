import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { RENDER } from '../config/gameConfig';
import type { Theme } from '../config/themes';

/**
 * Owns the renderer, scene, sky, image-based lighting and the sun. `applyTheme` sets them up for a
 * level's landscape (sun angle and colour, sky, fog, ambient light, reflections).
 * The sun's shadow camera follows the bike so a small, sharp shadow map covers the action.
 */
export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly sun: THREE.DirectionalLight;
  readonly sunDir = new THREE.Vector3();
  private readonly sky: Sky;
  private readonly hemi: THREE.HemisphereLight;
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

    this.sky = new Sky();
    this.sky.scale.setScalar(4500);
    this.scene.add(this.sky);
    this.scene.fog = new THREE.FogExp2(0xffffff, RENDER.fogDensity);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 0.45);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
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

  applyTheme(theme: Theme) {
    const t = theme.sky;
    const elevation = THREE.MathUtils.degToRad(t.elevation);
    // Sun ahead of the camera and on its side of the track, so the visible side of the bike is lit.
    this.sunDir.set(t.dirX, Math.sin(elevation), t.dirZ).normalize();
    const setSky = (sky: Sky, clouds: boolean) => {
      const u = sky.material.uniforms;
      u.turbidity.value = t.turbidity;
      u.rayleigh.value = t.rayleigh;
      // The environment sky keeps the shader's default haze (as Phase 1 did); only the visible sky uses the theme's.
      if (clouds) {
        u.mieCoefficient.value = t.mieCoefficient;
        u.mieDirectionalG.value = t.mieDirectionalG;
      }
      u.sunPosition.value.copy(this.sunDir).multiplyScalar(4000);
      if (u.cloudCoverage) u.cloudCoverage.value = clouds ? t.cloudCoverage : 0;
      if (u.cloudDensity) u.cloudDensity.value = t.cloudDensity;
    };
    setSky(this.sky, true);
    this.renderer.toneMappingExposure = theme.exposure;
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.setHex(theme.fog.color);
    fog.density = theme.fog.density;
    this.hemi.color.setHex(theme.hemi.sky);
    this.hemi.groundColor.setHex(theme.hemi.ground);
    this.hemi.intensity = theme.hemi.intensity;
    this.sun.color.setHex(theme.sun.color);
    this.sun.intensity = theme.sun.intensity;

    // Image-based lighting from the sky (no clouds) over the landscape's ground colour.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(4500);
    setSky(envSky, false);
    envScene.add(envSky);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshBasicMaterial({ color: theme.envGround }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -10;
    envScene.add(ground);
    this.envTarget?.dispose();
    this.envTarget = pmrem.fromScene(envScene, 0.02);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = theme.envIntensity;
    ground.geometry.dispose();
    (ground.material as THREE.Material).dispose();
    envSky.geometry.dispose();
    envSky.material.dispose();
    pmrem.dispose();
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
