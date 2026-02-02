export interface Listing {
  external_id: string;
  source: "mobile_de" | "leboncoin" | "autoscout24" | "lacentrale";
  url?: string;
  title?: string;
  price?: number;
  mileage?: number;
  year?: number;
  make?: string;
  model?: string;
  fuel_type?: string;
  transmission?: string;
  power_kw?: number;
  power_hp?: number;
  color?: string;
  doors?: number;
  location?: {
    city?: string;
    zip?: string;
    country?: string;
  };
  images?: string[];
  seller_type?: "pro" | "private";
  seller_name?: string;
  raw_data?: Record<string, unknown>;
  last_seen_at?: string;
}

export interface IngestionResult {
  source: string;
  listings_processed: number;
  listings_created: number;
  listings_updated: number;
  listings_deactivated: number;
  errors: string[];
}

export interface IngestionLog {
  id?: string;
  source: string;
  started_at?: string;
  finished_at?: string;
  status: "running" | "success" | "error";
  listings_processed?: number;
  listings_created?: number;
  listings_updated?: number;
  listings_deactivated?: number;
  error_message?: string;
  metadata?: Record<string, unknown>;
}
