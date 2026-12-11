export function getSupabaseUrl() {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    ""
  );
}

export function getSupabasePublishableKey() {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    ""
  );
}

export function getSupabaseSecretKey() {
  return process.env.SUPABASE_SECRET_KEY || "";
}

export function getSupabaseJwksUrl() {
  return (
    process.env.SUPABASE_JWKS_URL ||
    (getSupabaseUrl()
      ? `${getSupabaseUrl()}/auth/v1/.well-known/jwks.json`
      : "")
  );
}
