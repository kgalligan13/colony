import * as THREE from 'three';
import type { AgentId } from '../../server/types';
import { mat, mesh } from './bots';

/** Cozy touches for the room: a window, string lights, paw art, a real clock, a napping cat and a dog that visits the desks. */
export interface Charm {
  update(t: number, dt: number): void;
  /** The agent whose desk the dog is visiting right now (the robot gives it a pat). */
  visiting: AgentId | null;
}

const canvasTex = (w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) => {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; return tex;
};

function drawPaw(c: CanvasRenderingContext2D, x: number, y: number, s: number, color: string) {
  c.fillStyle = color;
  c.beginPath(); c.ellipse(x, y + s * 0.35, s * 0.42, s * 0.34, 0, 0, Math.PI * 2); c.fill();
  for (const [dx, dy, r] of [[-0.42, -0.12, 0.15], [-0.15, -0.42, 0.16], [0.15, -0.42, 0.16], [0.42, -0.12, 0.15]] as const) {
    c.beginPath(); c.ellipse(x + dx * s, y + dy * s, r * s, r * s * 1.2, 0, 0, Math.PI * 2); c.fill();
  }
}

export function addCharm(scene: THREE.Scene, desks: { id: AgentId; angle: number }[], reduce: boolean): Charm {
  const M = reduce ? 0.25 : 1;
  const BACK_Z = -5.94, LEFT_X = -7.33;

  // ---- Window with a soft sky ----
  {
    const sky = canvasTex(256, 192, c => {
      const g = c.createLinearGradient(0, 0, 0, 192); g.addColorStop(0, '#8fc6ea'); g.addColorStop(1, '#f6dcc0'); c.fillStyle = g; c.fillRect(0, 0, 256, 192);
      c.fillStyle = 'rgba(255,255,255,.9)';
      for (const [x, y, r] of [[60, 60, 22], [85, 52, 28], [112, 62, 20], [180, 100, 18], [200, 94, 24], [222, 104, 16]]) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
      c.fillStyle = '#9cc58a'; c.beginPath(); c.ellipse(70, 205, 140, 50, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#86b676'; c.beginPath(); c.ellipse(220, 210, 120, 48, 0, 0, Math.PI * 2); c.fill();
    });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.6), new THREE.MeshBasicMaterial({ map: sky })); glass.position.set(-3.6, 2.45, BACK_Z); scene.add(glass);
    const wood = mat(0xf4ede2);
    for (const [w, h, x, y] of [[2.4, 0.1, 0, 0.85], [2.4, 0.1, 0, -0.85], [0.1, 1.8, -1.15, 0], [0.1, 1.8, 1.15, 0], [0.06, 1.6, 0, 0], [2.2, 0.06, 0, 0]]) {
      const b = mesh(new THREE.BoxGeometry(w, h, 0.08), wood, false); b.position.set(-3.6 + x, 2.45 + y, BACK_Z + 0.04); scene.add(b);
    }
    const sill = mesh(new THREE.BoxGeometry(2.6, 0.08, 0.3), mat(0xe6dccb)); sill.position.set(-3.6, 1.56, BACK_Z + 0.12); scene.add(sill);
    // a little succulent on the sill
    const pot = mesh(new THREE.CylinderGeometry(0.1, 0.08, 0.16, 12), mat(0xd47f5b)); pot.position.set(-2.8, 1.68, BACK_Z + 0.15); scene.add(pot);
    const leaf = mesh(new THREE.IcosahedronGeometry(0.12, 0), mat(0x76b56b, { flatShading: true })); leaf.position.set(-2.8, 1.82, BACK_Z + 0.15); scene.add(leaf);
  }

  // ---- String lights along the top of the back wall ----
  const bulbs: THREE.Mesh[] = [];
  {
    const colors = [0xffd27a, 0xff9e7a, 0xfff1c4, 0x9fe0c9];
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 26; i++) {
      const x = -7 + (14 * i) / 26, sag = 0.22 * Math.sin(((i % 6.5) / 6.5) * Math.PI);
      pts.push(new THREE.Vector3(x, 3.85 - sag, BACK_Z + 0.08));
      if (i % 1 === 0 && i > 0 && i < 26) {
        const b = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), new THREE.MeshStandardMaterial({ color: colors[i % 4], emissive: colors[i % 4], emissiveIntensity: 1.2 }));
        b.position.set(x, 3.85 - sag - 0.08, BACK_Z + 0.1); scene.add(b); bulbs.push(b);
      }
    }
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x5a4a3c })));
  }

  // ---- Framed paw-print art on the side wall ----
  const frame = (x: number, y: number, z: number, w: number, h: number, rotY: number, art: THREE.Texture, frameColor: number) => {
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rotY;
    g.add(mesh(new THREE.BoxGeometry(w + 0.14, h + 0.14, 0.05), mat(frameColor), false));
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: art })); p.position.z = 0.03; g.add(p);
    scene.add(g);
  };
  frame(LEFT_X, 2.35, -4.3, 1.0, 1.25, Math.PI / 2, canvasTex(200, 250, c => {
    c.fillStyle = '#fbf3e6'; c.fillRect(0, 0, 200, 250);
    drawPaw(c, 100, 110, 70, '#e8956b');
    c.fillStyle = '#5a4a3c'; c.font = 'bold 22px sans-serif'; c.textAlign = 'center'; c.fillText('good pets', 100, 215);
  }), 0x3a332c);
  frame(LEFT_X, 2.1, -2.7, 0.7, 0.7, Math.PI / 2, canvasTex(160, 160, c => {
    c.fillStyle = '#e4f1ec'; c.fillRect(0, 0, 160, 160);
    drawPaw(c, 55, 65, 34, '#6f8f9a'); drawPaw(c, 108, 100, 34, '#6f8f9a');
  }), 0xb7875a);

  // ---- A wall clock that shows the real time ----
  const hands: { h: THREE.Object3D; m: THREE.Object3D } = { h: new THREE.Group(), m: new THREE.Group() };
  {
    const g = new THREE.Group(); g.position.set(0.6, 3.05, BACK_Z + 0.05); scene.add(g);
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.42, 40), new THREE.MeshBasicMaterial({ map: canvasTex(128, 128, c => {
      c.fillStyle = '#fffaf1'; c.beginPath(); c.arc(64, 64, 64, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#5a4a3c';
      for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; c.beginPath(); c.arc(64 + Math.sin(a) * 52, 64 - Math.cos(a) * 52, i % 3 ? 2.5 : 4.5, 0, Math.PI * 2); c.fill(); }
      drawPaw(c, 64, 84, 14, '#e8956b');
    }) }));
    g.add(face);
    const rim = mesh(new THREE.TorusGeometry(0.43, 0.035, 8, 40), mat(0xf3b443), false); g.add(rim);
    const hand = (len: number, w: number, color: number, o: THREE.Object3D) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, len, 0.01), new THREE.MeshBasicMaterial({ color })); b.position.y = len / 2; o.add(b); o.position.z = 0.02; g.add(o); };
    hand(0.22, 0.04, 0x3a332c, hands.h); hand(0.33, 0.025, 0x3a332c, hands.m);
    hands.m.position.z = 0.025;
  }

  // ---- Cat napping on the rug ----
  const cat = new THREE.Group();
  const catParts: { body: THREE.Mesh; tail: THREE.Group } = {} as any;
  {
    const fur = mat(0xf0a35e), cream = mat(0xfff1e0), dark = new THREE.MeshBasicMaterial({ color: 0x3a2a20 });
    const body = mesh(new THREE.SphereGeometry(0.3, 20, 14), fur); body.scale.set(1.25, 0.62, 0.95); body.position.y = 0.19; cat.add(body);
    const head = new THREE.Group(); head.position.set(0.3, 0.22, 0.12); cat.add(head);
    head.add(mesh(new THREE.SphereGeometry(0.17, 18, 12), fur));
    const muzzle = mesh(new THREE.SphereGeometry(0.08, 12, 8), cream); muzzle.position.set(0.1, -0.05, 0.07); muzzle.scale.set(1, 0.7, 1); head.add(muzzle);
    for (const z of [-0.08, 0.08]) {
      const ear = mesh(new THREE.ConeGeometry(0.06, 0.12, 4), fur); ear.position.set(-0.02, 0.15, z); ear.rotation.x = z * 2; head.add(ear);
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.012, 0.05), dark); eye.position.set(0.15, 0.03, z * 0.8); head.add(eye); // closed eyes
    }
    for (let i = 0; i < 3; i++) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.012, 0.22), new THREE.MeshBasicMaterial({ color: 0xd9823f })); s.position.set(-0.12 + i * 0.12, 0.37, 0); cat.add(s); } // stripes
    const tail = new THREE.Group(); tail.position.set(-0.33, 0.1, 0); cat.add(tail);
    const tseg = mesh(new THREE.CapsuleGeometry(0.045, 0.38, 4, 8), fur); tseg.rotation.x = Math.PI / 2; tseg.position.z = 0.2; tail.add(tseg);
    const tip = mesh(new THREE.SphereGeometry(0.05, 8, 6), cream); tip.position.z = 0.42; tail.add(tip);
    catParts.body = body; catParts.tail = tail;
    cat.position.set(-1.55, 0.012, 2.05); cat.rotation.y = 0.6; scene.add(cat);
    // a little cushion under the cat
    const cushion = mesh(new THREE.CylinderGeometry(0.5, 0.52, 0.08, 24), mat(0xc08af0)); cushion.position.set(-1.55, 0.05, 2.05); scene.add(cushion);
    cat.position.y = 0.09;
  }
  const zzz: THREE.Sprite[] = [];
  const zTex = canvasTex(64, 64, c => { c.fillStyle = '#5a4a3c'; c.font = 'bold 48px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('z', 32, 34); });
  for (let i = 0; i < 3; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: zTex, transparent: true, depthWrite: false })); s.scale.setScalar(0.18); scene.add(s); zzz.push(s); }

  // ---- Dog that wanders between the desks ----
  const dog = new THREE.Group();
  const legs: THREE.Object3D[] = [];
  let dogTail!: THREE.Object3D, dogHead!: THREE.Object3D;
  {
    const fur = mat(0xd9b27c), white = mat(0xfff6ea), dark = new THREE.MeshBasicMaterial({ color: 0x2b2018 });
    const body = mesh(new THREE.CapsuleGeometry(0.15, 0.36, 4, 12), fur); body.rotation.z = Math.PI / 2; body.position.y = 0.36; dog.add(body);
    const chest = mesh(new THREE.SphereGeometry(0.13, 12, 10), white); chest.position.set(0.2, 0.33, 0); dog.add(chest);
    dogHead = new THREE.Group(); dogHead.position.set(0.33, 0.55, 0); dog.add(dogHead);
    dogHead.add(mesh(new THREE.SphereGeometry(0.14, 16, 12), fur));
    const snout = mesh(new THREE.BoxGeometry(0.13, 0.09, 0.11), white); snout.position.set(0.13, -0.04, 0); dogHead.add(snout);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), dark); nose.position.set(0.2, -0.01, 0); dogHead.add(nose);
    for (const z of [-0.1, 0.1]) {
      const ear = mesh(new THREE.BoxGeometry(0.05, 0.14, 0.07), mat(0x9a6b45)); ear.position.set(-0.02, -0.02, z * 1.25); ear.rotation.x = z * 2.5; dogHead.add(ear);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), dark); eye.position.set(0.11, 0.04, z * 0.6); dogHead.add(eye);
    }
    const collar = mesh(new THREE.TorusGeometry(0.11, 0.02, 6, 16), mat(0x3fc1b0), false); collar.rotation.y = Math.PI / 2; collar.position.set(0.27, 0.45, 0); dog.add(collar);
    for (const [x, z] of [[0.18, 0.08], [0.18, -0.08], [-0.18, 0.08], [-0.18, -0.08]]) {
      const pivot = new THREE.Group(); pivot.position.set(x, 0.3, z); dog.add(pivot);
      const leg = mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.28, 8), fur); leg.position.y = -0.14; pivot.add(leg);
      const paw = mesh(new THREE.SphereGeometry(0.045, 8, 6), white); paw.position.y = -0.28; pivot.add(paw);
      legs.push(pivot);
    }
    dogTail = new THREE.Group(); dogTail.position.set(-0.3, 0.45, 0); dog.add(dogTail);
    const tl = mesh(new THREE.CapsuleGeometry(0.03, 0.18, 4, 8), fur); tl.position.y = 0.1; tl.rotation.z = 0.5; dogTail.add(tl);
    scene.add(dog);
  }
  // Dog bed near the front
  const BED_ANGLE = -100 * Math.PI / 180;
  const ringPos = (a: number, r: number) => new THREE.Vector3(r * Math.cos(a), 0, 0.9 - r * Math.sin(a));
  {
    const p = ringPos(BED_ANGLE, 3.15);
    const bed = mesh(new THREE.TorusGeometry(0.42, 0.13, 10, 24), mat(0x6f8f9a)); bed.rotation.x = -Math.PI / 2; bed.position.set(p.x, 0.12, p.z); scene.add(bed);
    const pad = mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.08, 24), mat(0xfff1e0)); pad.position.set(p.x, 0.06, p.z); scene.add(pad);
    const bone = new THREE.Group(); bone.position.set(p.x + 0.7, 0.04, p.z - 0.1); bone.rotation.y = 0.8; scene.add(bone);
    bone.add(mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.22, 8), mat(0xfff6ea)).rotateZ(Math.PI / 2));
    for (const x of [-0.11, 0.11]) for (const z of [-0.025, 0.025]) { const k = mesh(new THREE.SphereGeometry(0.04, 8, 6), mat(0xfff6ea)); k.position.set(x, 0, z); bone.add(k); }
  }

  // Dog behaviour: walk along a ring around the Coordinator, visit a desk, sit, sometimes nap in the bed.
  const R_WALK = 2.95;
  let ang = BED_ANGLE, target = BED_ANGLE, mode: 'walk' | 'sit' | 'nap' = 'nap', until = 4, goal: AgentId | null = null;
  const shortest = (from: number, to: number) => { let d = (to - from) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
  const charm: Charm = {
    visiting: null,
    update(t, dt) {
      // lights twinkle, clock ticks
      bulbs.forEach((b, i) => { (b.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.9 + Math.sin(t * 1.6 * M + i * 1.7) * 0.35; });
      const now = new Date(), mins = now.getMinutes() + now.getSeconds() / 60, hrs = (now.getHours() % 12) + mins / 60;
      hands.m.rotation.z = -(mins / 60) * Math.PI * 2; hands.h.rotation.z = -(hrs / 12) * Math.PI * 2;

      // cat breathes, tail swishes, z's float up
      catParts.body.scale.y = 0.62 + Math.sin(t * 1.4 * M) * 0.025;
      catParts.tail.rotation.y = Math.sin(t * 0.9 * M) * 0.35;
      const head = new THREE.Vector3(); cat.localToWorld(head.set(0.3, 0.45, 0.12));
      zzz.forEach((s, i) => {
        const k = ((t * 0.35 * M + i / 3) % 1);
        s.position.set(head.x + k * 0.35, head.y + k * 0.7, head.z - k * 0.1);
        (s.material as THREE.SpriteMaterial).opacity = Math.sin(k * Math.PI) * 0.85; s.scale.setScalar(0.12 + k * 0.12);
      });

      // dog
      if (mode !== 'walk' && t > until) {
        const roll = Math.random();
        if (roll < 0.25 && mode !== 'nap') { goal = null; target = BED_ANGLE; }
        else { const d = desks[Math.floor(Math.random() * desks.length)]; goal = d.id; target = d.angle; }
        mode = 'walk'; charm.visiting = null;
      }
      const pos = ringPos(ang, mode === 'nap' ? 3.15 : R_WALK);
      if (mode === 'walk') {
        const d = shortest(ang, target), step = Math.sign(d) * Math.min(Math.abs(d), dt * 0.35);
        ang += step;
        const next = ringPos(ang, R_WALK); dog.position.lerp(next, 0.25);
        const dir = Math.sign(d) || 1; // walking direction along the ring; the dog's nose points along local +x
        dog.rotation.y = Math.atan2(dir * Math.cos(ang), -dir * Math.sin(ang));
        legs.forEach((l, i) => { l.rotation.z = Math.sin(t * 10 + (i % 2 ? Math.PI : 0) + (i > 1 ? Math.PI : 0)) * 0.5; });
        dog.position.y = Math.abs(Math.sin(t * 10)) * 0.02;
        dogTail.rotation.x = Math.sin(t * 12) * 0.4;
        if (Math.abs(d) < 0.01) {
          if (goal) { mode = 'sit'; charm.visiting = goal; until = t + 4 + Math.random() * 4; }
          else { mode = 'nap'; until = t + 10 + Math.random() * 10; }
        }
      } else {
        dog.position.lerp(pos, 0.08);
        legs.forEach(l => { l.rotation.z *= 0.8; });
        if (mode === 'sit') {
          dog.rotation.y = ang; // face outward, toward the desk
          dogTail.rotation.x = Math.sin(t * 16 * M) * 0.6; dogHead.rotation.z = 0.25 + Math.sin(t * 2 * M) * 0.08;
          dog.position.y = 0;
        } else {
          dogHead.rotation.z = -0.35; dogTail.rotation.x = Math.sin(t * 2 * M) * 0.1;
          dog.position.y = -0.1 + Math.sin(t * 1.3 * M) * 0.01;
        }
      }
    },
  };
  dog.position.copy(ringPos(BED_ANGLE, 3.15));
  return charm;
}
