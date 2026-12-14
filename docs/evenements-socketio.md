# Événements Socket.IO — v2

## Conventions

- Transport : Socket.IO (WebSocket, fallback géré par la bibliothèque).
- Pas d'enveloppe `{ v, type, payload }` : le nom d'événement porte le type, la charge utile est un **objet** extensible.
- Réponse aux requêtes client : accusé (ack) commun `{ ok: true, ... } | { ok: false, error: { code, message } }`.
- Identité : proposée par le client via `handshake.auth.author`, validée par le serveur. Le serveur est la source de vérité pour `author`, `id`, `at`, `room`.
- Champs serveur non fournis par le client : `id`, `author`, `at`, `clientId`.
- `clientMessageId` : fourni par le client pour l'idempotence des renvois (`message:send`). Le serveur peut renvoyer l'ack du message déjà créé pour un doublon récent.

## Salons

| Salon | Type | Entrée | À l'entrée | Notes |
|---|---|---|---|---|
| `general` | discussion | `room:join` explicite | historique + membres | accessible v2 |
| `tech` | discussion | `room:join` explicite | historique + membres | accessible v2 |
| `random` | discussion | `room:join` explicite | historique + membres | accessible v2 |
| `staff` | discussion | `room:join` explicite | historique + membres | réservé au rôle staff en v2.5 ; ouvert en v2, décision documentée |

- Rooms Socket.IO (pas de namespace). Justification : rooms dynamiques, partagent la connexion/middlewares ; namespace impliquerait connexion/gestionnaires séparés.
- Historique : 50 derniers messages par salon, en mémoire, perdu au redémarrage.
- Reconnexion : Socket.IO rétablit la connexion, pas l'appartenance aux rooms. Le client doit re-émettre `room:join`.

## Catalogue d'événements

| Événement | Sens | Cible | Charge utile | Ack |
|---|---|---|---|---|
| `room:join` | C→S | serveur | `{ room }` | `{ ok, room, history[], members[] }` / erreur |
| `room:leave` | C→S | serveur | `{ room }` | `{ ok, room }` / erreur |
| `message:send` | C→S | serveur puis room | `{ room, text, clientMessageId }` | `{ ok, message }` / erreur |
| `message:new` | S→C | room (émetteur inclus) | `{ id, room, author, text, at, clientMessageId? }` | non |
| `presence:update` | S→C | room | `{ room, members[] }` | non |
| `typing` | C→S | serveur puis room sauf émetteur | `{ room, typing }` | non (volatile) |
| `typing:update` | S→C | room sauf émetteur | `{ room, author, typing }` | non |

## Accusés et erreurs

Format succès : `{ ok: true, ... }`. Format échec : `{ ok: false, error: { code, message } }`.

| Code | Cas | Récupérable |
|---|---|---|
| `INVALID_AUTHOR` | auth handshake invalide | non (`connect_error`) |
| `UNKNOWN_ROOM` | room inconnue | oui |
| `NOT_IN_ROOM` | envoi/leave hors room | oui |
| `INVALID_TEXT` | texte absent/vide/contrôle interdit | oui |
| `TEXT_TOO_LONG` | texte > 2000 points de code | oui |
| `SERVER_ERROR` | erreur interne | oui (réessayer) |

Garanties : l'ack `message:send` signifie que le serveur a accepté et persisté en mémoire le message ; il ne garantit pas la réception par tous les clients.

## Présence et saisie (implémenté)

- Présence dédoublonnée par `author` (proxy d'utilisateur sans auth). Deux onglets même pseudo = une entrée ; départ au dernier onglet.
- `presence:update` envoie la liste complète à chaque changement.
- Nettoyage sur `disconnecting` (rooms encore disponibles) et sur `leave`.
- `typing` : signal volatile, throttlé client (≤1/2s), expiration serveur ~3s (`TYPING_TTL_MS`), ciblage room sauf émetteur.
- `typing:update` n'est pas annoncé aux lecteurs d'écran ; l'UI l'affiche visuellement.

## Scénarios

### 1. Entrée, envoi, accusé
1. Alice connecte avec `auth.author="Alice"` → connexion acceptée.
2. Alice émet `room:join {room:"general"}` → ack `{ok,history,members}`.
3. Serveur émet `presence:update {room:"general", members:[...,"Alice"]}` au room.
4. Alice émet `message:send {room:"general", text:"Salut", clientMessageId}` → ack `{ok,message}`.
5. Serveur émet `message:new` au room `general` (Alice et Bob le reçoivent).

### 2. Déconnexion brutale
1. Bob est dans `general`.
2. Bob perd la connexion sans close propre → serveur traite `disconnecting`.
3. Serveur retire Bob des membres du room et émet `presence:update` sans Bob.
4. Côté Bob, Socket.IO passe en reconnexion automatique ; à la reconnexion, Bob re-émet `room:join`.

### 3. Payload invalide et salon non rejoint
1. Client émet `message:send {room:"general", text:""}` sans être membre → ack `{ok:false,error:{code:"NOT_IN_ROOM"}}` (l'implémentation vérifie l'appartenance avant le texte).
2. Client rejoint `general`, émet `message:send {room:"general", text:""}` → ack `{ok:false,error:{code:"INVALID_TEXT"}}`.
3. Le texte reste dans l'input côté UI ; aucune diffusion `message:new`.

## Décisions ouvertes

- `staff` non protégé en v2 (pas d'auth/rôles) ; à fermer en v2.5.
- Pas de persistance/reprise des messages manqués ; historique mémoire seulement.
- Dédoublonnage par `author`, pas par identité forte : collision de pseudo possible jusqu'à v2.5.
- Note partagée (besoin 3) et reprise (besoin 5) : non conçus ici, à ajouter sans casser les événements existants.
