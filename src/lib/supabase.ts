import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const supabasePublishableKey =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() || '';

let clientInstance: SupabaseClient | null = null;

if (supabaseUrl && supabasePublishableKey) {
  clientInstance = createClient(supabaseUrl, supabasePublishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
}

export const supabase: SupabaseClient | null = clientInstance;

export function isSupabaseConfigured(): boolean {
  return Boolean(supabaseUrl && supabasePublishableKey && clientInstance);
}

export function getSupabasePublicConfig(): { configured: boolean; urlConfigured: boolean } {
  return {
    configured: isSupabaseConfigured(),
    urlConfigured: Boolean(supabaseUrl),
  };
}
