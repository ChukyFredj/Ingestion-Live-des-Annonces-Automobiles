import { getSupabaseClient } from "./supabase-client.ts";
import type { IngestionLog } from "./types.ts";

const supabase = getSupabaseClient();

export async function startIngestionLog(source: string, metadata?: Record<string, unknown>): Promise<string> {
  const { data, error } = await supabase
    .from("ingestion_logs")
    .insert({ source, status: "running", metadata })
    .select("id")
    .single();

  if (error) throw new Error(`Failed to create ingestion log: ${error.message}`);
  return data.id;
}

export async function completeIngestionLog(
  logId: string,
  result: Partial<IngestionLog>
): Promise<void> {
  const { error } = await supabase
    .from("ingestion_logs")
    .update({
      ...result,
      finished_at: new Date().toISOString(),
    })
    .eq("id", logId);

  if (error) console.error(`Failed to update ingestion log: ${error.message}`);
}
