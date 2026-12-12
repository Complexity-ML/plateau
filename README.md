# Plateau

Un seul canevas vivant où l'infrastructure cloud, les workflows d'automatisation et les agents IA sont des **cartes** que l'on pose, relie et déploie. Les cartes se rangent en **zones**, les **fils sont typés** et colorés, et chaque carte affiche son **coût estimé**.

Ce dépôt contient le MVP. Cette première version couvre les semaines 1 à 4 de la feuille de route : le canevas, les cartes, les fils typés, les zones, l'inspecteur, la sauvegarde et la collaboration en temps réel.

## Démarrer en une commande (Docker)

```bash
docker compose up --build
```

Puis ouvrir **http://localhost:8080** et cliquer sur « partir de l'exemple Tri des tickets de support ».

| Service    | Adresse                 | Rôle                                                |
|------------|-------------------------|-----------------------------------------------------|
| Plateau    | http://localhost:8080   | Serveur Rust : API, synchro Yjs, front compilé      |
| Postgres   | localhost:5432          | Projets et état des canevas                         |
| Temporal   | localhost:7233 (UI 8233) | Moteur d'exécution (branché aux semaines 5 à 8)     |

Pour tester la collaboration, ouvrez le même projet dans deux navigateurs : curseurs, cartes et réglages se synchronisent en direct.

## Développer sans Docker

Prérequis : Rust stable, Node 22, et un Postgres (le plus simple : `docker compose up -d postgres`).

```bash
# Terminal 1 : serveur Rust sur :8080
cargo run -p plateau-server

# Terminal 2 : front Vite sur :5173 (proxy /api et /ws vers :8080)
cd web && npm install && npm run dev
```

Variables utiles : `DATABASE_URL` (défaut `postgres://plateau:plateau@localhost:5432/plateau`), `PLATEAU_ADDR` (défaut `0.0.0.0:8080`), `PLATEAU_WEB_DIR` (dossier du front compilé à servir).

## Architecture

```
crates/
  plateau-core/     Rust · catalogue des cartes, types de fils, compatibilité, cartes pont, estimation de coût
  plateau-server/   Rust · Axum, Postgres (sqlx), salle Yjs par projet (yrs, protocole y-websocket)
web/                TypeScript · React, React Flow, Yjs
```

- **Une seule source de vérité en Rust.** Le catalogue, la compatibilité des fils et les coûts vivent dans `plateau-core`. Le front les lit via l'API, et les types sont générés en TypeScript avec `ts-rs` (`cargo test -p plateau-core` régénère `web/src/types/generated`).
- **Collaboration.** Le canevas est un document Yjs (maps `cards`, `wires`, `zones`). Le serveur Rust tient une salle par projet, parle le protocole `y-websocket` sur `/ws/{projet}` et sauvegarde l'état dans Postgres toutes les 2 secondes.
- **Fils typés.** Quatre types : Événement, Fichier, Table, Message d'agent. Relier deux types incompatibles affiche la raison et propose d'insérer la carte qui fait le pont (par exemple Événement → Table : une Base Postgres).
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
| WS      | `/ws/{id}`                     | Synchro Yjs du canevas                       |

## Feuille de route

- [x] **Semaines 1 à 4, le canevas** : cartes, fils typés, zones, inspecteur, sauvegarde, collaboration Yjs, coût estimé.
- [ ] **Semaines 5 à 8, l'exécution** : Temporal (SDK Rust), cartes de code Python et TypeScript en bac à sable, agent avec garde-fous, paquets et erreurs réels sur les fils. Le bouton « Aperçu du flux » n'est pour l'instant qu'une animation.
- [ ] **Semaines 9 à 12, le déploiement** : plan OpenTofu piloté par le serveur Rust, écart de coût avant validation, propositions avec rejeu.
- [ ] Connecteurs MCP avec `rmcp` : Plateau client MCP (outils = cartes) et serveur MCP en lecture.
- [ ] Phase 2 : moteur de rendu du canevas en Rust/WebAssembly.

Les prix du catalogue sont des estimations de départ, à recaler sur les grilles publiques des clouds.

## Licence

[Functional Source License 1.1, avenir Apache 2.0](LICENSE.md) (FSL-1.1-ALv2). Vous pouvez lire, modifier et utiliser Plateau, y compris en entreprise, sauf pour en faire un produit ou un service concurrent. Chaque version passe automatiquement sous licence Apache 2.0 deux ans après sa publication.
