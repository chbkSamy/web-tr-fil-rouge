import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';
import { MAX_HISTORY, PORT, ROOMS } from './config.js';
import { ackError, ackOk, validateAuthor, validateText } from './protocol.js';

let nextId = 1;
const roomState = new Map();

function getRoom(room) {
  if (!roomState.has(room)) {
    roomState.set(room, {
      messages: [],
      membersByAuthor: new Map(),
      recentIds: new Map(),
    });
  }
  return roomState.get(room);
}

function membersOf(room) {
  return [...getRoom(room).membersByAuthor.keys()].sort((a, b) => a.localeCompare(b, 'fr'));
}

function isKnownRoom(room) {
  return ROOMS.includes(room);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function rememberClientMessageId(state, author, clientMessageId, message) {
  if (!clientMessageId) return;
  const key = `${author}\u0000${clientMessageId}`;
  state.recentIds.set(key, message);
  if (state.recentIds.size > 500) {
    const oldest = state.recentIds.keys().next().value;
    state.recentIds.delete(oldest);
  }
}

function findRecentMessage(state, author, clientMessageId) {
  if (!clientMessageId) return null;
  return state.recentIds.get(`${author}\u0000${clientMessageId}`) ?? null;
}

const httpServer = createServer((req, res) => {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

const io = new Server(httpServer, {
  cors: { origin: true, methods: ['GET', 'POST'] },
});

io.use((socket, next) => {
  const result = validateAuthor(socket.handshake.auth?.author);
  if (!result.ok) {
    const err = new Error(result.error.message);
    err.data = { code: result.error.code, message: result.error.message };
    return next(err);
  }
  socket.data.author = result.value;
  socket.data.clientId = randomUUID();
  socket.data.rooms = new Set();
  next();
});

io.on('connection', (socket) => {
  console.log(`[io] connexion author=${socket.data.author} id=${socket.id}`);

  socket.on('room:join', (payload, ack) => {
    const cb = typeof ack === 'function' ? ack : () => {};
    try {
      if (!isPlainObject(payload) || typeof payload.room !== 'string') {
        return cb(ackError('UNKNOWN_ROOM', 'Salon invalide.'));
      }
      const room = payload.room;
      if (!isKnownRoom(room)) return cb(ackError('UNKNOWN_ROOM', `Le salon "${room}" est inconnu.`));

      socket.join(room);
      socket.data.rooms.add(room);
      const state = getRoom(room);
      const count = state.membersByAuthor.get(socket.data.author) ?? 0;
      state.membersByAuthor.set(socket.data.author, count + 1);

      cb(ackOk({ room, history: [...state.messages], members: membersOf(room) }));
      io.to(room).emit('presence:update', { room, members: membersOf(room) });
    } catch (error) {
      console.error('[io] room:join', error);
      cb(ackError('SERVER_ERROR', 'Erreur interne du serveur.'));
    }
  });

  socket.on('room:leave', (payload, ack) => {
    const cb = typeof ack === 'function' ? ack : () => {};
    try {
      if (!isPlainObject(payload) || typeof payload.room !== 'string') {
        return cb(ackError('UNKNOWN_ROOM', 'Salon invalide.'));
      }
      const room = payload.room;
      if (!isKnownRoom(room)) return cb(ackError('UNKNOWN_ROOM', `Le salon "${room}" est inconnu.`));
      if (!socket.data.rooms.has(room)) return cb(ackError('NOT_IN_ROOM', "Vous n'êtes pas membre de ce salon."));

      socket.leave(room);
      socket.data.rooms.delete(room);
      const state = getRoom(room);
      const count = state.membersByAuthor.get(socket.data.author) ?? 0;
      if (count <= 1) state.membersByAuthor.delete(socket.data.author);
      else state.membersByAuthor.set(socket.data.author, count - 1);

      cb(ackOk({ room }));
      io.to(room).emit('presence:update', { room, members: membersOf(room) });
    } catch (error) {
      console.error('[io] room:leave', error);
      cb(ackError('SERVER_ERROR', 'Erreur interne du serveur.'));
    }
  });

  socket.on('message:send', (payload, ack) => {
    const cb = typeof ack === 'function' ? ack : () => {};
    try {
      if (!isPlainObject(payload)) return cb(ackError('INVALID_TEXT', 'Payload invalide.'));
      const { room, text: rawText, clientMessageId } = payload;
      if (typeof room !== 'string' || !isKnownRoom(room)) {
        return cb(ackError('UNKNOWN_ROOM', 'Salon inconnu.'));
      }
      if (!socket.data.rooms.has(room)) {
        return cb(ackError('NOT_IN_ROOM', "Vous n'êtes pas membre de ce salon."));
      }
      const textResult = validateText(rawText);
      if (!textResult.ok) return cb(ackError(textResult.error.code, textResult.error.message));

      const state = getRoom(room);
      const dedupId = typeof clientMessageId === 'string' ? clientMessageId : '';
      const existing = findRecentMessage(state, socket.data.author, dedupId);
      if (existing) return cb(ackOk({ message: existing }));

      const message = {
        id: nextId++,
        room,
        author: socket.data.author,
        text: textResult.value,
        at: new Date().toISOString(),
        clientMessageId: dedupId || undefined,
      };
      state.messages.push(message);
      if (state.messages.length > MAX_HISTORY) state.messages.splice(0, state.messages.length - MAX_HISTORY);
      rememberClientMessageId(state, socket.data.author, dedupId, message);

      cb(ackOk({ message }));
      io.to(room).emit('message:new', message);
    } catch (error) {
      console.error('[io] message:send', error);
      cb(ackError('SERVER_ERROR', 'Erreur interne du serveur.'));
    }
  });

  socket.on('disconnecting', () => {
    for (const room of socket.data.rooms) {
      const state = getRoom(room);
      const count = state.membersByAuthor.get(socket.data.author) ?? 0;
      if (count <= 1) state.membersByAuthor.delete(socket.data.author);
      else state.membersByAuthor.set(socket.data.author, count - 1);
      socket.to(room).emit('presence:update', { room, members: membersOf(room) });
    }
    socket.data.rooms.clear();
  });

  socket.on('disconnect', (reason) => {
    console.log(`[io] déconnexion author=${socket.data.author} reason=${reason}`);
  });
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  io.close(() => {
    httpServer.close(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

httpServer.listen(PORT, () => {
  console.log(`Serveur Socket.IO démarré sur http://localhost:${PORT}`);
});
