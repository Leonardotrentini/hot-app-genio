import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";
import {
  getSupabaseJwksUrl,
  getSupabasePublishableKey,
  getSupabaseSecretKey,
  getSupabaseUrl,
} from "@/utils/supabase/env";

/** Smoke autenticado: confere URL, publishable key, secret key e JWKS. */
export async function GET() {
  const urlConfigured = Boolean(getSupabaseUrl());
  const publishable = Boolean(getSupabasePublishableKey());
  const secret = Boolean(getSupabaseSecretKey());
  const jwksUrl = getSupabaseJwksUrl();

  try {
    const supabase = await createClient();
    const { error: sessionError } = await supabase.auth.getSession();

    let adminOk = false;
    if (secret) {
      try {
        const admin = createAdminClient();
        const { error } = await admin.auth.getSession();
        adminOk = !error;
      } catch {
        adminOk = false;
      }
    }

    let jwksOk = false;
    if (jwksUrl) {
      try {
        const res = await fetch(jwksUrl, { method: "GET" });
        jwksOk = res.ok;
      } catch {
        jwksOk = false;
      }
    }

    const ok = Boolean(
      urlConfigured && publishable && !sessionError && (secret ? adminOk : true) && jwksOk,
    );

    return NextResponse.json(
      {
        ok,
        publishableConfigured: publishable,
        secretConfigured: secret,
        sessionOk: !sessionError,
        adminOk,
        jwksOk,
      },
      { status: ok ? 200 : 502 },
    );
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
