import { runTemplateKeepalive } from "@/lib/whatsapp/templateKeepalive";
import { NextResponse } from "next/server";

function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = request.headers.get("authorization");
  return auth === `Bearer ${secret}`;
}

/**
 * GET/POST: שולח את כל תבניות WhatsApp המוגדרות למספר השמירה, אם לא נשלחו ב־90 הימים האחרונים.
 * מונע ארכוב אוטומטי של תבניות Meta שאינן בשימוש שוטף.
 */
export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return run();
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return run();
}

async function run() {
  const result = await runTemplateKeepalive();
  if (!result.ok) {
    return NextResponse.json(result, { status: 500 });
  }
  return NextResponse.json(result);
}
