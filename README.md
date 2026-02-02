# AUTODEAL — Ingestion Live des Annonces Automobiles

POC d'ingestion temps reel d'annonces automobiles depuis **LeBonCoin**, via **Apify** (scraping) et **Supabase** (stockage).

Le script Node.js scrape en continu les dernieres annonces voitures de LeBonCoin, les normalise et les stocke dans une base PostgreSQL (Supabase). Chaque cycle recupere de nouvelles annonces, et les doublons sont geres automatiquement via upsert.

## Architecture

```
┌──────────────────────────────────┐
│   scrape.js (Node.js)            │
│   Boucle de scraping continu     │
└──────────────┬───────────────────┘
               │ HTTP POST
               ▼
┌──────────────────────────────────┐
│   Supabase Edge Function         │
│   ingest-apify                   │
│   (trigger Apify + normalise     │
│    + upsert en base)             │
└──────┬───────────────┬───────────┘
       │               │
       ▼               ▼
┌────────────┐  ┌──────────────┐
│   Apify    │  │   Supabase   │
│  (scrape   │  │  PostgreSQL  │
│  LeBonCoin)│  │  (listings)  │
└────────────┘  └──────────────┘
```

## Structure du projet

```
.
├── scrape.js                                    # Script Node.js de scraping continu
├── package.json
├── .env                                         # Variables d'environnement (non commite)
├── .env.example                                 # Template des variables
├── listings.json                                # Export JSON auto-genere a chaque cycle
└── supabase/
    ├── config.toml
    ├── migrations/
    │   └── 20260202000000_create_listings.sql   # Schema BDD + triggers
    └── functions/
        ├── _shared/
        │   ├── types.ts                         # Types partages
        │   ├── supabase-client.ts               # Client Supabase
        │   └── ingestion-logger.ts              # Logging des ingestions
        └── ingest-apify/index.ts                # Edge Function (Apify -> Supabase)
```

## Prerequis

- [Node.js](https://nodejs.org/) >= 18
- [Supabase CLI](https://supabase.com/docs/guides/cli)
- Un projet [Supabase](https://supabase.com)
- Un compte [Apify](https://apify.com) avec acces a l'actor `3x1t/leboncoin-vehicle-scraper`

## Installation

1. **Cloner le repo :**
   ```bash
   git clone https://github.com/ChukyFredj/Ingestion-Live-des-Annonces-Automobiles.git
   cd Ingestion-Live-des-Annonces-Automobiles
   ```

2. **Installer les dependances :**
   ```bash
   npm install
   ```

3. **Configurer les variables d'environnement :**
   ```bash
   cp .env.example .env
   ```
   Remplir le `.env` avec :
   - `SUPABASE_URL` — URL de votre projet Supabase
   - `SUPABASE_SERVICE_ROLE_KEY` — Cle service_role (Dashboard > Settings > API)
   - `APIFY_API_TOKEN` — Token API Apify (Dashboard > Settings > Integrations)

4. **Lier le projet Supabase et appliquer la migration :**
   ```bash
   npx supabase link --project-ref <votre-project-ref>
   npx supabase db push
   ```

5. **Configurer le secret Apify sur Supabase :**
   ```bash
   npx supabase secrets set APIFY_API_TOKEN=<votre-token-apify>
   ```

6. **Deployer la Edge Function :**
   ```bash
   npx supabase functions deploy ingest-apify
   ```

## Utilisation

### Scraping continu (mode principal)

```bash
npm start
```

Le script va :
- Scraper 50 nouvelles annonces LeBonCoin a chaque cycle
- Afficher les statistiques et les dernieres annonces dans le terminal
- Exporter toutes les annonces dans `listings.json`
- Attendre 5 minutes puis recommencer
- **Ctrl+C** pour arreter proprement

### Scraping avec filtres

```bash
# Que les BMW
npm start -- --make BMW

# Audi de moins de 30 000 EUR
npm start -- --make AUDI --max-price 30000

# Diesel, entre 2020 et 2024, moins de 100 000 km
npm start -- --fuel Diesel --min-year 2020 --max-year 2024 --max-km 100000

# Mercedes a Toulouse
npm start -- --make MERCEDES-BENZ --city Toulouse

# Combiner plusieurs filtres
npm start -- --make RENAULT --fuel Essence --max-price 15000 --min-year 2018
```

Filtres disponibles :

| Flag | Description | Exemple |
|------|-------------|---------|
| `--make` | Marque | `BMW`, `RENAULT`, `MERCEDES-BENZ` |
| `--model` | Modele | `Golf`, `308`, `Classe C` |
| `--min-price` | Prix minimum (EUR) | `5000` |
| `--max-price` | Prix maximum (EUR) | `30000` |
| `--min-year` | Annee minimum | `2018` |
| `--max-year` | Annee maximum | `2024` |
| `--fuel` | Carburant | `Diesel`, `Essence`, `Electrique` |
| `--transmission` | Boite de vitesses | `Automatic`, `Manual` |
| `--min-km` | Kilometrage minimum | `0` |
| `--max-km` | Kilometrage maximum | `100000` |
| `--city` | Ville | `Paris`, `Lyon`, `Toulouse` |

### Afficher les annonces en base

```bash
npm run show
```

### Nettoyer les donnees demo

```bash
npm run clean
```

## Configuration

Variables disponibles dans `.env` :

| Variable | Description | Defaut |
|----------|-------------|--------|
| `SUPABASE_URL` | URL du projet Supabase | (obligatoire) |
| `SUPABASE_SERVICE_ROLE_KEY` | Cle service_role | (obligatoire) |
| `APIFY_API_TOKEN` | Token API Apify | (obligatoire) |
| `SCRAPE_LIMIT` | Nombre d'annonces par cycle | `50` |
| `SCRAPE_INTERVAL_MIN` | Intervalle entre les cycles (minutes) | `5` |

## Base de donnees

### Table `listings`

| Champ | Type | Description |
|-------|------|-------------|
| `external_id` | TEXT UNIQUE | ID source (ex: `lbc_3138261920`) |
| `source` | TEXT | Plateforme (`leboncoin`) |
| `title` | TEXT | Titre de l'annonce |
| `price` | NUMERIC | Prix en EUR |
| `price_history` | JSONB | Historique des changements de prix |
| `mileage` | INTEGER | Kilometrage |
| `year` | INTEGER | Annee de premiere immatriculation |
| `make` | TEXT | Marque (BMW, RENAULT, ...) |
| `model` | TEXT | Modele |
| `fuel_type` | TEXT | Carburant |
| `transmission` | TEXT | Boite de vitesses |
| `location` | JSONB | Ville, code postal, pays |
| `images` | TEXT[] | URLs des photos |
| `seller_type` | TEXT | `pro` ou `private` |
| `is_active` | BOOLEAN | Annonce encore en ligne |

Le trigger `track_price_change` enregistre automatiquement l'ancien prix dans `price_history` a chaque mise a jour.

### Table `ingestion_logs`

Suivi de chaque execution : source, statut, nombre d'annonces traitees/inserees.

## Stack technique

- **Node.js** — Script de scraping continu
- **Supabase Edge Functions** (Deno) — Orchestration Apify + normalisation + upsert
- **Supabase PostgreSQL** — Stockage des annonces
- **Apify** — Scraping LeBonCoin (actor `3x1t/leboncoin-vehicle-scraper`)
