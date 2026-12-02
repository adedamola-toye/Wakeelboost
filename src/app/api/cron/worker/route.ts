import { NextResponse } from "next/server";
import { cronAuthorized, runScheduledWorker } from "@/server/jobs/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Called by Vercel Cron (see vercel.json). Vercel sends "Authorization: Bearer $CRON_SECRET";
 * anything else is refused, and the route stays closed until CRON_SECRET is set.
 */
export async function GET(req: Request) {
  const auth = cronAuthorized(req.headers.get("authorization"));
  if (auth === "not_configured") return NextResponse.json({ ok: false, error: "CRON_SECRET is not set." }, { status: 503 });
  if (auth === "denied") return NextResponse.json({ ok: false }, { status: 401 });
  try {
    const result = await runScheduledWorker();
    return NextResponse.json({ ok: true, result }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[cron] worker run failed", e);
    return NextResponse.json({ ok: false, error: "The scheduled run failed; see the logs." }, { status: 500 });
  }
}
