"use server";

import { revalidatePath } from "next/cache";
import { notifyLinguisticNewQuestion } from "@/app/actions/notifications";
import { sendRespondentReturnEmail } from "@/lib/email";
import { wantsEmail, wantsWhatsApp } from "@/lib/communicationPreference";
import { notesWithoutProofreaderNames } from "@/lib/manager-proof-gate";
import { fetchReviewsForQuestions } from "@/lib/dual-proofreaders";
import { canAccessAdminFromServerCookie } from "@/lib/supabase/page-auth";
import { getSupabaseAdmin } from "@/lib/supabase/server";

type GateResult = { ok: true; warning?: string } | { ok: false; error: string };

const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ??
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");

function goLink(pathWithQuery: string): string {
  const path = pathWithQuery.startsWith("/") ? pathWithQuery : `/${pathWithQuery}`;
  return `${APP_URL}/api/go?r=${encodeURIComponent(path)}`;
}

function revalidateAdmin() {
  revalidatePath("/admin");
  revalidatePath("/admin/linguistic");
}

async function requireAdmin(): Promise<boolean> {
  return canAccessAdminFromServerCookie();
}

async function loadGateTarget(questionId: string, answerId?: string | null) {
  const supabase = getSupabaseAdmin();
  if (answerId) {
    const { data: answer } = await supabase
      .from("question_answers")
      .select("id, question_id, stage, assigned_respondent_id, response_text, proofreader_note")
      .eq("id", answerId)
      .eq("question_id", questionId)
      .maybeSingle();
    if (!answer) return null;
    return {
      questionId,
      answerId,
      stage: answer.stage as string,
      respondentId: (answer.assigned_respondent_id as string | null) ?? null,
      responseText: (answer.response_text as string | null) ?? null,
      proofreaderNote: (answer.proofreader_note as string | null) ?? null,
    };
  }
  const { data: question } = await supabase
    .from("questions")
    .select("id, stage, assigned_respondent_id, response_text, proofreader_note, short_id")
    .eq("id", questionId)
    .maybeSingle();
  if (!question) return null;
  return {
    questionId,
    answerId: null as string | null,
    stage: question.stage as string,
    respondentId: (question.assigned_respondent_id as string | null) ?? null,
    responseText: (question.response_text as string | null) ?? null,
    proofreaderNote: (question.proofreader_note as string | null) ?? null,
  };
}

export async function saveManagerProofDraft(opts: {
  questionId: string;
  answerId?: string | null;
  responseText?: string | null;
  proofreaderNote?: string | null;
}): Promise<GateResult> {
  if (!(await requireAdmin())) return { ok: false, error: "אין הרשאה" };
  const target = await loadGateTarget(opts.questionId, opts.answerId);
  if (!target) return { ok: false, error: "השאלה לא נמצאה" };
  if (target.stage !== "in_proofreading_lobby" && target.stage !== "pending_manager") {
    return { ok: false, error: "אפשר לערוך רק בזמן הגהה או אצל מנהלת המערכת" };
  }

  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();
  const patch: { updated_at: string; response_text?: string | null; proofreader_note?: string | null } = {
    updated_at: now,
  };
  if (opts.responseText !== undefined) patch.response_text = opts.responseText?.trim() || null;
  if (opts.proofreaderNote !== undefined) patch.proofreader_note = opts.proofreaderNote?.trim() || null;

  if (target.answerId) {
    const { error } = await supabase.from("question_answers").update(patch).eq("id", target.answerId);
    if (error) return { ok: false, error: error.message };
  }
  const { error } = await supabase.from("questions").update(patch).eq("id", opts.questionId);
  if (error) return { ok: false, error: error.message };
  revalidateAdmin();
  return { ok: true };
}

export async function continueProofToLinguistic(opts: {
  questionId: string;
  answerId?: string | null;
  proofreaderNote?: string | null;
  responseText?: string | null;
}): Promise<GateResult> {
  if (!(await requireAdmin())) return { ok: false, error: "אין הרשאה" };
  const saved = await saveManagerProofDraft(opts);
  if (!saved.ok) return saved;
  const target = await loadGateTarget(opts.questionId, opts.answerId);
  if (!target) return { ok: false, error: "השאלה לא נמצאה" };
  if (target.stage !== "pending_manager" && target.stage !== "in_proofreading_lobby") {
    return { ok: false, error: "השאלה אינה ממתינה להחלטת מנהלת" };
  }
  if (target.stage === "in_proofreading_lobby") {
    const reviews = await fetchReviewsForQuestions(getSupabaseAdmin(), [opts.questionId]);
    if ((reviews[opts.questionId] ?? []).length < 2) {
      return { ok: false, error: "יש להמתין לסיום שתי המגיהות" };
    }
  }

  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();
  const note = opts.proofreaderNote !== undefined ? opts.proofreaderNote?.trim() || null : target.proofreaderNote;
  if (target.answerId) {
    const { error } = await supabase
      .from("question_answers")
      .update({ stage: "in_linguistic_review", proofreader_note: note, updated_at: now })
      .eq("id", target.answerId);
    if (error) return { ok: false, error: error.message };
  }
  const { error } = await supabase
    .from("questions")
    .update({ stage: "in_linguistic_review", proofreader_note: note, updated_at: now })
    .eq("id", opts.questionId);
  if (error) return { ok: false, error: error.message };
  await notifyLinguisticNewQuestion(opts.questionId).catch(() => {});
  revalidateAdmin();
  return { ok: true };
}

export async function returnProofToRespondent(opts: {
  questionId: string;
  answerId?: string | null;
  proofreaderNote?: string | null;
  responseText?: string | null;
}): Promise<GateResult> {
  if (!(await requireAdmin())) return { ok: false, error: "אין הרשאה" };
  const saved = await saveManagerProofDraft(opts);
  if (!saved.ok) return saved;
  const target = await loadGateTarget(opts.questionId, opts.answerId);
  if (!target) return { ok: false, error: "השאלה לא נמצאה" };
  if (target.stage !== "pending_manager" && target.stage !== "in_proofreading_lobby") {
    return { ok: false, error: "השאלה אינה ממתינה להחלטת מנהלת" };
  }
  if (target.stage === "in_proofreading_lobby") {
    const reviews = await fetchReviewsForQuestions(getSupabaseAdmin(), [opts.questionId]);
    if ((reviews[opts.questionId] ?? []).length < 2) {
      return { ok: false, error: "יש להמתין לסיום שתי המגיהות" };
    }
  }
  if (!target.respondentId) return { ok: false, error: "לא נמצא משיב/ה לשאלה" };

  const supabase = getSupabaseAdmin();
  const reviews = await fetchReviewsForQuestions(supabase, [opts.questionId]);
  const fallbackNote = notesWithoutProofreaderNames(reviews[opts.questionId] ?? []);
  const note =
    opts.proofreaderNote !== undefined
      ? opts.proofreaderNote?.trim() || null
      : fallbackNote || null;

  const now = new Date().toISOString();
  if (target.answerId) {
    const { error } = await supabase
      .from("question_answers")
      .update({
        stage: "with_respondent",
        proofreader_note: note,
        updated_at: now,
      })
      .eq("id", target.answerId);
    if (error) return { ok: false, error: error.message };
  }
  const { error } = await supabase
    .from("questions")
    .update({
      stage: "with_respondent",
      proofreader_note: note,
      updated_at: now,
    })
    .eq("id", opts.questionId);
  if (error) return { ok: false, error: error.message };

  await supabase.from("question_proofreader_reviews").delete().eq("question_id", opts.questionId);

  const warning = await notifyRespondentReturn(opts.questionId, target.respondentId, note);
  revalidateAdmin();
  return warning ? { ok: true, warning } : { ok: true };
}

async function notifyRespondentReturn(
  questionId: string,
  respondentId: string,
  note: string | null
): Promise<string | undefined> {
  const supabase = getSupabaseAdmin();
  const [{ data: question }, { data: profile }] = await Promise.all([
    supabase.from("questions").select("short_id").eq("id", questionId).maybeSingle(),
    supabase
      .from("profiles")
      .select("full_name_he, communication_preference, gender, phone")
      .eq("id", respondentId)
      .maybeSingle(),
  ]);
  if (!profile) return "השאלה הוחזרה, אך לא נמצא פרופיל משיב לשליחת התראה";

  const warnings: string[] = [];
  const pref = profile.communication_preference ?? "email";
  const gender = profile.gender === "F" || profile.gender === "M" ? profile.gender : null;
  const shortId = (question?.short_id as string | null) ?? questionId.slice(0, 8);

  if (wantsEmail(pref)) {
    try {
      const { data: authUser } = await supabase.auth.admin.getUserById(respondentId);
      const email = authUser?.user?.email?.trim();
      if (email) {
        const sent = await sendRespondentReturnEmail(
          email,
          profile.full_name_he ?? null,
          shortId,
          questionId,
          note,
          gender
        );
        if (!sent.ok) warnings.push(sent.error);
      }
    } catch (e) {
      warnings.push(e instanceof Error ? e.message : "שליחת המייל נכשלה");
    }
  }

  if (wantsWhatsApp(pref)) {
    const phone = profile.phone?.trim();
    if (!phone) {
      warnings.push("למשיב/ה אין מספר וואטסאפ");
    } else {
      try {
        const { sendMetaWhatsAppInitiatedWithLog } = await import("@/lib/whatsapp/outbound");
        const { waTemplateBodyParam } = await import("@/lib/whatsapp/templateConfig");
        const { extractWhatsAppUrlSuffix } = await import("@/lib/whatsapp/urlSuffix");
        const link = goLink(`/respondent?open=${encodeURIComponent(questionId)}`);
        const name = profile.full_name_he?.trim() ?? "";
        const result = await sendMetaWhatsAppInitiatedWithLog(phone, {
          templateKey: "respondent_return",
          channel_event: "respondent_return",
          idempotency_key: `respondent_return_${questionId}_${Date.now()}`,
          bodyParameters: [waTemplateBodyParam(name), shortId],
          buttonDynamicParam: extractWhatsAppUrlSuffix(link),
          legacyText: `שלום וברכה ${name || ""},\nהתשובה לשאלה ${shortId} הוחזרה אליך לתיקון.\nכניסה למערכת: ${link}`,
        });
        if (!result.ok) warnings.push(result.error);
      } catch (e) {
        warnings.push(e instanceof Error ? e.message : "שליחת הוואטסאפ נכשלה");
      }
    }
  }

  return warnings.length ? warnings.join(" · ") : undefined;
}
