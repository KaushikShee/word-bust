import * as THREE from 'three';
import { Font } from 'three/examples/jsm/loaders/FontLoader.js';
import polygonClipping, { type MultiPolygon, type Pair, type Ring } from 'polygon-clipping';
import fontData from './assets/unbounded-black.typeface.json';
import { COLORS } from './config';

const DEPTH = 0.42;
const CURVE = 8;
const VARIANTS = 2;
const TRACK = 0.06;

/** One pre-cut piece of a letter, centered on its own origin. */
interface ShardDef {
  geo: THREE.BufferGeometry;
  home: THREE.Vector3;
  area: number;
}

interface GlyphDef {
  intact: THREE.BufferGeometry;
  core: THREE.BufferGeometry;
  w: number;
  variants: ShardDef[][];
}

function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Keep the part of a convex polygon closer to `a` than to `b`. */
function clipHalf(poly: Pair[], a: Pair, b: Pair): Pair[] {
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const nx = b[0] - a[0];
  const ny = b[1] - a[1];
  const side = (p: Pair) => (p[0] - mx) * nx + (p[1] - my) * ny;
  const out: Pair[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const sp = side(p);
    const sq = side(q);
    if (sp <= 0) out.push(p);
    if (sp <= 0 !== sq <= 0) {
      const t = sp / (sp - sq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

function toRing(pts: THREE.Vector2[], dx: number, dy: number): Ring {
  const r: Pair[] = [];
  for (const p of pts) {
    const x = p.x + dx;
    const y = p.y + dy;
    const last = r[r.length - 1];
    if (!last || Math.abs(last[0] - x) > 1e-6 || Math.abs(last[1] - y) > 1e-6) r.push([x, y]);
  }
  if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push([r[0][0], r[0][1]]);
  return r;
}

const ringToVecs = (ring: Ring) => ring.slice(0, -1).map((p) => new THREE.Vector2(p[0], p[1]));

/** Builds, fractures and caches every letter; owns the shared materials. */
export class GlyphKit {
  readonly capH: number;
  readonly faceMat = new THREE.MeshPhysicalMaterial({
    color: COLORS.bone,
    roughness: 0.42,
    metalness: 0,
    clearcoat: 0.55,
    clearcoatRoughness: 0.35,
    emissive: 0xffffff,
    emissiveIntensity: 0,
  });
  readonly sideMat = new THREE.MeshStandardMaterial({ color: COLORS.baked, roughness: 0.85, emissive: COLORS.volt, emissiveIntensity: 0 });
  readonly queueFace = new THREE.MeshStandardMaterial({ color: 0x7a766d, roughness: 0.6 });
  readonly queueSide = new THREE.MeshStandardMaterial({ color: 0x3f3c37, roughness: 0.8 });
  readonly coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(COLORS.volt).multiplyScalar(0.9) });

  private font = new Font(fontData as unknown as ConstructorParameters<typeof Font>[0]);
  private cache = new Map<string, GlyphDef>();

  constructor() {
    const probe = new THREE.ExtrudeGeometry(this.font.generateShapes('H', 1), { depth: DEPTH, bevelEnabled: false });
    probe.computeBoundingBox();
    this.capH = probe.boundingBox!.max.y - probe.boundingBox!.min.y;
    probe.dispose();
  }

  get(ch: string): GlyphDef {
    const key = ch.toUpperCase();
    const hit = this.cache.get(key);
    if (hit) return hit;

    // The font keeps overlapping contours, so rebuild a clean outline first:
    // union of every filled contour, minus every counter (hole) contour.
    const raw = this.font.generateShapes(key, 1).flatMap((s) => {
      const { shape, holes } = s.extractPoints(CURVE);
      return [shape, ...holes];
    });
    const signed = raw.map((r) => THREE.ShapeUtils.area(r));
    const biggest = signed.reduce((best, a, i) => (Math.abs(a) > Math.abs(signed[best]) ? i : best), 0);
    const fillSign = Math.sign(signed[biggest]);
    const fills = raw.filter((_, i) => Math.sign(signed[i]) === fillSign).map((r) => [toRing(r, 0, 0)]);
    const counters = raw.filter((_, i) => Math.sign(signed[i]) !== fillSign).map((r) => [toRing(r, 0, 0)]);
    let outline: MultiPolygon = fills.length > 1 ? polygonClipping.union(fills[0], ...fills.slice(1)) : [fills[0]];
    if (counters.length) outline = polygonClipping.difference(outline, ...counters);

    const shapes = outline.map((poly) => {
      const s = new THREE.Shape(ringToVecs(poly[0]));
      for (const h of poly.slice(1)) s.holes.push(new THREE.Path(ringToVecs(h)));
      return s;
    });
    const intact = new THREE.ExtrudeGeometry(shapes, { depth: DEPTH, bevelEnabled: false, curveSegments: 1 });
    intact.computeBoundingBox();
    // Copy: translate() below updates the geometry's own bounding box in place.
    const bb = intact.boundingBox!.clone();
    const dx = -(bb.min.x + bb.max.x) / 2;
    const dy = -this.capH / 2;
    intact.translate(dx, dy, -DEPTH / 2);

    // Glowing core: thinner and slightly smaller, so it only shows through cracks.
    const core = new THREE.ExtrudeGeometry(shapes, { depth: DEPTH * 0.55, bevelEnabled: false, curveSegments: 1 });
    core.translate(dx, dy, -DEPTH * 0.275);
    core.scale(0.965, 0.965, 1);

    const multi: MultiPolygon = outline.map((poly) => poly.map((ring) => ring.map(([x, y]) => [x + dx, y + dy] as Pair)));

    const box: [Pair, Pair] = [
      [bb.min.x + dx, bb.min.y + dy],
      [bb.max.x + dx, bb.max.y + dy],
    ];
    const variants: ShardDef[][] = [];
    for (let v = 0; v < VARIANTS; v++) variants.push(this.fracture(multi, box, key.charCodeAt(0) * 31 + v * 977));

    const def: GlyphDef = { intact, core, w: bb.max.x - bb.min.x, variants };
    this.cache.set(key, def);
    return def;
  }

  private fracture(multi: MultiPolygon, box: [Pair, Pair], seed: number): ShardDef[] {
    const r = rng(seed);
    const [[x0, y0], [x1, y1]] = box;
    const w = x1 - x0;
    const h = y1 - y0;
    const n = 11 + Math.floor(r() * 3);
    const seeds: Pair[] = [];
    for (let i = 0; i < n; i++) seeds.push([x0 + w * (0.08 + 0.84 * r()), y0 + h * (0.08 + 0.84 * r())]);
    const rect: Pair[] = [
      [x0 - 0.1, y0 - 0.1],
      [x1 + 0.1, y0 - 0.1],
      [x1 + 0.1, y1 + 0.1],
      [x0 - 0.1, y1 + 0.1],
    ];
    const out: ShardDef[] = [];
    seeds.forEach((s, i) => {
      let cell = rect;
      seeds.forEach((o, j) => {
        if (i !== j && cell.length) cell = clipHalf(cell, s, o);
      });
      if (cell.length < 3) return;
      const pieces = polygonClipping.intersection(multi, [[[...cell, cell[0]]]]);
      for (const poly of pieces) {
        const shape = new THREE.Shape(ringToVecs(poly[0]));
        for (const hole of poly.slice(1)) shape.holes.push(new THREE.Path(ringToVecs(hole)));
        const geo = new THREE.ExtrudeGeometry(shape, { depth: DEPTH, bevelEnabled: false, curveSegments: 1 });
        geo.computeBoundingBox();
        const c = new THREE.Vector3();
        geo.boundingBox!.getCenter(c);
        geo.translate(-c.x, -c.y, -DEPTH / 2);
        out.push({ geo, home: new THREE.Vector3(c.x, c.y, 0), area: Math.abs(THREE.ShapeUtils.area(shape.getPoints())) });
      }
    });
    return out;
  }

  warm(): void {
    for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') this.get(c);
  }
}

export interface Shard {
  mesh: THREE.Mesh;
  home: THREE.Vector3;
  area: number;
  off: THREE.Vector3;
  target: THREE.Vector3;
  vel: THREE.Vector3;
  rot: number;
  rotTarget: number;
  gone: boolean;
}

export class Letter {
  readonly group = new THREE.Group();
  readonly intact: THREE.Mesh;
  readonly shards: Shard[] = [];
  core: THREE.Mesh | null = null;
  faceMat: THREE.MeshPhysicalMaterial | null = null;
  damage = 0;
  flash = 0;
  hit = false;
  readonly jit = Math.random() * 10;
  readonly baseX: number;

  constructor(readonly ch: string, readonly def: GlyphDef, x: number, kit: GlyphKit) {
    this.baseX = x;
    this.group.position.set(x, kit.capH / 2, 0);
    this.intact = new THREE.Mesh(def.intact, [kit.queueFace, kit.queueSide]);
    this.intact.castShadow = true;
    this.group.add(this.intact);
  }

  /** Swap the solid glyph for its pre-cut shards and glowing core. */
  arm(kit: GlyphKit, coreMat: THREE.Material): void {
    this.faceMat = kit.faceMat.clone();
    const variant = this.def.variants[Math.floor(Math.random() * this.def.variants.length)];
    for (const d of variant) {
      const mesh = new THREE.Mesh(d.geo, [this.faceMat, kit.sideMat]);
      mesh.position.copy(d.home);
      mesh.castShadow = true;
      this.group.add(mesh);
      this.shards.push({
        mesh,
        home: d.home,
        area: d.area,
        off: new THREE.Vector3(),
        target: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: 0,
        rotTarget: 0,
        gone: false,
      });
    }
    this.core = new THREE.Mesh(this.def.core, coreMat);
    this.group.add(this.core);
    this.group.remove(this.intact);
  }

  /** Open the seams: every shard is pushed away from the letter's middle. */
  crack(amount: number, twist: number): void {
    for (const s of this.shards) {
      const len = s.home.length() || 1;
      const k = amount * (0.6 + Math.random() * 0.8);
      s.target.set((s.home.x / len) * k, (s.home.y / len) * k, (Math.random() - 0.5) * k * 0.6);
      s.rotTarget = (Math.random() - 0.5) * twist;
    }
  }

  liveShards(): Shard[] {
    return this.shards.filter((s) => !s.gone);
  }
}

export class Word {
  readonly group = new THREE.Group();
  readonly letters: Letter[] = [];
  readonly size: number;
  readonly phase = Math.random() * Math.PI * 2;
  readonly coreMat: THREE.MeshBasicMaterial;
  index = 0;
  z = 0;
  age = 0;
  punch = 0;
  wobble = 0;
  focus = 0.55;
  armed = false;
  frontAt = -1;
  /** Run time when the front word came within reach (past the catch-up zone); -1 until then. */
  readyAt = -1;
  missed = false;

  constructor(readonly text: string, kit: GlyphKit, maxWidth = 13, capHeight = 3.6) {
    const chars = text.toUpperCase().split('');
    const defs = chars.map((c) => kit.get(c));
    const raw = defs.reduce((a, d) => a + d.w, 0) + TRACK * (chars.length - 1);
    let size = capHeight / kit.capH;
    if (raw * size > maxWidth) size = maxWidth / raw;
    this.size = size;
    this.coreMat = kit.coreMat.clone();

    let x = -raw / 2;
    chars.forEach((c, i) => {
      const L = new Letter(c, defs[i], x + defs[i].w / 2, kit);
      x += defs[i].w + TRACK;
      this.group.add(L.group);
      this.letters.push(L);
    });
    this.group.scale.setScalar(0.001);
  }

  get next(): string {
    return this.text[this.index];
  }

  get done(): boolean {
    return this.index >= this.text.length;
  }

  height(kit: GlyphKit): number {
    return kit.capH * this.size;
  }

  arm(kit: GlyphKit): void {
    if (this.armed) return;
    this.armed = true;
    for (const L of this.letters) L.arm(kit, this.coreMat);
  }

  /** Springs, flashes, core pulse and the growing freak-out jitter. */
  update(dt: number, t: number, reduce: boolean): void {
    if (!this.armed) return;
    const dmg = this.index / this.text.length;
    const jitter = reduce ? 0 : Math.pow(dmg, 1.4) * 0.045;
    const pulse = 0.7 + 0.3 * Math.sin(t * (26 + dmg * 30));
    this.coreMat.color.setHex(COLORS.volt).multiplyScalar(0.75 + 0.4 * pulse);
    const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / steps;
    for (const L of this.letters) {
      L.flash = Math.max(0, L.flash - dt * 7);
      if (L.faceMat) L.faceMat.emissiveIntensity = L.flash * 1.1;
      const j = L.damage * jitter;
      L.group.position.x = L.baseX + Math.sin(t * 91 + L.jit) * j;
      L.group.rotation.z = Math.sin(t * 77 + L.jit) * j * 1.5;
      for (const s of L.shards) {
        if (s.gone) continue;
        for (let i = 0; i < steps; i++) {
          s.vel.x += ((s.target.x - s.off.x) * 900 - s.vel.x * 24) * h;
          s.vel.y += ((s.target.y - s.off.y) * 900 - s.vel.y * 24) * h;
          s.vel.z += ((s.target.z - s.off.z) * 900 - s.vel.z * 24) * h;
          s.off.addScaledVector(s.vel, h);
        }
        s.rot += (s.rotTarget - s.rot) * Math.min(1, dt * 20);
        s.mesh.position.copy(s.home).add(s.off);
        s.mesh.rotation.z = s.rot;
      }
    }
  }

  /** Every mesh still attached to this word (shards, or whole glyphs if never armed). */
  pieces(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const L of this.letters) {
      if (this.armed) for (const s of L.liveShards()) out.push(s.mesh);
      else out.push(L.intact);
    }
    return out;
  }

  dispose(): void {
    this.coreMat.dispose();
    for (const L of this.letters) L.faceMat?.dispose();
  }
}
