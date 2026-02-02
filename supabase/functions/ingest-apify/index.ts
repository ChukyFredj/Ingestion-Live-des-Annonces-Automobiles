import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { getSupabaseClient } from "../_shared/supabase-client.ts";
import { startIngestionLog, completeIngestionLog } from "../_shared/ingestion-logger.ts";
import type { Listing, IngestionResult } from "../_shared/types.ts";

/**
 * Edge Function for Apify integration. Three modes:
 *
 * 1. "trigger"  — Start an Apify actor run + wait for results + inject into DB
 * 2. "fetch"    — Fetch results from an existing run/dataset and inject into DB
 * 3. "webhook"  — Receive items directly (POST body) and inject into DB
 */
serve(async (req) => {
  const supabase = getSupabaseClient();
  let logId: string | undefined;

  try {
    const body = await req.json();
    const action = body.action ?? "webhook";

    if (action === "trigger") {
      return await triggerAndIngest(body);
    }

    if (action === "fetch") {
      return await fetchAndIngest(body);
    }

    // Webhook mode: receive items directly
    const platform = body.platform ?? body.source ?? "leboncoin";
    const items = body.items ?? body.data ?? [];

    if (!Array.isArray(items) || items.length === 0) {
      return new Response(JSON.stringify({ message: "No items to process" }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    return await ingestItems(items, platform);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (logId) {
      await completeIngestionLog(logId, { status: "error", error_message: message });
    }
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});

// ─── Trigger a run, poll until done, fetch results, inject ───────────────────

async function triggerAndIngest(params: Record<string, unknown>): Promise<Response> {
  const token = Deno.env.get("APIFY_API_TOKEN");
  if (!token) throw new Error("Missing APIFY_API_TOKEN");

  const platform = (params.actor ?? params.platform ?? "leboncoin") as string;
  const actorId = getActorId(platform);

  // Build input — correct format for leboncoin-vehicle-scraper
  const startUrls = (params.startUrls ?? params.urls) as string[] | undefined;
  const limit = (params.limit ?? params.maxItems ?? 100) as number;

  const input: Record<string, unknown> = {
    startUrls: startUrls ?? getDefaultUrls(platform),
    resultLimitPerThread: limit,
    customRunFailureThresholdPercent: 100,
    ...(params.input as Record<string, unknown> ?? {}),
  };

  // Start the run
  const runResponse = await fetch(
    `https://api.apify.com/v2/acts/${actorId}/runs?token=${token}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }
  );

  if (!runResponse.ok) {
    const errText = await runResponse.text();
    throw new Error(`Apify API error: ${runResponse.status} - ${errText}`);
  }

  const run = await runResponse.json();
  const runId = run.data?.id;

  // Poll until run is finished (max 5 minutes)
  const maxWait = 300_000;
  const pollInterval = 5_000;
  let elapsed = 0;

  while (elapsed < maxWait) {
    await new Promise((r) => setTimeout(r, pollInterval));
    elapsed += pollInterval;

    const statusRes = await fetch(
      `https://api.apify.com/v2/actor-runs/${runId}?token=${token}`
    );
    const statusData = await statusRes.json();
    const status = statusData.data?.status;

    if (status === "SUCCEEDED") {
      // Fetch dataset items
      const itemsRes = await fetch(
        `https://api.apify.com/v2/actor-runs/${runId}/dataset/items?token=${token}&format=json`
      );
      const items = await itemsRes.json();

      if (!Array.isArray(items) || items.length === 0) {
        return new Response(
          JSON.stringify({ message: "Run succeeded but no items returned", runId }),
          { headers: { "Content-Type": "application/json" } }
        );
      }

      return await ingestItems(items, platform, runId);
    }

    if (status === "FAILED" || status === "ABORTED" || status === "TIMED-OUT") {
      throw new Error(`Apify run ${runId} ended with status: ${status}`);
    }
  }

  return new Response(
    JSON.stringify({ message: "Run still in progress, use fetch action later", runId }),
    { headers: { "Content-Type": "application/json" } }
  );
}

// ─── Fetch results from existing run/dataset ─────────────────────────────────

async function fetchAndIngest(params: Record<string, unknown>): Promise<Response> {
  const token = Deno.env.get("APIFY_API_TOKEN");
  if (!token) throw new Error("Missing APIFY_API_TOKEN");

  const platform = (params.platform ?? "leboncoin") as string;
  const runId = params.runId as string | undefined;
  const actorId = params.actorId as string | undefined;

  let url: string;
  if (runId) {
    url = `https://api.apify.com/v2/actor-runs/${runId}/dataset/items?token=${token}&format=json`;
  } else if (actorId) {
    url = `https://api.apify.com/v2/acts/${actorId}/runs/last/dataset/items?token=${token}&format=json`;
  } else {
    const resolvedActorId = getActorId(platform);
    url = `https://api.apify.com/v2/acts/${resolvedActorId}/runs/last/dataset/items?token=${token}&format=json`;
  }

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch dataset: ${res.status}`);

  const items = await res.json();
  if (!Array.isArray(items) || items.length === 0) {
    return new Response(JSON.stringify({ message: "No items in dataset" }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  return await ingestItems(items, platform, runId);
}

// ─── Common: ingest items into Supabase ──────────────────────────────────────

async function ingestItems(
  items: Record<string, unknown>[],
  platform: string,
  runId?: string
): Promise<Response> {
  const supabase = getSupabaseClient();
  const source = platformToSource(platform);

  const logId = await startIngestionLog(source, { platform, runId, item_count: items.length });

  const result: IngestionResult = {
    source,
    listings_processed: items.length,
    listings_created: 0,
    listings_updated: 0,
    listings_deactivated: 0,
    errors: [],
  };

  const batchSize = 100;
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const listings: Listing[] = batch.map((item) => normalizeApifyItem(item, platform));

    const { data: upserted, error } = await supabase
      .from("listings")
      .upsert(listings, { onConflict: "external_id", ignoreDuplicates: false })
      .select("id");

    if (error) {
      result.errors.push(`Batch ${i / batchSize}: ${error.message}`);
    } else {
      result.listings_updated += upserted?.length ?? 0;
    }
  }

  await completeIngestionLog(logId, {
    status: result.errors.length > 0 ? "error" : "success",
    listings_processed: result.listings_processed,
    listings_updated: result.listings_updated,
    error_message: result.errors.length > 0 ? result.errors.join("; ") : undefined,
  });

  return new Response(JSON.stringify(result), {
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getActorId(platform: string): string {
  const actorMap: Record<string, string> = {
    leboncoin: Deno.env.get("APIFY_ACTOR_LEBONCOIN") ?? "3x1t~leboncoin-vehicle-scraper",
    autoscout24: Deno.env.get("APIFY_ACTOR_AUTOSCOUT24") ?? "3x1t~autoscout24-scraper",
  };
  const id = actorMap[platform];
  if (!id) throw new Error(`Unknown platform: ${platform}`);
  return id;
}

function getDefaultUrls(platform: string): string[] {
  if (platform === "leboncoin") {
    return ["https://www.leboncoin.fr/c/voitures"];
  }
  return ["https://www.autoscout24.fr/lst"];
}

function platformToSource(platform: string): Listing["source"] {
  const map: Record<string, Listing["source"]> = {
    leboncoin: "leboncoin",
    lbc: "leboncoin",
    autoscout24: "autoscout24",
    as24: "autoscout24",
  };
  return map[platform.toLowerCase()] ?? "leboncoin";
}

function normalizeApifyItem(item: Record<string, unknown>, platform: string): Listing {
  const source = platformToSource(platform);
  if (source === "leboncoin") return normalizeLeBonCoinItem(item);
  return normalizeAutoScout24Item(item);
}

/**
 * Normalize LeBonCoin item from Apify actor 3x1t/leboncoin-vehicle-scraper
 * Real format:
 *   { title, brand, model, price: { amount, currency }, attributes: { "Mileage (km)": N, ... },
 *     images: ["url", ...], location: { address, addressStructured: { city, zip, ... } },
 *     dealerDetails: { name, sellerType }, id, url }
 */
function normalizeLeBonCoinItem(item: Record<string, unknown>): Listing {
  const price = item.price as Record<string, unknown> | undefined;
  const attrs = item.attributes as Record<string, unknown> | undefined;
  const location = item.location as Record<string, unknown> | undefined;
  const addrStructured = location?.addressStructured as Record<string, unknown> | undefined;
  const dealer = item.dealerDetails as Record<string, unknown> | undefined;
  const images = item.images as string[] | undefined;

  // Parse year from "First Registration" field (format: "MM/YYYY")
  const firstReg = attrs?.["First Registration"] as string | undefined;
  let year: number | undefined;
  if (firstReg) {
    const parts = firstReg.split("/");
    year = parseInt(parts.length === 2 ? parts[1] : parts[0], 10) || undefined;
  }

  const sellerType = dealer?.sellerType as string | undefined;

  return {
    external_id: `lbc_${item.id}`,
    source: "leboncoin",
    title: item.title as string | undefined,
    price: Number(price?.amount ?? item.price) || undefined,
    mileage: Number(attrs?.["Mileage (km)"]) || undefined,
    year,
    make: item.brand as string | undefined,
    model: item.model as string | undefined,
    fuel_type: attrs?.Fuel as string | undefined,
    transmission: attrs?.Transmission as string | undefined,
    power_hp: Number(attrs?.["Power (HP)"]) || undefined,
    power_kw: Number(attrs?.["Power (kW)"]) || undefined,
    color: attrs?.Colour as string | undefined,
    doors: Number(attrs?.["Door Count"]) || undefined,
    url: item.url as string | undefined,
    images,
    seller_type: sellerType === "Dealer" ? "pro" : "private",
    seller_name: dealer?.name as string | undefined,
    location: {
      city: addrStructured?.city as string | undefined,
      zip: addrStructured?.zip as string | undefined,
      country: "FR",
    },
    raw_data: item,
    last_seen_at: new Date().toISOString(),
  };
}

function normalizeAutoScout24Item(item: Record<string, unknown>): Listing {
  const id = item.id ?? item.adId ?? item.url;
  return {
    external_id: `as24_${id}`,
    source: "autoscout24",
    title: (item.title ?? item.name) as string | undefined,
    price: Number(item.price ?? item.rawPrice) || undefined,
    mileage: Number(item.mileage ?? item.km) || undefined,
    year: Number(item.year ?? item.firstRegistrationYear) || undefined,
    make: (item.make ?? item.brand) as string | undefined,
    model: item.model as string | undefined,
    fuel_type: (item.fuelType ?? item.fuel) as string | undefined,
    transmission: (item.transmission ?? item.gearbox) as string | undefined,
    power_kw: Number(item.powerKw) || undefined,
    power_hp: Number(item.powerHp ?? item.hp) || undefined,
    color: item.color as string | undefined,
    url: item.url as string | undefined,
    images: Array.isArray(item.images) ? (item.images as string[]) : undefined,
    seller_type: item.sellerType === "D" ? "pro" : "private",
    seller_name: item.sellerName as string | undefined,
    location: {
      city: item.city as string | undefined,
      zip: item.zip as string | undefined,
      country: (item.country ?? "DE") as string,
    },
    raw_data: item,
    last_seen_at: new Date().toISOString(),
  };
}
