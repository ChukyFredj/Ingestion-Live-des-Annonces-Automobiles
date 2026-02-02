import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "fs";

// ─── Configuration (via .env) ────────────────────────────────────────────────

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("Erreur: SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY doivent etre definis dans .env");
  process.exit(1);
}

const INGEST_URL = `${SUPABASE_URL}/functions/v1/ingest-apify`;
const SCRAPE_LIMIT = parseInt(process.env.SCRAPE_LIMIT || "50", 10);
const INTERVAL_MS = parseInt(process.env.SCRAPE_INTERVAL_MIN || "5", 10) * 60 * 1000;

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// ─── Parsing des filtres CLI ─────────────────────────────────────────────────

function parseFilters() {
  const args = process.argv.slice(2);
  const filters = {};

  const flagMap = {
    "--make": "brand",
    "--brand": "brand",
    "--model": "model",
    "--min-price": "price_min",
    "--max-price": "price_max",
    "--min-year": "regdate_min",
    "--max-year": "regdate_max",
    "--fuel": "fuel",
    "--transmission": "gearbox",
    "--min-km": "mileage_min",
    "--max-km": "mileage_max",
    "--city": "locations",
  };

  for (let i = 0; i < args.length; i++) {
    const key = flagMap[args[i]];
    if (key && args[i + 1] && !args[i + 1].startsWith("--")) {
      filters[key] = args[i + 1];
      i++;
    }
  }

  return filters;
}

function buildLeBonCoinUrl(filters) {
  const base = "https://www.leboncoin.fr/c/voitures";
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(filters)) {
    if (key === "price_min") params.set("price", `${value}-${filters.price_max || ""}`);
    else if (key === "price_max" && !filters.price_min) params.set("price", `min-${value}`);
    else if (key === "mileage_min") params.set("mileage", `${value}-${filters.mileage_max || ""}`);
    else if (key === "mileage_max" && !filters.mileage_min) params.set("mileage", `min-${value}`);
    else if (key === "regdate_min") params.set("regdate", `${value}-${filters.regdate_max || ""}`);
    else if (key === "regdate_max" && !filters.regdate_min) params.set("regdate", `min-${value}`);
    else if (!["price_min", "price_max", "mileage_min", "mileage_max", "regdate_min", "regdate_max"].includes(key)) {
      params.set(key, value);
    }
  }

  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

function formatFilters(filters) {
  if (Object.keys(filters).length === 0) return "aucun filtre";
  return Object.entries(filters).map(([k, v]) => `${k}=${v}`).join(", ");
}

const FILTERS = parseFilters();
const SCRAPE_URL = buildLeBonCoinUrl(FILTERS);

// ─── Couleurs terminal ───────────────────────────────────────────────────────

const c = {
  reset: "\x1b[0m",
  bright: "\x1b[1m",
  dim: "\x1b[2m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
  red: "\x1b[31m",
  magenta: "\x1b[35m",
};

function log(color, ...args) {
  const time = new Date().toLocaleTimeString("fr-FR");
  console.log(`${c.dim}[${time}]${c.reset} ${color}${args.join(" ")}${c.reset}`);
}

// ─── Afficher les annonces en base ───────────────────────────────────────────

async function showListings() {
  const { data, error, count } = await supabase
    .from("listings")
    .select(
      "title, price, make, model, year, mileage, fuel_type, location, seller_type, source, url",
      { count: "exact" }
    )
    .eq("is_active", true)
    .order("created_at", { ascending: false });

  if (error) {
    log(c.red, "Erreur:", error.message);
    return;
  }

  console.log("");
  log(c.bright, `========== AUTODEAL — ${count} annonces actives ==========`);
  console.log("");

  // Stats par source
  const bySrc = {};
  const byMake = {};
  for (const item of data) {
    bySrc[item.source] = (bySrc[item.source] || 0) + 1;
    if (item.make) byMake[item.make] = (byMake[item.make] || 0) + 1;
  }

  log(c.cyan, "Sources:");
  for (const [src, cnt] of Object.entries(bySrc)) {
    console.log(`    ${src.padEnd(15)} ${String(cnt).padStart(4)} annonces`);
  }

  console.log("");
  log(c.cyan, "Top marques:");
  const sortedMakes = Object.entries(byMake)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  for (const [make, cnt] of sortedMakes) {
    console.log(`    ${make.padEnd(20)} ${String(cnt).padStart(4)} annonces`);
  }

  console.log("");
  log(c.cyan, "Dernieres annonces:");
  console.log("");

  const display = data.slice(0, 20);
  for (let i = 0; i < display.length; i++) {
    const item = display[i];
    const city = item.location?.city || "?";
    const km = item.mileage ? `${item.mileage.toLocaleString("fr-FR")} km` : "? km";
    const prix = item.price ? `${item.price.toLocaleString("fr-FR")} EUR` : "? EUR";
    const seller = item.seller_type === "pro" ? "PRO" : "Part.";

    console.log(
      `  ${c.bright}${String(i + 1).padStart(3)}.${c.reset} ` +
        `${c.green}${(item.make || "?").padEnd(15)}${c.reset} ` +
        `${(item.model || "?").padEnd(20)} ` +
        `${c.yellow}${String(item.year || "?").padEnd(5)}${c.reset} ` +
        `${km.padStart(12)} ` +
        `${c.bright}${prix.padStart(12)}${c.reset} ` +
        `${c.dim}${city.padEnd(15)} ${seller}${c.reset}`
    );
  }

  if (data.length > 20) {
    console.log(
      `  ${c.dim}  ... et ${data.length - 20} autres annonces${c.reset}`
    );
  }

  console.log("");

  // Export JSON
  writeFileSync("listings.json", JSON.stringify(data, null, 2), "utf-8");
  log(c.green, `JSON exporte -> listings.json (${data.length} annonces)`);
  console.log("");
}

// ─── Lancer un scrape via la Edge Function ───────────────────────────────────

async function scrape(limit = SCRAPE_LIMIT) {
  log(c.blue, `Scraping de ${limit} nouvelles annonces LeBonCoin...`);

  const response = await fetch(INGEST_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: "trigger",
      actor: "leboncoin",
      limit,
      startUrls: [SCRAPE_URL],
    }),
  });

  const result = await response.json();

  if (result.error) {
    log(c.red, "Erreur scraping:", result.error);
    return null;
  }

  log(
    c.green,
    `+${result.listings_updated} annonces injectees (${result.listings_processed} traitees)`
  );

  if (result.errors?.length > 0) {
    for (const err of result.errors) {
      log(c.yellow, "  Warning:", err);
    }
  }

  return result;
}

// ─── Nettoyer les donnees demo ───────────────────────────────────────────────

async function cleanDemo() {
  log(c.yellow, "Suppression des donnees demo...");

  await supabase.from("listings").delete().like("external_id", "lbc_284756%");
  await supabase.from("listings").delete().like("external_id", "mobile_de_%");
  await supabase.from("listings").delete().like("external_id", "as24_%");
  await supabase.from("listings").delete().eq("external_id", "lbc_test-001");

  log(c.green, "Donnees demo supprimees.");
}

// ─── Boucle principale ──────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);

  // Mode affichage seul
  if (args.includes("--show")) {
    await showListings();
    process.exit(0);
  }

  // Mode nettoyage
  if (args.includes("--clean")) {
    await cleanDemo();
    await showListings();
    process.exit(0);
  }

  // Mode scraping continu
  console.log("");
  console.log(
    `${c.bright}${c.cyan}  ╔══════════════════════════════════════════════════╗${c.reset}`
  );
  console.log(
    `${c.bright}${c.cyan}  ║   AUTODEAL — Scraping Live LeBonCoin             ║${c.reset}`
  );
  console.log(
    `${c.bright}${c.cyan}  ║   ${SCRAPE_LIMIT} annonces toutes les ${INTERVAL_MS / 60000} min                 ║${c.reset}`
  );
  console.log(
    `${c.bright}${c.cyan}  ║   Filtres: ${formatFilters(FILTERS).padEnd(37)} ║${c.reset}`
  );
  console.log(
    `${c.bright}${c.cyan}  ║   Ctrl+C pour arreter                            ║${c.reset}`
  );
  console.log(
    `${c.bright}${c.cyan}  ╚══════════════════════════════════════════════════╝${c.reset}`
  );
  console.log("");
  log(c.dim, "URL:", SCRAPE_URL);

  let cycle = 0;
  let totalScraped = 0;

  // Gestion propre de Ctrl+C
  process.on("SIGINT", async () => {
    console.log("");
    log(c.yellow, "Arret demande...");
    log(c.cyan, `${cycle} cycles effectues, ${totalScraped} annonces scrapees au total.`);
    await showListings();
    process.exit(0);
  });

  // Boucle infinie de scraping
  while (true) {
    cycle++;
    log(
      c.magenta,
      `── Cycle ${cycle} ──────────────────────────────────────`
    );

    const result = await scrape();
    if (result) {
      totalScraped += result.listings_updated || 0;
    }

    await showListings();

    log(
      c.dim,
      `Prochain scrape dans ${INTERVAL_MS / 60000} min... (Ctrl+C pour arreter)`
    );
    await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS));
  }
}

main().catch((err) => {
  log(c.red, "Erreur fatale:", err.message);
  process.exit(1);
});
