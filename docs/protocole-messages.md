# Protocole WebSocket, v1 (historique)

> Document conservé comme trace de la v1. La v1 WebSocket (`ws`, enveloppe `{v,type,payload}`, `/ws/v1`) a été remplacée en v2 par Socket.IO.
> 
> Référence active v2 : `docs/evenements-socketio.md`.

## Écarts v1 -> v2 (résumé)

- Transport : Socket.IO au lieu de trames WebSocket maison.
- Plus d'enveloppe `{v,type,payload}` ni de types `client.*`/`server.*`.
- Authentification : `handshake.auth.author` (middleware) au lieu de `client.hello`.
- Requêtes/réponses : événements nommés + accusé (`ack`) au lieu de `server.welcome`/`server.error`.
- Reconnexion : gérée par Socket.IO, mais les rooms doivent être rejointes à nouveau par le client.

Le contenu ci-dessous décrit l'ancien protocole v1.

---

# Protocole WebSocket, v1

> Les mentions de SSE, `EventSource`, `Last-Event-ID` et `/api/stream` décrivent uniquement la v0. Ces mécanismes sont supprimés en v1 : aucune route, aucun code client/serveur ni proxy SSE ne subsiste ; seules ces mentions historiques restent.


## Ã‰tape 1 : Inventorier les Ã©changes de la v0

La v0 utilise deux canaux HTTP.

| Ã‰change v0 | Sens | DÃ©clencheur | Contenu |
| :--- | :--- | :--- | :--- |
| `POST /api/messages` | Client â†’ Serveur | L'utilisateur clique sur Â« Envoyer Â». | `{ author, text }` |
| RÃ©ponse `201` du POST | Serveur â†’ Client | Le message est acceptÃ©. | `{ id, author, text, at }` |
| RÃ©ponse `400` du POST | Serveur â†’ Client | `author` ou `text` manque ou est vide aprÃ¨s trim. | `{ error }` |
| `GET /api/stream` (SSE) | Serveur â†’ Clients | Un message vient d'Ãªtre crÃ©Ã©. | Ã©vÃ©nement `message` avec `{ id, author, text, at }` |
| En-tÃªte `Last-Event-ID` | Client â†’ Serveur | Reconnexion SSE. | Dernier `id` reÃ§u. |

La v1 remplace tout Ã§a par une seule connexion WebSocket.

| Besoin v0 | Ã‰quivalent v1 |
| :--- | :--- |
| `author` envoyÃ© Ã  chaque POST | `author` envoyÃ© une fois dans `client.hello`. Le serveur le garde pour la connexion. |
| `POST /api/messages` | `client.message.send`. Le client n'envoie que `text`. |
| RÃ©ponse `201` avec le message crÃ©Ã© | `server.message.created`, diffusÃ© Ã  tous les clients identifiÃ©s. |
| Ã‰vÃ©nement SSE `message` | `server.message.created`. |
| RÃ©ponse `400` | `server.error`. |
| `Last-Event-ID` | Pas encore en v1. `id` est prÃ©vu pour Ã§a. |

Pourquoi envoyer `author` une seule fois ? Le serveur garde un Ã©tat par socket : `{ clientId, author }`. Il ne fait pas confiance Ã  un `author` rÃ©pÃ©tÃ© dans chaque message. Du coup, un client ne peut pas se faire passer pour quelqu'un d'autre en changeant le champ. Le prix Ã  payer : l'auteur reste fixe jusqu'Ã  la reconnexion. Pour changer de pseudo, tu rouvres une connexion. C'est le compromis de la v1.

## Ã‰tape 2 : DÃ©finir l'enveloppe commune

On utilise WebSocket, RFC 6455. Les trames sont du texte UTF-8. Chaque trame contient un objet JSON.

- Dev : `ws://localhost:3000/ws/v1`
- Prod : `wss://<hÃ´te>/ws/v1`
- `maxPayload` : `16384` octets.
- Pas de sous-protocole WebSocket en v1.
- Les trames binaires sont refusÃ©es.
- Le ping/pong est gÃ©rÃ© par `ws`. Ce n'est pas un message applicatif. Voir la politique de heartbeat en 4.6.3.

Voici l'enveloppe commune.

```json
{
  "v": 1,
  "type": "client.hello",
  "payload": {
    "author": "Alice"
  }
}
```

| Champ | Type JSON | Obligatoire | Contraintes |
| :--- | :--- | :--- | :--- |
| `v` | entier | oui | Doit valoir `1` en v1. |
| `type` | chaÃ®ne | oui | Format `client.*` ou `server.*`, en minuscules, segments sÃ©parÃ©s par des points. |
| `payload` | objet | oui | Peut Ãªtre vide (`{}`). Les champs mÃ©tier vont dedans. |

RÃ¨gles :

- `client.*` ne vient que du client. `server.*` ne vient que du serveur.
- Les champs inconnus sont ignorÃ©s, dans l'enveloppe comme dans `payload`.
- `payload` est un sous-objet. Quand on ajoutera un champ commun plus tard, les anciens messages ne casseront pas.

## Ã‰tape 3 : Lister les types de messages

| Type | Sens | RÃ´le | Charge utile |
| :--- | :--- | :--- | :--- |
| `client.hello` | Client â†’ Serveur | DÃ©clarer l'identitÃ© de la connexion. Premier message applicatif obligatoire. | `author` |
| `server.welcome` | Serveur â†’ Client | Confirmer l'identification et donner un identifiant de connexion. | `clientId`, `author`, `serverTime` |
| `client.message.send` | Client â†’ Serveur | Demander l'envoi d'un message. | `text` |
| `server.message.created` | Serveur â†’ Client | Diffuser un message crÃ©Ã© Ã  tous les clients identifiÃ©s. | `id`, `clientId`, `author`, `text`, `at` |
| `server.error` | Serveur â†’ Client | Signaler une erreur de protocole ou de validation. | `code`, `message`, `fatal`, `requestType`, `details`, `closeCode` |

## Ã‰tape 4 : PrÃ©ciser les charges utiles

### 4.1 `client.hello`

| Champ | Type JSON | Obligatoire | Contraintes |
| :--- | :--- | :--- | :--- |
| `author` | chaÃ®ne | oui | AprÃ¨s trim : 1 Ã  32 points de code Unicode. Aucun caractÃ¨re de contrÃ´le. |

- L'auteur est stockÃ© une fois pour la connexion. Impossible de le changer sans rouvrir une connexion.
- Un deuxiÃ¨me `client.hello` renvoie `ALREADY_IDENTIFIED`. La connexion reste ouverte.
- Le client attend `server.welcome` avant d'envoyer `client.message.send`. CÃ´tÃ© serveur, tout est prÃªt dÃ¨s que `client.hello` est reÃ§u.

### 4.2 `server.welcome`

| Champ | Type JSON | Obligatoire | Contraintes |
| :--- | :--- | :--- | :--- |
| `clientId` | chaÃ®ne | oui | UUID v4 attribuÃ© par le serveur, unique par connexion. |
| `author` | chaÃ®ne | oui | Auteur normalisÃ© aprÃ¨s trim. |
| `serverTime` | chaÃ®ne | oui | Date ISO 8601 UTC avec millisecondes. |

- `clientId` identifie la connexion, pas la personne.
- Il change Ã  chaque reconnexion.
- `serverTime` donne l'heure du serveur au client.

### 4.3 `client.message.send`

| Champ | Type JSON | Obligatoire | Contraintes |
| :--- | :--- | :--- | :--- |
| `text` | chaÃ®ne | oui | AprÃ¨s trim : 1 Ã  2000 points de code Unicode. CaractÃ¨res de contrÃ´le U+0000â€“U+001F et U+007F interdits, sauf `\n` et `\t`. |

- Le client n'envoie pas `author`, `id`, `at` ni `clientId`.
- S'il les envoie quand mÃªme, le serveur les ignore et prend l'identitÃ© de la connexion.
- Le serveur attribue `id` et `at`.

### 4.4 `server.message.created`

| Champ | Type JSON | Obligatoire | Contraintes |
| :--- | :--- | :--- | :--- |
| `id` | entier | oui | Entier positif, strictement croissant, unique pendant la vie du processus serveur. |
| `clientId` | chaÃ®ne | oui | Identifiant de la connexion Ã©mettrice. |
| `author` | chaÃ®ne | oui | Auteur issu de l'identitÃ© de la connexion. |
| `text` | chaÃ®ne | oui | Texte normalisÃ© aprÃ¨s trim. |
| `at` | chaÃ®ne | oui | Date ISO 8601 UTC avec millisecondes, gÃ©nÃ©rÃ©e par le serveur. |

- Diffusion Ã  toutes les connexions identifiÃ©es, Ã©metteur compris.
- Le client n'ajoute pas son message localement. Il attend la diffusion. Ã‡a Ã©vite les doublons.
- L'ordre est celui du traitement serveur.
- L'`id` strictement croissant servira Ã  la reprise aprÃ¨s coupure : un client pourra envoyer son dernier `id` reÃ§u pour demander les messages manquÃ©s. La v1 ne l'implÃ©mente pas encore.
- En v1, le serveur ne conserve aucun historique et ne rejoue aucun message. Ã€ la reconnexion, le client repart d'une liste vide : les messages manquÃ©s pendant la coupure sont perdus.
- `id` repart Ã  `1` aprÃ¨s un redÃ©marrage. C'est une limite de la v1. Le client vide donc sa liste Ã  chaque nouvelle connexion pour Ã©viter des clÃ©s en double.

### 4.5 `server.error`

| Champ | Type JSON | Obligatoire | Contraintes |
| :--- | :--- | :--- | :--- |
| `code` | chaÃ®ne | oui | Code machine en majuscules, snake_case. |
| `message` | chaÃ®ne | oui | Message lisible en franÃ§ais, 1 Ã  200 points de code. |
| `fatal` | boolÃ©en | oui | `true` si le serveur ferme la connexion aprÃ¨s l'erreur. |
| `requestType` | chaÃ®ne | non | Type du message fautif, si connu. |
| `details` | objet | non | DÃ©tails structurÃ©s, par exemple le champ fautif. |
| `closeCode` | entier | non | Obligatoire si `fatal` vaut `true`. Code de fermeture WebSocket. |

### 4.6 Validation et limites

#### 4.6.1 Ordre cÃ´tÃ© serveur

Le serveur applique exactement cet ordre. La premiÃ¨re rÃ¨gle qui Ã©choue produit la rÃ©ponse indiquÃ©e et arrÃªte le traitement.

1. Trame binaire : `BINARY_NOT_SUPPORTED`, `fatal: true`, fermeture `1003`.
2. Trame limitÃ©e Ã  `maxPayload = 16384` octets. Au-delÃ , `ws` ferme avec `1009`. Le serveur peut envoyer `MESSAGE_TOO_LARGE` avant la fermeture, mais ce n'est pas garanti.
3. JSON valide obligatoire. Sinon `INVALID_JSON`, `fatal: true`, fermeture `1007`.
4. La racine doit Ãªtre un objet simple, pas un tableau, pas `null`, pas une chaÃ®ne. Sinon `INVALID_ENVELOPE`, `fatal: true`, fermeture `1008`.
5. `v` doit Ãªtre prÃ©sent, entier, et valoir `1`. Sinon `UNSUPPORTED_VERSION`, `fatal: true`, fermeture `4001`.
6. `type` doit Ãªtre une chaÃ®ne non vide. Absent, non chaÃ®ne ou vide : `INVALID_ENVELOPE`, `fatal: true`, fermeture `1008`.
7. Un `server.*` envoyÃ© par le client donne `FORBIDDEN_TYPE`, `fatal: true`, fermeture `1008`. Cette rÃ¨gle passe avant la recherche des types connus : `server.inconnu` donne donc `FORBIDDEN_TYPE`, pas `UNKNOWN_TYPE`.
8. Type bien formÃ© mais inconnu : `UNKNOWN_TYPE`, `fatal: false`, connexion ouverte.
9. `payload` doit Ãªtre un objet. Sinon `INVALID_ENVELOPE`, `fatal: true`, fermeture `1008`.
10. Connexion non identifiÃ©e : seul `client.hello` passe. Un type `client.*` connu autre que `client.hello` donne `NOT_IDENTIFIED`, `fatal: false`. Cette rÃ¨gle passe avant la validation du payload.
11. Connexion dÃ©jÃ  identifiÃ©e : un nouveau `client.hello` donne `ALREADY_IDENTIFIED`, `fatal: false`. Cette rÃ¨gle passe avant la validation du payload.
12. `client.hello` : `author` absent, mauvais type, vide aprÃ¨s trim, trop long ou avec caractÃ¨re de contrÃ´le donne `INVALID_AUTHOR`, `fatal: false`. Le timer d'identification continue de tourner.
13. `client.message.send` : champ manquant, mauvais type ou valeur invalide donne `INVALID_PAYLOAD`, `fatal: false`. Texte trop long : `TEXT_TOO_LONG`, `fatal: false`.
14. Pas de `client.hello` sous 10 secondes : `IDENTIFICATION_TIMEOUT`, `fatal: true`, fermeture `4002`.

#### 4.6.2 RÃ¨gles gÃ©nÃ©rales

- Le serveur trim `author` et `text` avant validation et diffusion.
- Il ne fait jamais confiance Ã  un `id`, `at`, `author` ou `clientId` fourni dans `client.message.send`.
- Il ne diffuse qu'aux connexions identifiÃ©es, Ã©metteur inclus.
- `server.error` part uniquement vers le client qui a envoyÃ© le message fautif. Les autres clients ne reÃ§oivent rien.
- Le client ignore les champs inconnus.
- Le client qui reÃ§oit un `server.*` inconnu l'ignore et garde la connexion.
- Un champ optionnel ajoutÃ© plus tard ne doit pas casser un ancien client.
- Toute erreur fatale envoie `server.error`, puis ferme avec `closeCode`. La raison de fermeture reste courte (le message complet est dans `server.error`).
- Ã€ l'arrÃªt normal du serveur, les clients sont fermÃ©s avec `1001`, sans `server.error`.

#### 4.6.3 Heartbeat transport

- Le serveur envoie un ping de protocole toutes les 30 000 ms. Cette valeur est configurable cÃ´tÃ© serveur pour les tests.
- Chaque connexion garde un Ã©tat `isAlive`. Un pong remet `isAlive` Ã  `true`.
- Ã€ chaque tick : si `isAlive` est `false`, la connexion est considÃ©rÃ©e morte et terminÃ©e ; sinon le serveur passe `isAlive` Ã  `false`, puis envoie un ping.
- Une connexion morte est terminÃ©e sans `server.error`. Le client peut voir un code `1006`.
- Le navigateur rÃ©pond automatiquement aux ping. Un client Node.js peut dÃ©sactiver cette rÃ©ponse pour simuler une connexion morte.
- Le heartbeat de protocole ne sert pas Ã  mesurer la latence applicative : le navigateur ne rend pas les trames de contrÃ´le au code JavaScript.

## Ã‰tape 5 : Erreurs et codes de fermeture

| Code d'erreur | Cause | `fatal` | Fermeture | Action du client |
| :--- | :--- | :--- | :--- | :--- |
| `INVALID_JSON` | Texte non JSON. | oui | `1007` | Afficher l'erreur, pas de retry auto. |
| `INVALID_ENVELOPE` | Racine non objet, `type` absent/non chaÃ®ne/vide, ou `payload` non objet. | oui | `1008` | Corriger le client. |
| `UNSUPPORTED_VERSION` | `v` absent ou diffÃ©rent de `1`. | oui | `4001` | Mettre Ã  jour le client ou signaler l'incompatibilitÃ©. |
| `UNKNOWN_TYPE` | Type inconnu. | non | - | Ignorer et continuer. |
| `FORBIDDEN_TYPE` | Le client envoie un `server.*`. | oui | `1008` | Corriger le client. |
| `NOT_IDENTIFIED` | Message avant `client.hello`. | non | - | Envoyer `client.hello`, puis rÃ©essayer. |
| `ALREADY_IDENTIFIED` | DeuxiÃ¨me `client.hello`. | non | - | Ignorer, garder l'identitÃ© existante. |
| `INVALID_AUTHOR` | `author` absent, mauvais type, vide, trop long ou avec caractÃ¨re de contrÃ´le dans `client.hello`. | non | - | Corriger et renvoyer `client.hello`. |
| `INVALID_PAYLOAD` | Champ manquant, mauvais type ou valeur invalide (par exemple `text` vide). | non | - | Corriger le message et rÃ©essayer. |
| `TEXT_TOO_LONG` | `text` dÃ©passe 2000 points de code. | non | - | Raccourcir. |
| `BINARY_NOT_SUPPORTED` | Trame binaire. | oui | `1003` | Envoyer du texte JSON. |
| `MESSAGE_TOO_LARGE` | Trame au-dessus de `maxPayload`. Erreur best-effort : la fermeture `1009` peut arriver sans `server.error`. | oui | `1009` | RÃ©duire la taille. |
| `IDENTIFICATION_TIMEOUT` | Pas de `client.hello` aprÃ¨s 10 s. | oui | `4002` | Se reconnecter et envoyer `client.hello`. |
| `INTERNAL_ERROR` | Erreur serveur inattendue. | oui | `1011` | Afficher l'erreur, reconnexion manuelle. |

Codes standard utilisÃ©s : `1000` (normale), `1001` (serveur qui s'arrÃªte), `1002` (erreur WebSocket), `1003` (type non supportÃ©), `1008` (violation de politique), `1009` (message trop gros), `1011` (erreur interne).

Codes applicatifs : `4001` (version non supportÃ©e), `4002` (dÃ©lai d'identification dÃ©passÃ©).

RÃ¨gles :

- Erreur fatale : le serveur envoie `server.error`, puis ferme avec `closeCode`. Pour `1009` et `1003`, la fermeture peut arriver sans message.
- Erreur non fatale : `server.error`, connexion ouverte.
- En v1, le client ne se reconnecte pas tout seul. Il affiche l'Ã©tat et laisse l'utilisateur relancer.
- Ã€ l'arrÃªt du serveur, fermeture `1001` sans `server.error`. Une connexion morte dÃ©tectÃ©e par le heartbeat est terminÃ©e sans message d'erreur.

## Ã‰carts constatÃ©s en v1

L'implÃ©mentation a conduit aux ajustements suivants par rapport Ã  la spÃ©cification initiale :

- heartbeat ajoutÃ© avec ping/pong de protocole, seuil de deux ticks et fermeture sans `server.error` ;
- arrÃªt normal du serveur avec fermeture `1001` ;
- aucun historique et aucun rejeu des messages manquÃ©s ;
- liste client vidÃ©e Ã  chaque nouvelle connexion, car `id` repart Ã  `1` aprÃ¨s un redÃ©marrage ;
- prioritÃ© de `server.*` sur la recherche de type connu ;
- `type` absent, non chaÃ®ne ou vide traitÃ© comme `INVALID_ENVELOPE`, pas comme `UNKNOWN_TYPE` ;
- `MESSAGE_TOO_LARGE` reste best-effort : la fermeture `1009` peut arriver sans `server.error`.

## Ã‰tape 6 : Versionnage

On met la version majeure dans l'URL (`/ws/v1`) et dans chaque message (`v: 1`). L'URL refuse tÃ´t un client incompatible. Le champ `v` vÃ©rifie chaque trame et rend les logs lisibles. Pas de sous-protocole WebSocket en v1. On pourra en ajouter un plus tard.

Tu peux ajouter un champ optionnel, un type de message ou un code d'erreur sans changer de version. En revanche, passer en v2 est obligatoire si tu supprimes ou renommes un champ, si tu changes son type JSON ou son sens, si tu rends obligatoire un champ optionnel, ou si tu changes une rÃ¨gle de validation.

Un client v1 face Ã  un serveur v2 : soit le serveur sert encore `/ws/v1`, soit le handshake Ã©choue, soit il rÃ©pond `UNSUPPORTED_VERSION` avec `4001`. Un serveur n'accepte jamais une version qu'il ne comprend pas.

## Ã‰tape 7 : Exemples et relecture

Chaque bloc montre une trame entiÃ¨re. C'est ce que le client ou le serveur envoie sur le WebSocket, pas juste un morceau de `payload`. J'ai inventÃ© les valeurs. Les types et les contraintes sont ceux du document.

Dans une session normale, le client ouvre la connexion, envoie `client.hello`, reÃ§oit `server.welcome`, puis peut envoyer des messages. Chaque message acceptÃ© revient Ã  toutes les connexions identifiÃ©es sous forme de `server.message.created`.

### `client.hello`

Le client se prÃ©sente une seule fois, juste aprÃ¨s l'ouverture. Le serveur garde `author` pour toute la connexion.

```json
{
  "v": 1,
  "type": "client.hello",
  "payload": {
    "author": "Alice"
  }
}
```

### `server.welcome`

Le serveur confirme l'identitÃ©. Il donne aussi le `clientId` de cette connexion. Ce `clientId` change Ã  chaque reconnexion.

```json
{
  "v": 1,
  "type": "server.welcome",
  "payload": {
    "clientId": "550e8400-e29b-41d4-a716-446655440000",
    "author": "Alice",
    "serverTime": "2026-10-30T12:00:00.000Z"
  }
}
```

### `client.message.send`

Le client n'envoie que `text`. Pas d'`author`, pas d'`id`, pas d'`at`, pas de `clientId`. S'il ajoute ces champs, le serveur les ignore et prend l'identitÃ© de la connexion.

```json
{
  "v": 1,
  "type": "client.message.send",
  "payload": {
    "text": "Salut, tu me reÃ§ois ?"
  }
}
```

### `server.message.created`

Le serveur diffuse le message Ã  toutes les connexions identifiÃ©es, y compris celle qui l'a envoyÃ©. Le client n'ajoute donc pas son message localement.

```json
{
  "v": 1,
  "type": "server.message.created",
  "payload": {
    "id": 42,
    "clientId": "550e8400-e29b-41d4-a716-446655440000",
    "author": "Alice",
    "text": "Salut, tu me reÃ§ois ?",
    "at": "2026-10-30T12:00:01.234Z"
  }
}
```

### `server.error`

Exemple quand `text` manque dans `client.message.send`. L'erreur n'est pas fatale : la connexion reste ouverte.

```json
{
  "v": 1,
  "type": "client.message.send",
  "payload": {}
}
```

RÃ©ponse du serveur :

```json
{
  "v": 1,
  "type": "server.error",
  "payload": {
    "code": "INVALID_PAYLOAD",
    "message": "Le champ \"text\" est obligatoire.",
    "fatal": false,
    "requestType": "client.message.send"
  }
}
```

### Cas d'erreur

#### JSON invalide

Le client envoie ce texte, avec une accolade en moins :

```text
{"v":1,"type":"client.hello","payload":{"author":"Alice"}
```

RÃ©ponse :

```json
{
  "v": 1,
  "type": "server.error",
  "payload": {
    "code": "INVALID_JSON",
    "message": "La trame n'est pas un JSON valide.",
    "fatal": true,
    "closeCode": 1007
  }
}
```

Le serveur ferme ensuite avec `1007`.

#### Type inconnu

Le type est bien formÃ©, mais le serveur ne le connaÃ®t pas. L'erreur n'est pas fatale.

```json
{
  "v": 1,
  "type": "client.message.delete",
  "payload": {}
}
```

RÃ©ponse :

```json
{
  "v": 1,
  "type": "server.error",
  "payload": {
    "code": "UNKNOWN_TYPE",
    "message": "Type de message inconnu.",
    "fatal": false,
    "requestType": "client.message.delete"
  }
}
```

La connexion reste ouverte.

#### Message avant `client.hello`

Le client tente d'envoyer un message sans s'Ãªtre identifiÃ©.

```json
{
  "v": 1,
  "type": "client.message.send",
  "payload": {
    "text": "Bonjour"
  }
}
```

RÃ©ponse :

```json
{
  "v": 1,
  "type": "server.error",
  "payload": {
    "code": "NOT_IDENTIFIED",
    "message": "Envoie client.hello avant tout autre message.",
    "fatal": false,
    "requestType": "client.message.send"
  }
}
```

Le client peut envoyer `client.hello`, puis rÃ©essayer.

#### Version inconnue

Le client demande la version 2. Le serveur ne la comprend pas.

```json
{
  "v": 2,
  "type": "client.hello",
  "payload": {
    "author": "Alice"
  }
}
```

RÃ©ponse :

```json
{
  "v": 1,
  "type": "server.error",
  "payload": {
    "code": "UNSUPPORTED_VERSION",
    "message": "Version non supportÃ©e. Cette connexion attend la version 1.",
    "fatal": true,
    "requestType": "client.hello",
    "closeCode": 4001
  }
}
```

Le serveur ferme ensuite avec `4001`.




