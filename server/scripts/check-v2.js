import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const here = dirname(fileURLToPath(import.meta.url));
const candidates = [
  join(here, '..', 'node_modules', 'socket.io-client', 'build', 'esm', 'index.js'),
  join(here, '..', '..', 'client', 'node_modules', 'socket.io-client', 'build', 'esm', 'index.js'),
  join(here, '..', '..', 'node_modules', 'socket.io-client', 'build', 'esm', 'index.js'),
];
const clientIoPath = candidates.find((p) => existsSync(p));
if (!clientIoPath) throw new Error('socket.io-client introuvable. Installez les dÃ©pendances (client/server).');
const { io: ioClient } = await import(pathToFileURL(clientIoPath).href);

const serverDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const STAGE = Number(process.env.STAGE ?? '3');

async function freePort() {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

async function waitForPort(port, timeoutMs = 4000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      await new Promise((resolve, reject) => {
        const socket = createServer();
        socket.once('error', reject);
        socket.listen(port, '127.0.0.1', () => {
          socket.close(() => reject(new Error('port libre')));
        });
        // If listen succeeds, port is free; we want used. So invert.
      });
    } catch {
      // port may be used
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      if (res.status) return;
    } catch {
      // retry
    }
    await delay(50);
  }
  throw new Error(`Serveur non prÃªt sur ${port}`);
}

function connectClient(url, author) {
  const socket = ioClient(url, {
    auth: { author },
    reconnection: false,
    timeout: 2000,
    transports: ['websocket'],
  });
  return socket;
}

function waitConnect(socket) {
  return new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
}

function emitAck(socket, event, payload, timeout = 2000) {
  return new Promise((resolve, reject) => {
    socket.timeout(timeout).emit(event, payload, (err, ack) => {
      if (err) return reject(err);
      resolve(ack);
    });
  });
}

function waitEvent(socket, event, predicate = () => true, timeout = 2000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timeout waiting for ${event}`));
    }, timeout);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

const port = await freePort();
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['src/index.js'], {
  cwd: serverDir,
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.setEncoding('utf8');
server.stderr.setEncoding('utf8');
server.stdout.on('data', (c) => process.stdout.write(c));
server.stderr.on('data', (c) => process.stderr.write(c));

const sockets = [];
try {
  await waitForPort(port);

  // Stage 1: auth + rooms + acks
  {
    const bad = connectClient(url, '   ');
    sockets.push(bad);
    const err = await new Promise((resolve) => bad.once('connect_error', resolve));
    assert.match(err.message + JSON.stringify(err.data ?? ''), /author|obligatoire|vide|invalide/i);
    bad.close();
  }

  {
    const alice = connectClient(url, 'Alice');
    const bob = connectClient(url, 'Bob');
    sockets.push(alice, bob);
    await Promise.all([waitConnect(alice), waitConnect(bob)]);

    const joinAlice = await emitAck(alice, 'room:join', { room: 'general' });
    assert.equal(joinAlice.ok, true);
    assert.equal(joinAlice.room, 'general');
    assert.deepEqual(joinAlice.history, []);
    assert.ok(joinAlice.members.includes('Alice'));

    const joinBob = await emitAck(bob, 'room:join', { room: 'general' });
    assert.equal(joinBob.ok, true);
    assert.ok(joinBob.members.includes('Alice'));
    assert.ok(joinBob.members.includes('Bob'));

    const bobPresence = waitEvent(bob, 'presence:update', (p) => p.room === 'general' && p.members.includes('Alice'));
    // alice should already have gotten presence; ensure state is coherent via join ack

    const msgPromiseAlice = waitEvent(alice, 'message:new', (m) => m.text === 'Salut');
    const msgPromiseBob = waitEvent(bob, 'message:new', (m) => m.text === 'Salut');
    const sendAck = await emitAck(alice, 'message:send', {
      room: 'general',
      text: 'Salut',
      clientMessageId: 'c1',
    });
    assert.equal(sendAck.ok, true);
    assert.equal(sendAck.message.author, 'Alice');
    assert.equal(sendAck.message.text, 'Salut');
    assert.equal(sendAck.message.room, 'general');
    const [mA, mB] = await Promise.all([msgPromiseAlice, msgPromiseBob]);
    assert.deepEqual(mA, mB);

    // dedup
    const dupAck = await emitAck(alice, 'message:send', {
      room: 'general',
      text: 'Salut',
      clientMessageId: 'c1',
    });
    assert.equal(dupAck.ok, true);
    assert.equal(dupAck.message.id, sendAck.message.id);

    // room isolation
    const charlie = connectClient(url, 'Charlie');
    sockets.push(charlie);
    await waitConnect(charlie);
    await emitAck(charlie, 'room:join', { room: 'tech' });
    let charlieGot = false;
    charlie.on('message:new', () => { charlieGot = true; });
    await emitAck(alice, 'message:send', { room: 'general', text: 'secret', clientMessageId: 'c2' });
    await delay(200);
    assert.equal(charlieGot, false);

    // not in room
    const notInRoom = await emitAck(charlie, 'message:send', { room: 'general', text: 'x', clientMessageId: 'c3' });
    assert.equal(notInRoom.ok, false);
    assert.equal(notInRoom.error.code, 'NOT_IN_ROOM');

    // invalid text
    const badText = await emitAck(alice, 'message:send', { room: 'general', text: '', clientMessageId: 'c4' });
    assert.equal(badText.ok, false);
    assert.equal(badText.error.code, 'INVALID_TEXT');

    await bobPresence.catch(() => {});
    alice.close(); bob.close(); charlie.close();
  }

  if (STAGE >= 2) {
    {
      const a1 = connectClient(url, 'Dup');
      const a2 = connectClient(url, 'Dup');
      const obs = connectClient(url, 'Obs');
      sockets.push(a1, a2, obs);
      await Promise.all([waitConnect(a1), waitConnect(a2), waitConnect(obs)]);

      await emitAck(obs, 'room:join', { room: 'random' });
      const joined1 = await emitAck(a1, 'room:join', { room: 'random' });
      assert.equal(joined1.members.filter((m) => m === 'Dup').length, 1);
      const joined2 = await emitAck(a2, 'room:join', { room: 'random' });
      assert.equal(joined2.members.filter((m) => m === 'Dup').length, 1);

      const leftOnce = waitEvent(obs, 'presence:update', (p) => p.room === 'random' && p.members.includes('Dup'), 2000);
      a1.close();
      await leftOnce;
      await delay(150);
      // still present because a2 connected
      const stillThere = await emitAck(obs, 'room:join', { room: 'random' });
      assert.ok(stillThere.members.includes('Dup'));

      const leftAll = waitEvent(obs, 'presence:update', (p) => p.room === 'random' && !p.members.includes('Dup'), 2000);
      a2.close();
      await leftAll;

      obs.close();
    }

    {
      const alice = connectClient(url, 'Alice2');
      const bob = connectClient(url, 'Bob2');
      sockets.push(alice, bob);
      await Promise.all([waitConnect(alice), waitConnect(bob)]);
      await emitAck(alice, 'room:join', { room: 'tech' });
      await emitAck(bob, 'room:join', { room: 'tech' });

      let aliceTypingUpdates = 0;
      alice.on('typing:update', () => { aliceTypingUpdates += 1; });
      const bobSawTyping = waitEvent(bob, 'typing:update', (p) => p.room === 'tech' && p.author === 'Alice2' && p.typing === true, 2000);
      alice.emit('typing', { room: 'tech', typing: true });
      await bobSawTyping;
      await delay(150);
      assert.equal(aliceTypingUpdates, 0);

      const bobSawStop = waitEvent(bob, 'typing:update', (p) => p.room === 'tech' && p.author === 'Alice2' && p.typing === false, 2000);
      alice.emit('typing', { room: 'tech', typing: false });
      await bobSawStop;

      // expires after TTL
      const bobSawTyping2 = waitEvent(bob, 'typing:update', (p) => p.room === 'tech' && p.author === 'Alice2' && p.typing === true, 2000);
      alice.emit('typing', { room: 'tech', typing: true });
      await bobSawTyping2;
      const bobSawExpire = waitEvent(bob, 'typing:update', (p) => p.room === 'tech' && p.author === 'Alice2' && p.typing === false, 4500);
      await bobSawExpire;

      alice.close(); bob.close();
    }

}

  if (STAGE >= 3) {
    const { readFileSync } = await import('node:fs');
    const project = join(serverDir, '..');
    const chat = readFileSync(join(project, 'client', 'src', 'components', 'ChatRoom.vue'), 'utf8');
    assert.match(chat, /aria-live="polite"/);
    assert.match(chat, /class="sr-only"/);
    assert.doesNotMatch(chat, /<[^>]+\bmessages-list\b[^>]*aria-live/);
    for (const pth of [
      join(project, 'client', 'src', 'composables', 'useSocket.js'),
      join(project, 'client', 'src', 'components', 'ChatRoom.vue'),
      join(project, 'server', 'src', 'index.js'),
    ]) {
      const src = readFileSync(pth, 'utf8');
      assert.doesNotMatch(src, /\buseWebSocket\b/);
      assert.doesNotMatch(src, /\bnew WebSocket\b/);
      assert.doesNotMatch(src, /from 'ws'/);
    }
  }

  console.log(`OK: checks v2 stage ${STAGE >= 3 ? 3 : STAGE >= 2 ? 2 : 1} passes.`);
} finally {
  for (const s of sockets) try { s.close(); } catch {}
  const exit = once(server, 'exit');
  server.kill('SIGTERM');
  await Promise.race([exit, delay(3000).then(() => server.kill('SIGKILL'))]);
}


