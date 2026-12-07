# Scan de pièces justificatives

Application mobile (iOS et Android) et backend pour **ingérer une seule fois** toute pièce justificative de l'entreprise : factures d'achat et de vente, notes de frais, relevés bancaires, bulletins de paie, contrats, documents juridiques et administratifs. Le backend extrait les données, les contrôle, puis les **distribue à tous les outils** (ERP, SIRH, GED, outil juridique, data platform). L'utilisateur consulte et exporte les données en JSON et en CSV.

Ce dépôt suit le dossier d'architecture et les maquettes Claude Design du projet.

```
mobile/    App Expo (SDK 58, React Native, Expo Router, TypeScript)
backend/   API FastAPI + worker Python (pipeline d'extraction, contrôles, distribution)
openapi.json   Contrat d'API, source des types TypeScript de l'app
```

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

Pour qu'un téléphone envoie ses fichiers au backend local, démarrez celui-ci avec `PUBLIC_BASE_URL=http://<IP-du-poste>:8000` : les URL d'envoi signées pointent vers cette adresse.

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

Côté app : `EXPO_PUBLIC_ENTRA_TENANT_ID`, `EXPO_PUBLIC_ENTRA_CLIENT_ID`, `EXPO_PUBLIC_API_SCOPE`, avec la redirection `scanpieces://auth` déclarée dans l'inscription d'application Entra.

## Tests et contrôles

```bash
cd backend && ruff check app tests && pytest -q    # 11 tests : règles, API, Factur-X, paie, droits d'accès
cd mobile && npm run check                          # TypeScript + ESLint
```

La CI GitHub Actions lance ces deux jobs et vérifie que `openapi.json` et les types TypeScript générés sont à jour (`npm run gen:api` après tout changement d'API).

## Avant la production

- Remplacer `create_all` par des migrations Alembic.
- Notifications push de fin de traitement (Expo Push ou Notification Hubs).
- Connecteurs réels ERP, SIRH, GED et outil juridique, abonnés à Event Grid.
- Analyseurs Azure Content Understanding pour la paie scannée, les contrats et le juridique, à comparer en PoC sur le jeu d'évaluation.
- Infrastructure en Bicep ou Terraform : Container Apps, PostgreSQL, Blob avec immutabilité, Service Bus, Event Grid, Key Vault, endpoints privés.
- Validation fiscale et CAC du circuit de numérisation avant toute destruction d'originaux papier.
