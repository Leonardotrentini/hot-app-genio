import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify } from "jose";
import { updateSession } from "@/utils/supabase/middleware";

const PUBLIC = [
  "/login",
  "/api/auth/login",
  "/api/webhooks/telegram",
  "/api/webhooks/amplopay",
  "/api/cron/expire-memberships",
  "/api/cron/pending-deletions", // autenticado pelo CRON_SECRET
  "/api/mcp", // autenticado pela própria rota (MCP_API_KEY / MCP_API_KEYS)
  "/acesso",
  "/go",
];

function withSupabaseCookies(from: NextResponse, to: NextResponse) {
  from.cookies.getAll().forEach((c) => {
    to.cookies.set(c.name, c.value);
  });
  return to;
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const { response: supabaseResponse } = await updateSession(req);

  if (
    PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon")
  ) {
    return supabaseResponse;
  }

  const token = req.cookies.get("fh_session")?.value;
  if (!token) {
    if (pathname.startsWith("/api/")) {
      return withSupabaseCookies(
        supabaseResponse,
        NextResponse.json({ error: "Não autenticado" }, { status: 401 }),
      );
    }
    return withSupabaseCookies(
      supabaseResponse,
      NextResponse.redirect(new URL("/login", req.url)),
    );
  }

  try {
    const rawSecret = process.env.AUTH_SECRET || "";
    if (process.env.NODE_ENV === "production" && (!rawSecret || rawSecret.length < 24)) {
      return withSupabaseCookies(
        supabaseResponse,
        NextResponse.json({ error: "AUTH_SECRET inválido" }, { status: 500 }),
      );
    }
    await jwtVerify(
      token,
      new TextEncoder().encode(rawSecret || "dev-secret-local-only"),
    );
    return supabaseResponse;
  } catch {
    if (pathname.startsWith("/api/")) {
      return withSupabaseCookies(
        supabaseResponse,
        NextResponse.json({ error: "Sessão inválida" }, { status: 401 }),
      );
    }
    return withSupabaseCookies(
      supabaseResponse,
      NextResponse.redirect(new URL("/login", req.url)),
    );
  }
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
