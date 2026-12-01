const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
app.use(express.static(__dirname));

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

// Modos de juego: sizes = [jugadores equipo 0, jugadores equipo 1], target = bajas para ganar.
const modes = {
  '1v1': { sizes: [1, 1], target: 10 },
  '2v2': { sizes: [2, 2], target: 15 },
  '3v3': { sizes: [3, 3], target: 20 },
  '5v5': { sizes: [5, 5], target: 30 },
  pvp: { sizes: [5, 3], target: 25 },
  ranked: { sizes: [3, 3], target: 20, ranked: true }
};
// queues = jugadores esperando por modo. matches = partidas en curso.
const queues = Object.fromEntries(Object.keys(modes).map(k => [k, []]));
const matches = new Map();
let matchCounter = 0;

// Punto de aparición aleatorio: equipo 0 en z = +40, equipo 1 en z = -40.
const spawn = team => [(Math.random() - 0.5) * 60, team === 0 ? 40 : -40];

function leaveQueues(socket) {
  for (const q of Object.values(queues)) {
    const i = q.findIndex(e => e.socket === socket);
    if (i >= 0) q.splice(i, 1);
  }
}

function announceQueue(mode) {
  const needed = modes[mode].sizes[0] + modes[mode].sizes[1];
  queues[mode].forEach(e => e.socket.emit('queue', { count: queues[mode].length, needed }));
}

// Guarda en Supabase victorias/derrotas/bajas (y puntos si es clasificatoria) con la clave service_role.
async function settle(p, won, ranked) {
  const { data } = await db.from('profiles').select('rank_points,wins,losses,kills').eq('id', p.uid).single();
  if (!data) return { delta: 0, points: 0 };
  const delta = ranked ? (won ? 25 : -15) : 0;
  const points = Math.max(0, data.rank_points + delta);
  await db.from('profiles').update({
    rank_points: points,
    wins: data.wins + (won ? 1 : 0),
    losses: data.losses + (won ? 0 : 1),
    kills: data.kills + p.kills
  }).eq('id', p.uid);
  return { delta, points };
}

// Termina la partida, avisa a todos y libera la sala.
async function finish(match, winner) {
  if (match.over) return;
  match.over = true;
  for (const p of [...match.players.values()]) {
    const won = p.team === winner;
    const result = await settle(p, won, match.ranked);
    io.to(p.id).emit('end', { won, ranked: match.ranked, delta: result.delta, points: result.points });
    const sock = io.sockets.sockets.get(p.id);
    if (sock) {
      sock.leave(match.id);
      sock.data.match = null;
    }
  }
  matches.delete(match.id);
}

// Arma los equipos al azar, los coloca en su base y avisa 'start' a cada jugador.
function startMatch(mode, entries) {
  const cfg = modes[mode];
  const total = cfg.sizes[0] + cfg.sizes[1];
  const n = entries.length;
  let a = Math.max(1, Math.min(cfg.sizes[0], Math.round(n * cfg.sizes[0] / total)));
  if (n - a > cfg.sizes[1]) a = n - cfg.sizes[1];
  entries.sort(() => Math.random() - 0.5);
  const match = { id: 'm' + (++matchCounter), mode, ranked: !!cfg.ranked, target: cfg.target, score: [0, 0], players: new Map(), over: false };
  entries.forEach((e, i) => {
    const team = i < a ? 0 : 1;
    const [x, z] = spawn(team);
    match.players.set(e.socket.id, {
      id: e.socket.id, uid: e.socket.data.uid, name: e.socket.data.name, color: e.color, char: e.char,
      team, x, y: 0, z, ry: 0, hp: 100, armor: 50, kills: 0
    });
    e.socket.data.match = match;
    e.socket.join(match.id);
  });
  matches.set(match.id, match);
  const list = [...match.players.values()];
  entries.forEach(e => e.socket.emit('start', {
    id: e.socket.id, mode, team: match.players.get(e.socket.id).team,
    players: list, target: match.target, score: match.score
  }));
}

// Un jugador se va: si su equipo se queda sin gente, gana el otro.
function leaveMatch(socket) {
  const match = socket.data.match;
  if (!match) return;
  socket.data.match = null;
  socket.leave(match.id);
  const p = match.players.get(socket.id);
  match.players.delete(socket.id);
  io.to(match.id).emit('left', socket.id);
  if (match.over || !p) return;
  if (match.ranked) settle(p, false, true);
  const alive = [0, 1].map(t => [...match.players.values()].filter(x => x.team === t).length);
  if (alive[0] === 0) finish(match, 1);
  else if (alive[1] === 0) finish(match, 0);
}

// Cada segundo revisa las colas: arranca si hay jugadores suficientes, o con 2+ tras esperar 20 s.
setInterval(() => {
  const now = Date.now();
  for (const mode of Object.keys(queues)) {
    const q = queues[mode];
    const total = modes[mode].sizes[0] + modes[mode].sizes[1];
    if (q.length >= total) startMatch(mode, q.splice(0, total));
    else if (q.length >= 2 && now - q[0].since > 20000) startMatch(mode, q.splice(0, q.length));
  }
}, 1000);

io.on('connection', socket => {
  io.emit('online', io.engine.clientsCount);

// Verifica el token de Supabase y guarda quién es este socket (uid y nombre).
  socket.on('auth', async ({ token }) => {
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user) return socket.emit('denied', 'Sesión inválida');
    const { data: prof } = await db.from('profiles').select('username').eq('id', data.user.id).single();
    if (!prof) return socket.emit('denied', 'Perfil no encontrado');
    socket.data.uid = data.user.id;
    socket.data.name = prof.username;
  });

  socket.on('queue', ({ mode, color, char }) => {
    if (!socket.data.uid) return socket.emit('denied', 'Inicia sesión para jugar');
    if (!queues[mode] || socket.data.match) return;
    leaveQueues(socket);
    queues[mode].push({ socket, color: Number(color) || 0x3b82f6, char: String(char || 'soldado').slice(0, 24), since: Date.now() });
    announceQueue(mode);
  });

  socket.on('cancel', () => leaveQueues(socket));

  socket.on('state', s => {
    const match = socket.data.match;
    const p = match && match.players.get(socket.id);
    if (!p || p.hp <= 0) return;
    Object.assign(p, { x: s.x, y: s.y, z: s.z, ry: s.ry });
    // pitch = hacia dónde mira arriba/abajo (limitado), air = está en el aire. Los demás los usan para girar tu cabeza y animar tu salto.
    const pitch = Math.max(-1.5, Math.min(1.5, Number(s.pitch) || 0));
    // mx/mz = hacia dónde presiona (derecha/atrás), para que los demás vean la animación correcta (correr de lado, de espaldas...)
    const clamp1 = v => Math.max(-1, Math.min(1, Number(v) || 0));
    socket.to(match.id).emit('state', { id: p.id, x: s.x, y: s.y, z: s.z, ry: s.ry, pitch, air: !!s.air, crouch: !!s.crouch, mx: clamp1(s.mx), mz: clamp1(s.mz), moving: s.moving, sprint: !!s.sprint, walk: !!s.walk });
  });

// DISPARO: el cliente dice a quién le dio (s.hit) y si fue a la cabeza. Aquí se calcula el daño real:
// 20 al cuerpo, 45 a la cabeza; la armadura absorbe la mitad. Al llegar a 0 de vida muere y reaparece a los 3 s.
  socket.on('shoot', s => {
    const match = socket.data.match;
    const shooter = match && match.players.get(socket.id);
    if (!shooter || shooter.hp <= 0 || match.over) return;
    socket.to(match.id).emit('shot', { id: socket.id, o: s.o, d: s.d });
    const target = s.hit && match.players.get(s.hit);
    if (!target || target.hp <= 0 || target.team === shooter.team) return;
    const dmg = s.head ? 45 : 20;
    const absorbed = Math.min(target.armor, Math.floor(dmg / 2));
    target.armor -= absorbed;
    target.hp -= dmg - absorbed;
    io.to(target.id).emit('hurt', { hp: target.hp, armor: target.armor });
    if (target.hp > 0) return;
    target.hp = 0;
    shooter.kills++;
    match.score[shooter.team]++;
    io.to(match.id).emit('kill', { killer: shooter.id, victim: target.id, killerName: shooter.name, victimName: target.name, head: !!s.head, score: match.score });
    if (match.score[shooter.team] >= match.target) return finish(match, shooter.team);
    setTimeout(() => {
      if (match.over || !match.players.has(target.id)) return;
      const [x, z] = spawn(target.team);
      Object.assign(target, { hp: 100, armor: 50, x, z, y: 0 });
      io.to(match.id).emit('respawn', { id: target.id, x, z, hp: 100, armor: 50 });
    }, 3000);
  });

  socket.on('leave', () => { leaveQueues(socket); leaveMatch(socket); });

  socket.on('disconnect', () => {
    leaveQueues(socket);
    leaveMatch(socket);
    io.emit('online', io.engine.clientsCount);
  });
});

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`http://localhost:${port}`));
