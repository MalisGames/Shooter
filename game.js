const $ = id => document.getElementById(id);
const isTouch = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) || (navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches);
if (isTouch) document.body.classList.add('touch');

const skins = [0x3b82f6, 0xef4444, 0x22c55e, 0xf59e0b, 0xa855f7, 0x14b8a6, 0xec4899, 0x94a3b8];
const socket = io(typeof SERVER_URL === 'string' && SERVER_URL ? SERVER_URL : undefined);
const remotes = new Map();
const me = { name: '', color: Number(localStorage.getItem('skin')) || skins[0], hp: 100, armor: 50, kills: 0, dead: false };
let mode = 'lobby';
let myId = null;
let paused = false;
let myTeam = 0;
let teamScore = [0, 0];
let teamTarget = 0;

const keys = {};
const stick = { x: 0, y: 0 };
let fireHeld = false;
let jumpQueued = false;

function buildAvatar(color) {
  const g = new THREE.Group();
  const cloth = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.8 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xe0ac86, roughness: 0.9 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0b4a6f, metalness: 0.6, roughness: 0.2 });
  const part = (w, h, d, mat, x, y, z, parent = g) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  part(0.62, 0.72, 0.36, cloth, 0, 1.2, 0);
  part(0.66, 0.2, 0.4, dark, 0, 0.78, 0);
  const head = part(0.34, 0.34, 0.34, skin, 0, 1.78, 0);
  const helmet = part(0.38, 0.16, 0.38, dark, 0, 1.97, 0);
  const visor = part(0.3, 0.1, 0.05, glass, 0, 1.8, -0.18);
  head.userData.head = helmet.userData.head = visor.userData.head = true;
  const limb = (w, h, mat, x, y) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    part(w, h, w, mat, 0, -h / 2, 0, pivot);
    g.add(pivot);
    return pivot;
  };
  const limbs = {
    armL: limb(0.18, 0.62, cloth, -0.41, 1.5),
    armR: limb(0.18, 0.62, cloth, 0.41, 1.5),
    legL: limb(0.24, 0.8, dark, -0.15, 0.8),
    legR: limb(0.24, 0.8, dark, 0.15, 0.8)
  };
  limbs.armL.rotation.x = limbs.armR.rotation.x = -1.1;
  part(0.08, 0.1, 0.7, dark, 0.2, 1.25, -0.5);
  g.userData = { limbs, cloth, phase: Math.random() * 6 };
  return g;
}

function animateAvatar(g, t, moving) {
  const { limbs } = g.userData;
  const swing = moving ? Math.sin(t * 9 + g.userData.phase) * 0.8 : 0;
  limbs.legL.rotation.x += (swing - limbs.legL.rotation.x) * 0.3;
  limbs.legR.rotation.x += (-swing - limbs.legR.rotation.x) * 0.3;
}

function nameSprite(text, color = '#fff') {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.font = 'bold 34px Segoe UI, sans-serif';
  x.textAlign = 'center';
  x.lineWidth = 6;
  x.strokeStyle = '#000';
  x.strokeText(text, 128, 44);
  x.fillStyle = color;
  x.fillText(text, 128, 44);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
  s.scale.set(2.4, 0.6, 1);
  s.position.y = 2.5;
  s.renderOrder = 10;
  return s;
}

const lobbyRenderer = new THREE.WebGLRenderer({ canvas: $('lobbyCanvas'), antialias: true });
lobbyRenderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.5 : 2));
const lobbyScene = new THREE.Scene();
lobbyScene.background = new THREE.Color(0x0b0f14);
lobbyScene.fog = new THREE.Fog(0x0b0f14, 6, 14);
const lobbyCam = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
lobbyCam.position.set(0, 1.5, 4.6);
lobbyCam.lookAt(0, 1, 0);
lobbyScene.add(new THREE.AmbientLight(0x6b7a90, 0.8));
const keyLight = new THREE.SpotLight(0xffffff, 2.2, 14, 0.5, 0.5);
keyLight.position.set(1.5, 5, 3);
lobbyScene.add(keyLight);
const rimLight = new THREE.PointLight(0xf97316, 1.4, 8);
rimLight.position.set(-2, 2, -2);
lobbyScene.add(rimLight);
const platform = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.5, 0.15, 48), new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.6, roughness: 0.4 }));
lobbyScene.add(platform);
const ring = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.03, 8, 64), new THREE.MeshBasicMaterial({ color: 0xf97316 }));
ring.rotation.x = Math.PI / 2;
ring.position.y = 0.08;
lobbyScene.add(ring);
let lobbyAvatar = null;
let lobbySpin = Math.PI;
let draggingLobby = false;
let lastDragX = 0;

function refreshLobbyAvatar() {
  if (lobbyAvatar) lobbyScene.remove(lobbyAvatar);
  lobbyAvatar = buildAvatar(me.color);
  lobbyAvatar.position.y = 0.08;
  lobbyScene.add(lobbyAvatar);
}

$('skins').innerHTML = '';
skins.forEach(c => {
  const d = document.createElement('div');
  d.className = 'skin' + (c === me.color ? ' on' : '');
  d.style.background = '#' + c.toString(16).padStart(6, '0');
  d.onclick = () => {
    me.color = c;
    localStorage.setItem('skin', c);
    document.querySelectorAll('.skin').forEach(s => s.classList.remove('on'));
    d.classList.add('on');
    refreshLobbyAvatar();
  };
  $('skins').appendChild(d);
});
refreshLobbyAvatar();

$('lobbyCanvas').addEventListener('pointerdown', e => { draggingLobby = true; lastDragX = e.clientX; });
addEventListener('pointermove', e => {
  if (!draggingLobby) return;
  lobbySpin += (e.clientX - lastDragX) * 0.012;
  lastDragX = e.clientX;
});
addEventListener('pointerup', () => { draggingLobby = false; });

socket.on('online', n => { $('onlineCount').textContent = n; });

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 200);
camera.rotation.order = 'YXZ';
scene.add(camera);
let renderer = null;
const surfaces = [];
const solids = [];
const pos = new THREE.Vector3(0, 0, 0);
let yaw = 0, pitch = 0, vy = 0, grounded = true;
let ammo = 30, reserve = 120, reloading = false, spread = 0, kick = 0, lastShot = 0, lastSend = 0;
const weaponContainer = new THREE.Group();
weaponContainer.name = 'weaponContainer';
let weaponMixer = null;
let weaponActions = {};
const calib = { px: 0.28, py: -0.26, pz: -0.55, rx: 0, ry: 0, rz: 0, s: 1 };
const tracers = [];
const ray = new THREE.Raycaster();

function groundTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#4b5563';
  x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) {
    const v = 70 + Math.random() * 50 | 0;
    x.fillStyle = `rgb(${v},${v + 4},${v + 8})`;
    x.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  x.strokeStyle = '#ffffff25';
  x.lineWidth = 3;
  x.strokeRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(25, 25);
  return t;
}

function groundAt(x, z) {
  let g = 0;
  for (const s of surfaces) {
    if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) {
      const v = s.height(x, z);
      if (v > g) g = v;
    }
  }
  return g;
}

function addBlock(x, z, w, d, h, color, metal = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.65, metalness: metal }));
  m.position.set(x, h / 2, z);
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  solids.push(m);
  surfaces.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, height: () => h });
}

function addRamp(x0, x1, z0, z1, dir, h) {
  const len = x1 - x0;
  const wid = z1 - z0;
  const a = Math.atan(h / len);
  const m = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(len, h), 0.3, wid), new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.7 }));
  m.position.set((x0 + x1) / 2, h / 2 - 0.15, (z0 + z1) / 2);
  m.rotation.z = dir > 0 ? a : -a;
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  solids.push(m);
  surfaces.push({
    x0, x1, z0, z1,
    height: (x, z) => {
      let t = (x - x0) / len;
      if (dir < 0) t = 1 - t;
      return h * t;
    }
  });
}

function buildWorld() {
  scene.background = new THREE.Color(0x93a8bd);
  scene.fog = new THREE.Fog(0x93a8bd, 25, 110);
  scene.add(new THREE.HemisphereLight(0xdbeafe, 0x374151, 0.7));
  const sun = new THREE.DirectionalLight(0xfff1d6, 1.1);
  sun.position.set(40, 70, 25);
  sun.castShadow = true;
  const shadowSize = isTouch ? 1024 : 2048;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 180 });
  scene.add(sun);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.MeshStandardMaterial({ map: groundTexture(), roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  solids.push(floor);
  addBlock(0, -50, 102, 2, 6, 0x374151);
  addBlock(0, 50, 102, 2, 6, 0x374151);
  addBlock(-50, 0, 2, 102, 6, 0x374151);
  addBlock(50, 0, 2, 102, 6, 0x374151);
  [[34, 34], [-34, 34], [34, -34], [-34, -34]].forEach(([x, z]) => {
    addBlock(x, z, 8, 8, 5, 0x57534e);
    addRamp(x > 0 ? x - 4 - 12 : x + 4, x > 0 ? x - 4 : x + 4 + 12, z - 2.5, z + 2.5, x > 0 ? 1 : -1, 5);
  });
  [[0, 0, 10, 1, 2.4], [-18, 8, 1, 9, 2.4], [18, -8, 1, 9, 2.4], [0, 20, 8, 1, 2.4], [0, -20, 8, 1, 2.4], [-12, -14, 6, 1, 2.4], [12, 14, 6, 1, 2.4]].forEach(([x, z, w, d, h]) => addBlock(x, z, w, d, h, 0x6b7280));
  [[8, 6], [-8, -6], [22, 18], [-22, -18], [-26, 22], [26, -22], [4, -30], [-4, 30], [0, 8], [0, -8]].forEach(([x, z], i) => {
    addBlock(x, z, 1.8, 1.8, 1.1, i % 2 ? 0x92400e : 0x365314, 0.3);
    if (i % 3 === 0) addBlock(x + 1.8, z, 1.8, 1.8, 2.2, 0x1e3a5f, 0.3);
  });
  [[-9, 0], [9, 0], [0, 14], [0, -14]].forEach(([x, z]) => addBlock(x, z, 1, 1, 3.2, 0x44403c));
}

function buildWeapon() {
  const body = new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.7, roughness: 0.35 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x6b7280, metalness: 0.8, roughness: 0.3 });
  const rifle = new THREE.Group();
  const add = (g, m, x, y, z, rx = 0) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    mesh.rotation.x = rx;
    rifle.add(mesh);
  };
  add(new THREE.BoxGeometry(0.07, 0.1, 0.5), body, 0, 0, 0);
  add(new THREE.CylinderGeometry(0.015, 0.015, 0.4, 10), trim, 0, 0.02, -0.4, Math.PI / 2);
  add(new THREE.BoxGeometry(0.06, 0.07, 0.22), body, 0, -0.02, 0.33);
  add(new THREE.BoxGeometry(0.05, 0.18, 0.07), body, 0, -0.13, -0.05, 0.2);
  add(new THREE.BoxGeometry(0.05, 0.1, 0.05), body, 0, -0.1, 0.12, -0.3);
  add(new THREE.BoxGeometry(0.03, 0.04, 0.12), trim, 0, 0.07, -0.05);
  weaponContainer.add(rifle);
}

function loadExternalWeapon(glbUrl) {
  return new Promise((resolve, reject) => {
    new THREE.GLTFLoader().load(glbUrl, gltf => {
      weaponContainer.clear();
      weaponContainer.add(gltf.scene);
      weaponActions = {};
      weaponMixer = null;
      if (gltf.animations.length) {
        weaponMixer = new THREE.AnimationMixer(gltf.scene);
        gltf.animations.forEach(clip => { weaponActions[clip.name] = weaponMixer.clipAction(clip); });
        weaponActions[gltf.animations[0].name].play();
      }
      resolve(gltf);
    }, undefined, reject);
  });
}

const calibDefs = [['Pos X', 'px', -2, 2, 0.005], ['Pos Y', 'py', -2, 2, 0.005], ['Pos Z', 'pz', -3, 1, 0.005], ['Rot X', 'rx', -3.14, 3.14, 0.01], ['Rot Y', 'ry', -3.14, 3.14, 0.01], ['Rot Z', 'rz', -3.14, 3.14, 0.01], ['Escala', 's', 0.05, 4, 0.01]];
calibDefs.forEach(([label, key, min, max, step]) => {
  const row = document.createElement('label');
  row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${calib[key]}"><output>${calib[key].toFixed(2)}</output>`;
  const input = row.querySelector('input');
  const out = row.querySelector('output');
  input.oninput = () => { calib[key] = parseFloat(input.value); out.textContent = calib[key].toFixed(2); };
  $('calibRows').appendChild(row);
});
$('calibToggle').onclick = () => $('calibPanel').classList.toggle('hidden');
$('calibCopy').onclick = () => {
  const r = n => Math.round(n * 1000) / 1000;
  const text = JSON.stringify({ position: [r(calib.px), r(calib.py), r(calib.pz)], rotation: [r(calib.rx), r(calib.ry), r(calib.rz)], scale: r(calib.s) });
  navigator.clipboard.writeText(text).then(() => {
    $('calibCopy').textContent = 'Copiado';
    setTimeout(() => { $('calibCopy').textContent = 'Copiar Valores'; }, 1200);
  });
};

const hudDefaults = {
  stick: { x: 14, y: 74, s: 130, o: 100 },
  fire: { x: 88, y: 70, s: 84, o: 90 },
  jump: { x: 77, y: 86, s: 60, o: 90 },
  reload: { x: 94, y: 50, s: 56, o: 90 }
};
const hudLabels = { stick: 'Joystick', fire: 'Disparo', jump: 'Salto', reload: 'Recarga' };
const hudEls = { stick: $('stickBase'), fire: document.querySelector('[data-act=fire]'), jump: document.querySelector('[data-act=jump]'), reload: document.querySelector('[data-act=reload]') };
let hudLayout = JSON.parse(localStorage.getItem('hudLayout') || 'null') || JSON.parse(JSON.stringify(hudDefaults));

function placeEl(el, c) {
  el.style.left = c.x + '%';
  el.style.top = c.y + '%';
  el.style.width = el.style.height = c.s + 'px';
  el.style.opacity = c.o / 100;
  el.style.transform = 'translate(-50%, -50%)';
}

function applyHud() {
  Object.keys(hudEls).forEach(k => placeEl(hudEls[k], hudLayout[k]));
  const knob = $('stickKnob');
  const ks = hudLayout.stick.s * 0.43;
  knob.style.width = knob.style.height = ks + 'px';
  knob.style.margin = -ks / 2 + 'px';
}
applyHud();

let draft = null;
let selected = 'stick';
let editorReturn = null;
const editClones = {};

function syncEditSliders() {
  $('editSize').value = draft[selected].s;
  $('editOpacity').value = draft[selected].o;
  $('editTarget').value = selected;
  Object.keys(editClones).forEach(k => editClones[k].classList.toggle('sel', k === selected));
}

function openEditor(from) {
  editorReturn = from;
  draft = JSON.parse(JSON.stringify(hudLayout));
  $('editArea').innerHTML = '';
  $('editTarget').innerHTML = '';
  Object.keys(hudLabels).forEach(k => {
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = hudLabels[k];
    $('editTarget').appendChild(opt);
    const el = document.createElement('div');
    el.className = 'tbtn';
    el.textContent = hudLabels[k];
    el.style.fontSize = '12px';
    if (k === 'stick') el.style.background = '#ffffff44';
    placeEl(el, draft[k]);
    let dragging = false;
    el.onpointerdown = e => { selected = k; dragging = true; el.setPointerCapture(e.pointerId); syncEditSliders(); };
    el.onpointermove = e => {
      if (!dragging) return;
      draft[k].x = Math.max(2, Math.min(98, e.clientX / innerWidth * 100));
      draft[k].y = Math.max(5, Math.min(97, e.clientY / innerHeight * 100));
      placeEl(el, draft[k]);
    };
    el.onpointerup = () => { dragging = false; };
    editClones[k] = el;
    $('editArea').appendChild(el);
  });
  selected = 'stick';
  syncEditSliders();
  $('hudEditor').classList.remove('hidden');
}

function closeEditor() {
  $('hudEditor').classList.add('hidden');
  if (editorReturn === 'pause') $('pauseMenu').classList.remove('hidden');
}

$('editTarget').onchange = e => { selected = e.target.value; syncEditSliders(); };
$('editSize').oninput = e => { draft[selected].s = +e.target.value; placeEl(editClones[selected], draft[selected]); };
$('editOpacity').oninput = e => { draft[selected].o = +e.target.value; placeEl(editClones[selected], draft[selected]); };
$('editReset').onclick = () => {
  draft = JSON.parse(JSON.stringify(hudDefaults));
  Object.keys(editClones).forEach(k => placeEl(editClones[k], draft[k]));
  syncEditSliders();
};
$('editSave').onclick = () => {
  hudLayout = draft;
  localStorage.setItem('hudLayout', JSON.stringify(hudLayout));
  applyHud();
  closeEditor();
};
$('hudEditBtn').onclick = () => openEditor('lobby');
$('pauseHudBtn').onclick = () => { $('pauseMenu').classList.add('hidden'); openEditor('pause'); };

const stickBase = $('stickBase');
let stickPointer = null;
function moveStick(e) {
  const r = stickBase.getBoundingClientRect();
  const max = r.width / 2;
  let dx = e.clientX - (r.left + max);
  let dy = e.clientY - (r.top + max);
  const d = Math.hypot(dx, dy);
  if (d > max) { dx = dx / d * max; dy = dy / d * max; }
  stick.x = dx / max;
  stick.y = dy / max;
  $('stickKnob').style.transform = `translate(${dx}px, ${dy}px)`;
}
stickBase.addEventListener('pointerdown', e => { stickPointer = e.pointerId; stickBase.setPointerCapture(e.pointerId); moveStick(e); });
stickBase.addEventListener('pointermove', e => { if (e.pointerId === stickPointer) moveStick(e); });
const endStick = e => {
  if (e.pointerId !== stickPointer) return;
  stickPointer = null;
  stick.x = stick.y = 0;
  $('stickKnob').style.transform = '';
};
stickBase.addEventListener('pointerup', endStick);
stickBase.addEventListener('pointercancel', endStick);

document.querySelectorAll('.tbtn[data-act]').forEach(b => {
  b.addEventListener('pointerdown', e => {
    b.setPointerCapture(e.pointerId);
    if (b.dataset.act === 'fire') fireHeld = true;
    if (b.dataset.act === 'jump') jumpQueued = true;
    if (b.dataset.act === 'reload') reload();
  });
  const up = () => { if (b.dataset.act === 'fire') fireHeld = false; };
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
});

let lookPointer = null;
let lookX = 0, lookY = 0;
$('gameCanvas').addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') return;
  if (lookPointer !== null || paused) return;
  lookPointer = e.pointerId;
  lookX = e.clientX; lookY = e.clientY;
});
$('gameCanvas').addEventListener('pointermove', e => {
  if (e.pointerId !== lookPointer) return;
  yaw -= (e.clientX - lookX) * 0.005;
  pitch = Math.max(-1.45, Math.min(1.45, pitch - (e.clientY - lookY) * 0.005));
  lookX = e.clientX; lookY = e.clientY;
});
const endLook = e => { if (e.pointerId === lookPointer) lookPointer = null; };
$('gameCanvas').addEventListener('pointerup', endLook);
$('gameCanvas').addEventListener('pointercancel', endLook);

addEventListener('keydown', e => {
  keys[e.code] = true;
  if (mode !== 'game' || paused) return;
  if (e.code === 'Space') jumpQueued = true;
  if (e.code === 'KeyR') reload();
});
addEventListener('keyup', e => { keys[e.code] = false; });
document.addEventListener('mousemove', e => {
  if (isTouch || document.pointerLockElement !== $('gameCanvas') || paused) return;
  yaw -= e.movementX * 0.0022;
  pitch = Math.max(-1.45, Math.min(1.45, pitch - e.movementY * 0.0022));
});
$('gameCanvas').addEventListener('mousedown', e => {
  if (isTouch || e.button !== 0) return;
  if (document.pointerLockElement !== $('gameCanvas')) {
    if (!paused) $('gameCanvas').requestPointerLock();
    return;
  }
  fireHeld = true;
});
addEventListener('mouseup', () => { if (!isTouch) fireHeld = false; });
document.addEventListener('pointerlockchange', () => {
  if (mode === 'game' && !isTouch && !document.pointerLockElement && !paused && $('hudEditor').classList.contains('hidden')) openPause();
});

function openPause() {
  paused = true;
  fireHeld = false;
  $('pauseMenu').classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
}
function closePause() {
  paused = false;
  $('pauseMenu').classList.add('hidden');
  $('calibPanel').classList.add('hidden');
  if (!isTouch) $('gameCanvas').requestPointerLock();
}
$('pauseBtn').onclick = openPause;
$('resumeBtn').onclick = closePause;
function showLobby() {
  paused = false;
  mode = 'lobby';
  $('pauseMenu').classList.add('hidden');
  $('calibPanel').classList.add('hidden');
  $('game').classList.add('hidden');
  $('lobby').classList.remove('hidden');
  $('lobbyCanvas').classList.remove('hidden');
  $('gameCanvas').classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  remotes.forEach(r => scene.remove(r.group));
  remotes.clear();
}
$('lobbyBtn').onclick = () => { socket.emit('leave'); showLobby(); };

function updateBars() {
  $('hpFill').style.width = me.hp + '%';
  $('hpText').textContent = Math.max(0, me.hp);
  $('armorFill').style.width = me.armor + '%';
  $('ammoNow').textContent = ammo;
  $('ammoReserve').textContent = reserve;
  $('killCount').textContent = me.kills;
}

function renderBoard() {
  $('board').innerHTML = `<div><span>Aliados</span><b>${teamScore[myTeam]}</b></div><div><span>Enemigos</span><b>${teamScore[1 - myTeam]}</b></div><div><span>Meta</span><b>${teamTarget}</b></div>`;
}

function addRemote(p) {
  if (remotes.has(p.id)) return;
  const group = buildAvatar(p.color);
  group.add(nameSprite(p.name, p.team === myTeam ? '#4ade80' : '#f87171'));
  group.position.set(p.x, p.y, p.z);
  group.traverse(o => { if (o.isMesh) o.userData.pid = p.id; });
  scene.add(group);
  remotes.set(p.id, { group, team: p.team, tx: p.x, ty: p.y, tz: p.z, ry: p.ry || 0, moving: false, dead: false });
}

function setupGame() {
  if (renderer) return;
  renderer = new THREE.WebGLRenderer({ canvas: $('gameCanvas'), antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  buildWorld();
  buildWeapon();
  camera.add(weaponContainer);
  resize();
}

function resize() {
  const w = innerWidth, h = innerHeight;
  lobbyRenderer.setSize(w, h);
  lobbyCam.aspect = w / h;
  lobbyCam.updateProjectionMatrix();
  if (renderer) {
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}
addEventListener('resize', resize);
resize();

let selectedMode = '5v5';
document.querySelectorAll('.mode').forEach(b => {
  b.onclick = () => {
    selectedMode = b.dataset.mode;
    document.querySelectorAll('.mode').forEach(m => m.classList.toggle('on', m === b));
  };
});

$('playBtn').onclick = () => {
  setupGame();
  $('queueText').textContent = 'Buscando partida...';
  $('queueBox').classList.remove('hidden');
  socket.emit('queue', { mode: selectedMode, color: me.color });
};
$('queueCancel').onclick = () => { socket.emit('cancel'); $('queueBox').classList.add('hidden'); };
socket.on('queue', q => { $('queueText').textContent = `Buscando partida ${q.count}/${q.needed}`; });
socket.on('denied', msg => { $('queueText').textContent = msg; });

socket.on('start', data => {
  myId = data.id;
  myTeam = data.team;
  teamScore = data.score;
  teamTarget = data.target;
  remotes.forEach(r => scene.remove(r.group));
  remotes.clear();
  data.players.forEach(p => {
    if (p.id === myId) pos.set(p.x, groundAt(p.x, p.z), p.z);
    else addRemote(p);
  });
  Object.assign(me, { hp: 100, armor: 50, kills: 0, dead: false });
  ammo = 30; reserve = 120; reloading = false; vy = 0;
  yaw = Math.atan2(-pos.x, -pos.z);
  pitch = 0;
  paused = false;
  $('queueBox').classList.add('hidden');
  $('resultScreen').classList.add('hidden');
  $('lobby').classList.add('hidden');
  $('lobbyCanvas').classList.add('hidden');
  $('gameCanvas').classList.remove('hidden');
  $('game').classList.remove('hidden');
  $('deadScreen').classList.add('hidden');
  mode = 'game';
  if (!isTouch) $('gameCanvas').requestPointerLock();
  updateBars();
  renderBoard();
});
socket.on('left', id => {
  const r = remotes.get(id);
  if (r) scene.remove(r.group);
  remotes.delete(id);
});
socket.on('state', s => {
  const r = remotes.get(s.id);
  if (!r) return;
  r.tx = s.x; r.ty = s.y; r.tz = s.z; r.ry = s.ry; r.moving = s.moving;
});
socket.on('shot', s => {
  addTracer(new THREE.Vector3(s.o[0], s.o[1] - 0.3, s.o[2]), new THREE.Vector3(s.o[0] + s.d[0] * 70, s.o[1] + s.d[1] * 70, s.o[2] + s.d[2] * 70));
});
socket.on('hurt', s => {
  me.hp = s.hp; me.armor = s.armor;
  if (me.hp <= 0) { me.dead = true; $('deadScreen').classList.remove('hidden'); }
  updateBars();
});
socket.on('kill', k => {
  const entry = document.createElement('div');
  entry.textContent = `${k.killerName} ▸ ${k.victimName}`;
  $('killFeed').appendChild(entry);
  setTimeout(() => entry.remove(), 4000);
  const r = remotes.get(k.victim);
  if (r) { r.dead = true; r.group.visible = false; }
  if (k.killer === myId) { me.kills++; updateBars(); }
  teamScore = k.score;
  renderBoard();
});
socket.on('respawn', s => {
  if (s.id === myId) {
    pos.set(s.x, groundAt(s.x, s.z), s.z);
    Object.assign(me, { hp: s.hp, armor: s.armor, dead: false });
    ammo = 30; reserve = 120; reloading = false;
    $('deadScreen').classList.add('hidden');
    updateBars();
    return;
  }
  const r = remotes.get(s.id);
  if (r) { r.dead = false; r.group.visible = true; r.group.position.set(s.x, 0, s.z); r.tx = s.x; r.tz = s.z; }
});
socket.on('end', r => {
  paused = true;
  fireHeld = false;
  if (document.pointerLockElement) document.exitPointerLock();
  $('resultTitle').textContent = r.won ? 'VICTORIA' : 'DERROTA';
  $('resultTitle').className = r.won ? 'win' : 'lose';
  $('resultDetail').textContent = `${teamScore[myTeam]} - ${teamScore[1 - myTeam]}` + (r.ranked ? `   ${r.delta >= 0 ? '+' : ''}${r.delta} puntos` : '');
  $('resultScreen').classList.remove('hidden');
});
$('resultBtn').onclick = () => { $('resultScreen').classList.add('hidden'); showLobby(); loadProfile(); };

let audioCtx = null;
function shotSound() {
  audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
  const t = audioCtx.currentTime;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = 'square';
  o.frequency.setValueAtTime(190, t);
  o.frequency.exponentialRampToValueAtTime(40, t + 0.08);
  g.gain.setValueAtTime(0.1, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  o.connect(g).connect(audioCtx.destination);
  o.start(t);
  o.stop(t + 0.1);
}

function addTracer(a, b) {
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: 0xfde68a, transparent: true }));
  scene.add(line);
  tracers.push({ line, life: 0.07 });
}

function reload() {
  if (reloading || ammo === 30 || reserve <= 0 || me.dead) return;
  reloading = true;
  setTimeout(() => {
    const take = Math.min(30 - ammo, reserve);
    ammo += take;
    reserve -= take;
    reloading = false;
    updateBars();
  }, 1600);
}

function fire(now) {
  if (me.dead || reloading || now - lastShot < 110) return;
  if (ammo <= 0) { reload(); return; }
  lastShot = now;
  ammo--;
  spread = Math.min(spread + 1.2, 6);
  kick = 0.06;
  pitch += 0.008;
  shotSound();
  const origin = camera.getWorldPosition(new THREE.Vector3());
  const dir = camera.getWorldDirection(new THREE.Vector3());
  dir.x += (Math.random() - 0.5) * spread * 0.006;
  dir.y += (Math.random() - 0.5) * spread * 0.006;
  dir.normalize();
  ray.set(origin, dir);
  ray.far = 120;
  const targets = solids.concat([...remotes.values()].filter(r => !r.dead && r.team !== myTeam).map(r => r.group));
  const hit = ray.intersectObjects(targets, true)[0];
  let hitId = null, head = false;
  let end = origin.clone().addScaledVector(dir, 80);
  if (hit) {
    end = hit.point;
    if (hit.object.userData.pid) {
      hitId = hit.object.userData.pid;
      head = !!hit.object.userData.head;
      $('hitMarker').classList.add('on');
      setTimeout(() => $('hitMarker').classList.remove('on'), 90);
    }
  }
  const muzzle = weaponContainer.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, 0.5);
  addTracer(muzzle, end);
  socket.emit('shoot', { o: origin.toArray(), d: dir.toArray(), hit: hitId, head });
  updateBars();
}

function drawRadar() {
  const c = $('radarCanvas').getContext('2d');
  c.clearRect(0, 0, 140, 140);
  c.strokeStyle = '#ffffff30';
  c.beginPath(); c.arc(70, 70, 35, 0, 6.3); c.stroke();
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  c.fillStyle = '#ef4444';
  remotes.forEach(r => {
    if (r.dead) return;
    c.fillStyle = r.team === myTeam ? '#38bdf8' : '#ef4444';
    const dx = r.group.position.x - pos.x, dz = r.group.position.z - pos.z;
    let rx = dx * cos - dz * sin, ry = -(-dx * sin - dz * cos);
    const d = Math.hypot(rx, ry);
    const scale = 70 / 45;
    if (d * scale > 64) { rx = rx / d * 64 / scale; ry = ry / d * 64 / scale; }
    c.beginPath(); c.arc(70 + rx * scale, 70 + ry * scale, 3.5, 0, 6.3); c.fill();
  });
  c.fillStyle = '#fff';
  c.beginPath(); c.moveTo(70, 62); c.lineTo(65, 76); c.lineTo(75, 76); c.closePath(); c.fill();
}

function tryMove(nx, nz) {
  const r = 0.3;
  const pts = [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]];
  let top = 0;
  for (const [ox, oz] of pts) top = Math.max(top, groundAt(nx + ox, nz + oz));
  return top <= pos.y + 0.55;
}

function updateGame(dt, now, t) {
  const active = !paused && !me.dead;
  let mx = active ? (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + stick.x : 0;
  let mz = active ? (keys.KeyS ? 1 : 0) - (keys.KeyW ? 1 : 0) + stick.y : 0;
  const len = Math.hypot(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }
  const speed = keys.ShiftLeft ? 7.5 : 5;
  const dx = (Math.cos(yaw) * mx + Math.sin(yaw) * mz) * speed * dt;
  const dz = (-Math.sin(yaw) * mx + Math.cos(yaw) * mz) * speed * dt;
  const nx = Math.max(-48.5, Math.min(48.5, pos.x + dx));
  const nz = Math.max(-48.5, Math.min(48.5, pos.z + dz));
  if (tryMove(nx, pos.z)) pos.x = nx;
  if (tryMove(pos.x, nz)) pos.z = nz;
  if (jumpQueued && grounded && active) { vy = 7.8; grounded = false; }
  jumpQueued = false;
  vy -= 22 * dt;
  pos.y += vy * dt;
  const g = groundAt(pos.x, pos.z);
  if (pos.y <= g) { pos.y = g; vy = 0; grounded = true; } else if (pos.y > g + 0.05) grounded = false;
  if (active && fireHeld) fire(now);
  spread = Math.max(0, spread - dt * 8);
  kick = Math.max(0, kick - dt * 0.5);
  $('crosshair').style.setProperty('--gap', 8 + spread * 3 + (len > 0 ? 4 : 0) + 'px');

  camera.position.set(pos.x, pos.y + 1.6, pos.z);
  camera.rotation.set(pitch, yaw, 0);
  weaponContainer.position.set(calib.px, calib.py, calib.pz + kick);
  weaponContainer.rotation.set(calib.rx, calib.ry, calib.rz);
  weaponContainer.scale.setScalar(calib.s);
  if (weaponMixer) weaponMixer.update(dt);

  remotes.forEach(r => {
    const p = r.group.position;
    const f = Math.min(1, dt * 12);
    p.x += (r.tx - p.x) * f;
    p.y += (r.ty - p.y) * f;
    p.z += (r.tz - p.z) * f;
    let diff = r.ry - r.group.rotation.y;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    r.group.rotation.y += diff * f;
    animateAvatar(r.group, t, r.moving);
  });

  for (let i = tracers.length - 1; i >= 0; i--) {
    tracers[i].life -= dt;
    if (tracers[i].life <= 0) {
      scene.remove(tracers[i].line);
      tracers[i].line.geometry.dispose();
      tracers.splice(i, 1);
    }
  }

  if (now - lastSend > 50 && myId && !me.dead) {
    lastSend = now;
    socket.emit('state', { x: pos.x, y: pos.y, z: pos.z, ry: yaw, moving: len > 0.1 && grounded });
  }
  let alive = me.dead ? 0 : 1;
  remotes.forEach(r => { if (!r.dead) alive++; });
  $('aliveCount').textContent = alive;
  drawRadar();
  renderer.render(scene, camera);
}

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
let session = null;
let profile = null;
const ranks = [['Bronce', 0, '#b45309'], ['Plata', 100, '#94a3b8'], ['Oro', 250, '#facc15'], ['Platino', 450, '#22d3ee'], ['Diamante', 700, '#a78bfa'], ['Élite', 1000, '#f43f5e']];

function rankOf(points) {
  let i = 0;
  ranks.forEach((r, k) => { if (points >= r[1]) i = k; });
  const next = ranks[i + 1];
  return { name: ranks[i][0], color: ranks[i][2], from: ranks[i][1], to: next ? next[1] : null };
}

function renderProfile() {
  const r = rankOf(profile.rank_points);
  me.name = profile.username;
  const av = $('pAvatar');
  av.style.backgroundImage = profile.avatar_url ? `url(${profile.avatar_url})` : '';
  av.textContent = profile.avatar_url ? '' : profile.username[0].toUpperCase();
  $('pName').textContent = profile.username;
  $('pBio').textContent = profile.bio || 'Sin descripción';
  $('pRank').textContent = r.name;
  $('pRank').style.color = r.color;
  $('pPoints').textContent = profile.rank_points + ' pts';
  $('pRankFill').style.width = (r.to ? (profile.rank_points - r.from) / (r.to - r.from) * 100 : 100) + '%';
  $('pRankFill').style.background = r.color;
  $('pWins').textContent = profile.wins;
  $('pLosses').textContent = profile.losses;
  $('pKills').textContent = profile.kills;
}

async function loadProfile() {
  const { data } = await sb.from('profiles').select('*').eq('id', session.user.id).single();
  if (data) { profile = data; renderProfile(); }
}

async function enter(s) {
  session = s;
  await loadProfile();
  if (!profile) {
    await sb.auth.signOut();
    session = null;
    $('authMsg').textContent = 'No se encontró tu perfil. Crea una cuenta nueva.';
    return;
  }
  $('authScreen').classList.add('hidden');
  $('lobby').classList.remove('hidden');
  socket.emit('auth', { token: s.access_token });
}

let authMode = 'login';
document.querySelectorAll('.tab').forEach(t => {
  t.onclick = () => {
    authMode = t.dataset.tab;
    document.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x === t));
    $('regUser').classList.toggle('hidden', authMode === 'login');
    $('authSubmit').textContent = authMode === 'login' ? 'Entrar' : 'Crear cuenta';
    $('authMsg').textContent = '';
  };
});

function authText(m) {
  const map = [['Invalid login credentials', 'Correo o contraseña incorrectos'], ['already registered', 'Ese correo ya está registrado'], ['at least 6', 'La contraseña necesita mínimo 6 caracteres'], ['not confirmed', 'Confirma tu correo antes de entrar'], ['rate limit', 'Demasiados intentos, espera unos minutos'], ['Database error', 'Error en la base de datos: ejecuta de nuevo supabase.sql'], ['valid email', 'Escribe un correo válido']];
  const hit = map.find(([k]) => m.includes(k));
  return hit ? hit[1] : m;
}

async function submitAuth() {
  const email = $('authEmail').value.trim();
  const password = $('authPass').value;
  $('authMsg').textContent = '';
  if (authMode === 'login') {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) { $('authMsg').textContent = authText(error.message); return; }
    enter(data.session);
    return;
  }
  const username = $('regUser').value.trim();
  if (username.length < 3) { $('authMsg').textContent = 'El nombre necesita al menos 3 caracteres'; return; }
  const { data, error } = await sb.auth.signUp({ email, password, options: { data: { username } } });
  if (error) { $('authMsg').textContent = authText(error.message); return; }
  if (data.session) enter(data.session);
  else $('authMsg').textContent = 'Revisa tu correo para confirmar la cuenta';
}

$('authSubmit').onclick = async () => {
  $('authSubmit').disabled = true;
  try { await submitAuth(); } catch (e) { $('authMsg').textContent = 'Error: ' + e.message; }
  $('authSubmit').disabled = false;
};

$('logoutBtn').onclick = async () => {
  socket.emit('leave');
  await sb.auth.signOut();
  session = null;
  profile = null;
  $('lobby').classList.add('hidden');
  $('authScreen').classList.remove('hidden');
};

let newPhoto = null;
$('editProfileBtn').onclick = () => {
  $('editName').value = profile.username;
  $('editBio').value = profile.bio || '';
  $('editPhoto').value = '';
  $('profileMsg').textContent = '';
  newPhoto = null;
  $('profileModal').classList.remove('hidden');
};
$('editCancel').onclick = () => $('profileModal').classList.add('hidden');
$('editPhoto').onchange = e => { newPhoto = e.target.files[0] || null; };
$('editSaveProfile').onclick = async () => {
  const msg = t => { $('profileMsg').textContent = t; };
  let avatar_url = profile.avatar_url;
  if (newPhoto) {
    if (newPhoto.size > 2 * 1024 * 1024) return msg('La foto pesa más de 2 MB');
    const path = `${session.user.id}/avatar.${newPhoto.name.split('.').pop().toLowerCase()}`;
    const up = await sb.storage.from('avatars').upload(path, newPhoto, { upsert: true });
    if (up.error) return msg('No se pudo subir la foto');
    avatar_url = sb.storage.from('avatars').getPublicUrl(path).data.publicUrl + '?v=' + Date.now();
  }
  const username = $('editName').value.trim();
  if (username.length < 3) return msg('El nombre necesita al menos 3 caracteres');
  const { error } = await sb.from('profiles').update({ username, bio: $('editBio').value.trim(), avatar_url }).eq('id', session.user.id);
  if (error) return msg(error.code === '23505' ? 'Ese nombre ya está en uso' : 'No se pudo guardar');
  $('profileModal').classList.add('hidden');
  await loadProfile();
  socket.emit('auth', { token: session.access_token });
};

socket.on('connect', async () => {
  const { data } = await sb.auth.getSession();
  if (data.session) socket.emit('auth', { token: data.session.access_token });
});
sb.auth.getSession().then(({ data }) => { if (data.session) enter(data.session); });

['gesturestart', 'gesturechange'].forEach(t => document.addEventListener(t, e => e.preventDefault()));
document.addEventListener('touchmove', e => {
  if (mode === 'game' && !e.target.closest('#calibPanel')) e.preventDefault();
}, { passive: false });

let lastFrame = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  const t = now / 1000;
  if (mode === 'lobby') {
    if (!draggingLobby) lobbySpin += dt * 0.4;
    lobbyAvatar.rotation.y = lobbySpin;
    ring.rotation.z += dt;
    lobbyRenderer.render(lobbyScene, lobbyCam);
  } else if (renderer) updateGame(dt, now, t);
}
requestAnimationFrame(loop);
