import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AGENT_IDS, type AgentId, type AgentStatus } from '../../server/types';
import { AgentScreen, LOOKS, makeBot, mat, mesh, type Bot } from './bots';
import { addCharm } from './charm';

/** The "Cozy studio" control room: four desks around the Coordinator, packets flying along hand-offs. */
export interface Studio {
  setAgent(id: AgentId, status: AgentStatus, task: string): void;
  handoff(from: AgentId, to: AgentId): void;
  say(id: AgentId, text: string): void;
  select(id: AgentId): void;
  /** Everyone does a happy hop (a run finished). */
  celebrate(): void;
}

const HUB = new THREE.Vector3(0, 0, 0.6);
const R = 4.1;
// Six desks evenly spaced on an arc from 160° to 20°, the Coordinator in the middle.
const stationPos = (i: number) => { const a = (160 - i * 28) * Math.PI / 180; return new THREE.Vector3(R * Math.cos(a), 0, 0.9 - R * Math.sin(a)); };
const POS: Record<AgentId, THREE.Vector3> = { scout: stationPos(0), maker: stationPos(1), lister: stationPos(2), analyst: stationPos(3), marketer: stationPos(4), support: stationPos(5), hub: HUB.clone() };

interface Station { g: THREE.Group; ring: THREE.Mesh; screen: AgentScreen; screenHolder: THREE.Object3D; bot?: Bot; orb?: THREE.Mesh; status: AgentStatus; task: string; phase: number; doze?: THREE.Sprite }

export function createStudio(stage: HTMLElement, bubble: HTMLElement, onSelect: (id: AgentId) => void): Studio {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const M = reduce ? 0.25 : 1;
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  stage.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xd6e2df);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8f7c68, 2.2));
  const sun = new THREE.DirectionalLight(0xfff0dc, 2.4); sun.position.set(6, 11, 7); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 40 }); sun.shadow.normalBias = 0.02;
  scene.add(sun);

  // Room
  const floor = mesh(new THREE.BoxGeometry(15, 0.3, 11), mat(0xbf9168)); floor.position.set(0, -0.15, -0.6); scene.add(floor);
  for (let i = -7; i <= 7; i += 1.1) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.001, 11), new THREE.MeshBasicMaterial({ color: 0xa97c55 })); l.position.set(i, 0.001, -0.6); scene.add(l); }
  const rug = mesh(new THREE.CircleGeometry(2.3, 56), mat(0x6f8f9a)); rug.rotation.x = -Math.PI / 2; rug.position.set(HUB.x, 0.012, HUB.z); scene.add(rug);
  const wall = mesh(new THREE.BoxGeometry(15, 4.2, 0.3), mat(0xece4d6)); wall.position.set(0, 2.1, -6.1); scene.add(wall);
  const wall2 = mesh(new THREE.BoxGeometry(0.3, 4.2, 11), mat(0xe2d9c9)); wall2.position.set(-7.5, 2.1, -0.6); scene.add(wall2);
  const shelf = mesh(new THREE.BoxGeometry(3, 0.08, 0.4), mat(0x9a7b5c)); shelf.position.set(3.8, 2.6, -5.75); scene.add(shelf);
  [0x5ab8f0, 0xff8f6b, 0xc08af0, 0x78d68a, 0xf3b443].forEach((c, i) => { const b = mesh(new THREE.BoxGeometry(0.18, 0.5 + ((i * 37) % 3) * 0.08, 0.32), mat(c)); b.position.set(2.7 + i * 0.25, 2.9, -5.75); scene.add(b); });
  const plant = (x: number, z: number) => {
    const pot = mesh(new THREE.CylinderGeometry(0.28, 0.22, 0.45, 16), mat(0xd47f5b)); pot.position.set(x, 0.22, z); scene.add(pot);
    const f = mesh(new THREE.IcosahedronGeometry(0.48, 0), mat(0x5f9e5a, { flatShading: true })); f.position.set(x, 0.85, z); scene.add(f);
    const f2 = mesh(new THREE.IcosahedronGeometry(0.32, 0), mat(0x76b56b, { flatShading: true })); f2.position.set(x + 0.15, 1.2, z - 0.05); scene.add(f2);
  };
  [[-6.4, -5.2], [6.3, -5.2], [-6.4, 3.6], [6.4, 3.4]].forEach(([x, z]) => plant(x, z));

  const stations = {} as Record<AgentId, Station>;
  const tag = (o: THREE.Object3D, id: AgentId) => o.traverse(c => { c.userData.agentId = id; });

  AGENT_IDS.filter(a => a !== 'hub').forEach((id, idx) => {
    const look = LOOKS[id];
    // Six desks share the arc, so screens are a little smaller and alternate heights to avoid overlapping.
    const lift = [0, 0.6, 0, 1.0, 0, 0][idx] ?? 0;
    const g = new THREE.Group(); g.position.copy(POS[id]); g.lookAt(HUB.x, 0, HUB.z + 3);
    const desk = new THREE.Group(); desk.position.z = 0.62; g.add(desk);
    const top = mesh(new THREE.BoxGeometry(1.4, 0.08, 0.62), mat(0xe9dcc4)); top.position.y = 0.62; desk.add(top);
    for (const [lx, lz] of [[-0.62, -0.24], [0.62, -0.24], [-0.62, 0.24], [0.62, 0.24]]) { const l = mesh(new THREE.BoxGeometry(0.06, 0.58, 0.06), mat(0x9a7b5c)); l.position.set(lx, 0.29, lz); desk.add(l); }
    const lap = mesh(new THREE.BoxGeometry(0.5, 0.03, 0.34), mat(0x2b2f38)); lap.position.set(0.25, 0.675, 0.05); desk.add(lap);
    const lid = mesh(new THREE.PlaneGeometry(0.48, 0.3), new THREE.MeshBasicMaterial({ color: look.color }), false); lid.position.set(0.25, 0.82, -0.11); lid.rotation.set(-0.25, Math.PI, 0); desk.add(lid);
    const bot = makeBot(look); g.add(bot.g);
    const holder = new THREE.Group(); holder.position.set(0, 3.0 + lift, -0.25); holder.scale.setScalar(0.82); g.add(holder);
    const screen = new AgentScreen(look); holder.add(screen.plane);
    const fr = new THREE.Mesh(new THREE.PlaneGeometry(2.04, 1.09), new THREE.MeshBasicMaterial({ color: 0x3a332c, depthTest: false, side: THREE.DoubleSide })); fr.renderOrder = 10; fr.position.z = -0.01; holder.add(fr);
    const pole = mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.9 + lift, 8), mat(0x555b66)); pole.position.set(0, 1.55 + lift / 2, -0.32); g.add(pole);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.48, 0.6, 40), new THREE.MeshBasicMaterial({ color: look.color, transparent: true, opacity: 0.45, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; g.add(ring);
    tag(g, id); scene.add(g);
    stations[id] = { g, ring, screen, screenHolder: holder, bot, status: 'idle', task: '', phase: Math.random() * 6 };
    screen.draw('idle', '');
  });
  { // Coordinator
    const look = LOOKS.hub;
    const g = new THREE.Group(); g.position.copy(HUB);
    const t = mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.08, 40), mat(0xe9dcc4)); t.position.y = 0.7; g.add(t);
    const s = mesh(new THREE.CylinderGeometry(0.12, 0.3, 0.7, 16), mat(0x9a7b5c)); s.position.y = 0.35; g.add(s);
    const orb = mesh(new THREE.SphereGeometry(0.32, 32, 20), new THREE.MeshStandardMaterial({ color: 0xffd27a, emissive: 0xf3b443, emissiveIntensity: 1.1, roughness: 0.3 }), false);
    orb.position.y = 1.5; g.add(orb);
    const light = new THREE.PointLight(0xf3b443, 3, 6); light.position.y = 1.5; g.add(light);
    // The boss's desk accessories
    const label = (w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) => {
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h; draw(cv.getContext('2d')!);
      const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; return tx;
    };
    const mugTex = label(256, 96, c => {
      c.fillStyle = '#fffaf1'; c.fillRect(0, 0, 256, 96); c.fillStyle = '#d2453c'; c.font = 'bold 22px sans-serif'; c.textAlign = 'center';
      c.fillText("WORLD'S", 64, 34); c.fillText('OKAYEST', 64, 58); c.fillText('BOSS', 64, 82);
    });
    const mug = new THREE.Group(); mug.position.set(0.45, 0.74, 0.45); mug.rotation.y = 0.5; g.add(mug);
    const cup = mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.18, 24, 1, false), new THREE.MeshStandardMaterial({ map: mugTex, roughness: 0.5 })); cup.position.y = 0.09; mug.add(cup);
    const handle = mesh(new THREE.TorusGeometry(0.05, 0.014, 8, 16, Math.PI), mat(0xfffaf1)); handle.position.set(-0.09, 0.09, 0); handle.rotation.z = Math.PI / 2; mug.add(handle);
    const coffee = mesh(new THREE.CircleGeometry(0.08, 20), mat(0x5a3a22), false); coffee.rotation.x = -Math.PI / 2; coffee.position.y = 0.17; mug.add(coffee);
    const plate = new THREE.Group(); plate.position.set(-0.2, 0.74, 0.7); plate.rotation.y = 0.75; g.add(plate);
    const block = mesh(new THREE.BoxGeometry(0.42, 0.1, 0.08), mat(0x7a5236)); block.position.y = 0.05; plate.add(block);
    const name = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.07), new THREE.MeshBasicMaterial({ map: label(256, 48, c => {
      c.fillStyle = '#d9b27c'; c.fillRect(0, 0, 256, 48); c.fillStyle = '#3a2a1a'; c.font = 'bold 26px serif'; c.textAlign = 'center'; c.fillText('MANAGEMENT', 128, 33);
    }) }));
    name.position.set(0, 0.05, 0.041); plate.add(name);
    const screen = new AgentScreen(look); screen.plane.position.set(0, 2.3, 0); screen.plane.scale.setScalar(0.8); screen.plane.renderOrder = 12; g.add(screen.plane);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.28, 56), new THREE.MeshBasicMaterial({ color: look.color, transparent: true, opacity: 0.45, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; g.add(ring);
    tag(g, 'hub'); scene.add(g);
    stations.hub = { g, ring, screen, screenHolder: screen.plane, orb, status: 'idle', task: '', phase: 1.3 };
    screen.draw('idle', 'All caught up');
  }

  // Pets, window, lights, art and a clock.
  const charm = addCharm(scene, AGENT_IDS.filter(a => a !== 'hub').map((id, i) => ({ id, angle: (160 - i * 28) * Math.PI / 180 })), reduce);
  // A small "z" over each dozing robot.
  const zCanvas = document.createElement('canvas'); zCanvas.width = zCanvas.height = 64;
  { const c = zCanvas.getContext('2d')!; c.fillStyle = '#6a5a4c'; c.font = 'bold 46px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('z', 32, 34); }
  const zMap = new THREE.CanvasTexture(zCanvas); zMap.colorSpace = THREE.SRGBColorSpace;
  for (const id of AGENT_IDS) if (stations[id].bot) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: zMap, transparent: true, depthWrite: false, opacity: 0 })); s.scale.setScalar(0.2); scene.add(s); stations[id].doze = s;
  }
  const wave = { id: null as AgentId | null, until: 0 };
  let hopUntil = 0;
  const confetti: { m: THREE.Mesh; v: THREE.Vector3; life: number }[] = [];

  // Dashed paths along the pipeline
  const anchor = (id: AgentId) => { const p = POS[id].clone(); p.y += id === 'hub' ? 1.5 : 1.3; return p; };
  const curvePoint = (from: AgentId, to: AgentId, t: number) => {
    const a = anchor(from), b = anchor(to), c = a.clone().add(b).multiplyScalar(0.5); c.y += 1.4;
    const u = 1 - t; return new THREE.Vector3(u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y, u * u * a.z + 2 * u * t * c.z + t * t * b.z);
  };
  const ROUTE: AgentId[] = ['analyst', 'scout', 'maker', 'lister', 'hub', 'marketer'];
  for (let i = 0; i < ROUTE.length - 1; i++) {
    const pts = Array.from({ length: 33 }, (_, k) => curvePoint(ROUTE[i], ROUTE[i + 1], k / 32));
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: 0x8a7a68, dashSize: 0.15, gapSize: 0.12, transparent: true, opacity: 0.5 }));
    line.computeLineDistances(); scene.add(line);
  }
  const packets: { m: THREE.Mesh; from: AgentId; to: AgentId; t: number }[] = [];

  // Camera
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  camera.position.set(9, 9, 11);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 1.5, -0.6); controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.47; controls.minZoom = 0.6; controls.maxZoom = 2.2; controls.enablePan = false;
  controls.autoRotate = !reduce; controls.autoRotateSpeed = 0.35;
  controls.addEventListener('start', () => { controls.autoRotate = false; });
  const resize = () => {
    const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false);
    const asp = w / h, half = Math.max(4.6, 6.4 / asp);
    Object.assign(camera, { left: -half * asp, right: half * asp, top: half, bottom: -half });
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(stage); resize();

  // Picking
  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
  const pick = (e: PointerEvent): AgentId | undefined => {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    return raycaster.intersectObjects(scene.children, true).find(h => h.object.userData.agentId)?.object.userData.agentId;
  };
  const pickCat = (e: PointerEvent) => {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    return raycaster.intersectObject(charm.catRoot, true).length > 0;
  };
  let down: { x: number; y: number } | null = null;
  renderer.domElement.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', e => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 6) { if (pickCat(e)) { charm.petCat(); return; } const id = pick(e); if (id) onSelect(id); } });
  renderer.domElement.addEventListener('pointermove', e => { renderer.domElement.style.cursor = pick(e) || pickCat(e) ? 'pointer' : 'grab'; });

  let selected: AgentId = 'hub';
  const talk = { id: null as AgentId | null, until: 0 };
  const clock = new THREE.Clock();
  const v = new THREE.Vector3(), q = new THREE.Quaternion();

  renderer.setAnimationLoop(() => {
    const dt = Math.min(0.05, clock.getDelta()) * M, t = clock.elapsedTime;
    for (const id of AGENT_IDS) {
      const s = stations[id], busy = s.status === 'working', talking = talk.id === id && t < talk.until;
      (s.ring.material as THREE.MeshBasicMaterial).opacity = s.status === 'waiting' ? 0.55 + Math.sin(t * 4 * M) * 0.35 : id === selected ? 1 : 0.45;
      s.ring.scale.setScalar(id === selected ? 1.18 : 1);
      if (s.bot) {
        const b = s.bot;
        const waving = wave.id === id && t < wave.until, patting = charm.visiting === id && !busy && !talking;
        const dozing = s.status === 'idle' && id !== selected && !talking && !waving && !patting;
        const hop = t < hopUntil ? Math.abs(Math.sin((hopUntil - t) * 7 + s.phase)) * 0.35 : 0;
        b.g.position.y = hop + Math.abs(Math.sin(t * (busy ? 6 : 2) * M + s.phase)) * (busy ? 0.05 : dozing ? 0.005 : 0.02);
        b.head.rotation.x = busy && !talking ? 0.25 + Math.sin(t * 5 * M) * 0.06 : Math.sin(t * 0.7 * M + s.phase) * 0.05;
        b.head.rotation.y = talking ? 0 : busy ? Math.sin(t * 1.8 * M) * 0.25 : Math.sin(t * 0.4 * M + s.phase) * 0.3;
        b.head.rotation.z = talking ? Math.sin(t * 9 * M) * 0.07 : 0;
        (b.tip.material as THREE.MeshBasicMaterial).color.setHex(busy || talking ? 0xffffff : LOOKS[id].color);
        const typ = Math.sin(t * 14 * M + s.phase) * 0.12, sway = Math.sin(t * 1.2 * M + s.phase) * 0.07;
        b.armL.rotation.x = hop ? -2.6 : talking ? -0.5 + Math.sin(t * 6 * M) * 0.25 : busy ? -1.25 + typ : sway;
        b.armR.rotation.x = hop ? -2.6 : waving ? -2.7 : patting ? -1.1 + Math.sin(t * 5 * M) * 0.25 : talking ? -0.2 : busy ? -1.25 - typ : -sway;
        b.armR.rotation.z = waving ? Math.sin(t * 14) * 0.45 : 0;
        if (patting) { b.head.rotation.x = 0.35; b.head.rotation.y = 0; }
        if (dozing) { b.head.rotation.x = 0.28 + Math.sin(t * 0.8 * M + s.phase) * 0.08; b.head.rotation.y = 0; }
        if (t > b.nextBlink) { b.blinkStart = t; b.nextBlink = t + 2.5 + Math.random() * 3; }
        const ey = dozing ? 0.18 : t - b.blinkStart < 0.13 ? 0.12 : 1; b.eyes[0].scale.y = b.eyes[1].scale.y = ey;
        if (s.doze) {
          const k = (t * 0.3 * M + s.phase) % 1;
          b.head.getWorldPosition(v);
          s.doze.position.set(v.x + 0.2 + k * 0.2, v.y + 0.35 + k * 0.5, v.z);
          (s.doze.material as THREE.SpriteMaterial).opacity = dozing ? Math.sin(k * Math.PI) * 0.7 : 0;
        }
      }
      if (s.orb) {
        s.orb.position.y = 1.5 + Math.sin(t * 1.4 * M) * 0.08;
        (s.orb.material as THREE.MeshStandardMaterial).emissiveIntensity = s.status === 'waiting' ? 0.9 + Math.sin(t * 4 * M) * 0.4 : 1;
      }
      // Screens always face the camera.
      s.screenHolder.quaternion.copy(camera.quaternion);
      s.g.getWorldQuaternion(q); s.screenHolder.quaternion.premultiply(q.invert());
    }
    for (let i = packets.length - 1; i >= 0; i--) {
      const p = packets[i]; p.t += dt * 0.6;
      if (p.t >= 1) { scene.remove(p.m); packets.splice(i, 1); continue; }
      p.m.position.copy(curvePoint(p.from, p.to, p.t)); p.m.rotation.y += dt * 3; p.m.rotation.x += dt * 2;
    }
    charm.update(t, dt);
    for (let i = confetti.length - 1; i >= 0; i--) {
      const c = confetti[i]; c.life -= dt; c.v.y -= dt * 4; c.m.position.addScaledVector(c.v, dt); c.m.rotation.x += dt * 6; c.m.rotation.z += dt * 4;
      if (c.life <= 0 || c.m.position.y < 0) { scene.remove(c.m); confetti.splice(i, 1); }
    }
    controls.update();
    const ts = talk.id ? stations[talk.id] : null;
    if (ts && t < talk.until) {
      if (ts.bot) ts.bot.head.getWorldPosition(v); else ts.orb!.getWorldPosition(v);
      v.y += 0.45; v.project(camera);
      bubble.style.left = `${((v.x + 1) / 2) * stage.clientWidth}px`; bubble.style.top = `${((1 - v.y) / 2) * stage.clientHeight}px`;
      bubble.hidden = false;
    } else bubble.hidden = true;
    renderer.render(scene, camera);
  });

  return {
    setAgent(id, status, task) { const s = stations[id]; s.status = status; s.task = task; s.screen.draw(status, task); },
    handoff(from, to) {
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 0), new THREE.MeshBasicMaterial({ color: LOOKS[from].color }));
      scene.add(m); packets.push({ m, from, to, t: 0 });
    },
    say(id, text) { bubble.textContent = text.length > 110 ? `${text.slice(0, 108)}…` : text; talk.id = id; talk.until = clock.elapsedTime + 6; },
    select(id) { selected = id; wave.id = id; wave.until = clock.elapsedTime + 1.6; },
    celebrate() {
      hopUntil = clock.elapsedTime + 1.5;
      if (reduce) return;
      const colors = [0xff7a8a, 0xf3b443, 0x5ab8f0, 0x78d68a, 0xc08af0, 0x3fc1b0];
      for (let i = 0; i < 60; i++) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.05), new THREE.MeshBasicMaterial({ color: colors[i % colors.length], side: THREE.DoubleSide }));
        m.position.set(HUB.x, 1.6, HUB.z); scene.add(m);
        const a = Math.random() * Math.PI * 2, sp = 1.5 + Math.random() * 2;
        confetti.push({ m, v: new THREE.Vector3(Math.cos(a) * sp, 3 + Math.random() * 2, Math.sin(a) * sp), life: 3 });
      }
    },
  };
}
