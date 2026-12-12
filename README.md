# Plateau

Un seul canevas vivant où l'infrastructure cloud, les workflows d'automatisation et les agents IA sont des **cartes** que l'on pose, relie et déploie. Les cartes se rangent en **zones**, les **fils sont typés** et colorés, et chaque carte affiche son **coût estimé**.

Ce dépôt contient le MVP. Il couvre le canevas (cartes, fils typés, zones, inspecteur, sauvegarde, collaboration en temps réel) et l'**exécution réelle avec Temporal** : on clique sur « Exécuter » et les statuts, les paquets de données et les validations humaines apparaissent en direct sur les cartes. L'**automatisation bornée** est disponible en bêta.

## Démarrer en une commande (Docker)

```bash
docker compose up --build
```

Puis ouvrir **http://localhost:8080** et partir d'un des trois exemples :

- **Commandes sur mesure** : modifiez le montant et observez le passage en validation humaine à partir de 50 €. Aucun modèle requis.
- **Tri des tickets de support** : cliquez sur « ▶ Exécuter ». Le formulaire, la base, l'agent et la condition s'exécutent, puis la carte « Validation remboursement » attend : cliquez sur « Valider » pour que l'email parte (dans la boîte d'envoi, aucun envoi réel).
- **Nettoyage des ressources orphelines** (bêta) : cliquez sur « ▶ Exécuter ». Les suppressions passent par paliers (1, 1, puis 10, 10, puis tous). Une ressource piégée encore utilisée déclenche un incident : la suite s'arrête et la carte Bornes redescend d'un palier.

| Service    | Adresse                 | Rôle                                                |
|------------|-------------------------|-----------------------------------------------------|
| Plateau    | http://localhost:8080   | Serveur Rust : API, synchro Yjs, front compilé      |
| Postgres   | localhost:5432          | Projets et état des canevas                         |
| Temporal   | localhost:7233 (UI 8233) | Moteur d'exécution durable des flux                 |
| Caddy      | :80 et :443 (profil `https`) | HTTPS automatique, requis pour le connecteur MCP |

Pour tester la collaboration, ouvrez le même projet dans deux navigateurs : curseurs, cartes et réglages se synchronisent en direct.

## Construire un flux dynamique

Dans **Commandes sur mesure**, ouvrez le formulaire et changez le JSON d’essai. À 85 €, la commande attend une décision humaine. À 20 €, elle rejoint directement la boîte d’envoi simulée. La règle et les deux branches sont modifiables sur le canevas.

Toutes les cartes possèdent **Données à traiter**. Le champ vide conserve l’entrée complète. Choisissez un chemin dans les suggestions ou écrivez-le. Le sélecteur propose les champs observés sur les fils après exécution et ceux du JSON d’essai. Les chemins utilisent des points et des indices de tableau à partir de zéro.

| Chemin | Donnée au moment de l’exécution |
|---|---|
| `input.client.nom` | Champ du premier fil actif en entrée |
| `event.lignes.0` | Premier élément de la liste de la demande initiale |
| `cards.fields.out.total` | Champ de la sortie `out` de la carte `fields` déjà exécutée |

Dans les réglages proposant **Insérer une donnée**, utilisez par exemple `Commande {{event.commande}}` ou `{{input.nom}}`. Les références sont évaluées en une passe sur les valeurs de l’exécution en cours, avant la sélection des données à traiter. Un chemin absent interrompt la branche avec une erreur. Les consignes système, permissions, commandes cloud et seuils de sécurité restent fixes. Les estimations de coût sont calculées avant exécution.

**Sélection de champs** permet de transformer un événement en message sans IA. Chaque ligne associe un nom à un chemin relatif à l’entrée, par exemple `total = panier.total`. **Condition** accepte `==`, `!=`, `<`, `<=`, `>` et `>=`. On peut comparer deux champs avec `input.total >= input.seuil`.

### Zones dynamiques

Sélectionnez le titre d’une zone pour accéder à ses réglages. Sur un plateau sans zone, **Organiser en zones** regroupe les colonnes existantes en conservant la position des cartes et les fils. Les anciens canevas gardent leur organisation jusqu’à une action explicite.

- **Écoute du plateau** relie un déclencheur du projet à une carte de la zone avec une entrée Événement libre. Le lien en pointillé est calculé à chaque lancement. Plusieurs zones peuvent écouter la même source. Le filtre facultatif porte sur la demande initiale, par exemple `input.panier.total >= 50`. Une règle invalide ou un champ absent empêche le départ du flux. Les fils manuels restent indépendants du filtre.
- **Mission commune** ajoute une instruction à chaque agent de la zone en mode modèle. Les droits de consultation restent configurés sur chaque agent.
- **Mettre en pause** exclut la zone des prochains plans. Un déclencheur en pause est bloqué. Un traitement par paliers est refusé si la pause retire une étape de son contrôle.
- **Arrêter** signale l’arrêt du flux entier pour chaque exécution dont le plan inclut la zone, même si sa branche n’a pas encore été parcourue. Les exécutions déjà lancées avant la migration restent rattachées à leur zone de départ.
- L’inspecteur présente les dernières traces des cartes et les validations en attente. L’alerte de coût mensuel utilise le volume d’exécutions du plateau et ne limite pas la dépense réelle.

### Recevoir les données d’un site ou d’une messagerie

1. Définissez un jeton aléatoire dans `PLATEAU_INBOUND_TOKEN` sur le serveur. La réception est désactivée si le jeton est vide.
2. Sur une carte **Formulaire**, **Webhook** ou **Email entrant**, cochez **Accepter les événements externes** et copiez l’URL affichée.
3. Depuis le serveur de votre site ou un relais du fournisseur de messagerie, envoyez un POST à cette URL avec `Authorization: Bearer <jeton>`. Le corps est un objet JSON non vide ou un formulaire `application/x-www-form-urlencoded` de 64 Kio maximum. Les champs répétés deviennent des listes. Une réponse HTTP 202 fournit le `runId`.

Il faut configurer la transmission côté source. Plateau ne lit pas directement une boîte IMAP et ne découvre pas un formulaire en visitant sa page. Gardez le jeton hors des pages publiques et utilisez HTTPS hors de la machine locale. Le jeton protège seulement cette route. L’interface, la synchronisation et l’API de lancement manuel restent partagées. Réservez les données privées et les modèles payants à une instance isolée et à accès contrôlé.

### Déléguer une décision à un agent

Les nouvelles cartes Agent créées dans l’éditeur utilisent le modèle du serveur. L’exemple de tri et les anciennes cartes sans mode explicite conservent les règles locales. Pour utiliser un modèle, renseignez les variables de `.env.example` et redémarrez Plateau.

- `PLATEAU_LLM_PROJECT` contient l’UUID du seul projet autorisé, visible dans l’URL du projet.
- `PLATEAU_LLM_URL` contient l’URL complète d’un service compatible Chat Completions avec sortie JSON et appels d’outils. `PLATEAU_LLM_MODEL` indique le modèle et `PLATEAU_LLM_KEY` le jeton éventuel.
- Décrivez la mission et les champs attendus dans la carte. Pour une consultation facultative, sélectionnez une carte Postgres du projet. Le modèle peut rechercher une valeur exacte dans un champ de premier niveau des lignes déjà stockées par cette carte. Il reçoit au plus les trois dernières correspondances par recherche, sans accès SQL libre. Cette association est indépendante des fils d’exécution.
- Le serveur limite la boucle à 1–8 appels et 50 secondes. Il transmet au fournisseur l’entrée, le contexte et les lignes consultées. Le tarif affiché est une estimation, sans plafond financier. La réponse JSON peut alimenter une condition ou une validation humaine.

### Test d’intégration local

Depuis la racine, après `cargo build` et `npm ci` dans `web`, utilisez une base de test Postgres vide sur `127.0.0.1:35432` (base, utilisateur et mot de passe `plateau`) et Temporal de test sur `127.0.0.1:37233`. Lancez `node --experimental-strip-types web/tests/dynamic.mjs` avec Node 22.13+ ou plus récent. Le test démarre un serveur local et un modèle simulé sur les ports 38081 et 38082, puis crée un projet de test.

## Développer sans Docker

Prérequis : Rust 1.96 ou supérieur, `protoc` (paquet `protobuf-compiler`, pour le SDK Temporal), Node 22, Postgres et Temporal (le plus simple : `docker compose up -d postgres temporal`).

```bash
# Terminal 1 : serveur Rust sur :8080
cargo run -p plateau-server

# Terminal 2 : front Vite sur :5173 (proxy /api et /ws vers :8080)
cd web && npm install && npm run dev
```

Variables utiles : `DATABASE_URL` (défaut `postgres://plateau:plateau@localhost:5432/plateau`), `TEMPORAL_ADDRESS` (défaut `localhost:7233`), `PLATEAU_ADDR` (défaut `0.0.0.0:8080`), `PLATEAU_WEB_DIR` (dossier du front compilé à servir).

## Architecture

```
crates/
  plateau-core/     Rust · catalogue, types de fils, cartes pont, coût, plan d'exécution, bornes (paliers)
  plateau-server/   Rust · Axum, Postgres (sqlx), salle Yjs par projet (yrs), worker Temporal (engine/)
web/                TypeScript · React, React Flow, Yjs
```

- **Une seule source de vérité en Rust.** Le catalogue, la compatibilité des fils et les coûts vivent dans `plateau-core`. Le front les lit via l'API, et les types sont générés en TypeScript avec `ts-rs` (`cargo test -p plateau-core` régénère `web/src/types/generated`).
- **Collaboration.** Le canevas est un document Yjs (maps `cards`, `wires`, `zones`). Le serveur Rust tient une salle par projet, parle le protocole `y-websocket` sur `/ws/{projet}` et sauvegarde l'état dans Postgres toutes les 2 secondes.
- **Fils typés.** Quatre types : Événement, Fichier, Table, Message d'agent. Relier deux types incompatibles affiche la raison et propose d'insérer la carte qui fait le pont (par exemple Événement → Table : une Base Postgres).
- **Exécution.** « Exécuter » construit un plan (ordre topologique depuis le déclencheur) et démarre un workflow Temporal écrit en Rust. Chaque carte est une activité. Les statuts, les aperçus de données et les paquets sur les fils sont écrits dans le document Yjs (maps `live` et `runs`), donc tous les navigateurs ouverts les voient en direct. Les validations humaines et le bouton d'arrêt sont des signaux Temporal.
- **Ce qui est simulé dans le MVP.** Les cartes de code laissent passer les données (le bac à sable arrive ensuite), la démo de tri utilise des règles locales, le mode modèle demande une configuration serveur, Email et Slack écrivent dans une boîte d'envoi au lieu d'envoyer, et les cartes cloud agissent sur un inventaire simulé de 48 ressources.
- **Zoom sémantique.** Au zoom arrière, chaque zone devient un bloc avec son nombre de cartes et son coût, et les fils entre zones se fondent en faisceaux.

### API

| Méthode | Route                          | Rôle                                         |
|---------|--------------------------------|----------------------------------------------|
| GET     | `/api/health`                  | État du serveur et de la base                |
| GET     | `/api/catalog`                 | Cartes, types de fils, familles              |
| GET     | `/api/wires/check?from=&to=`   | Compatibilité d'un fil et carte pont         |
| GET/POST| `/api/projects`                | Lister et créer des projets                  |
| GET     | `/api/projects/{id}/canvas`    | Instantané JSON du canevas                   |
| GET     | `/api/projects/{id}/cost?runs=`| Coût estimé par carte, par zone et total     |
| PATCH   | `/api/projects/{id}`           | Activer la bêta `{ "betaBounded": true }`    |
| GET     | `/api/engine`                  | Moteur Temporal connecté ou non              |
| POST    | `/api/projects/{id}/runs`      | Exécuter `{ "trigger", "payload" }`          |
| POST    | `/api/projects/{id}/runs/{run}/decision` | Valider ou refuser `{ "cardId", "approved" }` |
| POST    | `/api/projects/{id}/stop`      | Arrêter le projet ou une zone `{ "zoneId" }` |
| GET/POST| `/api/projects/{id}/sandbox[/reset]` | Inventaire cloud simulé                |
| POST    | `/api/projects/{id}/bounds/{carte}/reset` | Remettre une carte Bornes au palier 1 |
| WS      | `/ws/{id}`                     | Synchro Yjs du canevas et des traces         |

## Connecter Plateau à Claude ou ChatGPT (MCP)

Plateau est aussi un **serveur MCP distant** (`/mcp`, transport Streamable HTTP, SDK Rust `rmcp`). On l'ajoute comme connecteur personnalisé dans Claude ou ChatGPT, puis on se connecte avec son **compte Plateau** (OAuth 2.1 : enregistrement dynamique du client, PKCE S256, jetons renouvelés). Aucune clé API de modèle : c'est l'abonnement Claude ou ChatGPT de l'utilisateur qui fait tourner le modèle.

1. Mettre Plateau derrière HTTPS (obligatoire pour les connecteurs). Copier `.env.example` en `.env`, régler le domaine, puis `docker compose --profile https up -d --build`. Caddy obtient le certificat tout seul. Sans nom de domaine, `sslip.io` en donne un à partir de l'IP.
2. Dans Claude : Paramètres → Connecteurs → Ajouter un connecteur personnalisé → URL `https://<domaine>/mcp`. Dans ChatGPT : mode développeur, puis créer un connecteur avec la même URL et l'authentification OAuth.
3. Se connecter (ou créer un compte Plateau) sur la page qui s'ouvre et autoriser l'accès.

| Outil | Rôle |
|-------|------|
| `list_projects`, `get_project` | Projets, zones, cartes, réglages, fils, déclencheurs |
| `get_status` | Statut de chaque carte, erreurs, bornes, exécutions récentes, propositions en attente |
| `get_costs`, `get_cloud_inventory` | Coûts estimés, inventaire cloud (simulé en bêta) |
| `propose_run`, `get_proposal` | Proposer une exécution et suivre son sort |
| `stop_runs` | Arrêter tout de suite les exécutions d'un projet ou d'une zone |

**Garde-fous.** L'assistant ne lance rien lui-même : `propose_run` affiche la proposition en haut du canevas, et un humain clique sur « Approuver et exécuter » ou « Refuser ». Une fois lancé, le flux reste soumis à ses cartes Validation humaine et à l'automatisation bornée. Seul l'arrêt est immédiat.

## Comptes et accès

L'interface web, l'API et la synchronisation du canevas demandent une connexion : email et mot de passe, ou « Continuer avec Google / GitHub » quand leurs identifiants OAuth sont fournis (voir `.env.example`, URL de retour `<PLATEAU_PUBLIC_URL>/auth/<google|github>/callback`). Un compte Google ou GitHub est relié à un compte existant par son email vérifié.

- Chaque projet appartient au compte qui l'a créé et reste **privé** par défaut. Un projet **démo** est ouvert à tous les comptes connectés. Les projets créés avant les comptes deviennent des démos.
- `PLATEAU_ADMIN_EMAIL` crée l'administrateur au premier démarrage, avec un mot de passe provisoire affiché une seule fois dans les journaux. L'admin voit tous les projets et gère les comptes depuis l'accueil.
- `PLATEAU_INVITE_CODE` réserve la création de comptes à ceux qui ont le code.
- Le connecteur MCP n'expose que les projets visibles par le compte qui l'a autorisé.

## Automatisation bornée (bêta)

À activer par projet (case « Automatisation bornée » en haut du canevas). Elle ajoute quatre cartes :

- **Inventaire cloud** : liste les ressources (orphelines ou toutes).
- **Bornes** : fait passer les éléments par paliers, par exemple `1, 10, tous`. Après N séquences réussies d'affilée, le palier s'élargit. Entre deux séquences, Plateau observe quelques secondes.
- **Commandes cloud** : taguer, arrêter ou supprimer, sans IA, comme une manette.
- **Vérification** : point d'arrêt après chaque séquence (rien d'utilisé touché, taux d'erreur maximal).

Un incident arrête la suite et, selon le réglage, redescend d'un palier ou repasse en validation humaine. La carte Bornes affiche le palier, le compteur de confiance et les incidents. Chaque zone en cours d'exécution a un bouton « Arrêter ». Les paliers sont fixes dans le MVP.

## Feuille de route

- [x] **Semaines 1 à 4, le canevas** : cartes, fils typés, zones, inspecteur, sauvegarde, collaboration Yjs, coût estimé.
- [x] **Semaines 5 à 8, l'exécution (partie 1)** : workflows Temporal en Rust, statuts et paquets réels sur les fils, validations humaines, bouton d'arrêt, rejeu, automatisation bornée en bêta.
- [ ] **Semaines 5 à 8, l'exécution (partie 2)** : cartes de code Python et TypeScript en bac à sable, plafond financier du modèle, vrais envois Email et Slack avec identifiants.
- [ ] **Semaines 9 à 12, le déploiement** : plan OpenTofu piloté par le serveur Rust, écart de coût avant validation, propositions avec rejeu.
- [x] Plateau serveur MCP (`rmcp`) avec OAuth : connecteur Claude et ChatGPT, actions validées par un humain.
- [ ] Plateau client MCP : les outils d'autres serveurs MCP deviennent des cartes, avec garde-fous.
- [x] Projets par compte, connexion à l'interface web.
- [ ] Phase 2 : moteur de rendu du canevas en Rust/WebAssembly.

Les prix du catalogue sont des estimations de départ, à recaler sur les grilles publiques des clouds.

## Licence

[Functional Source License 1.1, avenir Apache 2.0](LICENSE.md) (FSL-1.1-ALv2). Vous pouvez lire, modifier et utiliser Plateau, y compris en entreprise, sauf pour en faire un produit ou un service concurrent. Chaque version passe automatiquement sous licence Apache 2.0 deux ans après sa publication.
