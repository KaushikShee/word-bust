import * as THREE from 'three';

const MAXP = 1000;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

export interface BurstOpts {
  count: number;
  speed: number;
  colors: THREE.Color[];
  /** Upward bias added to each particle's direction. */
  up?: number;
  size?: number;
  life?: number;
  gravity?: number;
  /** HDR multiplier so particles feed the bloom. */
  intensity?: number;
}

interface Flyer {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  t: number;
  life: number;
  base: number;
  heavy: boolean;
  burst: Burst;
}

interface Burst {
  face: THREE.MeshStandardMaterial;
  side: THREE.MeshStandardMaterial;
  heat: number;
  rate: number;
  refs: number;
}

interface Ring {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  t: number;
  life: number;
  s0: number;
  s1: number;
}

interface Puff {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  vel: THREE.Vector3;
  t: number;
  life: number;
  s0: number;
}

/** Pooled visual effects: spark particles, shockwave rings, smoke, and shattered glyph shards. */
export class Fx {
  private parts: THREE.InstancedMesh;
  private pos = new Float32Array(MAXP * 3);
  private vel = new Float32Array(MAXP * 3);
  private life = new Float32Array(MAXP);
  private maxLife = new Float32Array(MAXP);
  private size = new Float32Array(MAXP);
  private grav = new Float32Array(MAXP);
  private cursor = 0;
  private dirty = false;

  private rings: Ring[] = [];
  private ringI = 0;
  private puffs: Puff[] = [];
  private puffI = 0;
  private flyers: Flyer[] = [];
  private bursts: Burst[] = [];
  private baseFace: THREE.MeshStandardMaterial | null = null;
  private baseSide: THREE.MeshStandardMaterial | null = null;

  private dummy = new THREE.Object3D();
  private col = new THREE.Color();
  private v = new THREE.Vector3();

  constructor(private scene: THREE.Scene, private camera: THREE.Camera) {
    this.parts = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      MAXP,
    );
    this.parts.frustumCulled = false;
    this.parts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < MAXP; i++) {
      this.parts.setMatrixAt(i, this.dummy.matrix);
      this.parts.setColorAt(i, this.col.setRGB(1, 1, 1));
    }
    scene.add(this.parts);

    const ringGeo = new THREE.RingGeometry(0.82, 1, 64);
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.rings.push({ mesh, mat, t: 0, life: 0, s0: 0, s1: 0 });
    }

    const puffGeo = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < 36; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x2e2a3c,
        roughness: 1,
        flatShading: true,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(puffGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.puffs.push({ mesh, mat, vel: new THREE.Vector3(), t: 0, life: 0, s0: 1 });
    }
  }

  burst(at: THREE.Vector3, o: BurstOpts): void {
    const up = o.up ?? 0.5;
    const intensity = o.intensity ?? 2.6;
    for (let n = 0; n < o.count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % MAXP;
      // random direction on a sphere, biased upward
      const u = rand(-1, 1);
      const th = rand(0, Math.PI * 2);
      const r = Math.sqrt(1 - u * u);
      const sp = o.speed * rand(0.3, 1);
      const i3 = i * 3;
      this.vel[i3] = r * Math.cos(th) * sp;
      this.vel[i3 + 1] = (u + up) * sp;
      this.vel[i3 + 2] = r * Math.sin(th) * sp;
      this.pos[i3] = at.x + rand(-0.15, 0.15);
      this.pos[i3 + 1] = at.y + rand(-0.15, 0.15);
      this.pos[i3 + 2] = at.z + rand(-0.15, 0.15);
      const l = (o.life ?? 0.7) * rand(0.55, 1.25);
      this.life[i] = l;
      this.maxLife[i] = l;
      this.size[i] = (o.size ?? 1) * rand(0.5, 1.5);
      this.grav[i] = o.gravity ?? 16;
      const c = o.colors[(Math.random() * o.colors.length) | 0];
      this.parts.setColorAt(i, this.col.copy(c).multiplyScalar(intensity));
    }
    this.parts.instanceColor!.needsUpdate = true;
    this.dirty = true;
  }

  ring(at: THREE.Vector3, color: THREE.Color, opts: { flat?: boolean; scale?: number; life?: number; intensity?: number } = {}): void {
    const r = this.rings[this.ringI];
    this.ringI = (this.ringI + 1) % this.rings.length;
    r.mesh.position.copy(at);
    if (opts.flat ?? true) r.mesh.rotation.set(-Math.PI / 2, 0, 0);
    else r.mesh.quaternion.copy(this.camera.quaternion);
    r.mat.color.copy(color).multiplyScalar(opts.intensity ?? 2.5);
    r.t = 0;
    r.life = opts.life ?? 0.38;
    const s = opts.scale ?? 1;
    r.s0 = 0.25 * s;
    r.s1 = 1.6 * s;
    r.mesh.visible = true;
  }

  smoke(at: THREE.Vector3, count: number, spread = 3): void {
    for (let n = 0; n < count; n++) {
      const p = this.puffs[this.puffI];
      this.puffI = (this.puffI + 1) % this.puffs.length;
      p.mesh.position.set(at.x + rand(-spread, spread), at.y + rand(0, 0.8), at.z + rand(-0.6, 0.6));
      p.vel.set(rand(-1.2, 1.2), rand(1.2, 3.2), rand(-0.4, 1.4));
      p.t = 0;
      p.life = rand(1.0, 1.7);
      p.s0 = rand(0.45, 1.0);
      p.mesh.rotation.set(rand(0, 6), rand(0, 6), 0);
      p.mesh.visible = true;
    }
  }

  /** Base materials that shard bursts clone and heat up. */
  setMaterials(face: THREE.Material, side: THREE.Material): void {
    this.baseFace = face as THREE.MeshStandardMaterial;
    this.baseSide = side as THREE.MeshStandardMaterial;
  }

  /**
   * Send ceramic pieces flying. `chip`: one or two pieces knocked off a letter.
   * `blast`: the whole word detonating outward from `origin`. `crash`: a word
   * collapsing onto the keyboard. Edges glow `color` and cool to black.
   */
  shatter(meshes: THREE.Mesh[], mode: 'chip' | 'blast' | 'crash', color: THREE.Color, origin?: THREE.Vector3): void {
    if (!meshes.length || !this.baseFace || !this.baseSide) return;
    const face = this.baseFace.clone();
    face.emissive.copy(color);
    face.emissiveIntensity = mode === 'chip' ? 0.3 : 0.5;
    const side = this.baseSide.clone();
    side.emissive.copy(color);
    side.emissiveIntensity = mode === 'chip' ? 1.6 : 2.4;
    const burst: Burst = { face, side, heat: 1, rate: mode === 'crash' ? 0.8 : 1.35, refs: meshes.length };
    this.bursts.push(burst);
    const p = this.v;
    for (const mesh of meshes) {
      this.scene.attach(mesh);
      mesh.material = [face, side];
      mesh.getWorldPosition(p);
      let vel: THREE.Vector3;
      let spin = 12;
      let life = rand(1.6, 2.2);
      if (mode === 'chip') {
        vel = new THREE.Vector3(rand(-4, 4), rand(6, 10), rand(1, 4));
        spin = 14;
        life = rand(0.9, 1.2);
      } else if (mode === 'blast') {
        const o = origin ?? p;
        vel = new THREE.Vector3((p.x - o.x) * rand(1.3, 2.4) + rand(-2, 2), rand(5, 12) + (p.y - o.y) * 1.5, rand(-1, 5));
      } else {
        vel = new THREE.Vector3(rand(-5, 5), rand(0, 4), rand(1, 5));
        spin = 8;
        life = rand(1.8, 2.4);
      }
      this.flyers.push({
        mesh,
        vel,
        spin: new THREE.Vector3(rand(-spin, spin), rand(-spin, spin), rand(-spin, spin)),
        t: 0,
        life,
        base: mesh.scale.x,
        heavy: mode === 'crash',
        burst,
      });
    }
  }

  clear(): void {
    for (const f of this.flyers) this.scene.remove(f.mesh);
    this.flyers.length = 0;
    for (const b of this.bursts) {
      b.face.dispose();
      b.side.dispose();
    }
    this.bursts.length = 0;
  }

  update(dt: number): void {
    // Sparks
    if (this.dirty) {
      let any = false;
      const d = this.dummy;
      for (let i = 0; i < MAXP; i++) {
        if (this.life[i] <= 0) continue;
        any = true;
        const i3 = i * 3;
        this.life[i] -= dt;
        if (this.life[i] <= 0) {
          d.scale.setScalar(0);
          d.updateMatrix();
          this.parts.setMatrixAt(i, d.matrix);
          continue;
        }
        const drag = 1 - 2.4 * dt;
        this.vel[i3] *= drag;
        this.vel[i3 + 1] = this.vel[i3 + 1] * drag - this.grav[i] * dt;
        this.vel[i3 + 2] *= drag;
        this.pos[i3] += this.vel[i3] * dt;
        this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
        this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
        if (this.pos[i3 + 1] < 0.02) {
          this.pos[i3 + 1] = 0.02;
          this.vel[i3 + 1] *= -0.35;
        }
        const k = this.life[i] / this.maxLife[i];
        d.position.set(this.pos[i3], this.pos[i3 + 1], this.pos[i3 + 2]);
        d.rotation.set(this.pos[i3] * 3, this.pos[i3 + 1] * 3, 0);
        d.scale.setScalar(this.size[i] * Math.pow(k, 0.6));
        d.updateMatrix();
        this.parts.setMatrixAt(i, d.matrix);
      }
      this.parts.instanceMatrix.needsUpdate = true;
      this.dirty = any;
    }

    // Rings
    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.t += dt;
      const k = Math.min(1, r.t / r.life);
      const e = 1 - Math.pow(1 - k, 3);
      r.mesh.scale.setScalar(r.s0 + (r.s1 - r.s0) * e);
      r.mat.opacity = 1 - k;
      if (k >= 1) r.mesh.visible = false;
    }

    // Smoke
    for (const p of this.puffs) {
      if (!p.mesh.visible) continue;
      p.t += dt;
      const k = Math.min(1, p.t / p.life);
      p.vel.multiplyScalar(1 - 1.5 * dt);
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.scale.setScalar(p.s0 * (1 + 1.8 * Math.sqrt(k)));
      p.mat.opacity = 0.85 * Math.pow(1 - k, 1.6);
      if (k >= 1) p.mesh.visible = false;
    }

    // Hot edges cool down
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.heat = Math.max(0, b.heat - dt * b.rate);
      b.face.emissiveIntensity = b.heat * b.heat * 0.5;
      b.side.emissiveIntensity = b.heat * 2.4;
      if (b.refs <= 0) {
        b.face.dispose();
        b.side.dispose();
        this.bursts.splice(i, 1);
      }
    }

    // Shards
    for (let i = this.flyers.length - 1; i >= 0; i--) {
      const f = this.flyers[i];
      f.t += dt;
      const m = f.mesh;
      f.vel.y -= (f.heavy ? 34 : 24) * dt;
      m.position.addScaledVector(f.vel, dt);
      m.rotation.x += f.spin.x * dt;
      m.rotation.y += f.spin.y * dt;
      m.rotation.z += f.spin.z * dt;
      // Land on the keyboard deck if over it, otherwise on the floor.
      const overDeck = m.position.z > 1.4 && m.position.z < 6.4 && Math.abs(m.position.x) < 6.1;
      const floorY = (overDeck ? 1.25 : 0) + 0.12 * f.base;
      if (m.position.y < floorY) {
        m.position.y = floorY;
        f.vel.y *= -0.3;
        f.vel.x *= 0.65;
        f.vel.z *= 0.65;
        f.spin.multiplyScalar(0.5);
      }
      const k = f.t > f.life - 0.4 ? Math.max(0, (f.life - f.t) / 0.4) : 1;
      m.scale.setScalar(Math.max(0.0001, f.base * k));
      if (f.t >= f.life) {
        this.scene.remove(m);
        f.burst.refs--;
        this.flyers.splice(i, 1);
      }
    }
  }

  /** Reused scratch vector for callers. */
  get scratch(): THREE.Vector3 {
    return this.v;
  }
}
