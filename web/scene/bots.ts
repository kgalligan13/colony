import * as THREE from 'three';
import type { AgentId, AgentStatus } from '../../server/types';

export interface AgentLook { id: AgentId; name: string; role: string; color: number; css: string }
export const LOOKS: Record<AgentId, AgentLook> = {
  scout: { id: 'scout', name: 'Scout', role: 'Finds what people are buying', color: 0x5ab8f0, css: '#5ab8f0' },
  maker: { id: 'maker', name: 'Maker', role: 'Makes the product files', color: 0xff8f6b, css: '#ff8f6b' },
  lister: { id: 'lister', name: 'Lister', role: 'Writes listings for search', color: 0xc08af0, css: '#c08af0' },
  analyst: { id: 'analyst', name: 'Analyst', role: 'Checks what sold and why', color: 0x78d68a, css: '#78d68a' },
  marketer: { id: 'marketer', name: 'Marketer', role: 'Prepares your posts and ads', color: 0xff7a8a, css: '#ff7a8a' },
  support: { id: 'support', name: 'Support', role: 'Drafts replies to customers', color: 0x3fc1b0, css: '#3fc1b0' },
  hub: { id: 'hub', name: 'Coordinator', role: 'Passes work along and asks for your OK', color: 0xf3b443, css: '#f3b443' },
};
export const STATUS_LABEL: Record<AgentStatus, string> = { working: 'Working', waiting: 'Needs you', idle: 'Idle' };

export const mat = (color: number, opts: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...opts });
export function mesh(geo: THREE.BufferGeometry, m: THREE.Material, shadow = true) {
  const o = new THREE.Mesh(geo, m);
  if (shadow) { o.castShadow = true; o.receiveShadow = true; }
  return o;
}

export interface Bot { g: THREE.Group; head: THREE.Group; tip: THREE.Mesh; eyes: THREE.Mesh[]; armL: THREE.Group; armR: THREE.Group; nextBlink: number; blinkStart: number }

/** The robot from the approved mockup: rounded body, dark face, blinking eyes, swinging arms and a prop per job. */
export function makeBot(a: AgentLook): Bot {
  const g = new THREE.Group();
  const shell = mat(a.color), dark = mat(0x23272f), cream = mat(0xf4efe6);
  for (const x of [-0.13, 0.13]) { const f = mesh(new THREE.SphereGeometry(0.11, 16, 10), dark); f.scale.set(1, 0.55, 1.3); f.position.set(x, 0.06, 0.03); g.add(f); }
  const body = mesh(new THREE.CylinderGeometry(0.26, 0.34, 0.7, 24), shell); body.position.y = 0.5; g.add(body);
  const belly = mesh(new THREE.CylinderGeometry(0.298, 0.328, 0.28, 24, 1, true, -0.75, 1.5), cream); belly.position.y = 0.44; g.add(belly);
  const neck = mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.1, 12), dark); neck.position.y = 0.9; g.add(neck);

  const head = new THREE.Group(); head.position.y = 1.1; g.add(head);
  head.add(mesh(new THREE.SphereGeometry(0.28, 28, 18), shell));
  const face = mesh(new THREE.SphereGeometry(0.2, 24, 16), new THREE.MeshStandardMaterial({ color: 0x14171d, roughness: 0.25, metalness: 0.2 }), false);
  face.scale.set(1.05, 0.62, 0.5); face.position.set(0, 0.01, 0.2); head.add(face);
  const eyes = [-0.075, 0.075].map(x => { const e = new THREE.Mesh(new THREE.SphereGeometry(0.042, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })); e.position.set(x, 0.015, 0.292); head.add(e); return e; });
  const ant = mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.22, 8), mat(0x444a55)); ant.position.y = 0.36; head.add(ant);
  const tip = mesh(new THREE.SphereGeometry(0.05, 12, 8), new THREE.MeshBasicMaterial({ color: a.color }), false); tip.position.y = 0.48; head.add(tip);

  const arm = (side: number) => {
    const p = new THREE.Group(); p.position.set(side * 0.31, 0.74, 0); p.rotation.z = side * 0.12; g.add(p);
    const up = mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.34, 10), shell); up.position.y = -0.17; p.add(up);
    const hand = new THREE.Group(); hand.position.y = -0.37; p.add(hand);
    hand.add(mesh(new THREE.SphereGeometry(0.072, 14, 10), cream));
    return { p, hand };
  };
  const L = arm(-1), R = arm(1);

  if (a.id === 'scout') {
    const h = mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.18, 8), mat(0x8a5a35)); h.position.y = -0.1; R.hand.add(h);
    const ring = mesh(new THREE.TorusGeometry(0.085, 0.018, 8, 24), dark); ring.position.y = -0.27; R.hand.add(ring);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.08, 24), new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.55, side: THREE.DoubleSide })); lens.position.y = -0.27; R.hand.add(lens);
  } else if (a.id === 'maker') {
    const h = mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.3, 8), mat(0xd9b27c)); h.position.y = -0.13; R.hand.add(h);
    const ferr = mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.05, 8), mat(0xb8bcc4)); ferr.position.y = -0.3; R.hand.add(ferr);
    const bristle = mesh(new THREE.ConeGeometry(0.03, 0.09, 8), mat(0x5ab8f0)); bristle.rotation.x = Math.PI; bristle.position.y = -0.37; R.hand.add(bristle);
    const beret = mesh(new THREE.SphereGeometry(0.21, 20, 12), mat(0x2b2f38)); beret.scale.set(1.3, 0.32, 1.3); beret.position.set(-0.03, 0.22, -0.02); beret.rotation.z = 0.28; head.add(beret);
    const nub = mesh(new THREE.SphereGeometry(0.035, 8, 6), mat(0x2b2f38)); nub.position.set(-0.08, 0.3, -0.02); head.add(nub);
    ant.visible = false; tip.position.set(0.12, 0.27, 0); tip.scale.setScalar(0.6);
  } else if (a.id === 'lister') {
    const board = mesh(new THREE.BoxGeometry(0.2, 0.27, 0.02), mat(0xb7875a)); board.position.set(0, -0.13, 0.07); L.hand.add(board);
    const paper = mesh(new THREE.BoxGeometry(0.17, 0.21, 0.005), cream); paper.position.set(0, -0.15, 0.083); L.hand.add(paper);
    const clip = mesh(new THREE.BoxGeometry(0.08, 0.03, 0.03), dark); clip.position.set(0, -0.01, 0.08); L.hand.add(clip);
    const pencil = mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.26, 6), mat(0xf3c23d)); pencil.rotation.z = Math.PI / 2.4; pencil.position.set(0.25, 0.06, 0); head.add(pencil);
  } else if (a.id === 'analyst') {
    for (const x of [-0.075, 0.075]) { const r = mesh(new THREE.TorusGeometry(0.058, 0.011, 8, 20), dark, false); r.position.set(x, 0.015, 0.3); head.add(r); }
    const bridge = mesh(new THREE.BoxGeometry(0.04, 0.012, 0.012), dark, false); bridge.position.set(0, 0.025, 0.305); head.add(bridge);
    const tab = mesh(new THREE.BoxGeometry(0.24, 0.17, 0.02), dark); tab.position.set(0, -0.13, 0.07); L.hand.add(tab);
    [0.04, 0.08, 0.12].forEach((hgt, i) => { const b = new THREE.Mesh(new THREE.BoxGeometry(0.04, hgt, 0.006), new THREE.MeshBasicMaterial({ color: 0x9df0ae })); b.position.set(-0.06 + i * 0.06, -0.2 + hgt / 2, 0.083); L.hand.add(b); });
  } else if (a.id === 'marketer') {
    // A megaphone held forward in the right hand.
    const h = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.12, 8), dark); h.position.y = -0.07; R.hand.add(h);
    const horn = mesh(new THREE.CylinderGeometry(0.11, 0.04, 0.24, 18, 1, true), mat(0xfff1e6)); horn.rotation.x = Math.PI / 2; horn.position.set(0, -0.14, 0.12); R.hand.add(horn);
    const rim = mesh(new THREE.TorusGeometry(0.11, 0.012, 8, 24), mat(0xff7a8a)); rim.position.set(0, -0.14, 0.24); R.hand.add(rim);
  } else if (a.id === 'support') {
    // A headset: band over the head, ear cups and a small mic.
    const band = mesh(new THREE.TorusGeometry(0.27, 0.018, 8, 28, Math.PI), dark, false); band.position.set(0, 0.02, 0); head.add(band);
    for (const x of [-0.27, 0.27]) { const cup = mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 16), dark); cup.rotation.z = Math.PI / 2; cup.position.set(x, 0.02, 0); head.add(cup); }
    const boom = mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.22, 6), dark, false); boom.rotation.x = Math.PI / 2.3; boom.position.set(0.25, -0.06, 0.12); head.add(boom);
    const mic = mesh(new THREE.SphereGeometry(0.025, 10, 8), mat(0x3fc1b0)); mic.position.set(0.24, -0.1, 0.23); head.add(mic);
  }
  dressUp(a.id, g, head, L.p, R.p);
  return { g, head, tip, eyes, armL: L.p, armR: R.p, nextBlink: 1 + Math.random() * 3, blinkStart: -9 };
}

// ---------- Office outfits ----------
const tex = (w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) => {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
};
const cloth = (color: number, map?: THREE.Texture) => new THREE.MeshStandardMaterial({ color: map ? 0xffffff : color, map, roughness: 0.9, side: THREE.DoubleSide });
const bodyR = (y: number) => 0.34 - 0.08 * (y - 0.15) / 0.7; // body radius at height y

function dressUp(id: AgentId, g: THREE.Group, head: THREE.Group, armL: THREE.Group, armR: THREE.Group) {
  if (id === 'hub') return;
  /** A band of cloth around the body; theta 0 is the front. A gap leaves the front open (jackets). */
  const garment = (y0: number, y1: number, m: THREE.Material, pad = 0.018, gap = 0, front = 0) => {
    const len = front ? front : Math.PI * 2 - gap, start = front ? -front / 2 : gap / 2;
    const geo = new THREE.CylinderGeometry(bodyR(y1) + pad, bodyR(y0) + pad, y1 - y0, 36, 1, true, start, len);
    const o = mesh(geo, m); o.position.y = (y0 + y1) / 2; g.add(o); return o;
  };
  const onFront = (o: THREE.Object3D, x: number, y: number, pad: number) => { o.position.set(x, y, Math.sqrt(Math.max(0, (bodyR(y) + pad) ** 2 - x * x))); o.rotation.y = Math.asin(x / (bodyR(y) + pad)); g.add(o); return o; };
  const sleeve = (m: THREE.Material, len = 0.24, cuff?: THREE.Material) => {
    for (const arm of [armL, armR]) {
      const sl = mesh(new THREE.CylinderGeometry(0.068, 0.072, len, 12), m); sl.position.y = -len / 2 + 0.02; arm.add(sl);
      if (cuff) { const c = mesh(new THREE.TorusGeometry(0.072, 0.018, 6, 16), cuff); c.rotation.x = Math.PI / 2; c.position.y = -len + 0.02; arm.add(c); }
    }
  };
  const collar = (m: THREE.Material) => { for (const s of [-1, 1]) { const c = mesh(new THREE.BoxGeometry(0.09, 0.05, 0.02), m); c.rotation.z = s * 0.5; onFront(c, s * 0.055, 0.83, 0.03); } };
  const lapels = (m: THREE.Material) => { for (const s of [-1, 1]) { const l = mesh(new THREE.BoxGeometry(0.06, 0.24, 0.015), m); l.rotation.z = s * -0.35; onFront(l, s * 0.1, 0.68, 0.03); } };
  const white = cloth(0xfbf8f2);

  // Everyone: a PawsEase lanyard and ID badge
  const badgeMap = tex(64, 88, c => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, 64, 88); c.fillStyle = '#f3b443'; c.fillRect(0, 0, 64, 20);
    c.fillStyle = '#5a4a3c'; c.beginPath(); c.ellipse(32, 52, 11, 9, 0, 0, 7); c.fill();
    for (const [x, y] of [[18, 38], [26, 31], [38, 31], [46, 38]]) { c.beginPath(); c.ellipse(x, y, 4, 5, 0, 0, 7); c.fill(); }
    c.fillRect(14, 70, 36, 5);
  });
  const strapMat = cloth(0xf3b443);
  for (const s of [-1, 1]) { const st = mesh(new THREE.BoxGeometry(0.018, 0.3, 0.008), strapMat, false); st.rotation.z = s * 0.28; onFront(st, s * 0.045, 0.71, 0.045); }
  const badge = new THREE.Mesh(new THREE.PlaneGeometry(0.085, 0.115), new THREE.MeshBasicMaterial({ map: badgeMap })); onFront(badge, 0, 0.53, 0.05);

  if (id === 'scout') {
    // Detective: trench coat with belt and popped collar, plus a deerstalker hat
    const tan = cloth(0xc9a46a), darkTan = cloth(0x8a6a3e);
    garment(0.16, 0.84, tan, 0.024, 0.45);
    const belt = garment(0.4, 0.47, darkTan, 0.032, 0.45);
    belt.renderOrder = 1;
    const buckle = mesh(new THREE.BoxGeometry(0.06, 0.06, 0.015), mat(0xd9b27c)); onFront(buckle, 0.11, 0.435, 0.04);
    for (const s of [-1, 1]) { const c = mesh(new THREE.BoxGeometry(0.12, 0.13, 0.02), tan); c.rotation.set(-0.3, s * 0.3, s * 0.45); onFront(c, s * 0.12, 0.86, 0.02); }
    sleeve(tan, 0.3, darkTan);
    const check = tex(64, 64, c => { c.fillStyle = '#b08850'; c.fillRect(0, 0, 64, 64); c.fillStyle = '#6b4f2c'; for (let y = 0; y < 64; y += 16) for (let x = (y / 16) % 2 * 8; x < 64; x += 16) c.fillRect(x, y, 8, 8); });
    check.wrapS = check.wrapT = THREE.RepeatWrapping; check.repeat.set(4, 2);
    const hatMat = cloth(0, check);
    const cap = mesh(new THREE.SphereGeometry(0.295, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), hatMat); cap.scale.y = 0.75; cap.position.y = 0.04; head.add(cap);
    for (const [start, z] of [[Math.PI, 0.22], [0, -0.22]] as const) {
      const brim = mesh(new THREE.CircleGeometry(0.17, 20, start, Math.PI), hatMat); brim.rotation.x = -Math.PI / 2 + (z > 0 ? 0.25 : -0.25); brim.position.set(0, 0.06, z * 0.7); head.add(brim);
    }
    const bow = mesh(new THREE.SphereGeometry(0.035, 10, 8), cloth(0x6b4f2c)); bow.position.set(0, 0.27, 0.02); head.add(bow);
  } else if (id === 'maker') {
    // Artist: paint-splattered smock (the beret is already on)
    const smock = tex(256, 128, c => {
      c.fillStyle = '#f7f1e6'; c.fillRect(0, 0, 256, 128);
      const cols = ['#5ab8f0', '#ff8f6b', '#f3b443', '#78d68a', '#c08af0'];
      for (let i = 0; i < 26; i++) { c.fillStyle = cols[i % cols.length]; c.beginPath(); c.arc((i * 97) % 256, (i * 53) % 128, 3 + (i % 4) * 2.5, 0, 7); c.fill(); }
    });
    garment(0.18, 0.82, cloth(0, smock), 0.02, 0, 2.7);
    const strap = mesh(new THREE.TorusGeometry(0.1, 0.012, 6, 20), cloth(0xe6dccb)); strap.rotation.x = Math.PI / 2; strap.position.y = 0.88; g.add(strap);
    const pocket = mesh(new THREE.BoxGeometry(0.16, 0.08, 0.01), cloth(0xe6dccb)); onFront(pocket, 0, 0.36, 0.03);
  } else if (id === 'lister') {
    // Copywriter: argyle sweater vest and a bow tie
    const argyle = tex(128, 128, c => {
      c.fillStyle = '#d9a441'; c.fillRect(0, 0, 128, 128); c.fillStyle = '#8a5a35';
      for (const [x, y] of [[32, 32], [96, 32], [32, 96], [96, 96], [0, 64], [64, 64], [128, 64], [64, 0], [64, 128]]) { c.beginPath(); c.moveTo(x, y - 18); c.lineTo(x + 14, y); c.lineTo(x, y + 18); c.lineTo(x - 14, y); c.closePath(); c.fill(); }
    });
    argyle.wrapS = THREE.RepeatWrapping; argyle.repeat.set(3, 1);
    garment(0.34, 0.8, cloth(0, argyle), 0.022);
    collar(white);
    const red = cloth(0xd2453c);
    for (const s of [-1, 1]) { const w = mesh(new THREE.ConeGeometry(0.035, 0.07, 4), red); w.rotation.z = s * Math.PI / 2; onFront(w, s * 0.035, 0.8, 0.045); }
    const knot = mesh(new THREE.SphereGeometry(0.018, 8, 6), red); onFront(knot, 0, 0.8, 0.05);
  } else if (id === 'analyst') {
    // Numbers person: suit jacket, shirt, tie and a pocket protector full of pens
    const suit = cloth(0x4a5160);
    garment(0.3, 0.8, white, 0.012, 0, 1.4);
    garment(0.2, 0.82, suit, 0.026, 1.0);
    lapels(cloth(0x3a404c)); collar(white);
    const tie = mesh(new THREE.BoxGeometry(0.05, 0.26, 0.012), cloth(0x2b3a67)); onFront(tie, 0, 0.66, 0.03);
    const knot = mesh(new THREE.BoxGeometry(0.05, 0.04, 0.02), cloth(0x2b3a67)); onFront(knot, 0, 0.8, 0.035);
    sleeve(suit, 0.3);
    const pp = mesh(new THREE.BoxGeometry(0.07, 0.07, 0.012), white); onFront(pp, -0.17, 0.62, 0.04);
    [0xd2453c, 0x2b3a67, 0x3a9a5a].forEach((c, i) => { const pen = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.09, 6), mat(c), false); onFront(pen, -0.195 + i * 0.022, 0.66, 0.045); });
  } else if (id === 'marketer') {
    // Marketing exec: navy blazer, rolled sleeves, pink pocket square, sunglasses on the head
    const navy = cloth(0x2c3a5c);
    garment(0.3, 0.8, white, 0.012, 0, 1.4);
    garment(0.2, 0.82, navy, 0.026, 1.0);
    lapels(cloth(0x22304d)); collar(white);
    sleeve(navy, 0.16, navy);
    const sq = mesh(new THREE.ConeGeometry(0.03, 0.05, 3), cloth(0xff7a8a)); sq.rotation.z = Math.PI; onFront(sq, -0.17, 0.66, 0.04);
    const shades = new THREE.Group(); shades.position.set(0, 0.272, 0.04); shades.rotation.x = -1.4; head.add(shades);
    for (const x of [-0.085, 0.085]) {
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.06, 24), new THREE.MeshStandardMaterial({ color: 0x15151c, metalness: 0.7, roughness: 0.15, side: THREE.DoubleSide })); lens.scale.set(1.25, 0.85, 1); lens.position.set(x, 0, 0.004); shades.add(lens);
      const rim = mesh(new THREE.TorusGeometry(0.06, 0.012, 6, 24), mat(0xff7a8a), false); rim.scale.set(1.25, 0.85, 1); rim.position.x = x; shades.add(rim);
      const glare = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.012), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, side: THREE.DoubleSide })); glare.position.set(x - 0.015, 0.018, 0.008); glare.rotation.z = 0.5; shades.add(glare);
      const arm = mesh(new THREE.BoxGeometry(0.01, 0.01, 0.16), mat(0xff7a8a), false); arm.position.set(x * 1.95, 0, -0.07); shades.add(arm);
    }
    const bridge = mesh(new THREE.BoxGeometry(0.05, 0.014, 0.014), mat(0xff7a8a), false); shades.add(bridge);
  } else if (id === 'support') {
    // Help desk: a cosy open cardigan and a name sticker
    const knit = cloth(0xb9a99a);
    garment(0.2, 0.82, knit, 0.024, 0.8);
    sleeve(knit, 0.3, cloth(0xa39383));
    for (let i = 0; i < 3; i++) { const b = mesh(new THREE.SphereGeometry(0.014, 8, 6), mat(0x6a5a4c), false); onFront(b, 0.115, 0.42 + i * 0.1, 0.03); }
    const sticker = tex(128, 96, c => {
      c.fillStyle = '#d2453c'; c.fillRect(0, 0, 128, 96); c.fillStyle = '#ffffff'; c.fillRect(6, 40, 116, 50);
      c.font = 'bold 22px sans-serif'; c.textAlign = 'center'; c.fillText('HELLO', 64, 28);
      c.fillStyle = '#2a2a2a'; c.font = 'bold 15px sans-serif'; c.fillText("I'M SUPPORT", 64, 72);
    });
    const tag = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.083), new THREE.MeshBasicMaterial({ map: sticker })); onFront(tag, -0.15, 0.64, 0.035);
  }
}


/** A canvas-textured screen showing the agent's name, status and current task. */
export class AgentScreen {
  readonly canvas = document.createElement('canvas');
  readonly texture: THREE.CanvasTexture;
  readonly plane: THREE.Mesh;
  constructor(private look: AgentLook) {
    this.canvas.width = 512; this.canvas.height = 256;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    const m = new THREE.MeshBasicMaterial({ map: this.texture, side: THREE.DoubleSide, depthTest: false });
    this.plane = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.95), m);
    this.plane.renderOrder = 11;
  }
  draw(status: AgentStatus, task: string) {
    const x = this.canvas.getContext('2d')!, W = this.canvas.width, H = this.canvas.height;
    x.clearRect(0, 0, W, H);
    x.fillStyle = '#fbf7f0'; roundRect(x, 0, 0, W, H, 22); x.fill();
    x.fillStyle = this.look.css; roundRect(x, 0, 0, W, 54, [22, 22, 0, 0]); x.fill();
    x.fillStyle = '#0b0e14'; x.font = '600 28px "IBM Plex Sans", sans-serif'; x.textBaseline = 'middle';
    x.fillText(this.look.name.toUpperCase(), 22, 28);
    x.textAlign = 'right'; x.font = '500 22px "IBM Plex Sans", sans-serif'; x.fillText(STATUS_LABEL[status], W - 22, 28); x.textAlign = 'left';
    x.textBaseline = 'alphabetic';
    x.fillStyle = '#2a2620'; x.font = '600 36px "IBM Plex Sans", sans-serif';
    wrapText(x, task || (status === 'idle' ? 'Waiting for the next run' : ''), 22, 112, W - 44, 44, 3);
    if (status === 'working') { x.fillStyle = this.look.css; roundRect(x, 22, H - 30, W - 44, 8, 4); x.fill(); }
    this.texture.needsUpdate = true;
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number | number[]) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function wrapText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number, maxLines: number) {
  const words = text.split(' '); let line = '', n = 0;
  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(test).width > maxW && line) {
      if (++n >= maxLines) { ctx.fillText(line.replace(/\s*\S*$/, '') + '…', x, y); return; }
      ctx.fillText(line, x, y); y += lh; line = words[i];
    } else line = test;
  }
  ctx.fillText(line, x, y);
}
