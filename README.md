# Scan de pièces justificatives

Application mobile (iOS et Android), application web et backend pour **ingérer une seule fois** toute pièce justificative de l'entreprise : factures d'achat et de vente, notes de frais, relevés bancaires, bulletins de paie, contrats, documents juridiques et administratifs. Le backend extrait les données, les contrôle, puis les **distribue à tous les outils** (ERP, SIRH, GED, outil juridique, data platform). L'utilisateur consulte et exporte les données en JSON et en CSV.

Ce dépôt suit le dossier d'architecture et les maquettes Claude Design du projet.

```
mobile/          App Expo (SDK 58, React Native, Expo Router, TypeScript)
web/             App web React + Vite (poste de travail : revue, import en lot, centre documentaire)
desktop/         App de bureau Tauri (Windows, macOS) : l'app web + dossiers surveillés, zone de notification
packages/core/   Code partagé par les deux apps : client API, types OpenAPI, formatage, libellés
backend/         API FastAPI + worker Python (pipeline d'extraction, contrôles, distribution)
openapi.json     Contrat d'API, source des types TypeScript partagés
```

Les deux apps parlent au **même backend** avec les mêmes droits : une pièce scannée sur le téléphone se valide depuis le poste, et inversement.

## Ce qui fonctionne

| Écran | Fonction |
| --- | --- |
| Connexion | Entra ID (SSO, PKCE) ou mode démonstration avec 3 profils : comptabilité, RH, juridique |
| Mes pièces | Liste filtrée par famille et par statut, recherche, pièces en attente d'envoi hors ligne |
| Scan | Scanner natif (VisionKit sur iOS, ML Kit sur Android) : détourage, plusieurs pages, aperçu, choix de la famille |
| Import | PDF et images depuis les fichiers du téléphone ; Factur-X lu sans OCR ; doublons signalés |
| Détail | Champs extraits avec leur confiance, champs douteux en saisie, contrôles, validation |
| Aperçu | Pages en grand, zoom, zones extraites superposées (vert = sûr, orange = à vérifier) |
| Données | Onglets Tableau (CSV), JSON, Lignes (lignes de facture ou opérations bancaires) |
| Export | export.json, documents.csv, lines.csv ; CSV « Excel français » ou RFC 4180 ; partage natif |
| Parcours | Identifiant unique, version, confidentialité, conservation, envoi vers chaque outil, historique |

### App web

| Écran | Fonction |
| --- | --- |
| Pièces | Tableau filtrable (famille, statut, période, recherche), sélection multiple, validation en lot, export ZIP (JSON + CSV) |
| Centre documentaire | Dossiers virtuels par domaine, par tiers ou par période, dossiers intelligents (à valider, attestations qui expirent, préavis de contrat, doublons), aperçu latéral. Une pièce existe une seule fois ; les dossiers sont des vues |
| À valider | File de revue, visionneuse avec zoom et zones lues, champs signalés éditables, changement de famille, confirmation de doublon, raccourcis clavier (`J`/`K`, `E`, `Z`, `Ctrl`+`Entrée`) |
| Importer | Glisser-déposer de PDF et d'images, envoi en parallèle, suivi de l'extraction, Factur-X signalé |
| Import de paie (RH) | Export du logiciel de paie + bulletins PDF, contrôle export ↔ PDF, validation du lot |
| Détail | Onglets Champs, Données (JSON, CSV pièce, CSV lignes, copie et téléchargement) et Parcours (diffusion vers chaque outil, historique) |

Côté backend, le pipeline suit 9 étapes : préparation (PDF unique, aperçus, empreinte SHA-256, doublons), raccourci Factur-X, classification, sensibilité et rétention, extraction, normalisation (règles puis LLM), contrôles, décision, publication.

- **Contrôles** : HT + TVA = TTC, taux de TVA français, somme des lignes, SIREN (Luhn), n° de TVA intracommunautaire, IBAN (modulo 97), dates, solde de relevé, net de paie, doublons par empreinte et par clé métier.
- **Confidentialité** : 5 niveaux, filtrés côté serveur. Une pièce de paie n'est visible que des RH, jamais dans les listes ou les exports des autres profils.
- **Paie en lot** : `POST /v1/imports/payroll` reçoit les PDF du logiciel de paie et son export structuré. L'export fait foi, le PDF est contrôlé contre lui, et aucun LLM ne touche ces données.
- **Distribution** : un événement CloudEvents par changement, puis un envoi vers chaque outil concerné par la famille. La première distribution n'a lieu qu'après une validation humaine ; une correction sur une pièce déjà validée diffuse la nouvelle version à tous les outils.

Les familles **achats, notes de frais et banque** ont une extraction réelle avec Azure. Les autres (ventes, paie scannée, contrats, juridique, administratif) sont en **mode simulé**, toujours soumis à revue, en attendant leur jalon de qualité (voir la roadmap du dossier d'architecture).

## Démarrage rapide (sans Azure)

### Backend

```bash
docker compose up --build             # PostgreSQL + API (port 8000) + worker
# ou, sans Docker :
cd backend && python -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"
INLINE_WORKER=true uvicorn app.main:app --reload    # SQLite, traitement dans le processus API
```

Documentation interactive de l'API : http://localhost:8000/docs

### App mobile

Le scanner de documents est un module natif : l'app ne tourne pas dans Expo Go, il faut un **development build**.

```bash
cd mobile
npm install
cp .env.example .env                  # EXPO_PUBLIC_API_URL=http://<IP-du-poste>:8000
npx expo run:android                  # ou npx expo run:ios (macOS)
# ou dans le cloud : npx eas-cli@latest build --profile development --platform android
```

### App web

```bash
cd web
npm install
cp .env.example .env                  # VITE_API_URL=http://localhost:8000
npm run dev                           # http://localhost:5173
```

`docker compose up --build` sert aussi l'app web sur http://localhost:5173.

### Installer l'app sur le poste (Windows, macOS)

L'app web s'installe comme une application de bureau, sans magasin d'applications ni installeur : dans **Edge** ou **Chrome**, bouton « Installer l'application » en bas du menu (ou icône d'installation dans la barre d'adresse). Sur macOS avec Safari : Fichier › Ajouter au Dock. Elle s'ouvre alors dans sa propre fenêtre et se met à jour toute seule à chaque nouveau déploiement.

| Fonction | Détail |
| --- | --- |
| Fenêtre et icône | Menu Démarrer, barre des tâches, Dock, Alt+Tab |
| Raccourcis | Clic droit sur l'icône : À valider, Importer, Centre documentaire |
| Badge | Nombre de pièces à valider sur l'icône (Edge, Chrome, Safari) |
| Ouvrir avec | Clic droit sur un PDF ou une photo › Ouvrir avec › Pièces justificatives : la pièce part dans le circuit d'import (Edge, Chrome) |
| Hors ligne | L'app s'ouvre sans réseau, sur le dernier profil connu, et indique que le serveur est injoignable. Aucune pièce ni donnée n'est mise en cache sur le poste : seuls le code et les icônes le sont |

Pour la déployer sur tout un parc : stratégie Intune / GPO Edge `WebAppInstallForceList` avec l'URL du site (installation silencieuse pour les utilisateurs ciblés).

Le service worker (`web/public/sw.js`) est désactivé dans le build de démo. Après un changement de sa logique de cache, incrémenter `VERSION` en tête du fichier.

**Démo sans backend** : `npm run dev:demo` (ou `npm run build:demo`, sortie dans `dist-demo/`) remplace l'API par une version simulée dans le navigateur (`web/src/demo/`), avec une trentaine de pièces fictives et les mêmes règles de droits et de validation. Ce code n'est jamais inclus dans le build normal.

Pour qu'un téléphone envoie ses fichiers au backend local, démarrez celui-ci avec `PUBLIC_BASE_URL=http://<IP-du-poste>:8000` : les URL d'envoi signées pointent vers cette adresse.

### App de bureau (Tauri)

L'app de bureau affiche l'**app web déployée** dans une fenêtre native et y ajoute ce qu'un navigateur ne sait pas faire. La connexion Entra ID et tous les appels d'API restent ceux de l'app web, avec le jeton de l'utilisateur ; la partie native ne fait que trouver les fichiers et en transmettre le contenu.

| Fonction | Détail |
| --- | --- |
| Dossiers surveillés | Dossier réseau du copieur, Téléchargements, dossier de pièces jointes… Chaque PDF ou photo déposé part dans le circuit (canal « Dossier surveillé »), avec la famille choisie pour le dossier. Le fichier est envoyé une fois son écriture terminée, une seule fois par contenu (empreinte SHA-256), puis laissé en place ou déplacé dans un sous-dossier `Envoyées`. Événements du système de fichiers + nouveau passage chaque minute pour les partages réseau |
| Zone de notification | Fermer la fenêtre garde l'app active ; menu : ouvrir, nombre de pièces à valider, pause de la surveillance, quitter |
| Ouvrir avec | PDF, JPEG, PNG associés à l'app ; si elle tourne déjà, le fichier lui est transmis (instance unique) et arrive dans Importer |
| Démarrage avec la session | Option dans « Dossiers surveillés » ; l'app démarre réduite |
| Notifications | « 3 pièces envoyées depuis les dossiers surveillés » |

Sécurité : seule l'origine de l'app web configurée peut appeler les commandes natives, et la page ne peut lire que les fichiers en attente d'envoi ou ouverts avec l'app, jamais le reste du disque.

```bash
cd desktop
npm install
PIECES_APP_URL=http://localhost:5173 npm run dev     # l'app web doit tourner (npm run dev dans web/)
cd src-tauri && cargo test                           # registre des fichiers et surveillance
```

**Adresse de l'app web** : fixée au build par `PIECES_APP_URL` (variable de dépôt du même nom pour la CI). Le service informatique peut la changer sans recompiler en renseignant `app_url` dans `state.json`, dans le dossier de données de l'app (`%APPDATA%\fr.scanpieces.desktop` sous Windows, `~/Library/Application Support/fr.scanpieces.desktop` sous macOS), ou par la variable d'environnement `PIECES_APP_URL`.

**Installeurs** : le workflow « App de bureau » (onglet Actions, ou tag `desktop-v*`) produit le `.msi` et le `.exe` Windows et le `.dmg` macOS. Ils ne sont pas signés : avant une diffusion large, ajouter un certificat de signature de code (Windows) et un compte Apple Developer avec notarisation (macOS), sinon SmartScreen et Gatekeeper avertissent l'utilisateur. Le `.msi` se déploie par Intune.

## Passer sur Azure

Chaque brique bascule indépendamment par variable d'environnement (voir `backend/.env.example`). Toutes passent par l'**identité managée** (`DefaultAzureCredential`) : aucune clé n'est stockée dans le code.

| Variable | Local | Azure |
| --- | --- | --- |
| `AUTH_MODE` | `dev` | `entra` + `ENTRA_TENANT_ID`, `ENTRA_AUDIENCE` |
| `STORAGE_BACKEND` | `local` (URL signées HMAC) | `azure` (Blob Storage, SAS de délégation utilisateur) |
| `QUEUE_BACKEND` | `db` (table `jobs`, `SKIP LOCKED`) | `servicebus` |
| `EXTRACTOR` | `mock` | `azure` (Document Intelligence v4.0) |
| `LLM` | `none` | `azure_openai` (déploiement Data Zone UE, sorties structurées) |
| `EVENTS_BACKEND` | `local` (connecteurs simulés) | `eventgrid` (CloudEvents ; les connecteurs confirment via `POST /v1/documents/{id}/deliveries/{target}`) |

Côté app mobile : `EXPO_PUBLIC_ENTRA_TENANT_ID`, `EXPO_PUBLIC_ENTRA_CLIENT_ID`, `EXPO_PUBLIC_API_SCOPE`, avec la redirection `scanpieces://auth` déclarée dans l'inscription d'application Entra.

Côté app web : `VITE_ENTRA_TENANT_ID`, `VITE_ENTRA_CLIENT_ID`, `VITE_API_SCOPE`, avec l'URL du site déclarée comme redirection de type **SPA** dans la même inscription d'application. L'app web se déploie sur **Azure Static Web Apps** (`web/public/staticwebapp.config.json` gère les routes) ou en conteneur nginx (`web/Dockerfile`). Deux réglages à faire côté Azure :

- `CORS_ORIGINS` de l'API : l'adresse exacte du site web (et non `*`).
- Règle CORS du compte de stockage Blob : autoriser `PUT` et `GET` depuis cette même adresse, car le navigateur envoie les fichiers directement au Blob avec l'URL signée.

## Tests et contrôles

```bash
cd backend && ruff check app tests && pytest -q    # 15 tests : règles, API, Factur-X, paie, droits, centre documentaire
cd mobile && npm run check                          # TypeScript + ESLint
cd web && npm run check && npm run build            # TypeScript + ESLint + build
cd desktop/src-tauri && cargo test && cargo clippy   # app de bureau
```

La CI GitHub Actions lance ces trois jobs et vérifie que `openapi.json` et les types partagés sont à jour. Après tout changement d'API : `cd packages/core && npm run gen:api`.

## Avant la production

- Remplacer `create_all` par des migrations Alembic.
- Pagination serveur du centre documentaire au-delà de quelques milliers de pièces par dossier.
- Notifications push de fin de traitement (Expo Push ou Notification Hubs).
- Connecteurs réels ERP, SIRH, GED et outil juridique, abonnés à Event Grid.
- Analyseurs Azure Content Understanding pour la paie scannée, les contrats et le juridique, à comparer en PoC sur le jeu d'évaluation.
- Infrastructure en Bicep ou Terraform : Container Apps, PostgreSQL, Blob avec immutabilité, Service Bus, Event Grid, Key Vault, endpoints privés.
- Validation fiscale et CAC du circuit de numérisation avant toute destruction d'originaux papier.
