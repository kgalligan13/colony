import * as THREE from 'three';
import { mat, mesh } from './bots';

/** The office cat: naps, stretches, sits, grooms, wanders, and meows (out loud when you click it). */
export interface Cat { root: THREE.Group; update(t: number, dt: number): void; pet(): void }

type State = 'nap' | 'stretch' | 'sit' | 'groom' | 'walk';
interface Pose { hipsY: number; tilt: number; front: number; back: number; paw: number; headTilt: number; headTurn: number; curl: number; tailUp: number; eyes: number; mouth: number }

const POSES: Record<State, Pose> = {
  nap:     { hipsY: 0.10, tilt: 0,     front: 1.45, back: -1.45, paw: 1.45, headTilt: -0.35, headTurn: 1.0, curl: 1, tailUp: 0,   eyes: 0, mouth: 0 },
  stretch: { hipsY: 0.24, tilt: -0.32, front: -1.1, back: 0,     paw: -1.1, headTilt: 0.15,  headTurn: 0,   curl: 0, tailUp: 0.9, eyes: 0, mouth: 0.6 },
  sit:     { hipsY: 0.13, tilt: 0.75,  front: -0.75, back: -1.5, paw: -0.75, headTilt: 0.05, headTurn: 0,   curl: 0.6, tailUp: 0, eyes: 1, mouth: 0 },
  groom:   { hipsY: 0.13, tilt: 0.75,  front: -0.75, back: -1.5, paw: -2.3, headTilt: -0.25, headTurn: 0.35, curl: 0.6, tailUp: 0, eyes: 0, mouth: 0.3 },
  walk:    { hipsY: 0.22, tilt: 0,     front: 0,    back: 0,     paw: 0,    headTilt: 0.05,  headTurn: 0,   curl: 0, tailUp: 1,   eyes: 1, mouth: 0 },
};

// Floor spots the cat likes (clear of desks and the Coordinator's table). The first is its cushion.
const SPOTS: [number, number][] = [[-1.55, 2.05], [1.8, 2.9], [0.9, 3.4], [-3.2, 2.6], [2.9, 1.6], [-2.4, 3.6]];

let audio: AudioContext | null = null;
function meowSound() {
  try {
    audio ??= new AudioContext();
    const ac = audio, t = ac.currentTime;
    const o = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(480, t); o.frequency.linearRampToValueAtTime(820, t + 0.18); o.frequency.linearRampToValueAtTime(390, t + 0.62);
    f.type = 'bandpass'; f.Q.value = 3; f.frequency.setValueAtTime(900, t); f.frequency.linearRampToValueAtTime(1900, t + 0.2); f.frequency.linearRampToValueAtTime(800, t + 0.6);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.06); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(f).connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.75);
  } catch { /* no audio available: the bubble still shows */ }
}

const spriteFrom = (w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) => {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; draw(cv.getContext('2d')!);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0 }));
};

export function makeCat(scene: THREE.Scene, reduce: boolean): Cat {
  const M = reduce ? 0.25 : 1;
  const fur = mat(0xf0a35e), cream = mat(0xfff1e0), stripe = mat(0xd9823f), pink = mat(0xf2a3a8), dark = new THREE.MeshBasicMaterial({ color: 0x2a1d16 });

  const root = new THREE.Group(); scene.add(root);
  root.traverse(o => { o.userData.cat = true; });

  // Hips are the pivot: tilting them up makes the cat sit.
  const hips = new THREE.Group(); root.add(hips);
  const torso = new THREE.Group(); hips.add(torso);
  const body = mesh(new THREE.CapsuleGeometry(0.12, 0.3, 6, 14), fur); body.rotation.z = Math.PI / 2; body.position.set(0.17, 0.02, 0); torso.add(body);
  const chest = mesh(new THREE.SphereGeometry(0.1, 14, 10), cream); chest.position.set(0.3, -0.01, 0); chest.scale.set(0.9, 1, 1.05); torso.add(chest);
  for (let i = 0; i < 4; i++) { const s = mesh(new THREE.TorusGeometry(0.122, 0.012, 6, 16, Math.PI), stripe, false); s.rotation.y = Math.PI / 2; s.position.set(0.02 + i * 0.09, 0.02, 0); torso.add(s); }

  const leg = (parent: THREE.Object3D, x: number, z: number, len: number) => {
    const p = new THREE.Group(); p.position.set(x, -0.04, z); parent.add(p);
    const l = mesh(new THREE.CapsuleGeometry(0.035, len, 4, 8), fur); l.position.y = -len / 2 - 0.02; p.add(l);
    const paw = mesh(new THREE.SphereGeometry(0.042, 10, 8), cream); paw.scale.set(1.2, 0.7, 1); paw.position.set(0.012, -len - 0.04, 0); p.add(paw);
    return p;
  };
  const frontL = leg(torso, 0.32, 0.065, 0.13), frontR = leg(torso, 0.32, -0.065, 0.13);
  const backL = leg(hips, 0.02, 0.075, 0.12), backR = leg(hips, 0.02, -0.075, 0.12);

  // Head stays level while the body tilts.
  const neck = new THREE.Group(); neck.position.set(0.38, 0.1, 0); torso.add(neck);
  const head = new THREE.Group(); neck.add(head);
  head.add(mesh(new THREE.SphereGeometry(0.115, 20, 14), fur));
  for (const z of [-0.05, 0.05]) { const cheek = mesh(new THREE.SphereGeometry(0.06, 12, 8), cream); cheek.position.set(0.075, -0.04, z); head.add(cheek); }
  const nose = mesh(new THREE.SphereGeometry(0.016, 8, 6), pink, false); nose.position.set(0.118, -0.012, 0); head.add(nose);
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), new THREE.MeshBasicMaterial({ color: 0x7a3030 })); mouth.position.set(0.11, -0.06, 0); mouth.scale.set(0.6, 0.01, 1); head.add(mouth);
  const openEyes: THREE.Object3D[] = [], shutEyes: THREE.Object3D[] = [];
  for (const z of [-0.048, 0.048]) {
    const ear = mesh(new THREE.ConeGeometry(0.045, 0.08, 4), fur); ear.position.set(-0.01, 0.1, z * 1.35); ear.rotation.set(z * 4, 0, -0.15); head.add(ear);
    const inner = mesh(new THREE.ConeGeometry(0.026, 0.05, 4), pink, false); inner.position.set(0.01, 0.095, z * 1.35); inner.rotation.set(z * 4, 0, -0.15); head.add(inner);
    const eye = new THREE.Group(); eye.position.set(0.098, 0.022, z); head.add(eye);
    eye.add(new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), new THREE.MeshBasicMaterial({ color: 0x3a6b3a })));
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), dark); pupil.position.x = 0.014; pupil.scale.set(1, 1.5, 0.6); eye.add(pupil);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.005, 6, 4), new THREE.MeshBasicMaterial({ color: 0xffffff })); glint.position.set(0.02, 0.008, 0.005); eye.add(glint);
    openEyes.push(eye);
    const shut = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.006, 0.034), dark); shut.position.set(0.11, 0.02, z); head.add(shut); shutEyes.push(shut);
  }
  const whiskers: THREE.Vector3[] = [];
  for (const side of [-1, 1]) for (const dy of [-0.01, 0.01]) whiskers.push(new THREE.Vector3(0.1, -0.03, side * 0.05), new THREE.Vector3(0.12, -0.03 + dy * 3, side * 0.17));
  head.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(whiskers), new THREE.LineBasicMaterial({ color: 0xfff6ea })));

  // Tail: a chain of joints so it can curl around the body or stand up.
  const tailJoints: THREE.Group[] = [];
  let parent: THREE.Object3D = hips;
  for (let i = 0; i < 5; i++) {
    const j = new THREE.Group(); j.position.set(i === 0 ? -0.12 : -0.085, i === 0 ? 0.03 : 0, 0); parent.add(j);
    const seg = mesh(new THREE.CapsuleGeometry(0.03 - i * 0.002, 0.06, 4, 8), i === 4 ? cream : i % 2 ? stripe : fur); seg.rotation.z = Math.PI / 2; seg.position.x = -0.04; j.add(seg);
    tailJoints.push(j); parent = j;
  }

  root.traverse(o => { o.userData.cat = true; });

  // Cushion
  const cushion = mesh(new THREE.CylinderGeometry(0.5, 0.52, 0.08, 24), mat(0xc08af0)); cushion.position.set(SPOTS[0][0], 0.05, SPOTS[0][1]); scene.add(cushion);

  // Speech bubble and sleepy z's
  const bubble = spriteFrom(256, 128, c => {
    c.fillStyle = '#ffffff'; c.strokeStyle = '#5a4a3c'; c.lineWidth = 6;
    c.beginPath(); c.roundRect(8, 8, 240, 86, 40); c.fill(); c.stroke();
    c.beginPath(); c.moveTo(70, 92); c.lineTo(52, 122); c.lineTo(100, 94); c.closePath(); c.fill();
    c.fillStyle = '#5a4a3c'; c.font = 'bold 52px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('meow!', 128, 52);
  });
  bubble.scale.set(0.6, 0.3, 1); scene.add(bubble);
  const zzz = [0, 1, 2].map(() => {
    const s = spriteFrom(64, 64, c => { c.fillStyle = '#5a4a3c'; c.font = 'bold 48px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('z', 32, 34); });
    scene.add(s); return s;
  });

  const pose: Pose = { ...POSES.nap };
  let state: State = 'nap', until = 8 + Math.random() * 8, meowUntil = 0, nextBlink = 2;
  let target = new THREE.Vector3(SPOTS[0][0], 0, SPOTS[0][1]), heading = 0.6, onCushion = true;
  root.position.set(SPOTS[0][0], 0.09, SPOTS[0][1]); root.rotation.y = heading;

  const meow = (loud: boolean) => { meowUntil = clockT + 1.6; if (loud) meowSound(); };
  let clockT = 0;
  const next = (s: State, secs: number) => { state = s; until = clockT + secs; };
  const pickNext = () => {
    switch (state) {
      case 'nap': next('stretch', 2.2); break;
      case 'stretch': next('sit', 3 + Math.random() * 3); if (Math.random() < 0.5) meow(false); break;
      case 'sit': if (Math.random() < 0.5) next('groom', 3 + Math.random() * 3); else startWalk(); break;
      case 'groom': if (Math.random() < 0.35) meow(false); onCushion && Math.random() < 0.3 ? next('nap', 15 + Math.random() * 15) : startWalk(); break;
      case 'walk': break;
    }
  };
  function startWalk() {
    const home = Math.random() < 0.35;
    const [x, z] = home ? SPOTS[0] : SPOTS[1 + Math.floor(Math.random() * (SPOTS.length - 1))];
    target = new THREE.Vector3(x, 0, z); state = 'walk'; until = Infinity; onCushion = false;
  }

  return {
    root,
    pet() {
      meow(true);
      if (state === 'nap' || state === 'walk') { next('sit', 4); }
      else until = Math.max(until, clockT + 2);
    },
    update(t, dt) {
      clockT = t;
      if (t > until) pickNext();

      // Walking toward the next spot
      if (state === 'walk') {
        const to = new THREE.Vector3(target.x - root.position.x, 0, target.z - root.position.z);
        const dist = to.length();
        if (dist < 0.05) {
          onCushion = target.x === SPOTS[0][0] && target.z === SPOTS[0][1];
          next(onCushion && Math.random() < 0.6 ? 'nap' : 'sit', onCushion ? 12 + Math.random() * 12 : 4 + Math.random() * 4);
        } else {
          const want = Math.atan2(-to.z, to.x);
          let d = want - heading; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
          heading += d * Math.min(1, dt * 5);
          const step = Math.min(dist, dt * 0.45);
          root.position.x += Math.cos(heading) * step; root.position.z -= Math.sin(heading) * step;
        }
      }
      root.rotation.y = heading;
      root.position.y = THREE.MathUtils.lerp(root.position.y, onCushion && state !== 'walk' ? 0.09 : 0, 0.1);

      // Blend toward the pose for this state
      const goal = POSES[state], k = Math.min(1, dt * 4);
      (Object.keys(pose) as (keyof Pose)[]).forEach(key => { pose[key] += (goal[key] - pose[key]) * k; });
      const meowing = t < meowUntil;

      hips.position.set(-0.17, pose.hipsY, 0);
      hips.rotation.z = pose.tilt;
      neck.rotation.z = -pose.tilt; // keep the head level
      const breathe = state === 'nap' ? Math.sin(t * 1.4 * M) * 0.03 : 0;
      body.scale.set(1, 1 + breathe, 1 + breathe);
      const swing = state === 'walk' ? Math.sin(t * 9) * 0.55 : 0;
      frontL.rotation.z = pose.front - pose.tilt * 0 + swing;
      frontR.rotation.z = (state === 'groom' ? pose.paw : pose.front) - swing;
      backL.rotation.z = pose.back - swing;
      backR.rotation.z = pose.back + swing;
      head.rotation.z = pose.headTilt + (meowing ? 0.35 : 0) + (state === 'groom' ? Math.sin(t * 7 * M) * 0.12 : 0);
      head.rotation.y = pose.headTurn + (state === 'sit' ? Math.sin(t * 0.5 * M) * 0.4 : 0);
      tailJoints.forEach((j, i) => {
        j.rotation.y = pose.curl * (i === 0 ? 0.9 : 0.45) + Math.sin(t * 1.3 * M + i * 0.6) * (0.08 + i * 0.03);
        j.rotation.z = -pose.tailUp * (i === 0 ? 1.1 : -0.12);
      });
      mouth.scale.y = Math.max(0.01, meowing ? 0.9 : pose.mouth);
      if (t > nextBlink) nextBlink = t + 3 + Math.random() * 4;
      const awake = pose.eyes > 0.5 && !(t > nextBlink - 0.15) || meowing;
      openEyes.forEach(e => { e.visible = awake; });
      shutEyes.forEach(e => { e.visible = !awake; });

      // Bubble and z's float above the head
      const hp = new THREE.Vector3(); head.getWorldPosition(hp);
      bubble.position.set(hp.x + 0.25, hp.y + 0.38, hp.z);
      (bubble.material as THREE.SpriteMaterial).opacity += ((meowing ? 1 : 0) - (bubble.material as THREE.SpriteMaterial).opacity) * 0.2;
      zzz.forEach((s, i) => {
        const p = (t * 0.35 * M + i / 3) % 1;
        s.position.set(hp.x + p * 0.3, hp.y + 0.15 + p * 0.6, hp.z - p * 0.1);
        (s.material as THREE.SpriteMaterial).opacity = state === 'nap' && pose.eyes < 0.2 ? Math.sin(p * Math.PI) * 0.85 : 0;
        s.scale.setScalar(0.12 + p * 0.12);
      });
    },
  };
}
