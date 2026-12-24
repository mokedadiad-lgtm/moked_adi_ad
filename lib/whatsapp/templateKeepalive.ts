import { getSupabaseAdmin } from "@/lib/supabase/server";
import { extractWhatsAppUrlSuffix } from "@/lib/whatsapp/urlSuffix";
import {
  getWhatsAppTemplateName,
  waTemplateBodyParam,
  type WhatsAppInitiatedTemplateKey,
  WHATSAPP_TEMPLATE_ENV_KEYS,
} from "@/lib/whatsapp/templateConfig";
import { sendMetaWhatsAppInitiatedWithLog } from "@/lib/whatsapp/outbound";

/** Meta archives templates after 12 months without activity; ping well before that. */
export const TEMPLATE_KEEPALIVE_DAYS = 90;

export const TEMPLATE_KEEPALIVE_CHANNEL = "template_keepalive";

/** Default recipient requested for template activity pings. Override with env. */
export const DEFAULT_TEMPLATE_KEEPALIVE_PHONE = "0544740505";

export type TemplateKeepaliveSpec = {
  key: WhatsAppInitiatedTemplateKey;
  bodyParameters: string[];
  buttonDynamicParam?: string;
  legacyText: string;
};

export type TemplateKeepaliveItemResult = {
  key: WhatsAppInitiatedTemplateKey;
  templateName: string | null;
  status: "sent" | "skipped_recent" | "skipped_unconfigured" | "error";
  error?: string;
};

export type TemplateKeepaliveRunResult = {
  ok: boolean;
  phone: string;
  results: TemplateKeepaliveItemResult[];
};

function appBaseUrl(): string {
  const fromEnv = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (fromEnv) return fromEnv;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}

function goLink(pathWithQuery: string): string {
  const path = pathWithQuery.startsWith("/") ? pathWithQuery : `/${pathWithQuery}`;
  return `${appBaseUrl()}/api/go?r=${encodeURIComponent(path)}`;
}

function suffixFor(path: string): string {
  return extractWhatsAppUrlSuffix(goLink(path));
}

export function getTemplateKeepalivePhone(): string {
  return process.env.WHATSAPP_TEMPLATE_KEEPALIVE_PHONE?.trim() || DEFAULT_TEMPLATE_KEEPALIVE_PHONE;
}

/** Dummy params that match the approved Meta templates used in production. */
export function buildTemplateKeepaliveSpecs(): TemplateKeepaliveSpec[] {
  const name = waTemplateBodyParam("בדיקה");
  const topic = "שמירת תבנית";
  const ping = "הודעת שמירה אוטומטית לתבנית — אפשר להתעלם.";

  return [
    {
      key: "lobby_new_question",
      bodyParameters: [name, "KEEP", topic],
      buttonDynamicParam: suffixFor("/admin"),
      legacyText: ping,
    },
    {
      key: "linguistic_new_question",
      bodyParameters: [name, "KEEP", topic],
      buttonDynamicParam: suffixFor("/admin/linguistic"),
      legacyText: ping,
    },
    {
      key: "respondent_assignment",
      bodyParameters: [name, topic, waTemplateBodyParam("")],
      buttonDynamicParam: suffixFor("/respondent"),
      legacyText: ping,
    },
    {
      key: "asker_pdf_sent",
      bodyParameters: [],
      buttonDynamicParam: suffixFor("/login"),
      legacyText: ping,
    },
    {
      key: "cron_lobby_summary",
      bodyParameters: ["0"],
      buttonDynamicParam: suffixFor("/proofreader"),
      legacyText: ping,
    },
    {
      key: "cron_inactivity_reminder",
      bodyParameters: [name, "משיב/ה"],
      buttonDynamicParam: suffixFor("/respondent"),
      legacyText: ping,
    },
    {
      key: "team_opening",
      bodyParameters: [],
      legacyText: "שלום, מה נשמע?",
    },
    {
      key: "respondent_return",
      bodyParameters: [name, "KEEP"],
      buttonDynamicParam: suffixFor("/respondent"),
      legacyText: ping,
    },
  ];
}

function cutoffIso(now: Date): string {
  const cutoff = new Date(now.getTime() - TEMPLATE_KEEPALIVE_DAYS * 24 * 60 * 60 * 1000);
  return cutoff.toISOString();
}

async function recentlySentTemplateNames(now: Date): Promise<{ ok: true; names: Set<string> } | { ok: false; error: string }> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("whatsapp_outbound_messages")
    .select("payload")
    .eq("channel_event", TEMPLATE_KEEPALIVE_CHANNEL)
    .eq("status", "sent")
    .gte("created_at", cutoffIso(now));

  if (error) return { ok: false, error: error.message };

  const names = new Set<string>();
  for (const row of data ?? []) {
    const payload = row.payload as { templateName?: unknown } | null;
    if (typeof payload?.templateName === "string" && payload.templateName.trim()) {
      names.add(payload.templateName.trim());
    }
  }
  return { ok: true, names };
}

export async function runTemplateKeepalive(now = new Date()): Promise<TemplateKeepaliveRunResult> {
  const phone = getTemplateKeepalivePhone();
  const recent = await recentlySentTemplateNames(now);
  if (!recent.ok) {
    return {
      ok: false,
      phone,
      results: (Object.keys(WHATSAPP_TEMPLATE_ENV_KEYS) as WhatsAppInitiatedTemplateKey[]).map((key) => ({
        key,
        templateName: getWhatsAppTemplateName(key) ?? null,
        status: "error" as const,
        error: recent.error,
      })),
    };
  }

  const results: TemplateKeepaliveItemResult[] = [];
  const periodKey = now.toISOString().slice(0, 10);

  for (const spec of buildTemplateKeepaliveSpecs()) {
    const templateName = getWhatsAppTemplateName(spec.key) ?? null;
    if (!templateName) {
      results.push({ key: spec.key, templateName: null, status: "skipped_unconfigured" });
      continue;
    }
    if (recent.names.has(templateName)) {
      results.push({ key: spec.key, templateName, status: "skipped_recent" });
      continue;
    }

    const sent = await sendMetaWhatsAppInitiatedWithLog(phone, {
      templateKey: spec.key,
      channel_event: TEMPLATE_KEEPALIVE_CHANNEL,
      idempotency_key: `template_keepalive_${templateName}_${periodKey}`,
      bodyParameters: spec.bodyParameters,
      buttonDynamicParam: spec.buttonDynamicParam,
      legacyText: spec.legacyText,
    });

    if (sent.ok) {
      results.push({ key: spec.key, templateName, status: "sent" });
    } else {
      results.push({ key: spec.key, templateName, status: "error", error: sent.error });
    }
  }

  const ok = results.every((r) => r.status !== "error");
  return { ok, phone, results };
}
