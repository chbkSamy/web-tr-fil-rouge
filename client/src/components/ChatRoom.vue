<script setup>
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { useSocket } from '../composables/useSocket.js';

const {
  status,
  author,
  errorMessage,
  currentRoom,
  rooms,
  messages,
  members,
  typingAuthors,
  connect,
  disconnect,
  joinRoom,
  sendMessage,
  notifyTyping,
} = useSocket();

const authorInput = ref('');
const text = ref('');
const sending = ref(false);
const messagesEl = ref(null);
const liveMessage = ref('');
let wasDisconnected = false;

const isBusy = computed(() => status.value === 'connecting');
const isConnected = computed(() => status.value === 'connected');
const canConnect = computed(() => authorInput.value.trim().length > 0);
const canSend = computed(() => isConnected.value && text.value.trim().length > 0 && !sending.value);

const statusLabel = computed(() => {
  switch (status.value) {
    case 'connecting': return 'Connexion...';
    case 'connected': return `En ligne (${author.value})`;
    case 'disconnected': return 'Déconnecté, reconnexion...';
    case 'error': return 'Erreur de connexion';
    default: return 'Hors ligne';
  }
});

const statusClass = computed(() => {
  if (status.value === 'connected') return 'connected';
  if (status.value === 'connecting' || status.value === 'disconnected') return 'pending';
  if (status.value === 'error') return 'error';
  return 'idle';
});

const typingLabel = computed(() => {
  const list = typingAuthors.value;
  if (list.length === 0) return '';
  if (list.length === 1) return `${list[0]} est en train d'écrire…`;
  return `${list.join(', ')} sont en train d'écrire…`;
});

function announce(text) {
  liveMessage.value = '';
  nextTick(() => { liveMessage.value = text; });
}

async function scrollToBottom() {
  await nextTick();
  if (messagesEl.value) messagesEl.value.scrollTop = messagesEl.value.scrollHeight;
}

function handleConnect() {
  if (!canConnect.value) return;
  connect(authorInput.value);
}

async function handleSend() {
  if (!canSend.value) return;
  const draft = text.value;
  sending.value = true;
  const result = await sendMessage(draft);
  sending.value = false;
  if (result.ok) {
    text.value = '';
    await scrollToBottom();
  }
}

function onKeydown(event) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    handleSend();
  }
}

function onTextInput() {
  notifyTyping(text.value.trim().length > 0);
}

function formatTime(iso) {
  return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

watch([() => currentRoom.value, () => messages.value.length], ([room, next], [oldRoom, prev]) => {
  scrollToBottom();
  if (room !== oldRoom || next !== prev + 1) return;
  const msg = messages.value[next - 1];
  if (msg && msg.author !== author.value) announce(`Nouveau message de ${msg.author} dans ${room}.`);
});
watch(status, (value) => {
  if (value === 'connected') {
    announce(wasDisconnected ? `Reconnecté au salon ${currentRoom.value}.` : `Connecté au salon ${currentRoom.value}.`);
    wasDisconnected = false;
  } else if (value === 'disconnected') {
    wasDisconnected = true;
    announce('Connexion perdue. Reconnexion en cours.');
  } else if (value === 'error') {
    announce('Erreur de connexion.');
  } else if (value === 'idle') {
    wasDisconnected = false;
  }
});
onUnmounted(disconnect);
</script>

<template>
  <div class="chat-container">
    <p class="sr-only" aria-live="polite" aria-atomic="true">{{ liveMessage }}</p>
    <div class="salon-wrapper">
      <header class="header">
        <div class="header-title">
          <h1>Salon temps réel</h1>
          <span class="version-tag">v2</span>
        </div>
        <div class="status-indicator" :class="statusClass">
          <span class="status-dot"></span>
          <span>{{ statusLabel }}</span>
        </div>
      </header>

      <div class="layout">
        <aside class="rooms" aria-label="Salons">
          <h2 class="rooms-title">Salons</h2>
          <button
            v-for="room in rooms"
            :key="room"
            class="room-btn"
            :class="{ active: currentRoom === room }"
            :disabled="!isConnected"
            @click="joinRoom(room)"
          >
            # {{ room }}
          </button>
          <div class="members-block">
            <h2 class="rooms-title">Présents</h2>
            <ul class="members-list">
              <li v-for="member in members" :key="member">{{ member }}</li>
              <li v-if="members.length === 0" class="muted">Aucun</li>
            </ul>
          </div>
        </aside>

        <main class="chat-main">
          <div class="room-header"># {{ currentRoom }}</div>
          <div ref="messagesEl" class="messages-list">
            <div v-if="messages.length === 0" class="empty-state">
              {{ isConnected ? 'Aucun message pour l’instant.' : 'Connecte-toi pour discuter.' }}
            </div>
            <article v-for="msg in messages" :key="msg.id" class="message-card">
              <div class="message-meta">
                <span class="message-author">{{ msg.author }}</span>
                <time class="message-time" :datetime="msg.at">{{ formatTime(msg.at) }}</time>
              </div>
              <p class="message-text">{{ msg.text }}</p>
            </article>
          </div>
        </main>
      </div>

      <footer class="composer">
        <p v-if="typingLabel" class="typing-indicator">{{ typingLabel }}</p>
        <p v-if="errorMessage" class="error-text" role="alert">{{ errorMessage }}</p>
        <div class="composer-row">
          <input
            v-model="authorInput"
            type="text"
            class="input composer-author"
            placeholder="Pseudo"
            autocomplete="off"
            maxlength="32"
            :disabled="isConnected || isBusy"
            @keydown.enter.prevent="handleConnect"
          />
          <button
            v-if="isConnected"
            class="btn btn-secondary"
            @click="disconnect"
          >Se déconnecter</button>
          <button
            v-else
            class="btn btn-primary"
            :disabled="!canConnect || isBusy"
            @click="handleConnect"
          >{{ isBusy ? 'Connexion...' : 'Se connecter' }}</button>
        </div>
        <div class="composer-row">
          <input
            v-model="text"
            type="text"
            class="input composer-input"
            :placeholder="isConnected ? `Message dans #${currentRoom}...` : 'Connectez-vous d’abord'"
            :disabled="!isConnected || sending"
            @input="onTextInput"
            @keydown="onKeydown"
          />
          <button class="btn btn-primary" :disabled="!canSend" @click="handleSend">
            {{ sending ? 'Envoi...' : 'Envoyer' }}
          </button>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.chat-container { display:flex; flex-direction:column; height:100vh; max-width:1100px; margin:0 auto; padding:1rem; }
.sr-only { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,1px,1px); white-space:nowrap; border:0; }
.salon-wrapper { display:flex; flex-direction:column; height:100%; gap:0.75rem; }
.header { display:flex; align-items:center; justify-content:space-between; padding:0.75rem 1rem; background:#1a1d27; border:1px solid #2e3346; border-radius:8px; }
.header-title { display:flex; align-items:center; gap:0.5rem; }
.header-title h1 { font-size:1rem; font-weight:600; }
.version-tag { font-size:0.7rem; color:#94a3b8; }
.status-indicator { display:flex; align-items:center; gap:0.35rem; font-size:0.75rem; }
.status-dot { width:8px; height:8px; border-radius:50%; background:currentColor; }
.status-indicator.idle { color:#94a3b8; }
.status-indicator.pending { color:#f59e0b; }
.status-indicator.connected { color:#10b981; }
.status-indicator.error { color:#ef4444; }
.layout { display:grid; grid-template-columns:220px 1fr; gap:0.75rem; flex:1; min-height:0; }
.rooms, .chat-main, .composer { background:#1a1d27; border:1px solid #2e3346; border-radius:8px; }
.rooms { padding:0.75rem; display:flex; flex-direction:column; gap:0.4rem; }
.rooms-title { font-size:0.75rem; color:#94a3b8; text-transform:uppercase; margin-bottom:0.25rem; }
.room-btn { text-align:left; padding:0.45rem 0.6rem; border:1px solid #2e3346; background:#222634; color:#e2e8f0; border-radius:6px; cursor:pointer; }
.room-btn.active { border-color:#6366f1; background:#2b3150; }
.room-btn:disabled { opacity:0.5; cursor:not-allowed; }
.members-block { margin-top:auto; padding-top:0.75rem; border-top:1px solid #2e3346; }
.members-list { list-style:none; font-size:0.85rem; color:#cbd5e1; display:flex; flex-direction:column; gap:0.2rem; }
.muted { color:#64748b; }
.chat-main { display:flex; flex-direction:column; min-height:0; }
.room-header { padding:0.75rem 1rem; border-bottom:1px solid #2e3346; font-weight:600; }
.messages-list { flex:1; overflow-y:auto; padding:1rem; display:flex; flex-direction:column; gap:0.5rem; }
.empty-state { margin:auto; color:#64748b; font-size:0.9rem; }
.message-card { padding:0.5rem 0.75rem; background:#222634; border-radius:6px; }
.message-meta { display:flex; gap:0.5rem; margin-bottom:0.15rem; }
.message-author { font-weight:600; font-size:0.8rem; color:#818cf8; }
.message-time { font-size:0.7rem; color:#64748b; }
.message-text { font-size:0.9rem; color:#f1f5f9; word-break:break-word; white-space:pre-wrap; }
.composer { padding:0.75rem 1rem; display:flex; flex-direction:column; gap:0.5rem; }
.composer-row { display:flex; gap:0.5rem; }
.input { background:#222634; border:1px solid #2e3346; border-radius:6px; color:#f1f5f9; padding:0.5rem 0.75rem; outline:none; }
.input:focus { border-color:#6366f1; }
.input:disabled { opacity:0.6; }
.composer-author { flex:0 0 160px; }
.composer-input { flex:1; }
.btn { padding:0.5rem 1rem; border-radius:6px; border:none; font-weight:500; cursor:pointer; }
.btn-primary { background:#6366f1; color:#fff; }
.btn-secondary { background:#334155; color:#e2e8f0; }
.btn:disabled { opacity:0.5; cursor:not-allowed; }
.typing-indicator { color:#94a3b8; font-size:0.8rem; font-style:italic; }
.error-text { color:#ef4444; font-size:0.8rem; }
@media (max-width: 800px) { .layout { grid-template-columns:1fr; } .members-block { margin-top:0; } }
</style>
