import { computed, ref } from 'vue';
import { io } from 'socket.io-client';

export const ROOMS = ['general', 'tech', 'random', 'staff'];
const TYPING_THROTTLE_MS = 2000;
const TYPING_EXPIRY_MS = 3000;
const TYPING_IDLE_STOP_MS = 2500;

function emptyRoomState() {
  return Object.fromEntries(ROOMS.map((room) => [room, []]));
}

export function useSocket() {
  const status = ref('idle');
  const author = ref('');
  const errorMessage = ref('');
  const currentRoom = ref(ROOMS[0]);
  const messagesByRoom = ref(emptyRoomState());
  const membersByRoom = ref(emptyRoomState());
  const typingByRoom = ref(emptyRoomState());

  let socket = null;
  const remoteTypingTimers = new Map();
  let lastTypingEmitAt = 0;
  let localTypingActive = false;
  let localStopTimer = null;

  const messages = computed(() => messagesByRoom.value[currentRoom.value] ?? []);
  const members = computed(() => membersByRoom.value[currentRoom.value] ?? []);
  const typingAuthors = computed(() => typingByRoom.value[currentRoom.value] ?? []);

  function clearRemoteTimers() {
    for (const timer of remoteTypingTimers.values()) clearTimeout(timer);
    remoteTypingTimers.clear();
  }

  function clearLocalTyping(emitStop = false) {
    if (localStopTimer) {
      clearTimeout(localStopTimer);
      localStopTimer = null;
    }
    if (emitStop && localTypingActive && socket && status.value === 'connected') {
      socket.volatile.emit('typing', { room: currentRoom.value, typing: false });
      lastTypingEmitAt = Date.now();
    }
    localTypingActive = false;
  }

  function setRemoteTyping(room, who, isTyping) {
    if (!ROOMS.includes(room) || !who || who === author.value) return;
    const key = `${room}\u0000${who}`;
    const prevTimer = remoteTypingTimers.get(key);
    if (prevTimer) {
      clearTimeout(prevTimer);
      remoteTypingTimers.delete(key);
    }

    const list = typingByRoom.value[room] ?? [];
    if (isTyping) {
      if (!list.includes(who)) {
        typingByRoom.value = { ...typingByRoom.value, [room]: [...list, who] };
      }
      const timer = setTimeout(() => setRemoteTyping(room, who, false), TYPING_EXPIRY_MS);
      remoteTypingTimers.set(key, timer);
    } else if (list.includes(who)) {
      typingByRoom.value = { ...typingByRoom.value, [room]: list.filter((x) => x !== who) };
    }
  }

  function resetRooms() {
    clearRemoteTimers();
    clearLocalTyping(false);
    messagesByRoom.value = emptyRoomState();
    membersByRoom.value = emptyRoomState();
    typingByRoom.value = emptyRoomState();
  }

  function joinRoom(room) {
    if (!socket || status.value !== 'connected' || !ROOMS.includes(room)) return;
    if (room !== currentRoom.value) clearLocalTyping(true);
    socket.emit('room:join', { room }, (ack) => {
      if (!ack?.ok) {
        errorMessage.value = ack?.error?.message ?? 'Impossible de rejoindre le salon.';
        return;
      }
      currentRoom.value = room;
      messagesByRoom.value = { ...messagesByRoom.value, [room]: ack.history ?? [] };
      membersByRoom.value = { ...membersByRoom.value, [room]: ack.members ?? [] };
      errorMessage.value = '';
    });
  }

  function connect(name) {
    const requested = name.trim();
    if (!requested) return;
    disconnect();
    resetRooms();
    errorMessage.value = '';
    status.value = 'connecting';
    author.value = requested;

    socket = io('/', {
      auth: { author: requested },
      reconnection: true,
      timeout: 5000,
    });

    socket.on('connect', () => {
      status.value = 'connected';
      errorMessage.value = '';
      joinRoom(currentRoom.value);
    });

    socket.on('connect_error', (err) => {
      status.value = 'error';
      errorMessage.value = err?.data?.message ?? err?.message ?? 'Connexion refusée.';
    });

    socket.on('disconnect', (reason) => {
      clearRemoteTimers();
      clearLocalTyping(false);
      typingByRoom.value = emptyRoomState();
      status.value = reason === 'io client disconnect' ? 'idle' : 'disconnected';
      if (reason !== 'io client disconnect') {
        errorMessage.value = 'Connexion perdue. Reconnexion en cours...';
      }
    });

    socket.io.on('reconnect_attempt', () => {
      if (status.value !== 'idle') status.value = 'connecting';
    });

    socket.on('message:new', (message) => {
      if (!message?.room || !ROOMS.includes(message.room)) return;
      setRemoteTyping(message.room, message.author, false);
      const list = messagesByRoom.value[message.room] ?? [];
      if (list.some((m) => m.id === message.id)) return;
      messagesByRoom.value = {
        ...messagesByRoom.value,
        [message.room]: [...list, message],
      };
    });

    socket.on('presence:update', ({ room, members: nextMembers }) => {
      if (!ROOMS.includes(room)) return;
      membersByRoom.value = { ...membersByRoom.value, [room]: nextMembers ?? [] };
    });

    socket.on('typing:update', ({ room, author: who, typing }) => {
      setRemoteTyping(room, who, Boolean(typing));
    });
  }

  function disconnect() {
    clearRemoteTimers();
    clearLocalTyping(false);
    lastTypingEmitAt = 0;
    if (socket) {
      socket.removeAllListeners();
      socket.disconnect();
      socket = null;
    }
    status.value = 'idle';
    author.value = '';
  }

  function notifyTyping(isTyping) {
    if (!socket || status.value !== 'connected') return;
    if (!isTyping) {
      if (localStopTimer) {
        clearTimeout(localStopTimer);
        localStopTimer = null;
      }
      if (!localTypingActive) return;
      const waitMs = Math.max(0, TYPING_THROTTLE_MS - (Date.now() - lastTypingEmitAt));
      localStopTimer = setTimeout(() => clearLocalTyping(true), waitMs);
      return;
    }

    const now = Date.now();
    if (now - lastTypingEmitAt >= TYPING_THROTTLE_MS) {
      socket.volatile.emit('typing', { room: currentRoom.value, typing: true });
      lastTypingEmitAt = now;
      localTypingActive = true;
    }
    if (localStopTimer) clearTimeout(localStopTimer);
    localStopTimer = setTimeout(() => clearLocalTyping(true), TYPING_IDLE_STOP_MS);
  }

  function sendMessage(text) {
    const content = text.trim();
    if (!socket || status.value !== 'connected' || !content) {
      return Promise.resolve({ ok: false, error: { message: 'Non connecté.' } });
    }
    clearLocalTyping(false);
    const payload = {
      room: currentRoom.value,
      text: content,
      clientMessageId: crypto.randomUUID(),
    };
    return new Promise((resolve) => {
      socket.timeout(5000).emit('message:send', payload, (err, ack) => {
        if (err) {
          errorMessage.value = 'Le serveur ne répond pas. Réessayez.';
          resolve({ ok: false, error: { code: 'TIMEOUT', message: errorMessage.value } });
          return;
        }
        if (!ack?.ok) {
          errorMessage.value = ack?.error?.message ?? 'Message refusé.';
          resolve(ack);
          return;
        }
        errorMessage.value = '';
        resolve(ack);
      });
    });
  }

  return {
    status,
    author,
    errorMessage,
    currentRoom,
    rooms: ROOMS,
    messages,
    members,
    typingAuthors,
    messagesByRoom,
    membersByRoom,
    connect,
    disconnect,
    joinRoom,
    sendMessage,
    notifyTyping,
  };
}