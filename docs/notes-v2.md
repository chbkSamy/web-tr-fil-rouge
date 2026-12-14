# Notes v2 — risques pour la séance 7

Périmètre : v2 Socket.IO sans authentification forte, état en mémoire, rooms fixes.

| Risque / comportement malveillant | Action / comment | Impact |
|---|---|---|
| Usurpation de pseudo | Fournir `auth.author` d'un autre utilisateur au handshake (aucune preuve d'identité). | Confusion, spoofing, actions attribuées à tort. |
| Collision / squattage de pseudo | Se connecter avec un pseudo déjà utilisé pour bloquer ou perturber la présence dédoublonnée. | Présence trompeuse, gêne d'usage. |
| Accès au salon `staff` | Émettre `room:join` vers `staff` (ouvert en v2). | Lecture/exposition d'échanges supposés restreints. |
| Flood de messages | Envoyer massivement `message:send` sur un salon. | Bruit, dégradation UX/perf, déni de service applicatif. |
| Flood de connexions / sockets | Ouvrir de nombreuses connexions/onglets. | Pression mémoire/CPU, saturation. |
| Flood `typing` | Émettre `typing` en boucle (même si throttlé côté client). | Bruit réseau, charge serveur, indicateurs parasites. |
| Payload invalide / surdimensionné | Envoyer champs manquants, types faux, texte énorme. | Erreurs, consommation ressources si validation insuffisante. |
| XSS via contenu message/pseudo | Injecter HTML/JS dans pseudo ou texte affiché. | Exécution script côté victime si rendu non échappé. |
| Perte de confidentialité réseau | Intercepter trafic sans TLS. | Lecture/modification des messages en transit. |
| Absence d'audit/autorisation | Exploiter le fait qu'aucun rôle ni journal de sécurité n'existe. | Pas de traçabilité, contrôle d'accès impossible. |
| Déni par reconnexion/état volatile | Redémarrage serveur ou reconnexions répétées. | Perte d'historique/présence, confusion, messages manqués. |
| Replay/doublon hors fenêtre | Rejouer `clientMessageId` hors stratégie attendue ou varier l'id. | Doublons possibles selon fenêtre/implémentation. |
