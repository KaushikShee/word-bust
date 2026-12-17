import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { COLORS, LANE } from './config';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const approach = (cur: number, target: number, rate: number, dt: number) =>
  cur + (target - cur) * (1 - Math.exp(-rate * dt));

/**
 * Studio Kiln: a dark graphite room lit by one overhead softbox.
 * The streak ("charge") dims the room and floods it with volt light.
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  /** 0..1 streak charge. */
  glow = 0;
  /** 0..1 danger as the front word nears the keyboard. */
  danger = 0;

  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private hemi: THREE.HemisphereLight;
  private softbox: THREE.SpotLight;
  private rim: THREE.DirectionalLight;
  private spill: THREE.PointLight;
  private dangerMat: THREE.MeshBasicMaterial;
  private fog: THREE.Fog;

  private glowTarget = 0;
  private light = 1;
  private lightTarget = 1;
  private hazeTarget = 0;
  private haze = 0;
  private trauma = 0;
  private fovKick = 0;
  private baseFov = 46;
  private time = 0;
  private readonly basePos = new THREE.Vector3(0, 7.4, 14.2);
  private readonly lookAt = new THREE.Vector3(0, 1.7, -5);

  constructor(container: HTMLElement) {
    const r = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.setSize(window.innerWidth, window.innerHeight);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(r.domElement);
    r.domElement.className = 'stage';
    this.renderer = r;

    this.scene.background = new THREE.Color(COLORS.ink);
    this.fog = new THREE.Fog(COLORS.ink, 30, 88);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(this.baseFov, 1, 0.1, 300);
    this.camera.position.copy(this.basePos);
    this.camera.lookAt(this.lookAt);

    this.hemi = new THREE.HemisphereLight(0xf3efe6, 0x0b0b0c, 0.55);
    this.scene.add(this.hemi);

    // The one big overhead softbox: makes the light pool and the word shadows.
    this.softbox = new THREE.SpotLight(0xfff6ea, 1400, 60, 0.62, 0.95, 1.6);
    this.softbox.position.set(0, 26, 4);
    this.softbox.target.position.set(0, 0, -7);
    this.softbox.castShadow = true;
    this.softbox.shadow.mapSize.set(2048, 2048);
    this.softbox.shadow.bias = -0.0004;
    this.softbox.shadow.normalBias = 0.04;
    this.softbox.shadow.radius = 6;
    this.scene.add(this.softbox, this.softbox.target);

    this.rim = new THREE.DirectionalLight(COLORS.volt, 0);
    this.rim.position.set(0, 9, -40);
    this.scene.add(this.rim);

    this.spill = new THREE.PointLight(COLORS.volt, 0, 22, 1.6);
    this.spill.position.set(0, 1.2, 0.5);
    this.scene.add(this.spill);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ color: COLORS.floor, roughness: 0.62, metalness: 0.05 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.z = -80;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Crash line just behind the keyboard; only shows as a word gets close.
    this.dangerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(COLORS.signal).multiplyScalar(2.5),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(12.4, 0.12), this.dangerMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(0, 0.02, LANE.crashZ + 1.3);
    this.scene.add(strip);

    const target = new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType });
    this.composer = new EffectComposer(r, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.35, 0.5, 0.86);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const aspect = w / h;
    const neededHalfH = Math.atan(7.4 / 10.5);
    const fovForWidth = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(neededHalfH) / aspect));
    this.baseFov = Math.max(46, Math.min(100, fovForWidth));
    this.camera.aspect = aspect;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.composer.setSize(w, h);
  }

  setGlow(v: number): void {
    this.glowTarget = THREE.MathUtils.clamp(v, 0, 1);
  }

  /** 1 = lights on, ~0 = blackout. */
  setLight(v: number): void {
    this.lightTarget = v;
  }

  setHaze(on: boolean): void {
    this.hazeTarget = on ? 1 : 0;
  }

  addShake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  kick(deg = 1.6): void {
    this.fovKick = Math.max(this.fovKick, deg);
  }

  /** Kept for API compatibility: the studio floor has no grid to scroll. */
  scroll(_units: number): void {}

  update(dt: number, reduceMotion = false): void {
    this.time += dt;
    this.glow = approach(this.glow, this.glowTarget, 2.5, dt);
    this.light = approach(this.light, this.lightTarget, this.lightTarget < this.light ? 9 : 3, dt);
    this.haze = approach(this.haze, this.hazeTarget, 2, dt);

    const g = this.glow;
    const l = this.light;
    this.softbox.intensity = lerp(1400, 520, g) * l;
    this.hemi.intensity = lerp(0.55, 0.16, g) * l;
    this.rim.intensity = lerp(0, 1.5, g) * Math.max(l, 0.4);
    this.spill.intensity = lerp(0, 9, g * g) * Math.max(l, 0.5);
    this.bloom.strength = lerp(0.3, 0.55, g);

    this.fog.near = lerp(30, 5, this.haze);
    this.fog.far = lerp(88, 30, this.haze);

    this.dangerMat.opacity = this.danger * (0.55 + 0.45 * Math.sin(this.time * 18));

    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    this.fovKick = approach(this.fovKick, 0, 10, dt);
    const s = reduceMotion ? 0 : this.trauma * this.trauma;
    const t = this.time;
    this.camera.position.set(
      this.basePos.x + Math.sin(t * 0.31) * 0.14 + s * 0.7 * Math.sin(t * 53.1),
      this.basePos.y + Math.sin(t * 0.23) * 0.08 + s * 0.5 * Math.sin(t * 47.7 + 1.3),
      this.basePos.z,
    );
    this.camera.lookAt(this.lookAt);
    this.camera.rotateZ(s * 0.04 * Math.sin(t * 41.3 + 0.7));
    const fov = this.baseFov - (reduceMotion ? 0 : this.fovKick);
    if (Math.abs(this.camera.fov - fov) > 0.001) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  warm(): void {
    this.renderer.compile(this.scene, this.camera);
    this.composer.render(0);
  }

  render(): void {
    this.composer.render();
  }
}
