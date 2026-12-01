/* ====================================================================
   ARENA TÁCTICA - game.js (cliente)
   Todo el juego en el navegador: lobby 3D, partida en primera persona, HUD táctil,
   login con Supabase y comunicación con server.js por Socket.IO.

   CONVENCIONES IMPORTANTES
   - Ejes 3D: X = derecha, Y = arriba, Z = atrás. El FRENTE es -Z.
   - yaw = giro a los lados (radianes). Con yaw = 0 miras hacia -Z. Los demás ven tu modelo con rotation.y = yaw.
   - Todos los personajes (muñeco de cajas o .glb) se construyen con buildCharacter() y su frente queda en -Z.
   - Hitboxes: cajas invisibles (setHitboxes) calculadas de la altura del modelo. Prueba con ?debug en la URL.
   - El servidor decide el daño; el cliente solo dice a quién le diste.
   ==================================================================== */
const $ = id => document.getElementById(id);
const isTouch = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) || (navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches);
if (isTouch) document.body.classList.add('touch');

const skins = [0x3b82f6, 0xef4444, 0x22c55e, 0xf59e0b, 0xa855f7, 0x14b8a6, 0xec4899, 0x94a3b8];

// Modo debug: abre el juego con ?debug al final de la URL (ej. .../index.html?debug)
// Muestra las hitboxes (rojo = cuerpo, amarillo = cabeza) y una flecha verde que apunta al FRENTE del personaje.
const DEBUG = new URLSearchParams(location.search).has('debug');
// Modo prueba en tercera persona: abre el juego con ?3p al final de la URL (o ?debug&3p) para VER tu propio personaje
// (correr, agacharte, saltar, morir...) sin necesitar un segundo dispositivo. Es solo para probar animaciones.
const THIRD = new URLSearchParams(location.search).has('3p');

// Pantalla de carga: barra de progreso hasta que el personaje y sus animaciones básicas están listos.
function setLoad(p, text) {
  const f = document.getElementById('loadFill'), t = document.getElementById('loadText');
  if (f) f.style.width = Math.round(Math.min(1, p) * 100) + '%';
  if (t) t.textContent = text || 'Cargando personaje ' + Math.round(Math.min(1, p) * 100) + '%';
  if (p >= 1) { const s = document.getElementById('loadScreen'); if (s) s.classList.add('hidden'); }
}
setTimeout(() => setLoad(1), 30000);   // si la conexión es muy lenta, deja entrar de todos modos

// Mensaje chiquito abajo a la izquierda que dice si el personaje cargó o qué falló (así no necesitas abrir la consola).
// Si NO ves ningún mensaje que diga "Cargando SWAT..." es que el navegador sigue usando un game.js viejo.
function charStatus(msg, bad, ms = 4000) {
  let el = document.getElementById('charStatus');
  if (!el) {
    el = document.createElement('div');
    el.id = 'charStatus';
    el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:60;max-width:90vw;padding:6px 10px;border-radius:8px;font:12px/1.3 monospace;background:#000c;pointer-events:none;word-break:break-word';
    document.body.appendChild(el);
  }
  el.style.display = 'block';
  el.style.color = bad ? '#fca5a5' : '#86efac';
  el.textContent = msg;
  clearTimeout(el._t);
  if (!bad) el._t = setTimeout(() => { el.style.display = 'none'; }, ms);
}

// ============ REGISTRO DE PERSONAJES ============
// Para agregar un personaje nuevo basta con añadir una entrada aquí. Campos:
//   type:   'procedural' (muñeco de cajas), 'glb' (Sketchfab) o 'fbx' (Mixamo)
//   url:    ruta del .glb (solo type 'glb'), ej. 'models/robot.glb'
//   facing: rotación (en radianes) para que el modelo mire al FRENTE del juego.
//           El juego usa -Z como frente. La mayoría de los .glb de Sketchfab miran hacia +Z,
//           por eso el valor por defecto de los glb es Math.PI (media vuelta).
//           Si tu modelo se ve de espaldas pon Math.PI; si se ve al revés ya con eso, pon 0.
//           Si mira de lado: Math.PI / 2  o  -Math.PI / 2.
//   height: altura final en metros del personaje (se escala solo, no importa de qué tamaño venga el modelo)
//   anims:  nombres EXACTOS de las animaciones del .glb: { idle: 'Idle', run: 'Run', jump: 'Jump' }.
//           Se ven en la consola del navegador al cargar el personaje ('Animaciones del modelo: ...').
//           - idle = parado, run = caminando/corriendo, jump = en el aire (dura lo que dura el salto, ver jumpTime)
//   headBone / neckBone: nombre del hueso de la cabeza / cuello. Se buscan solos; solo ponlos si en la consola
//           aparece el aviso 'No se encontró el hueso de la cabeza'. La cabeza sigue hacia dónde mira el jugador.
//   jumpTime: segundos que se estira/encoge la animación de salto para durar lo mismo que el salto (0.72 por defecto)
//   rootMotion: true = NO quitar el desplazamiento de la animación (por defecto se quita para que todo ocurra en su lugar)
//   eye:    altura de los ojos (la cámara). Por defecto 92% de height.
//   hitbox: ajustes opcionales { width, depth, headRatio } como fracción de la altura.
//           Por defecto: ancho/fondo 32% de la altura, cabeza = 16% superior.
// PERSONAJES .fbx (de Mixamo): type 'fbx'. El modelo va en url y CADA animación en su propio archivo dentro de anims:
//   idle = parado | forward/backward/left/right = correr en esa dirección (visto desde el jugador)
//   forward_left, forward_right, backward_left, backward_right = diagonales
//   crouch = agachado parado; crouch_forward, crouch_backward, crouch_left, crouch_right (y diagonales) = caminar agachado
//   sprint_forward / sprint_forward_left / sprint_forward_right = correr rápido con stamina (botón Correr o Shift, solo hacia adelante)
//   core = animaciones que se descargan ANTES de entrar (pantalla de carga); el resto baja en segundo plano. size = peso aprox. del modelo en bytes
//   jump_up (subida), jump_loop (en el aire), jump_down (aterrizaje)
//   death_front_head, death_back_head, death_front, death_back, death_right, death_crouch_head = muerte según de dónde te disparan
//   lobby = pose del menú principal (si no existe usa idle)
//   Si falta una diagonal usa la animación recta; si falta jump, en el aire se queda en la pose de 'idle'.
//   textures: carpeta donde están los .png del modelo ('' = en la raíz del repo, junto al .fbx).
//   fallbackColor: color que se usa si las texturas no cargan.
// Mixamo baja los archivos con ESPACIOS ("idle crouching.fbx") y a veces se suben con guion bajo ("idle_crouching.fbx").
// both() acepta las dos formas: prueba una y si no existe prueba la otra.
const both = n => [...new Set([n, n.replace(/_/g, ' '), n.replace(/ /g, '_')])];
const LAND_TIME = 0.3;   // segundos que dura la animación de aterrizaje

const characters = {
  swat: {
    name: 'SWAT', type: 'fbx', url: 'Swat.fbx', height: 1.8, facing: Math.PI,   // Mixamo mira hacia +Z -> media vuelta
    textures: '', fallbackColor: 0x4b5a3a, size: 7588161,
    core: ['idle', 'lobby', 'crouch', 'forward', 'backward', 'left', 'right', 'forward_left', 'forward_right', 'backward_left', 'backward_right'],
    anims: {
      idle: both('idle_aiming.fbx'),
      forward: both('run_forward.fbx'), backward: both('run_backward.fbx'),
      left: both('run_left.fbx'), right: both('run_right.fbx'),
      forward_left: both('run_forward_left.fbx'), forward_right: both('run_forward_right.fbx'),
      backward_left: both('run_backward_left.fbx'), backward_right: both('run_backward_right.fbx'),
      sprint_forward: both('sprint_forward.fbx'), sprint_forward_left: both('sprint_forward_left.fbx'), sprint_forward_right: both('sprint_forward_right.fbx'),
      crouch: both('idle_crouching_aiming.fbx'),
      crouch_forward: both('walk_crouching_forward.fbx'), crouch_backward: both('walk_crouching_backward.fbx'),
      crouch_left: both('walk_crouching_left.fbx'), crouch_right: both('walk_crouching_right.fbx'),
      crouch_forward_left: both('walk_crouching_forward_left.fbx'), crouch_forward_right: both('walk_crouching_forward_right.fbx'),
      crouch_backward_left: both('walk_crouching_backward_left.fbx'), crouch_backward_right: both('walk_crouching_backward_right.fbx'),
      jump_up: both('jump_up.fbx'), jump_loop: both('jump_loop.fbx'), jump_down: both('jump_down.fbx'),
      death_front_head: both('death_from_front_headshot.fbx'), death_back_head: both('death_from_back_headshot.fbx'),
      death_front: both('death_from_the_front.fbx'), death_back: both('death_from_the_back.fbx'),
      death_right: both('death_from_right.fbx'), death_crouch_head: both('death_crouching_headshot_front.fbx'),
      lobby: both('idle.fbx'),
    },
  },
  soldado: { name: 'Soldado', type: 'procedural', facing: 0 },
  // EJEMPLO (descomenta cuando tengas el modelo en tu repo):
  // robot: { name: 'Robot', type: 'glb', url: 'models/robot.glb', facing: Math.PI, height: 1.8, anims: { idle: 'Idle', run: 'Run', jump: 'Jump' } },
};

// Altura de la cámara (ojos) del personaje que elegiste. La cámara se mueve junto con tu cabeza.
function eyeHeight() {
  const d = characters[me.char] || characters.soldado;
  return d.eye ?? (d.type !== 'procedural' ? (d.height ?? 1.8) * 0.92 : 1.6);
}
// Conexión con el servidor (Render). SERVER_URL viene de config.js.
// transports websocket: se salta el modo 'polling' (lento) y los mensajes llegan con menos retraso
const socket = io(typeof SERVER_URL === 'string' && SERVER_URL ? SERVER_URL : undefined, { transports: ['websocket'] });
// remotes = los OTROS jugadores de la partida. Clave = id de socket. Cada valor guarda su modelo (group),
// su equipo, la posición objetivo (tx,ty,tz) hacia donde se desliza suavemente y si está muerto.
const remotes = new Map();
// me = tus datos locales: nombre, color de skin, personaje (char), vida, armadura y bajas.
const me = { name: '', color: Number(localStorage.getItem('skin')) || skins[0], char: characters[localStorage.getItem('char')] ? localStorage.getItem('char') : 'swat', hp: 100, armor: 50, kills: 0, dead: false };
// mode: 'lobby' (menú con el muñeco girando) o 'game' (en partida).
let mode = 'lobby';
// myId = tu id de socket dentro de la partida. myTeam: 0 o 1. teamScore: puntos de cada equipo.
let myId = null;
let paused = false;
let myTeam = 0;
let teamScore = [0, 0];
let teamTarget = 0;

// Entradas: keys = teclado (PC), stick = joystick táctil (-1 a 1), fireHeld = botón de disparo presionado.
const keys = {};
const stick = { x: 0, y: 0 };
let fireHeld = false;
let jumpQueued = false;
// Agachado: se activa/desactiva con el botón del HUD o la tecla C. Baja la cámara, la velocidad y la hitbox.
let crouching = false;
let eyeCur = 0;
const _deathCam = new THREE.Vector3();   // altura de cámara actual (baja y sube suave al agacharte)
// ---------- CADÁVERES ----------
// Al morir, el cuerpo se queda tirado en el piso con la animación de muerte. Cuando el jugador reaparece, ese cuerpo
// se desvanece (corpses) y aparece un personaje nuevo en su base.
const corpses = [];     // cuerpos que se están desvaneciendo
let selfView = null;   // tu personaje visible en el modo ?3p
let ownCorpse = null;   // tu propio cuerpo mientras estás muerto (la cámara lo mira desde fuera)

function dropCorpse(group) {
  const u = group.userData;
  if (!u.actions || !u.actions.death) { scene.remove(group); return; }   // sin animación de muerte: desaparece de una vez
  if (u.label) group.remove(u.label);
  // Los materiales se comparten entre todos los jugadores con el mismo modelo: se copian para poder volver
  // transparente SOLO este cuerpo sin afectar a los demás.
  const mats = [];
  const copy = m => { const c = m.clone(); c.transparent = true; mats.push(c); return c; };
  group.traverse(o => {
    if (!o.isMesh || o.userData.owner) return;   // las hitboxes (userData.owner) se ignoran
    o.material = Array.isArray(o.material) ? o.material.map(copy) : copy(o.material);
  });
  corpses.push({ group, mats, age: 0 });
}

function clearCorpses() {
  if (selfView) { scene.remove(selfView.group); selfView = null; }
  corpses.forEach(c => scene.remove(c.group));
  corpses.length = 0;
  if (ownCorpse) { scene.remove(ownCorpse); ownCorpse = null; }
}

// Crea tu propio cuerpo en el lugar donde moriste (solo si tu personaje tiene animación de muerte).
function spawnOwnCorpse() {
  const def = characters[me.char];
  if (THIRD || ownCorpse || !def || def.type === 'procedural') return;
  ownCorpse = buildCharacter(me.char, me.color);
  ownCorpse.position.set(pos.x, pos.y, pos.z);
  ownCorpse.rotation.y = yaw;
  scene.add(ownCorpse);
}

// Qué animación de muerte toca según desde dónde te dispararon (frente, espalda o lado derecho) y si fue a la cabeza.
function deathKindFor(vpos, facing, crouch, head, kpos) {
  if (crouch && head) return 'death_crouch_head';
  if (!kpos) return head ? 'death_front_head' : 'death_front';
  const vx = kpos.x - vpos.x, vz = kpos.z - vpos.z, d = Math.hypot(vx, vz) || 1;
  const front = (-Math.sin(facing) * vx - Math.cos(facing) * vz) / d;
  const right = (Math.cos(facing) * vx - Math.sin(facing) * vz) / d;
  if (front < -0.5) return head ? 'death_back_head' : 'death_back';
  if (front < 0.5 && right > 0) return 'death_right';
  return head ? 'death_front_head' : 'death_front';
}

// Stamina: correr rápido gasta 20 por segundo; si llega a 0 te cansas y no puedes correr hasta recuperar 25.
let sprintOn = false, stillT = 0, stamina = 100, exhausted = false;
function toggleSprint() { if (mode === 'game' && !paused && !me.dead && !exhausted) { sprintOn = !sprintOn; if (sprintOn) crouching = false; } }
function toggleCrouch() { if (mode === 'game' && !paused && !me.dead) crouching = !crouching; }

function buildProceduralModel(color) {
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
  // La cabeza completa cuelga de un pivote (en el cuello) para poder girarla arriba/abajo y a los lados
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.78, 0);
  g.add(headPivot);
  const head = part(0.34, 0.34, 0.34, skin, 0, 0, 0, headPivot);
  const helmet = part(0.38, 0.16, 0.38, dark, 0, 0.19, 0, headPivot);
  const visor = part(0.3, 0.1, 0.05, glass, 0, 0.02, -0.18, headPivot);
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
  g.userData = { limbs, cloth, headPivot };
  return g;
}

// Caja de un objeto medida en el espacio LOCAL del grupo (como si el grupo estuviera en el origen y sin girar).
// Así la medida no depende de dónde esté parado el jugador ni hacia dónde mire.
function localBox(group, obj) {
  const p = group.position.clone(), r = group.rotation.clone(), s = group.scale.clone();
  group.position.set(0, 0, 0); group.rotation.set(0, 0, 0); group.scale.set(1, 1, 1);
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  group.position.copy(p); group.rotation.copy(r); group.scale.copy(s);
  group.updateMatrixWorld(true);
  return box;
}

// Escala el modelo a la altura pedida, lo centra en X/Z y pone los pies en y = 0.
// Con esto cualquier modelo de Sketchfab queda del tamaño correcto sin tocar números a mano.
function fitModel(group, holder, height) {
  holder.scale.setScalar(1);
  holder.position.set(0, 0, 0);
  let box = localBox(group, holder);
  const size = box.getSize(new THREE.Vector3());
  if (size.y > 0) holder.scale.setScalar(height / size.y);
  box = localBox(group, holder);
  const c = box.getCenter(new THREE.Vector3());
  holder.position.set(-c.x, -box.min.y, -c.z);
  return localBox(group, holder);
}

// "En su lugar": muchas animaciones (sobre todo de salto) traen el movimiento del cuerpo metido en la cadera,
// y entonces el personaje se desplaza solo aunque el juego no lo mueva (se ve como que se recorre al saltar).
// Aquí se congela el desplazamiento horizontal (X/Z) de la cadera/raíz; en el salto también el vertical,
// porque la altura del salto ya la pone el juego con la física.
function inPlace(clip, lockY) {
  const tracks = clip.tracks.filter(t => t.name.endsWith('.position'));
  let targets = tracks.filter(t => /(hips|pelvis|root|armature)/i.test(t.name));
  if (!targets.length && tracks.length) {
    // Si ningún hueso se llama cadera/raíz, se toma el que más se desplaza horizontalmente
    const span = (t, a) => { let lo = Infinity, hi = -Infinity; for (let i = a; i < t.values.length; i += 3) { lo = Math.min(lo, t.values[i]); hi = Math.max(hi, t.values[i]); } return hi - lo; };
    const move = t => Math.hypot(span(t, 0), span(t, 2));
    targets = [tracks.reduce((best, t) => (move(t) > move(best) ? t : best))];
  }
  targets.forEach(t => {
    const v = t.values;
    for (let i = 0; i < v.length; i += 3) {
      v[i] = v[0];
      v[i + 2] = v[2];
      if (lockY) v[i + 1] = v[1];
    }
  });
}

// HITBOXES: cajas invisibles que son lo único con lo que choca el disparo.
// Se calculan a partir de la altura real del personaje, por eso se adaptan solas a cada skin/modelo.
// Dos cajas: cuerpo (20 de daño) y cabeza (45 de daño, la parte de arriba).
function setHitboxes(group, box, def) {
  const u = group.userData;
  u.hitboxes.forEach(h => group.remove(h));
  u.hitboxes = [];
  u.crouchK = 1;
  u.topY = box.max.y;
  const cfg = def.hitbox || {};
  const h = box.max.y - box.min.y;
  const headH = h * (cfg.headRatio ?? 0.16);
  const bodyH = h - headH;
  const bodyW = h * (cfg.width ?? 0.32);
  const bodyD = h * (cfg.depth ?? 0.32);
  const make = (w, hh, d, y, isHead) => {
    const mat = DEBUG
      ? new THREE.MeshBasicMaterial({ color: isHead ? 0xfacc15 : 0xef4444, wireframe: true })
      : new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), mat);
    m.position.set(0, y, 0);
    m.userData = { owner: group, head: isHead, baseY: y };
    group.add(m);
    u.hitboxes.push(m);
  };
  make(bodyW, bodyH, bodyD, box.min.y + bodyH / 2, false);
  make(bodyW * 0.7, headH, bodyD * 0.7, box.min.y + bodyH + headH / 2, true);
  if (u.label) u.label.position.y = box.max.y + 0.5; // el nombre flota justo encima de la cabeza
}

// Encoge las hitboxes (y baja el nombre) cuando el jugador está agachado, para que sea más difícil darle.
function setCrouchHitbox(group, crouch) {
  const u = group.userData, k = crouch ? 0.62 : 1;
  if (u.crouchK === k) return;
  u.crouchK = k;
  u.hitboxes.forEach(h => { h.scale.y = k; h.position.y = h.userData.baseY * k; });
  if (u.label && u.topY) u.label.position.y = u.topY * k + 0.5;
}

// Construye un personaje completo. SIEMPRE devuelve un Group cuyo FRENTE es -Z
// (igual que la cámara con yaw = 0), así el juego solo rota el grupo con rotation.y = yaw
// y el personaje mira hacia donde apunta el jugador.
function buildCharacter(charId, color) {
  const def = characters[charId] || characters.soldado;
  const group = new THREE.Group();
  group.userData = { def, limbs: null, headPivot: null, headBone: null, neckBone: null, restQ: null, mixer: null, actions: {}, state: null, hitboxes: [], label: null, phase: Math.random() * 6 };
  if (def.type === 'glb' || def.type === 'fbx') {
    // Mientras el .glb descarga, usa una hitbox provisional para que ya se pueda disparar
    setHitboxes(group, new THREE.Box3(new THREE.Vector3(-0.3, 0, -0.3), new THREE.Vector3(0.3, 1.8, 0.3)), def);
    loadCharacterModel(group, def, color);
  } else {
    const holder = new THREE.Group();
    holder.rotation.y = def.facing ?? 0;
    const model = buildProceduralModel(color);
    holder.add(model);
    group.add(holder);
    group.userData.limbs = model.userData.limbs;
    group.userData.headPivot = model.userData.headPivot;
    group.userData.holder = holder;
    setHitboxes(group, localBox(group, holder), def);
  }
  if (DEBUG) group.add(new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), 1.3, 0x22c55e)); // flecha verde = frente
  return group;
}

// Carga un .fbx probando varios nombres posibles (lista de urls) hasta que uno exista.
function loadFbxAny(urls, ok, fail) {
  const list = [].concat(urls);
  const next = i => {
    if (i >= list.length) return fail(new Error('no encontrado: ' + list.join(' / ')));
    new THREE.FBXLoader().load(list[i], ok, undefined, () => next(i + 1));
  };
  next(0);
}

// Si las texturas no cargan, el modelo se vería negro: se pinta de un solo color para que se vea bien.
function paintFallback(scene, def) {
  scene.traverse(o => {
    if (!o.isMesh) return;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => {
      m.map = null; m.normalMap = null; m.specularMap = null;
      if (m.color) m.color.set(def.fallbackColor ?? 0x556b2f);
      m.needsUpdate = true;
    });
  });
}

// Cada personaje se descarga y se lee UNA sola vez (aunque haya 10 jugadores con el mismo). Cada jugador recibe
// una copia del modelo (SkeletonUtils.clone) y todos comparten las mismas animaciones (clips).
const assetCache = {};
function loadCharacterAsset(def) {
  if (assetCache[def.url]) return assetCache[def.url];
  const names = def.anims || {};
  charStatus('Cargando ' + def.name + '...');
  assetCache[def.url] = new Promise((resolve, reject) => {
    // clips = { idle: AnimationClip, forward: ..., death: ... }
    const finish = (scene, clips) => {
      if (!def.rootMotion) Object.entries(clips).forEach(([k, c]) => inPlace(c, k.startsWith('jump')));   // ver inPlace()
      resolve({ scene, clips, count: Object.keys(clips).length });
      setLoad(1);
      // Resumen de qué animaciones sí cargaron (✓) y cuáles no (✗), para saber si el agacharse/muerte/salto están
      const faltan = Object.keys(names).filter(k => !clips[k]);
      if (!def._warn) charStatus(def.name + ' listo ✓ | ' + Object.keys(clips).length + '/' + Object.keys(names).length + ' animaciones' + (faltan.length ? ' (faltan: ' + faltan.join(', ') + ')' : ''), false, 9000);
    };
    if (def.type === 'fbx') {
      if (!THREE.FBXLoader) return reject(new Error('Falta FBXLoader en index.html'));
      let asset = null, texMissing = false;
      const manager = new THREE.LoadingManager();
      // El .fbx guarda las rutas de las texturas de la computadora donde se exportó (no sirven en internet).
      // Aquí se toma solo el nombre del archivo y se busca en la carpeta def.textures.
      manager.setURLModifier(url => /\.(png|jpe?g|tga|bmp)(\?.*)?$/i.test(url) ? (def.textures ?? 'models/textures/') + url.split(/[\\/]/).pop() : url);
      manager.onError = url => {
        if (!/\.(png|jpe?g|tga|bmp)/i.test(url)) return;
        console.warn('No cargó la textura:', url, '-> sube los .png a', def.textures || 'la raiz del repo');
        charStatus('Faltan texturas: sube los .png al repo ' + (def.textures ? 'en ' + def.textures : '(junto a ' + def.url + ')') + ' - mientras tanto se ve de un solo color', true);
        def._warn = true;
        texMissing = true;
        if (asset) paintFallback(asset, def);
      };
      new THREE.FBXLoader(manager).load(def.url, model => {
        asset = model;
        if (texMissing) paintFallback(model, def);
        const keys = Object.keys(names), clips = {}, failed = [];
        const core = def.core ? keys.filter(k => def.core.includes(k)) : keys;
        const later = keys.filter(k => !core.includes(k));
        const result = { scene: model, clips, count: 0 };
        const get = (k, done) => loadFbxAny(names[k], a => {
          const c = a.animations[0];
          if (c) {
            c.name = k;
            if (!def.rootMotion) inPlace(c, k.startsWith('jump'));   // ver inPlace()
            clips[k] = c;
            result.count++;
          } else failed.push(k);
          done();
        }, e => { console.warn('No cargó la animación', names[k], e); failed.push(k + ' (' + [].concat(names[k])[0] + ')'); done(); });
        let reported = false;
        const report = () => {
          if (reported) return;
          reported = true;
          if (failed.length) { def._warn = true; charStatus('No cargaron estas animaciones (revisa que estén subidos al repo con ese nombre): ' + failed.join(', '), true); }
          else if (!def._warn) charStatus(def.name + ' listo ✓ | ' + result.count + '/' + keys.length + ' animaciones', false, 6000);
        };
        // Primero lo básico (pantalla de carga); lo demás (salto, sprint, muertes...) baja en segundo plano de 3 en 3
        const background = () => {
          let i = 0, active = 0;
          const next = () => {
            if (i >= later.length) { if (!active) report(); return; }
            const k = later[i++];
            active++;
            get(k, () => { active--; next(); });
          };
          for (let n = 0; n < 3; n++) next();
        };
        const ready = () => { resolve(result); setLoad(1); background(); };
        let left = core.length;
        if (!left) return ready();
        core.forEach(k => get(k, () => {
          left--;
          setLoad(0.6 + 0.4 * (1 - left / core.length));
          if (left === 0) ready();
        }));
      }, e => setLoad(Math.min(0.58, 0.6 * (e.loaded || 0) / ((e.lengthComputable && e.total) || def.size || 8e6))), reject);
    } else {
      new THREE.GLTFLoader().load(def.url, gltf => {
        console.log('Animaciones del modelo ' + def.url + ':', gltf.animations.map(c => c.name).join(', ') || '(ninguna)');
        const clips = {};
        Object.entries(names).forEach(([k, n]) => { const c = gltf.animations.find(x => x.name === n); if (c) clips[k] = c; });
        if (!clips.idle && gltf.animations[0]) clips.idle = gltf.animations[0];
        finish(gltf.scene, clips);
      }, undefined, reject);
    }
  });
  return assetCache[def.url];
}

// Crea las acciones del mixer para los clips ya descargados. Se vuelve a llamar solo cuando bajan clips nuevos en segundo plano.
function syncActions(u) {
  const once = a => { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; };   // se reproduce una vez y se queda en la última pose
  Object.entries(u.asset.clips).forEach(([k, c]) => {
    if (u.actions[k]) return;
    const a = u.actions[k] = u.mixer.clipAction(c);
    if (k === 'jump_up') { once(a); a.timeScale = Math.max(1, c.duration / 0.4); }
    else if (k === 'jump_down') { once(a); a.timeScale = Math.max(1, c.duration / LAND_TIME); }
    else if (k.startsWith('death')) once(a);
  });
  if (!u.actions.death) u.actions.death = u.actions.death_front || u.actions.death_front_head;   // 'death' = marca de que el personaje sabe morir
  u.nSynced = u.asset.count;
}

function loadCharacterModel(group, def, color) {
  loadCharacterAsset(def).then(asset => {
    const u = group.userData;
    const root = THREE.SkeletonUtils ? THREE.SkeletonUtils.clone(asset.scene) : asset.scene.clone();
    root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });   // frustumCulled: evita que desaparezca al animarse
    const holder = new THREE.Group();
    holder.rotation.y = def.facing ?? Math.PI;   // corrige hacia dónde mira el modelo (ver registro 'characters')
    holder.add(root);
    group.add(holder);
    setHitboxes(group, fitModel(group, holder, def.height ?? 1.8), def);
    // Huesos de cabeza y cuello: se giran para que los demás vean hacia dónde miras
    const bones = [];
    root.traverse(o => { if (o.isBone) bones.push(o); });
    const byName = n => n && bones.find(b => b.name === n);
    u.headBone = byName(def.headBone) || bones.find(b => /head/i.test(b.name) && !/(top|end|nub|ik)/i.test(b.name)) || null;
    u.neckBone = byName(def.neckBone) || bones.find(b => /neck/i.test(b.name)) || null;
    if (!u.headBone) console.warn('No se encontró el hueso de la cabeza. Huesos del modelo:', bones.map(b => b.name).join(', '), '-> pon headBone: "nombre" en characters');
    if (Object.keys(asset.clips).length) {
      u.mixer = new THREE.AnimationMixer(root);
      u.asset = asset;
      syncActions(u);
    }
  }).catch(err => {
    // Si el modelo no carga (ruta mal escrita, etc.) se usa el muñeco de cajas para no romper la partida
    console.error('No se pudo cargar el modelo', def.url, err);
    setLoad(1);
    charStatus('No cargó ' + def.name + ' (' + def.url + '): ' + ((err && err.message) || 'archivo no encontrado o dañado') + ' -> se usa el muñeco por defecto', true);
    const holder = new THREE.Group();
    const model = buildProceduralModel(color);
    holder.add(model);
    group.add(holder);
    group.userData.limbs = model.userData.limbs;
    group.userData.headPivot = model.userData.headPivot;
    group.userData.holder = holder;
    setHitboxes(group, localBox(group, holder), def);
  });
}

// Objetos reutilizables para las cuentas de la cabeza (evita crear basura cada frame)
const _qg = new THREE.Quaternion(), _qgi = new THREE.Quaternion(), _qe = new THREE.Quaternion();
const _qw = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _eu = new THREE.Euler();

// Gira un hueso yawA (a los lados) y pitchA (arriba/abajo) medidos en el eje del PERSONAJE (frente = -Z, arriba = +Y),
// sin importar cómo vengan orientados los huesos del modelo. pitchA positivo = mira hacia arriba.
function turnBone(bone, group, yawA, pitchA) {
  group.getWorldQuaternion(_qg);
  _qe.setFromEuler(_eu.set(pitchA, yawA, 0, 'YXZ'));
  _qw.copy(_qg).multiply(_qe).multiply(_qgi.copy(_qg).invert());   // el mismo giro pero en ejes del mundo
  bone.getWorldQuaternion(_qb);
  bone.parent.getWorldQuaternion(_qp);
  _qw.multiply(_qb);                                               // nueva rotación del hueso en el mundo
  bone.quaternion.copy(_qp.invert().multiply(_qw));                // convertida a rotación local del hueso
  bone.updateWorldMatrix(false, true);
}

// La cabeza del personaje sigue hacia dónde miras: headYaw = giro a los lados respecto al cuerpo, headPitch = arriba/abajo.
// Con modelo .glb/.fbx se reparte entre cuello (40%) y cabeza (60%). Se llama DESPUÉS de la animación.
//
// ARREGLO del "cabeza loca cuando estás quieto": el mixer de animaciones solo reescribe un hueso cuando su valor
// CAMBIA entre frames. Parado, la animación casi no mueve la cabeza, así que el mixer no la reescribía y el giro se
// SUMABA en cada frame (la cabeza giraba sin parar). Ahora se guarda la pose de la animación antes de girar
// (preLook) y se restaura al inicio del siguiente frame (ver animateAvatar), así el giro nunca se acumula.
function applyHeadLook(g, headYaw, headPitch) {
  const u = g.userData;
  if (u.headPivot) { u.headPivot.rotation.set(headPitch, headYaw, 0, 'YXZ'); return; }   // muñeco de cajas
  if (!u.headBone) return;
  const two = u.neckBone && u.neckBone !== u.headBone;
  u.lookBones = two ? [u.neckBone, u.headBone] : [u.headBone];
  u.preLook = u.lookBones.map(b => b.quaternion.clone());
  if (two) {
    turnBone(u.neckBone, g, headYaw * 0.4, headPitch * 0.4);
    turnBone(u.headBone, g, headYaw * 0.6, headPitch * 0.6);
  } else turnBone(u.headBone, g, headYaw, headPitch);
}

// Las 8 direcciones de movimiento, en orden alrededor del jugador empezando por el frente
const LOCO8 = ['forward', 'forward_right', 'right', 'backward_right', 'backward', 'backward_left', 'left', 'forward_left'];

// mx = derecha(+)/izquierda(-), mz = atrás(+)/adelante(-): lo que el jugador presiona, relativo a hacia dónde mira.
function locoKey(mx, mz) {
  const a = Math.atan2(mx, -mz);   // 0 = adelante, +90° = derecha, 180° = atrás
  return LOCO8[(Math.round(a / (Math.PI / 4)) + 8) % 8];
}

// Decide qué animación toca ahora: muerte > salto/aterrizaje > agachado > sprint/correr (según la dirección) > parado.
// Si el modelo no tiene alguna (ej. una diagonal), usa la más parecida que sí tenga.
function pickState(u, st) {
  const A = u.actions;
  if (st.dead && A.death) return A[u.deathKind] ? u.deathKind : 'death';
  if (st.lobby && A.lobby) return 'lobby';
  if (st.air && (A.jump_up || A.jump_loop)) {
    if (u.state === 'jump_up' && A.jump_up.time < A.jump_up.getClip().duration - 0.02) return 'jump_up';
    if (u.state === 'jump_up' || u.state === 'jump_loop') return A.jump_loop ? 'jump_loop' : 'jump_up';
    return A.jump_up ? 'jump_up' : 'jump_loop';
  }
  if (u.landT > 0 && !st.moving && A.jump_down) return 'jump_down';
  const key = locoKey(st.mx || 0, st.mz === undefined ? -1 : st.mz);
  const straight = key.startsWith('forward') ? 'forward' : key.startsWith('backward') ? 'backward' : key;
  if (st.crouch && A.crouch) {
    if (!st.moving) return 'crouch';
    return ['crouch_' + key, 'crouch_' + straight, 'crouch'].find(k => A[k]);
  }
  if (!st.moving) return A.idle ? 'idle' : null;
  const gait = st.sprint ? ['sprint_' + key, 'sprint_' + straight] : [];
  return [...gait, key, straight, 'run', 'forward', 'idle'].find(k => A[k]) || null;
}

// Anima al personaje cada frame.
// st = { moving, air, dead, crouch, sprint, lobby, mx, mz, headYaw, headPitch }  (headYaw/headPitch: ver applyHeadLook)
function animateAvatar(g, t, dt, st = {}) {
  const u = g.userData;
  if (u.limbs) {
    const swing = st.moving && !st.air ? Math.sin(t * 9 + u.phase) * 0.8 : 0;
    u.limbs.legL.rotation.x += (swing - u.limbs.legL.rotation.x) * 0.3;
    u.limbs.legR.rotation.x += (-swing - u.limbs.legR.rotation.x) * 0.3;
    if (u.holder) u.holder.scale.y += ((st.crouch ? 0.72 : 1) - u.holder.scale.y) * 0.3;   // el muñeco de cajas se "encoge" al agacharse
  }
  if (u.mixer) {
    // Quita el giro de cabeza del frame anterior ANTES de animar (ver applyHeadLook)
    if (u.preLook) u.lookBones.forEach((b, i) => b.quaternion.copy(u.preLook[i]));
    if (u.asset && u.nSynced !== u.asset.count) syncActions(u);
    if (st.air) u.landT = 0;
    else if (u.wasAir && !st.dead) u.landT = LAND_TIME;
    u.wasAir = !!st.air;
    if (u.landT > 0) u.landT -= dt;
    const want = pickState(u, st);
    if (want !== u.state) {
      const prev = u.actions[u.state], next = u.actions[want];
      if (prev && prev !== next) prev.fadeOut(0.15);
      if (next && next !== prev) next.reset().fadeIn(0.15).play();
      u.state = want;
    }
    u.mixer.update(dt);
  }
  applyHeadLook(g, st.dead ? 0 : (st.headYaw || 0), st.dead ? 0 : (st.headPitch || 0));
}

// Cartel con el nombre del jugador que flota sobre su cabeza (siempre mira a la cámara).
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

// ---------- LOBBY: escena 3D del menú (plataforma con el muñeco girando) ----------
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
// lobbySpin = ángulo del muñeco del lobby. Empieza en PI para que se vea de frente (su frente es -Z y la cámara está en +Z).
let lobbyAvatar = null;
let lobbySpin = Math.PI;
let draggingLobby = false;
let lastDragX = 0;

function refreshLobbyAvatar() {
  if (lobbyAvatar) lobbyScene.remove(lobbyAvatar);
  lobbyAvatar = buildCharacter(me.char, me.color);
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
if ((characters[me.char] || {}).type === 'procedural') setLoad(1);

$('lobbyCanvas').addEventListener('pointerdown', e => { draggingLobby = true; lastDragX = e.clientX; });
addEventListener('pointermove', e => {
  if (!draggingLobby) return;
  lobbySpin += (e.clientX - lastDragX) * 0.012;
  lastDragX = e.clientX;
});
addEventListener('pointerup', () => { draggingLobby = false; });

socket.on('online', n => { $('onlineCount').textContent = n; });

// ---------- JUEGO: escena 3D de la partida ----------
// Ejes: X = derecha, Y = arriba, Z = hacia ATRÁS. El frente de la cámara y de los personajes es -Z.
const scene = new THREE.Scene();
// Cámara en primera persona. Orden YXZ: primero gira a los lados (yaw) y luego arriba/abajo (pitch).
const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 200);
camera.rotation.order = 'YXZ';
scene.add(camera);
let renderer = null;
// surfaces = zonas donde se puede pararse (altura del suelo/bloques/rampas). solids = objetos que frenan las balas.
const surfaces = [];
const solids = [];
// pos = TU posición (en los pies). yaw = hacia dónde miras a los lados. pitch = arriba/abajo. vy = velocidad vertical.
const pos = new THREE.Vector3(0, 0, 0);
let yaw = 0, pitch = 0, vy = 0, grounded = true;
// Estado del arma: balas en cargador, reserva, recarga en curso, dispersión (spread) y retroceso visual (kick).
let ammo = 30, reserve = 120, reloading = false, spread = 0, kick = 0, lastShot = 0, lastSend = 0;
// El arma que ves en tu pantalla (hija de la cámara). Se puede reemplazar con un .glb con loadExternalWeapon().
const weaponContainer = new THREE.Group();
weaponContainer.name = 'weaponContainer';
let weaponMixer = null;
let weaponActions = {};
// calib = posición/rotación/escala del arma en pantalla. Se ajusta en vivo con el menú 'Calibrar Arma'.
const calib = { px: 0.28, py: -0.26, pz: -0.55, rx: 0, ry: 0, rz: 0, s: 1 };
const tracers = [];
const ray = new THREE.Raycaster();

// Dibuja la textura del piso con ruido (no usa imágenes).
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

// Devuelve la altura del suelo en (x,z): 0 en piso, o la altura de un bloque/rampa.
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

// Crea un bloque sólido (pared/caja) que se puede pisar y que tapa las balas.
function addBlock(x, z, w, d, h, color, metal = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.65, metalness: metal }));
  m.position.set(x, h / 2, z);
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  solids.push(m);
  surfaces.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, height: () => h });
}

// Crea una rampa caminable. dir indica hacia qué lado sube.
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

// Construye el mapa: luces, piso, paredes del borde, plataformas con rampas, muros y cajas.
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

// Arma por defecto hecha de cajas (se muestra si no cargas un .glb).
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

// Cambia el arma por un modelo .glb (ej. de Sketchfab). Si trae animaciones, reproduce la primera.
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

// Panel de calibración: cada fila es un slider que mueve/gira/escala el arma.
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

// ---------- HUD personalizable (botones táctiles) ----------
// Posiciones en % de pantalla y tamaño en px. Se guardan en localStorage.
const hudDefaults = {
  stick: { x: 14, y: 74, s: 130, o: 100 },
  fire: { x: 88, y: 70, s: 84, o: 90 },
  jump: { x: 77, y: 86, s: 60, o: 90 },
  reload: { x: 94, y: 50, s: 56, o: 90 },
  crouch: { x: 66, y: 86, s: 56, o: 90 },
  sprint: { x: 84, y: 48, s: 56, o: 90 }
};
const hudLabels = { stick: 'Joystick', fire: 'Disparo', jump: 'Salto', reload: 'Recarga', crouch: 'Agacharse', sprint: 'Correr' };
// Si el index.html que subiste es una versión vieja y no trae el botón de agacharse, se crea aquí.
function touchBtn(act, icon) {
  let b = document.querySelector('[data-act=' + act + ']');
  if (!b) {
    b = document.createElement('button');
    b.className = 'tbtn';
    b.dataset.act = act;
    b.textContent = icon;
    $('touchLayer').appendChild(b);
  }
  return b;
}
const crouchBtn = touchBtn('crouch', '🧎');
const sprintBtn = touchBtn('sprint', '🏃');
const hudEls = { stick: $('stickBase'), fire: document.querySelector('[data-act=fire]'), jump: document.querySelector('[data-act=jump]'), reload: document.querySelector('[data-act=reload]'), crouch: crouchBtn, sprint: sprintBtn };
// Mezcla lo guardado con los valores por defecto (así los botones nuevos, como Agacharse, aparecen aunque ya tengas un HUD guardado)
let hudLayout = Object.assign(JSON.parse(JSON.stringify(hudDefaults)), JSON.parse(localStorage.getItem('hudLayout') || 'null') || {});

function placeEl(el, c) {
  el.style.left = c.x + '%';
  el.style.top = c.y + '%';
  el.style.width = el.style.height = c.s + 'px';
  el.style.opacity = c.o / 100;
  el.style.transform = 'translate(-50%, -50%)';
}

function applyHud() {
  Object.keys(hudEls).forEach(k => { if (hudEls[k] && hudLayout[k]) placeEl(hudEls[k], hudLayout[k]); });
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

// Joystick izquierdo: mueve al personaje.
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
    if (b.dataset.act === 'crouch') toggleCrouch();
    if (b.dataset.act === 'sprint') toggleSprint();
  });
  const up = () => { if (b.dataset.act === 'fire') fireHeld = false; };
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
});

// Mirar: arrastrar el dedo (en la parte libre de la pantalla) o mover el mouse gira la cámara.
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

// Teclado: Espacio = saltar, R = recargar, C = agacharse, WASD = mover, Shift = correr rápido.
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (mode !== 'game' || paused) return;
  if (e.code === 'Space') jumpQueued = true;
  if (e.code === 'KeyR') reload();
  if (e.code === 'KeyC') toggleCrouch();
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

// Pausa: libera el mouse y muestra el menú.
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
// Vuelve al menú principal y limpia a los jugadores remotos.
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
  clearCorpses();
}
$('lobbyBtn').onclick = () => { socket.emit('leave'); showLobby(); };

// Actualiza barras de vida/armadura, munición y bajas en pantalla.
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

// Crea el modelo de otro jugador. Su hitbox va dentro del modelo (userData.hitboxes).
function makeRemoteGroup(p) {
  const group = buildCharacter(p.char, p.color);
  const label = nameSprite(p.name, p.team === myTeam ? '#4ade80' : '#f87171');
  group.add(label);
  group.userData.label = label;
  group.userData.pid = p.id; // id de socket: es lo que se manda al servidor cuando le disparas
  return group;
}

function addRemote(p) {
  if (remotes.has(p.id)) return;
  const group = makeRemoteGroup(p);
  group.position.set(p.x, p.y, p.z);
  scene.add(group);
  // ry = hacia dónde mira (yaw), pitch = arriba/abajo, air = está en el aire.
  // bodyYaw = hacia dónde está girado el CUERPO; lookYaw/lookPitch = mirada suavizada. La cabeza gira la diferencia.
  remotes.set(p.id, { info: p, group, team: p.team, tx: p.x, ty: p.y, tz: p.z, ry: p.ry || 0, pitch: 0, air: false, crouch: false, mx: 0, mz: -1, bodyYaw: p.ry || 0, lookYaw: p.ry || 0, lookPitch: 0, moving: false, dead: false });
}

// Crea el renderer de la partida una sola vez, la primera vez que buscas partida.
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

// Selector de modo (1v1, 2v2, ..., clasificatoria).
let selectedMode = '5v5';
document.querySelectorAll('.mode').forEach(b => {
  b.onclick = () => {
    selectedMode = b.dataset.mode;
    document.querySelectorAll('.mode').forEach(m => m.classList.toggle('on', m === b));
  };
});

// JUGAR: pide al servidor entrar a la cola. Manda modo, color y personaje.
$('playBtn').onclick = () => {
  setupGame();
  $('queueText').textContent = 'Buscando partida...';
  $('queueBox').classList.remove('hidden');
  socket.emit('queue', { mode: selectedMode, color: me.color, char: me.char });
};
$('queueCancel').onclick = () => { socket.emit('cancel'); $('queueBox').classList.add('hidden'); };
socket.on('queue', q => { $('queueText').textContent = `Buscando partida ${q.count}/${q.needed}`; });
socket.on('denied', msg => { $('queueText').textContent = msg; });

// El servidor encontró partida: llegan los jugadores, tu equipo y la meta. Coloca a todos y empieza.
socket.on('start', data => {
  crouching = false;
  sprintOn = false; stamina = 100; exhausted = false;
  myId = data.id;
  myTeam = data.team;
  teamScore = data.score;
  teamTarget = data.target;
  remotes.forEach(r => scene.remove(r.group));
  remotes.clear();
  clearCorpses();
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
// Posición de otro jugador (llega ~20 veces por segundo). Se guarda como objetivo y el modelo se desliza hacia ahí.
socket.on('state', s => {
  const r = remotes.get(s.id);
  if (!r) return;
  r.tx = s.x; r.ty = s.y; r.tz = s.z; r.ry = s.ry; r.pitch = s.pitch || 0; r.air = !!s.air; r.crouch = !!s.crouch; r.mx = s.mx || 0; r.mz = s.mz === undefined ? -1 : s.mz; r.moving = s.moving; r.sprint = !!s.sprint;
});
// Alguien disparó: dibuja su trazador y reproduce el sonido según la distancia.
socket.on('shot', s => {
  shotSound(Math.hypot(s.o[0] - pos.x, s.o[1] - pos.y, s.o[2] - pos.z));
  addTracer(new THREE.Vector3(s.o[0], s.o[1] - 0.3, s.o[2]), new THREE.Vector3(s.o[0] + s.d[0] * 70, s.o[1] + s.d[1] * 70, s.o[2] + s.d[2] * 70));
});
// Te hirieron: el servidor manda tu vida y armadura nuevas.
socket.on('hurt', s => {
  me.hp = s.hp; me.armor = s.armor;
  if (me.hp <= 0 && !me.dead) { me.dead = true; $('deadScreen').classList.remove('hidden'); spawnOwnCorpse(); }
  updateBars();
});
// Alguien murió: aviso en pantalla, se oculta al muerto y se actualiza el marcador.
socket.on('kill', k => {
  const entry = document.createElement('div');
  entry.textContent = `${k.killerName} ▸ ${k.victimName}`;
  $('killFeed').appendChild(entry);
  setTimeout(() => entry.remove(), 4000);
  const kr = k.killer === myId ? null : remotes.get(k.killer);
  const kpos = k.killer === myId ? pos : kr && kr.group.position;
  if (k.victim === myId && ownCorpse) ownCorpse.userData.deathKind = deathKindFor(pos, yaw, crouching, k.head, kpos);
  const r = remotes.get(k.victim);
  if (r) {
    r.group.userData.deathKind = deathKindFor(r.group.position, r.group.rotation.y, r.crouch, k.head, kpos);
    r.dead = true;
    if (!r.group.userData.actions.death) r.group.visible = false;   // con animación de muerte el cuerpo se queda y cae al piso
    if (r.group.userData.label) r.group.userData.label.visible = false;
  }
  if (k.killer === myId) { me.kills++; updateBars(); }
  teamScore = k.score;
  renderBoard();
});
// Reaparición (3 s después de morir) en la base de su equipo.
socket.on('respawn', s => {
  if (s.id === myId) {
    pos.set(s.x, groundAt(s.x, s.z), s.z);
    Object.assign(me, { hp: s.hp, armor: s.armor, dead: false });
    stamina = 100; exhausted = false; sprintOn = false;
    if (ownCorpse) { dropCorpse(ownCorpse); ownCorpse = null; }   // tu cuerpo viejo se desvanece
    ammo = 30; reserve = 120; reloading = false;
    $('deadScreen').classList.add('hidden');
    updateBars();
    return;
  }
  const r = remotes.get(s.id);
  if (r) {
    if (r.dead) {
      dropCorpse(r.group);                  // el cuerpo viejo se queda donde cayó y se desvanece
      r.group = makeRemoteGroup(r.info);    // y aparece un personaje nuevo en su base
      scene.add(r.group);
    }
    r.dead = false; r.crouch = false; r.air = false; r.moving = false;
    r.group.visible = true;
    r.group.position.set(s.x, 0, s.z); r.tx = s.x; r.ty = 0; r.tz = s.z;
  }
});
// Fin de partida: muestra victoria/derrota y los puntos si fue clasificatoria.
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

// ---------- SONIDO ----------
// Problemas que había: (1) Safari/Chrome crean el audio "dormido" y solo lo despiertan con un toque del usuario;
// (2) crear un oscilador nuevo en cada disparo es más lento y en Chrome/Android sonaba con retraso;
// (3) en Android el altavoz "se duerme" si no suena nada y el primer sonido tarda en salir.
// Ahora: el audio se despierta con cualquier toque/tecla, el sonido del disparo se genera UNA vez y se reproduce
// desde memoria (rápido), el contexto pide la latencia más baja, y un tono inaudible lo mantiene despierto.
let audioCtx = null;
let shotBuf = null;
let keepAlive = null;

// Genera el sonido del disparo (onda cuadrada que baja de 190 a 40 Hz + un poco de ruido) y lo guarda en memoria.
function makeShotBuffer(ctx) {
  const sr = ctx.sampleRate, len = Math.floor(sr * 0.12);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    phase += Math.max(40, 190 * Math.exp(-19.5 * t)) / sr;
    const sq = (phase % 1) < 0.5 ? 1 : -1;
    d[i] = (sq * 0.8 + (Math.random() * 2 - 1) * 0.3 * Math.exp(-t * 90)) * Math.exp(-t * 76);
  }
  return buf;
}

function getAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!audioCtx && AC) {
    try { audioCtx = new AC({ latencyHint: 'interactive' }); } catch (e) { audioCtx = new AC(); }
    audioCtx.onstatechange = () => {
      if (audioCtx.state !== 'running') return;
      if (!shotBuf) shotBuf = makeShotBuffer(audioCtx);
      if (!keepAlive) {   // tono inaudible (-80 dB) que mantiene el altavoz despierto
        const o = audioCtx.createOscillator(), gn = audioCtx.createGain();
        gn.gain.value = 0.0001;
        o.connect(gn).connect(audioCtx.destination);
        o.start();
        keepAlive = o;
      }
    };
  }
  if (audioCtx && audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
  return audioCtx;
}
['pointerdown', 'pointerup', 'touchend', 'mousedown', 'click', 'keydown'].forEach(ev => addEventListener(ev, getAudio, { passive: true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden) getAudio(); });

// dist = distancia en metros a la que se disparó (0 = disparo propio). Más lejos = más bajito, a los 70 m ya no se oye.
function shotSound(dist = 0) {
  const ctx = getAudio();
  if (!ctx || ctx.state !== 'running') return;
  const vol = 0.1 * Math.max(0, 1 - dist / 70);
  if (vol < 0.004) return;
  if (!shotBuf || shotBuf.sampleRate !== ctx.sampleRate) shotBuf = makeShotBuffer(ctx);
  const src = ctx.createBufferSource();
  const gn = ctx.createGain();
  src.buffer = shotBuf;
  gn.gain.value = vol;
  src.connect(gn).connect(ctx.destination);
  src.start();
}

// Línea amarilla corta que muestra la trayectoria de la bala.
function addTracer(a, b) {
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: 0xfde68a, transparent: true }));
  scene.add(line);
  tracers.push({ line, life: 0.07 });
}

// Recarga: tarda 1.6 s y rellena el cargador desde la reserva.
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

// DISPARO. Lanza un rayo desde la cámara hacia donde apuntas; si choca con la hitbox de un enemigo
// se manda su id al servidor, que es quien calcula el daño (20 cuerpo, 45 cabeza).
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
  ray.camera = camera;
  // Objetivos del rayo: paredes/suelo (para que las paredes tapen) + SOLO las hitboxes de los enemigos vivos.
  // Antes se le disparaba al modelo completo, que incluye el cartel del nombre (Sprite); en three.js un Sprite
  // necesita ray.camera y sin eso lanzaba un error que cortaba la función antes de enviar el disparo al servidor.
  const enemyBoxes = [...remotes.values()].filter(r => !r.dead && r.team !== myTeam).flatMap(r => r.group.userData.hitboxes);
  const hit = ray.intersectObjects(solids.concat(enemyBoxes), true)[0];
  let hitId = null, head = false;
  let end = origin.clone().addScaledVector(dir, 80);
  if (hit) {
    end = hit.point;
    if (hit.object.userData.owner) {
      hitId = hit.object.userData.owner.userData.pid;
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

// Radar circular: puntos azules = aliados, rojos = enemigos, rotado según hacia dónde miras.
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

// Colisión: no deja avanzar si el siguiente punto es un bloque más alto de 0.55 m (se puede subir escalones pequeños).
function tryMove(nx, nz) {
  const r = 0.3;
  const pts = [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]];
  let top = 0;
  for (const [ox, oz] of pts) top = Math.max(top, groundAt(nx + ox, nz + oz));
  return top <= pos.y + 0.55;
}

// Actualiza a UN jugador remoto (o a ti mismo en modo ?3p): desliza su posición, suaviza su mirada,
// gira cuerpo y cabeza y elige su animación.
function stepRemote(r, dt, t) {
    const p = r.group.position;
    const f = Math.min(1, dt * 12);
    p.x += (r.tx - p.x) * f;
    p.y += (r.ty - p.y) * f;
    p.z += (r.tz - p.z) * f;
    // Mirada suavizada
    const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    r.lookYaw += wrap(r.ry - r.lookYaw) * f;
    r.lookPitch += (r.pitch - r.lookPitch) * f;
    // Si se mueve o salta, el cuerpo gira con la mirada. Parado, el CUERPO se queda quieto y solo gira la CABEZA
    // hacia donde mira; el cuerpo la sigue únicamente cuando la cabeza ya giró más de ~50°.
    const off = wrap(r.lookYaw - r.bodyYaw);
    const LIMIT = 0.9;
    if (r.moving || r.air) r.bodyYaw += off * Math.min(1, dt * 10);
    else if (Math.abs(off) > LIMIT) r.bodyYaw += (off - Math.sign(off) * LIMIT) * Math.min(1, dt * 10);
    r.group.rotation.y = r.bodyYaw;
    const headYaw = Math.max(-1.2, Math.min(1.2, wrap(r.lookYaw - r.bodyYaw)));
    setCrouchHitbox(r.group, r.crouch);
    animateAvatar(r.group, t, dt, { moving: r.moving, air: r.air, dead: r.dead, crouch: r.crouch, sprint: r.sprint, mx: r.mx, mz: r.mz, headYaw, headPitch: Math.max(-1.2, Math.min(1.2, r.lookPitch)) });
}

// Se ejecuta cada frame durante la partida: movimiento, salto/gravedad, disparo, cámara, arma,
// suavizado de jugadores remotos, envío de tu posición al servidor y dibujo de la escena.
function updateGame(dt, now, t) {
  const active = !paused && !me.dead;
  let mx = active ? (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + stick.x : 0;
  let mz = active ? (keys.KeyS ? 1 : 0) - (keys.KeyW ? 1 : 0) + stick.y : 0;
  const len = Math.hypot(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }
  if (me.dead) crouching = false;
  stillT = len > 0.1 ? 0 : stillT + dt;
  if (stillT > 0.5 || crouching || me.dead) sprintOn = false;
  const forwardMove = len > 0.1 && locoKey(mx, mz).startsWith('forward');
  if (exhausted && stamina >= 25) exhausted = false;
  const sprinting = active && !crouching && !exhausted && forwardMove && (keys.ShiftLeft || sprintOn);   // correr rápido solo hacia adelante
  if (sprinting) {
    stamina = Math.max(0, stamina - 20 * dt);
    stillT = 0;
    if (stamina === 0) { exhausted = true; sprintOn = false; }
  } else stamina = Math.min(100, stamina + (sprintOn ? 0 : 14) * dt);
  crouchBtn.style.background = crouching ? '#22c55ecc' : '';   // verde = agachado
  sprintBtn.style.background = `conic-gradient(${exhausted ? '#ef4444cc' : sprinting ? '#22c55ecc' : '#f97316cc'} ${stamina}%, #00000099 0)`;
  const sf = $('staminaFill');
  if (sf) { sf.style.width = stamina + '%'; sf.style.background = exhausted ? '#ef4444' : ''; }
  const speed = crouching ? 2.5 : sprinting ? 7.5 : 5;   // agachado va más lento
  // Convierte W/A/S/D o el joystick (relativos a donde miras) en movimiento en X/Z del mundo usando yaw
  const dx = (Math.cos(yaw) * mx + Math.sin(yaw) * mz) * speed * dt;
  const dz = (-Math.sin(yaw) * mx + Math.cos(yaw) * mz) * speed * dt;
  const nx = Math.max(-48.5, Math.min(48.5, pos.x + dx));
  const nz = Math.max(-48.5, Math.min(48.5, pos.z + dz));
  if (tryMove(nx, pos.z)) pos.x = nx;
  if (tryMove(pos.x, nz)) pos.z = nz;
  if (jumpQueued && grounded && active) { vy = 7.8; grounded = false; crouching = false; }   // saltar te levanta
  jumpQueued = false;
  vy -= 22 * dt;
  pos.y += vy * dt;
  const g = groundAt(pos.x, pos.z);
  if (pos.y <= g) { pos.y = g; vy = 0; grounded = true; } else if (pos.y > g + 0.05) grounded = false;
  if (active && fireHeld) fire(now);
  spread = Math.max(0, spread - dt * 8);
  kick = Math.max(0, kick - dt * 0.5);
  $('crosshair').style.setProperty('--gap', 8 + spread * 3 + (len > 0 ? 4 : 0) + 'px');

  // La cámara está a la altura de los ojos de tu personaje (eyeHeight), o sea donde está su cabeza
  const eyeTarget = eyeHeight() * (crouching ? 0.62 : 1);
  eyeCur = eyeCur ? eyeCur + (eyeTarget - eyeCur) * Math.min(1, dt * 12) : eyeTarget;
  if (THIRD) {
    // Modo prueba: cámara detrás de tu personaje para verlo
    _deathCam.set(pos.x + Math.sin(yaw) * 3.2, pos.y + 2.0, pos.z + Math.cos(yaw) * 3.2);
    camera.position.lerp(_deathCam, Math.min(1, dt * 8));
    camera.lookAt(pos.x, pos.y + 1.2, pos.z);
    weaponContainer.visible = false;
  } else if (me.dead && ownCorpse && ownCorpse.userData.actions.death) {
    // Cámara de muerte: se aleja y mira tu cuerpo tirado desde enfrente (el cuerpo cae hacia atrás)
    _deathCam.set(pos.x - Math.sin(yaw) * 2.8, pos.y + 1.7, pos.z - Math.cos(yaw) * 2.8);
    camera.position.lerp(_deathCam, Math.min(1, dt * 4));
    camera.lookAt(pos.x, pos.y + 0.5, pos.z);
    weaponContainer.visible = false;
  } else {
    camera.position.set(pos.x, pos.y + eyeCur, pos.z);
    camera.rotation.set(pitch, yaw, 0);
    weaponContainer.visible = true;
  }
  weaponContainer.position.set(calib.px, calib.py, calib.pz + kick);
  weaponContainer.rotation.set(calib.rx, calib.ry, calib.rz);
  weaponContainer.scale.setScalar(calib.s);
  if (weaponMixer) weaponMixer.update(dt);

  // Jugadores remotos: se deslizan hacia la última posición recibida y giran con rotation.y = su yaw
  // (como su frente es -Z, el modelo queda mirando hacia donde apunta ese jugador)
  remotes.forEach(r => stepRemote(r, dt, t));
  if (THIRD) {
    if (!selfView) {
      selfView = { group: buildCharacter(me.char, me.color), tx: pos.x, ty: pos.y, tz: pos.z, ry: yaw, pitch, air: false, crouch: false, mx: 0, mz: -1, bodyYaw: yaw, lookYaw: yaw, lookPitch: 0, moving: false, dead: false };
      selfView.group.position.copy(pos);
      scene.add(selfView.group);
    }
    Object.assign(selfView, { tx: pos.x, ty: pos.y, tz: pos.z, ry: yaw, pitch, air: !grounded, crouch: crouching, sprint: sprinting, mx, mz, moving: len > 0.1, dead: me.dead });
    stepRemote(selfView, dt, t);
  }

  // Tu cuerpo muerto y los cuerpos que se desvanecen: siguen con la animación de muerte (clavada en el piso)
  if (ownCorpse) animateAvatar(ownCorpse, t, dt, { dead: true });
  for (let i = corpses.length - 1; i >= 0; i--) {
    const c = corpses[i];
    c.age += dt;
    animateAvatar(c.group, t, dt, { dead: true });
    const k = 1 - Math.max(0, c.age - 0.3) / 1.2;   // espera 0.3 s y se desvanece en 1.2 s
    c.mats.forEach(m => { m.opacity = Math.max(0, k); });
    if (k <= 0) { scene.remove(c.group); c.mats.forEach(m => m.dispose()); corpses.splice(i, 1); }
  }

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
    socket.emit('state', { x: pos.x, y: pos.y, z: pos.z, ry: yaw, pitch, air: !grounded, mx: Math.round(mx * 100) / 100, mz: Math.round(mz * 100) / 100, crouch: crouching, sprint: sprinting, moving: len > 0.1 });
  }
  let alive = me.dead ? 0 : 1;
  remotes.forEach(r => { if (!r.dead) alive++; });
  $('aliveCount').textContent = alive;
  drawRadar();
  renderer.render(scene, camera);
}

// ---------- CUENTAS Y PERFIL (Supabase) ----------
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
let session = null;
let profile = null;
// Rangos por puntos de clasificatoria: [nombre, puntos mínimos, color].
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

// Entra al lobby con la sesión iniciada y avisa al servidor quién eres (token).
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

// Login o registro con correo y contraseña.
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

// Editar perfil: nombre, descripción y foto (se sube al bucket 'avatars' de Supabase).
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

// Cada vez que el socket se (re)conecta se vuelve a identificar con el token de Supabase.
socket.on('connect', async () => {
  const { data } = await sb.auth.getSession();
  if (data.session) socket.emit('auth', { token: data.session.access_token });
});
sb.auth.getSession().then(({ data }) => { if (data.session) enter(data.session); });

['gesturestart', 'gesturechange'].forEach(t => document.addEventListener(t, e => e.preventDefault()));
document.addEventListener('touchmove', e => {
  if (mode === 'game' && !e.target.closest('#calibPanel')) e.preventDefault();
}, { passive: false });

// Bucle principal: en el lobby gira el muñeco; en partida llama a updateGame().
let lastFrame = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  const t = now / 1000;
  if (mode === 'lobby') {
    if (!draggingLobby) lobbySpin += dt * 0.4;
    lobbyAvatar.rotation.y = lobbySpin;
    animateAvatar(lobbyAvatar, t, dt, { lobby: true });
    ring.rotation.z += dt;
    lobbyRenderer.render(lobbyScene, lobbyCam);
  } else if (renderer) updateGame(dt, now, t);
}
requestAnimationFrame(loop);
