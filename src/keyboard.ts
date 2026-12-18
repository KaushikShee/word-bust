import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { COLORS } from './config';

export type PressKind = 'ok' | 'bad' | 'neutral';

const U = 1.06; // key pitch
const ROWS: { keys: string; shift: number; z: number }[] = [
  { keys: 'QWERTYUIOP', shift: 0, z: -1.62 },
  { keys: 'ASDFGHJKL', shift: 0.25, z: -0.54 },
  { keys: 'ZXCVBNM,.', shift: 0.75, z: 0.54 },
];
const KEY_Y = 0.72;

const C_ACCENT = new THREE.Color(COLORS.volt);
const C_HOT = new THREE.Color(COLORS.volt);
const C_BAD = new THREE.Color(COLORS.signal);
const C_LEGEND = new THREE.Color(COLORS.legend);
const C_WHITE = new THREE.Color(0xffffff);

interface Key {
  ch: string;
  group: THREE.Group;
  capMat: THREE.MeshStandardMaterial;
  legendMat: THREE.MeshBasicMaterial | null;
  y: number;
  v: number;
  flash: number;
  flashColor: THREE.Color;
}

function legendTexture(label: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `600 ${label.length > 1 ? 34 : 64}px "IBM Plex Mono", ui-monospace, monospace`;
  g.fillText(label, 64, label === ',' || label === '.' ? 56 : 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class Keyboard {
  readonly group = new THREE.Group();
  private keys = new Map<string, Key>();
  private all: Key[] = [];
  private hint: string | null = null;
  /** Per-key accuracy shown as colour on the results screen; null when off. */
  private heat: Map<string, number> | null = null;
  private rimMat: THREE.MeshBasicMaterial;
  private tmpColor = new THREE.Color();

  constructor() {
    const capGeo = new RoundedBoxGeometry(0.94, 0.5, 0.94, 3, 0.13);
    const spaceGeo = new RoundedBoxGeometry(5.4, 0.5, 0.94, 3, 0.13);
    const legendGeo = new THREE.PlaneGeometry(0.6, 0.6);
    legendGeo.rotateX(-Math.PI / 2);

    // Base
    const baseMat = new THREE.MeshStandardMaterial({ color: COLORS.base, roughness: 0.32, metalness: 0.7 });
    const base = new THREE.Mesh(new RoundedBoxGeometry(12.3, 0.8, 4.95, 4, 0.26), baseMat);
    base.position.y = 0.4;
    base.castShadow = base.receiveShadow = true;
    this.group.add(base);

    const plate = new THREE.Mesh(
      new RoundedBoxGeometry(11.85, 0.12, 4.55, 3, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x0d0d0f, roughness: 0.75, metalness: 0.2 }),
    );
    plate.position.y = 0.78;
    plate.receiveShadow = true;
    this.group.add(plate);

    // Neon rim along the front edge
    this.rimMat = new THREE.MeshBasicMaterial({ color: C_ACCENT.clone() });
    const rim = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.06, 0.06), this.rimMat);
    rim.position.set(0, 0.12, 2.5);
    this.group.add(rim);

    for (const row of ROWS) {
      const n = row.keys.length;
      for (let i = 0; i < n; i++) {
        const ch = row.keys[i];
        const x = (-4.5 + row.shift + i) * U;
        this.addKey(ch, ch, x, row.z, capGeo, legendGeo);
      }
    }
    this.addKey(' ', '', 0, 1.62, spaceGeo, null);

    this.group.position.set(0, 0, 3.9);
    this.group.rotation.x = 0.07;
  }

  private addKey(
    ch: string,
    label: string,
    x: number,
    z: number,
    geo: THREE.BufferGeometry,
    legendGeo: THREE.BufferGeometry | null,
  ): void {
    const g = new THREE.Group();
    g.position.set(x, KEY_Y, z);
    const capMat = new THREE.MeshStandardMaterial({
      color: COLORS.keycap,
      roughness: 0.38,
      metalness: 0.35,
      emissive: COLORS.volt,
      emissiveIntensity: 0,
    });
    const cap = new THREE.Mesh(geo, capMat);
    cap.castShadow = true;
    cap.receiveShadow = true;
    g.add(cap);

    let legendMat: THREE.MeshBasicMaterial | null = null;
    if (legendGeo && label) {
      legendMat = new THREE.MeshBasicMaterial({
        map: legendTexture(label),
        transparent: true,
        depthWrite: false,
        color: C_LEGEND.clone(),
      });
      const legend = new THREE.Mesh(legendGeo, legendMat);
      legend.position.y = 0.256;
      g.add(legend);
    }
    this.group.add(g);
    const key: Key = { ch: ch.toLowerCase(), group: g, capMat, legendMat, y: 0, v: 0, flash: 0, flashColor: C_WHITE.clone() };
    this.keys.set(key.ch, key);
    this.all.push(key);
  }

  setHint(ch: string | null): void {
    this.hint = ch;
  }

  /** Colour keys by accuracy (1 = clean volt, lower = towards signal red). Untried keys stay dark. */
  setHeat(acc: Map<string, number> | null): void {
    this.heat = acc;
  }

  press(ch: string, kind: PressKind): void {
    const k = this.keys.get(ch);
    if (!k) return;
    k.v = -7;
    k.flash = 1;
    k.flashColor.copy(kind === 'ok' ? C_HOT : kind === 'bad' ? C_BAD : C_WHITE);
  }

  /** Every key jolts: used when a word slams into the keyboard. */
  slam(): void {
    for (const k of this.all) {
      k.v = -3 - Math.random() * 6;
      k.flash = 0.4 + Math.random() * 0.5;
      k.flashColor.copy(C_BAD);
    }
  }

  /** World position of the top of a key. */
  keyTop(ch: string, out: THREE.Vector3): THREE.Vector3 | null {
    const k = this.keys.get(ch);
    if (!k) return null;
    out.set(0, 0.3, 0);
    return k.group.localToWorld(out);
  }

  update(dt: number, time: number, glow: number): void {
    // Spring sub-steps keep the bounce stable at low frame rates.
    const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / steps;
    for (const k of this.all) {
      for (let s = 0; s < steps; s++) {
        const a = -520 * k.y - 24 * k.v;
        k.v += a * h;
        k.y += k.v * h;
      }
      if (k.y < -0.24) {
        k.y = -0.24;
        k.v = Math.max(0, k.v);
      }
      k.group.position.y = KEY_Y + k.y;
      k.flash = Math.max(0, k.flash - dt * 3.2);

      const isHint = this.hint === k.ch;
      const pulse = 0.5 + 0.5 * Math.sin(time * 9);
      const heat = this.heat?.get(k.ch);
      const bad = heat === undefined ? 0 : THREE.MathUtils.clamp((1 - heat) / 0.25, 0, 1);
      if (heat !== undefined) this.tmpColor.copy(C_ACCENT).lerp(C_BAD, bad);
      if (heat !== undefined && k.flash <= 0.01) {
        k.capMat.emissive.copy(this.tmpColor);
        k.capMat.emissiveIntensity = 0.16 + bad * 0.5;
      } else if (k.flash > 0.01) {
        k.capMat.emissive.copy(k.flashColor);
        k.capMat.emissiveIntensity = k.flash * 1.8;
      } else if (isHint) {
        k.capMat.emissive.copy(C_ACCENT);
        k.capMat.emissiveIntensity = 0.22 + 0.22 * pulse;
      } else {
        k.capMat.emissive.copy(C_ACCENT);
        k.capMat.emissiveIntensity = glow * 0.04;
      }

      if (k.legendMat) {
        const c = this.tmpColor;
        if (heat !== undefined && k.flash <= 0.01) {
          c.copy(C_ACCENT).lerp(C_BAD, bad).multiplyScalar(1.4 + bad * 1.2);
        } else if (k.flash > 0.01) {
          c.copy(C_LEGEND).lerp(k.flashColor, k.flash).multiplyScalar(1 + k.flash * 3);
        } else if (isHint) {
          c.copy(C_ACCENT).multiplyScalar(1.8 + pulse * 1.2);
        } else {
          c.copy(C_LEGEND).lerp(C_ACCENT, glow * 0.4).multiplyScalar(1 + glow * 0.6);
        }
        k.legendMat.color.copy(c);
      }
    }
    this.rimMat.color.copy(C_ACCENT).multiplyScalar(0.15 + glow * 3);
  }
}
