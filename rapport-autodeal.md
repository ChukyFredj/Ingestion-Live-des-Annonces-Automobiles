# Rapport de Recherche Technique
## Mission AUTODEAL — Ingestion Live des Annonces Automobiles

**Date :** 02 Février 2026  
**Durée estimée de recherche :** 1h30  
**Stack cible :** React + TypeScript + Supabase (via Lovable)

---

## 1. Résumé Exécutif

Ce rapport présente les solutions d'ingestion de données automobiles pour alimenter la plateforme AUTODEAL. Les solutions sont classées par ordre de priorité : APIs officielles, agrégateurs, puis scraping.

**Recommandation principale :** Utiliser une approche hybride combinant :
1. **Mobile.de Search API** (Allemagne) — seule API officielle de lecture disponible
2. **Carapis ou Apify** pour les marchés sans API (France, Belgique, Suisse)

---

## 2. Analyse des APIs Officielles

### 2.1 Mobile.de (Allemagne) ✅ RECOMMANDÉ

| Critère | Détail |
|---------|--------|
| **Type** | API REST officielle |
| **Accès** | Search API + Seller API |
| **Couverture** | Allemagne, Italie (automobile.it) |
| **Documentation** | https://services.mobile.de/docs/search-api.html |
| **Authentification** | HTTP Basic Auth |
| **Format** | JSON / XML |

**Fonctionnalités Search API :**
- Recherche par marque, modèle, prix, kilométrage
- Filtres avancés (carburant, transmission, couleur)
- Pagination complète
- Détails complets des annonces

**Accès :** Contacter le support Mobile.de pour obtenir un API-Account. Les dealers ont accès via leur Dealer-Area.

**Exemple d'appel :**
```
GET https://services.mobile.de/search-api/search?classification=refdata/classes/Car/makes/AUDI/models/A4
Accept: application/vnd.de.mobile.api+json
```

### 2.2 AutoScout24 ⚠️ ACCÈS RESTREINT

| Critère | Détail |
|---------|--------|
| **Type** | API partenaires uniquement |
| **Accès** | Whitelist IP obligatoire |
| **Couverture** | 18 pays européens |
| **Documentation** | https://listing-creation.api.autoscout24.com/docs |

**Problème :** AutoScout24 ne propose pas d'API publique de lecture. L'API est réservée aux partenaires avec contrat (dealers, intégrateurs). L'accès nécessite une whitelist IP, ce qui complique le développement.

**Alternative :** Utiliser Carapis ou Apify (voir section 4).

### 2.3 LeBonCoin (France) ❌ AUCUNE API

| Critère | Détail |
|---------|--------|
| **API publique** | Non disponible |
| **Protection** | DataDome, Cloudflare |
| **Partenariats** | Réservés aux gros acteurs (via contrat) |

**Contexte légal :** LeBonCoin a gagné un procès contre Entreparticuliers.com (2021) pour scraping massif. Le scraping direct est risqué.

**Solutions alternatives :**
- Lobstr.io (API payante ~50€/mois)
- Apify actors (voir section 4)

### 2.4 La Centrale (France) ⚠️ API PRO UNIQUEMENT

| Critère | Détail |
|---------|--------|
| **Type** | API B2B pour diffusion |
| **Accès** | Partenaires pro uniquement |
| **Contact** | https://offre-pro.lacentrale.fr/ |

La Centrale propose des flux EDI pour les concessionnaires, mais pas d'API de lecture publique.

### 2.5 L'Argus (France) ✅ API DISPONIBLE

| Critère | Détail |
|---------|--------|
| **Documentation** | https://developer.largus.fr/ |
| **Type** | Cotations et données véhicules |

Utile pour le scoring et la valorisation, mais ne fournit pas d'annonces.

---

## 3. Agrégateurs Multi-Plateformes

### 3.1 MarketCheck ⚠️ USA/UK UNIQUEMENT

| Critère | Détail |
|---------|--------|
| **Couverture** | USA, Canada, UK |
| **Prix** | $0 (500 calls/mois) → $299+/mois |
| **Documentation** | https://docs.marketcheck.com |
| **Données** | Inventaires dealers, VIN decode, historique prix |

**Limitation majeure :** Pas de couverture Europe continentale (France, Allemagne, Belgique, Suisse).

### 3.2 Carapis ✅ RECOMMANDÉ POUR EUROPE

| Critère | Détail |
|---------|--------|
| **Couverture** | 25+ marchés (Mobile.de, AutoScout24, etc.) |
| **Type** | Parsers avec anti-détection |
| **Documentation** | https://docs.carapis.com |
| **SLA** | 99.9% uptime |

**Marchés couverts :**
- Allemagne : Mobile.de, AutoScout24.de
- France : (via parsing)
- Suisse : AutoScout24.ch
- Europe : AutoScout24 multi-pays

**Exemple d'intégration :**
```javascript
const response = await axios.post(
  'https://api.carapis.com/v1/parsers/mobile.de/search',
  {
    query: 'BMW 3er 2020',
    max_price: 40000,
    fuel_type: 'diesel',
    location: 'Berlin',
  },
  { headers: { Authorization: 'Bearer YOUR_API_KEY' } }
);
```

### 3.3 Auto-API.com

| Critère | Détail |
|---------|--------|
| **Couverture** | Mobile.de |
| **Fonctionnalités** | /changes endpoint pour tracking temps réel |
| **URL** | https://auto-api.com/mobile-de |

Offre un endpoint `/changes` pour détecter nouvelles annonces, modifications de prix, et suppressions — exactement ce dont AUTODEAL a besoin.

---

## 4. Solutions Scraping (Dernier Recours)

### 4.1 Apify Actors ✅ SOLUTION CLÉS EN MAIN

| Actor | Plateforme | Pricing |
|-------|------------|---------|
| `3x1t/leboncoin-vehicle-scraper` | LeBonCoin | Pay-per-result |
| `3x1t/autoscout24-scraper` | AutoScout24 | Rental ou PPR |
| `3x1t/mobile-de-scraper` | Mobile.de | Rental ou PPR |

**Avantages Apify :**
- Intégrations Zapier, Make, webhooks
- Export JSON/CSV
- Gestion anti-bot incluse
- Scheduling intégré

**Limitations :**
- LeBonCoin : max 3500 résultats/recherche
- AutoScout24 : max 4000 résultats/recherche
- Contournement : subdiviser les recherches (par tranche de prix, km, etc.)

**Intégration Supabase via webhook :**
```javascript
// Edge Function Supabase
Deno.serve(async (req) => {
  const data = await req.json(); // Données Apify
  const { data: result, error } = await supabase
    .from('listings')
    .upsert(data.items, { onConflict: 'external_id' });
  return new Response(JSON.stringify({ success: !error }));
});
```

### 4.2 Projets GitHub Open Source

| Repo | Plateforme | État |
|------|------------|------|
| `markmelnic/mobile-de-crawler` | Mobile.de | Actif |
| `AndreMiras/lbcscraper` | LeBonCoin | Ancien |
| `Benjamin-Bourdil/WebScraping_Voitures_Occasion_LeBonCoin` | LeBonCoin | POC |

**Attention :** Les scrapers open source nécessitent maintenance continue (changements HTML, anti-bot).

### 4.3 Scraping Custom (Playwright/Puppeteer)

**Non recommandé pour LeBonCoin** — Protection DataDome trop agressive.

**Viable pour :**
- Sites moins protégés (ParuVendu, Zoomcar)
- Avec rotation IP et residential proxies

---

## 5. Couverture par Pays

| Pays | Plateforme | Solution Recommandée |
|------|------------|---------------------|
| 🇫🇷 France | LeBonCoin | Apify actor |
| 🇫🇷 France | La Centrale | Carapis / Apify |
| 🇫🇷 France | ParuVendu | Scraping custom |
| 🇫🇷 France | Aramisauto | Scraping custom |
| 🇩🇪 Allemagne | Mobile.de | **API officielle** |
| 🇩🇪 Allemagne | AutoScout24.de | Carapis |
| 🇧🇪 Belgique | 2ememain.be | Scraping custom |
| 🇧🇪 Belgique | AutoScout24.be | Carapis |
| 🇨🇭 Suisse | AutoScout24.ch | Carapis |
| 🇨🇭 Suisse | Anibis.ch | Scraping custom |

---

## 6. Architecture Recommandée

```
┌─────────────────────────────────────────────────────────┐
│                    AUTODEAL (Lovable)                   │
│                  React + Supabase                       │
└─────────────────────────────────────────────────────────┘
                            │
                            ▼
┌─────────────────────────────────────────────────────────┐
│              Supabase Edge Functions                    │
│         (Orchestration + Normalisation)                 │
└─────────────────────────────────────────────────────────┘
          │              │              │
          ▼              ▼              ▼
    ┌─────────┐   ┌───────────┐   ┌──────────┐
    │Mobile.de│   │  Carapis  │   │  Apify   │
    │   API   │   │  (AS24)   │   │  (LBC)   │
    └─────────┘   └───────────┘   └──────────┘
```

### 6.1 Schéma Base de Données Supabase

```sql
-- Table principale des annonces
CREATE TABLE listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id TEXT UNIQUE NOT NULL,
  source TEXT NOT NULL, -- 'mobile_de', 'leboncoin', 'autoscout24'
  url TEXT,
  title TEXT,
  price NUMERIC,
  price_history JSONB DEFAULT '[]',
  mileage INTEGER,
  year INTEGER,
  make TEXT,
  model TEXT,
  fuel_type TEXT,
  transmission TEXT,
  location JSONB,
  images TEXT[],
  seller_type TEXT, -- 'pro', 'private'
  raw_data JSONB,
  first_seen_at TIMESTAMPTZ DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ DEFAULT NOW(),
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Index pour recherche rapide
CREATE INDEX idx_listings_source ON listings(source);
CREATE INDEX idx_listings_make_model ON listings(make, model);
CREATE INDEX idx_listings_price ON listings(price);
CREATE INDEX idx_listings_active ON listings(is_active);

-- Trigger pour historique prix
CREATE OR REPLACE FUNCTION track_price_change()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.price IS DISTINCT FROM NEW.price THEN
    NEW.price_history = OLD.price_history || 
      jsonb_build_object('price', OLD.price, 'date', NOW());
  END IF;
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER listings_price_tracker
  BEFORE UPDATE ON listings
  FOR EACH ROW EXECUTE FUNCTION track_price_change();
```

### 6.2 Connecteur Type (Edge Function)

```typescript
// supabase/functions/ingest-mobile-de/index.ts
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

serve(async (req) => {
  // 1. Fetch from Mobile.de API
  const response = await fetch(
    "https://services.mobile.de/search-api/search?make=BMW",
    {
      headers: {
        Authorization: `Basic ${btoa("user:pass")}`,
        Accept: "application/vnd.de.mobile.api+json",
      },
    }
  );
  
  const data = await response.json();
  
  // 2. Normalize & Upsert
  const listings = data.ads.map(normalizeAd);
  
  const { error } = await supabase
    .from("listings")
    .upsert(listings, { 
      onConflict: "external_id",
      ignoreDuplicates: false 
    });
  
  // 3. Mark inactive (not seen in this batch)
  // ...
  
  return new Response(JSON.stringify({ 
    processed: listings.length 
  }));
});

function normalizeAd(ad: any) {
  return {
    external_id: `mobile_de_${ad.mobileAdId}`,
    source: "mobile_de",
    title: ad.modelDescription,
    price: ad.price?.amount,
    mileage: ad.mileage,
    year: ad.firstRegistration?.substring(0, 4),
    make: ad.make,
    model: ad.model,
    fuel_type: ad.fuel,
    transmission: ad.gearbox,
    url: `https://suchen.mobile.de/auto-inserat/${ad.mobileAdId}`,
    raw_data: ad,
    last_seen_at: new Date().toISOString(),
  };
}
```

---

## 7. Estimation Coûts

| Solution | Coût Mensuel | Volume |
|----------|--------------|--------|
| Mobile.de API | Gratuit* | Illimité (avec compte) |
| Carapis | ~$99-299/mois | 100k+ listings |
| Apify (LeBonCoin) | ~$49-149/mois | Selon usage |
| Apify (AutoScout24) | ~$49-149/mois | Selon usage |

*Mobile.de API gratuite pour les partenaires/dealers enregistrés.

---

## 8. Plan d'Implémentation (Proposition)

### Phase 1 : POC (1-2 semaines)
- [ ] Créer compte Mobile.de API
- [ ] Implémenter connecteur Mobile.de
- [ ] Tester Apify actor LeBonCoin
- [ ] Schéma BDD + Edge Function orchestration

### Phase 2 : MVP (2-3 semaines)
- [ ] Intégrer Carapis pour AutoScout24
- [ ] Système de déduplication
- [ ] Détection changements de prix
- [ ] Connexion scoring AUTODEAL

### Phase 3 : Production (2-3 semaines)
- [ ] Ajout sources secondaires (ParuVendu, etc.)
- [ ] Monitoring + alertes
- [ ] Optimisation performance
- [ ] Documentation

---

## 9. Risques et Mitigations

| Risque | Impact | Mitigation |
|--------|--------|------------|
| Blocage scraping LeBonCoin | Haut | Utiliser Apify (gestion anti-bot incluse) |
| Coûts agrégateurs | Moyen | Commencer par Mobile.de API (gratuit) |
| Changements HTML | Moyen | Privilégier APIs et services managés |
| Rate limiting | Moyen | Respecter quotas, implémenter backoff |
| RGPD données perso | Haut | Ne pas stocker données vendeurs particuliers |

---

## 10. Conclusion

Pour atteindre l'objectif d'AUTODEAL (comparateur auto temps réel), la stratégie recommandée est :

1. **Commencer par Mobile.de** — seule API officielle viable
2. **Ajouter Carapis/Apify** pour couvrir France et autres pays
3. **Éviter le scraping custom** sauf pour sources mineures

Cette approche garantit :
- ✅ Stabilité (APIs > scraping)
- ✅ Scalabilité (services managés)
- ✅ Conformité légale (pas de scraping agressif)
- ✅ Time-to-market rapide (solutions existantes)

---

*Rapport généré le 02/02/2026 — Mission technique AUTODEAL*
