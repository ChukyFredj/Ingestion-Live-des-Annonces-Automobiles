-- ============================================================
-- Migration: Create listings table for AUTODEAL ingestion
-- Date: 2026-02-02
-- Description: Table principale des annonces automobiles
--              avec historique prix et triggers de tracking
-- ============================================================

-- Table principale des annonces
CREATE TABLE IF NOT EXISTS listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id TEXT UNIQUE NOT NULL,
  source TEXT NOT NULL,  -- 'mobile_de', 'leboncoin', 'autoscout24', 'lacentrale'
  url TEXT,
  title TEXT,
  price NUMERIC,
  price_history JSONB DEFAULT '[]'::jsonb,
  mileage INTEGER,
  year INTEGER,
  make TEXT,
  model TEXT,
  fuel_type TEXT,
  transmission TEXT,
  power_kw INTEGER,
  power_hp INTEGER,
  color TEXT,
  doors INTEGER,
  location JSONB,          -- { "city": "...", "zip": "...", "country": "..." }
  images TEXT[],
  seller_type TEXT,        -- 'pro', 'private'
  seller_name TEXT,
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
CREATE INDEX idx_listings_year ON listings(year);
CREATE INDEX idx_listings_active ON listings(is_active);
CREATE INDEX idx_listings_last_seen ON listings(last_seen_at);
CREATE INDEX idx_listings_source_active ON listings(source, is_active);

-- Trigger pour historique prix et updated_at
CREATE OR REPLACE FUNCTION track_price_change()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.price IS DISTINCT FROM NEW.price THEN
    NEW.price_history = OLD.price_history ||
      jsonb_build_object('price', OLD.price, 'date', NOW()::text);
  END IF;
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER listings_price_tracker
  BEFORE UPDATE ON listings
  FOR EACH ROW EXECUTE FUNCTION track_price_change();

-- Table de log des ingestions
CREATE TABLE IF NOT EXISTS ingestion_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,
  started_at TIMESTAMPTZ DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  status TEXT DEFAULT 'running',  -- 'running', 'success', 'error'
  listings_processed INTEGER DEFAULT 0,
  listings_created INTEGER DEFAULT 0,
  listings_updated INTEGER DEFAULT 0,
  listings_deactivated INTEGER DEFAULT 0,
  error_message TEXT,
  metadata JSONB
);

CREATE INDEX idx_ingestion_logs_source ON ingestion_logs(source);
CREATE INDEX idx_ingestion_logs_status ON ingestion_logs(status);
