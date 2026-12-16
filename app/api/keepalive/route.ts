import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { sql } from "@/lib/db";

// Daily ping from Vercel Cron (see vercel.json) so the free-plan Supabase
// project sees database activity and is never paused or hibernated for
// inactivity. Vercel sends `Authorization: Bearer $CRON_SECRET`; anything
// else gets a 401, so the endpoint can't be used by outsiders. It reads no
// app data and returns none.
export const dynamic = "force-dynamic";

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const result: { db: boolean; api: boolean | null } = { db: false, api: null };

  // 1. A real query through the app's own pooled connection.
  try {
    await sql`SELECT 1`;
    result.db = true;
  } catch {
    result.db = false;
  }

  // 2. A request through Supabase's REST API. Unlike a pooled connection,
  //    this also wakes a hibernated project. RLS is on for every table, so
  //    the publishable key gets back an empty list: no data leaves.
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
  if (url && key) {
    try {
      const res = await fetch(`${url}/rest/v1/app_meta?select=key&limit=1`, {
        headers: { apikey: key },
        cache: "no-store",
      });
      result.api = res.ok;
    } catch {
      result.api = false;
    }
  }

  const ok = result.db || result.api === true;
  return NextResponse.json({ ok, ...result }, { status: ok ? 200 : 503 });
}
