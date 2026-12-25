// ==========================================================================
// Supabase client
// Only the project URL and the PUBLISHABLE key belong in frontend code.
// Never paste a secret or service-role key here.
// ==========================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

// Replace these two values with your own from:
// Supabase dashboard → Project Settings → API
export const SUPABASE_URL = "https://boyzyvzeydztzqqznzjh.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_S92o8ECsHJbjO2QNfbNF1Q_rqfT0M33";

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

/**
 * Returns the current session or null.
 * Used by guards and by code that needs the access token.
 */
export async function getSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    console.error("Could not read session:", error.message);
    return null;
  }
  return data.session;
}

/**
 * Returns the logged-in user's ID, or null if nobody is logged in.
 */
export async function getCurrentUserId() {
  const session = await getSession();
  return session?.user?.id ?? null;
}