import { computed, ref } from 'vue';
import { io } from 'socket.io-client';

export const ROOMS = ['general', 'tech', 'random', 'staff'];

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
  const typingByRoom = ref(Object.fromEntries(ROOMS.map((room) => [room, []])));

  let socket = null;

  const messages = computed(() => messagesByRoom.value[currentRoom.value] ?? []);
  const members = computed(() => membersByRoom.value[currentRoom.value] ?? []);

  function resetRooms() {
    messagesByRoom.value = emptyRoomState();
    membersByRoom.value = emptyRoomState();
    typingByRoom.value = Object.fromEntries(ROOMS.map((room) => [room, []]));
  }

  function joinRoom(room) {
    if (!socket || status.value !== 'connected' || !ROOMS.includes(room)) return;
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
  }

  function disconnect() {
    if (socket) {
      socket.removeAllListeners();
      socket.disconnect();
      socket = null;
    }
    status.value = 'idle';
    author.value = '';
  }

  function sendMessage(text) {
    const content = text.trim();
    if (!socket || status.value !== 'connected' || !content) {
      return Promise.resolve({ ok: false, error: { message: 'Non connecté.' } });
    }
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
    messagesByRoom,
    membersByRoom,
    connect,
    disconnect,
    joinRoom,
    sendMessage,
  };
}