"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { wantsEmail, wantsWhatsApp } from "@/lib/communicationPreference";
import { sendAssignmentLinkToRespondent, sendInactivityReminder, sendManualReminderToRespondent } from "@/lib/email";
import { notifyLobbyNewQuestion, notifyLinguisticNewQuestion } from "@/app/actions/notifications";
import type { QuestionStage } from "@/lib/types";
import { ADMIN_TABLE_STAGES } from "@/lib/types";
import { getActiveQuestions } from "@/lib/admin-active-questions";
import {
  ASKER_AGE_RANGE_LABELS,
  normalizeAskerAgeRangeInput,
  type AskerAgeRangeLabel,
} from "@/lib/asker-age-ranges";
import {
  audienceMatchesAskerGender,
  parseAskerAudience,
  type AskerAudience,
} from "@/lib/asker-audience";

function revalidateAdminTopics() {
  revalidatePath("/admin/topics");
  revalidatePath("/admin");
}

function safeError(message: string): string {
  return message || "שגיאה לא צפויה";
}

const APP_URL_FOR_LINKS =
  process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ??
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");

/** קישור דרך /api/go — כמו במיילים ובהתראות אחרות */
function goLinkRespondentAssignment(questionId: string): string {
  const path = `/respondent?open=${encodeURIComponent(questionId)}`;
  return `${APP_URL_FOR_LINKS}/api/go?r=${encodeURIComponent(path.startsWith("/") ? path : `/${path}`)}`;
}

function buildRespondentAssignmentWhatsAppParts(params: {
  fullNameHe: string | null;
  topicName: string | null;
  subTopicName: string | null;
  managerMessage: string | null;
  questionId: string;
}): {
  nameOnly: string;
  greetingLegacy: string;
  topicPart: string;
  managerNote: string;
  linkUrl: string;
} {
  const name = params.fullNameHe?.trim() ?? "";
  const nameOnly = name;
  const greetingLegacy = name ? `שלום ${name}` : "שלום";
  const topicPart = [params.topicName?.trim(), params.subTopicName?.trim()].filter(Boolean).join(" – ") || "כללי";
  const managerNote =
    params.managerMessage?.trim() ? `הערת מנהל: ${params.managerMessage.trim()}` : "";
  const linkUrl = goLinkRespondentAssignment(params.questionId);
  return { nameOnly, greetingLegacy, topicPart, managerNote, linkUrl };
}

/**
 * מייל + וואטסאפ לפי communication_preference (כמו לובי/לשוני).
 */
async function sendRespondentAssignmentNotifications(opts: {
  supabase: ReturnType<typeof getSupabaseAdmin>;
  respondentId: string;
  questionId: string;
  questionLabel: string | null;
  topicName: string | null;
  subTopicName: string | null;
  managerMessage: string | null;
  profile: {
    full_name_he: string | null;
    communication_preference: string | null;
    gender: string | null;
    phone: string | null;
  };
  whatsappIdempotencyKey: string;
}): Promise<void> {
  const pref = opts.profile.communication_preference ?? undefined;
  const respondentGender = (opts.profile.gender === "F" || opts.profile.gender === "M" ? opts.profile.gender : null) as
    | "M"
    | "F"
    | null;

  if (wantsEmail(pref)) {
    try {
      const { data: authUser } = await opts.supabase.auth.admin.getUserById(opts.respondentId);
      const email = authUser?.user?.email?.trim();
      if (email) {
        await sendAssignmentLinkToRespondent(
          email,
          opts.profile.full_name_he ?? null,
          opts.managerMessage?.trim() || null,
          opts.questionLabel,
          opts.questionId,
          opts.topicName,
          opts.subTopicName,
          respondentGender
        );
      }
    } catch (emailErr) {
      console.error("[sendRespondentAssignmentNotifications] email send failed", {
        respondentId: opts.respondentId,
        questionId: opts.questionId,
        error: emailErr,
      });
    }
  }

  if (wantsWhatsApp(pref)) {
    try {
      const phone = opts.profile.phone?.trim();
      if (!phone) {
        console.warn("[sendRespondentAssignmentNotifications] wants WhatsApp but no phone on profile", opts.respondentId);
        return;
      }
      const parts = buildRespondentAssignmentWhatsAppParts({
        fullNameHe: opts.profile.full_name_he,
        topicName: opts.topicName,
        subTopicName: opts.subTopicName,
        managerMessage: opts.managerMessage,
        questionId: opts.questionId,
      });
      const waBody = `${parts.greetingLegacy},\nשובצה לך שאלה חדשה לטיפול בנושא ${parts.topicPart}.\nכניסה למערכת: ${parts.linkUrl}${parts.managerNote ? `\n${parts.managerNote}` : ""}`;
      const { sendMetaWhatsAppInitiatedWithLog } = await import("@/lib/whatsapp/outbound");
      const { waTemplateBodyParam } = await import("@/lib/whatsapp/templateConfig");
      const { extractWhatsAppUrlSuffix } = await import("@/lib/whatsapp/urlSuffix");
      const linkSuffix = extractWhatsAppUrlSuffix(parts.linkUrl);
      await sendMetaWhatsAppInitiatedWithLog(phone, {
        templateKey: "respondent_assignment",
        channel_event: "respondent_assignment",
        idempotency_key: opts.whatsappIdempotencyKey,
        // Template begins with fixed "שלום וברכה" so param 1 must be name-only (or invisible).
        bodyParameters: [waTemplateBodyParam(parts.nameOnly), parts.topicPart, waTemplateBodyParam(parts.managerNote)],
        buttonDynamicParam: linkSuffix,
        legacyText: waBody,
      });
    } catch (whatsAppErr) {
      console.error("[sendRespondentAssignmentNotifications] WhatsApp send failed", {
        respondentId: opts.respondentId,
        questionId: opts.questionId,
        error: whatsAppErr,
      });
    }
  }
}

/** כפילות מינימלית מ־response-text — נשמר כאן כדי שלא ייבא ה־actions bundle מודולים מיותרים */
function sanitizeLinguisticSignatureStored(html: unknown): string {
  const s = typeof html === "string" ? html : html == null ? "" : String(html);
  if (!s.trim()) return "";
  return s
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<(\/?)([a-z0-9]+)(\s[^>]*)?>/gi, (_, slash: string, tag: string) => {
      const t = tag.toLowerCase();
      const allowed = new Set(["b", "strong", "br", "div"]);
      if (t === "br" && slash) return "";
      if (t === "br") return "<br>";
      if (!allowed.has(t)) return "";
      return `<${slash}${t}>`;
    });
}

export interface RespondentOption {
  id: string;
  full_name_he: string | null;
}

export async function getRespondents(): Promise<RespondentOption[]> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name_he")
      .eq("is_respondent", true)
      .order("full_name_he");

    if (error) return [];
    return (data ?? []).map((p) => ({ id: p.id, full_name_he: p.full_name_he ?? null }));
  } catch {
    return [];
  }
}

/** רשימת מגיהים לסינון בנתונים */
export async function getProofreadersList(): Promise<RespondentOption[]> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name_he")
      .eq("is_proofreader", true)
      .order("full_name_he");
    if (error) return [];
    return (data ?? []).map((p) => ({ id: p.id, full_name_he: p.full_name_he ?? null }));
  } catch {
    return [];
  }
}

export interface RespondentWithEligibility extends RespondentOption {
  eligible: boolean;
  reason?: string;
}

const ACTIVE_STAGES_FOR_COUNT: QuestionStage[] = [
  "with_respondent",
  "in_proofreading_lobby",
  "in_linguistic_review",
  "ready_for_sending",
];

/** משיבים עם סטטוס זמינות לשיבוץ (מכסה, צינון, קהל יעד, גיל, נושא) */
export async function getRespondentsWithEligibility(
  questionId: string,
  topicId?: string | null
): Promise<RespondentWithEligibility[]> {
  try {
    const supabase = getSupabaseAdmin();
    const { data: questionMeta } = await supabase
      .from("questions")
      .select("asker_gender, asker_age, topic_id")
      .eq("id", questionId)
      .maybeSingle();
    const askerGender =
      questionMeta?.asker_gender === "M" || questionMeta?.asker_gender === "F"
        ? questionMeta.asker_gender
        : null;
    const askerAge = normalizeAskerAgeRangeInput(questionMeta?.asker_age ?? null);
    const effectiveTopicId = topicId ?? questionMeta?.topic_id ?? null;

    const { data: profiles, error: pe } = await supabase
      .from("profiles")
      .select("id, full_name_he, concurrency_limit, cooldown_days, asker_audience")
      .eq("is_respondent", true)
      .order("full_name_he");
    if (pe || !profiles?.length) return [];

    const ids = profiles.map((p) => p.id);
    const topicsByProfile: Record<string, string[]> = {};
    const ageRangesByProfile: Record<string, string[]> = {};
    for (const id of ids) {
      topicsByProfile[id] = [];
      ageRangesByProfile[id] = [];
    }
    const { data: rt } = await supabase
      .from("respondent_topics")
      .select("profile_id, topic_id")
      .in("profile_id", ids);
    for (const row of rt ?? []) {
      topicsByProfile[row.profile_id]?.push(row.topic_id);
    }
    const { data: rar } = await supabase
      .from("respondent_age_ranges")
      .select("profile_id, age_range")
      .in("profile_id", ids);
    for (const row of rar ?? []) {
      ageRangesByProfile[row.profile_id]?.push(String(row.age_range ?? "").trim());
    }
    const { data: activeCounts } = await supabase
      .from("questions")
      .select("assigned_respondent_id")
      .in("assigned_respondent_id", ids)
      .in("stage", ACTIVE_STAGES_FOR_COUNT);
    const countByRespondent: Record<string, number> = {};
    for (const id of ids) countByRespondent[id] = 0;
    for (const q of activeCounts ?? []) {
      if (q.assigned_respondent_id) countByRespondent[q.assigned_respondent_id] = (countByRespondent[q.assigned_respondent_id] ?? 0) + 1;
    }
    const { data: qaActiveCounts } = await supabase
      .from("question_answers")
      .select("assigned_respondent_id")
      .in("assigned_respondent_id", ids)
      .in("stage", ACTIVE_STAGES_FOR_COUNT);
    for (const q of qaActiveCounts ?? []) {
      if (q.assigned_respondent_id) countByRespondent[q.assigned_respondent_id] = (countByRespondent[q.assigned_respondent_id] ?? 0) + 1;
    }

    const { data: lastSent } = await supabase
      .from("questions")
      .select("assigned_respondent_id, sent_at")
      .in("assigned_respondent_id", ids)
      .eq("stage", "sent_archived")
      .not("sent_at", "is", null);
    const lastSentByRespondent: Record<string, string> = {};
    for (const q of lastSent ?? []) {
      if (q.assigned_respondent_id && q.sent_at) {
        const id = q.assigned_respondent_id;
        const existing = lastSentByRespondent[id];
        if (!existing || new Date(q.sent_at) > new Date(existing)) lastSentByRespondent[id] = q.sent_at;
      }
    }
    const { data: qaArchived } = await supabase
      .from("question_answers")
      .select("assigned_respondent_id, question_id")
      .eq("stage", "sent_archived")
      .in("assigned_respondent_id", ids);
    if (qaArchived?.length) {
      const qIds = [...new Set(qaArchived.map((q) => q.question_id))];
      const { data: qSent } = await supabase
        .from("questions")
        .select("id, sent_at")
        .in("id", qIds)
        .not("sent_at", "is", null);
      const sentByQ = Object.fromEntries((qSent ?? []).map((q) => [q.id, q.sent_at as string]));
      for (const qa of qaArchived) {
        const sentAt = qa.assigned_respondent_id && sentByQ[qa.question_id];
        if (sentAt) {
          const id = qa.assigned_respondent_id;
          const existing = lastSentByRespondent[id];
          if (!existing || new Date(sentAt) > new Date(existing)) lastSentByRespondent[id] = sentAt;
        }
      }
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return profiles.map((p) => {
      const limit = p.concurrency_limit ?? 1;
      const current = countByRespondent[p.id] ?? 0;
      const last = lastSentByRespondent[p.id];
      const cooldownDays = p.cooldown_days ?? 0;
      let eligible = true;
      let reason: string | undefined;

      const audience = parseAskerAudience(
        (p as { asker_audience?: string }).asker_audience
      );
      if (!audienceMatchesAskerGender(audience, askerGender)) {
        eligible = false;
        reason =
          askerGender === "M"
            ? "לא מיועד לפניות בחורים"
            : "לא מיועד לפניות בחורות";
      } else if (
        askerAge &&
        (ageRangesByProfile[p.id]?.length ?? 0) > 0 &&
        !ageRangesByProfile[p.id]!.includes(askerAge)
      ) {
        eligible = false;
        reason = "לא מיועד לטווח הגיל של הפונה";
      } else if (
        effectiveTopicId &&
        (topicsByProfile[p.id]?.length ?? 0) > 0 &&
        !topicsByProfile[p.id]!.includes(effectiveTopicId)
      ) {
        eligible = false;
        reason = "לא משויך לנושא השאלה";
      } else if (current >= limit) {
        eligible = false;
        reason = "סיים/ה מכסה";
      } else if (last && cooldownDays > 0) {
        const lastDate = new Date(last);
        lastDate.setHours(0, 0, 0, 0);
        const endCooldown = new Date(lastDate);
        endCooldown.setDate(endCooldown.getDate() + cooldownDays);
        if (endCooldown > today) {
          const daysLeft = Math.ceil((endCooldown.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
          eligible = false;
          reason = `נותרו עוד ${daysLeft} ימים לצינון`;
        }
      }
      return {
        id: p.id,
        full_name_he: p.full_name_he ?? null,
        eligible,
        reason,
      };
    });
  } catch {
    return [];
  }
}

export type SendReminderResult = { ok: true } | { ok: false; error: string };

export async function sendReminderToRespondent(questionId: string, answerId?: string | null): Promise<SendReminderResult> {
  try {
    console.log("[sendReminderToRespondent] started for question:", questionId, "answerId:", answerId);
    const supabase = getSupabaseAdmin();
    let respondentId: string | null = null;
    let topicId: string | null = null;
    let subTopicId: string | null = null;

    if (answerId) {
      const { data: a, error: ae } = await supabase
        .from("question_answers")
        .select("assigned_respondent_id, topic_id, sub_topic_id")
        .eq("id", answerId)
        .single();
      if (ae || !a?.assigned_respondent_id) return { ok: false, error: "תשובה או משיב לא נמצאו" };
      respondentId = a.assigned_respondent_id;
      topicId = a.topic_id ?? null;
      subTopicId = a.sub_topic_id ?? null;
    } else {
      const { data: q, error: qe } = await supabase
        .from("questions")
        .select("assigned_respondent_id, topic_id, sub_topic_id")
        .eq("id", questionId)
        .single();
      if (qe || !q?.assigned_respondent_id) return { ok: false, error: "שאלה או משיב לא נמצאו" };
      respondentId = q.assigned_respondent_id;
      topicId = q.topic_id ?? null;
      subTopicId = q.sub_topic_id ?? null;
    }

    let topicName: string | null = null;
    let subTopicName: string | null = null;
    if (topicId) {
      const { data: t } = await supabase.from("topics").select("name_he").eq("id", topicId).single();
      topicName = t?.name_he ?? null;
    }
    if (subTopicId) {
      const { data: s } = await supabase.from("sub_topics").select("name_he").eq("id", subTopicId).single();
      subTopicName = s?.name_he ?? null;
    }

    const { data: authUser } = await supabase.auth.admin.getUserById(respondentId!);
    const email = authUser?.user?.email?.trim();
    if (!email) return { ok: false, error: "לא נמצא אימייל למשיב/ה" };
    const res = await sendManualReminderToRespondent(email, topicName, subTopicName);
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export async function sendReminderToProofreaders(questionId: string, answerId?: string | null): Promise<SendReminderResult> {
  try {
    console.log("[sendReminderToProofreaders] started for question:", questionId, "answerId:", answerId);
    const supabase = getSupabaseAdmin();
    let content: string | undefined;
    let proofreader_type_id: string | null = null;

    if (answerId) {
      const { data: a, error: ae } = await supabase
        .from("question_answers")
        .select("proofreader_type_id")
        .eq("id", answerId)
        .single();
      if (ae || !a) return { ok: false, error: "תשובה לא נמצאה" };
      proofreader_type_id = a.proofreader_type_id ?? null;
      const { data: q } = await supabase.from("questions").select("content").eq("id", questionId).single();
      content = (q as { content?: string } | null)?.content;
    } else {
      const { data: q, error: qe } = await supabase
        .from("questions")
        .select("content, proofreader_type_id")
        .eq("id", questionId)
        .single();
      if (qe || !q) return { ok: false, error: "שאלה לא נמצאה" };
      content = (q as { content?: string }).content;
      proofreader_type_id = (q as { proofreader_type_id?: string | null }).proofreader_type_id ?? null;
    }

    const question = { content, proofreader_type_id };
    let profileIds = new Set<string>();
    const allProof = await supabase.from("profiles").select("id, proofreader_type_id").eq("is_proofreader", true);
    if (allProof.error) return { ok: false, error: `שגיאה: ${allProof.error.message}` };
    const allProofreaders = allProof.data ?? [];
    if (question.proofreader_type_id) {
      for (const p of allProofreaders) {
        if (p.proofreader_type_id === question.proofreader_type_id) profileIds.add(p.id);
      }
      const { data: fromJunction } = await supabase
        .from("profile_proofreader_types")
        .select("profile_id")
        .eq("proofreader_type_id", question.proofreader_type_id);
      for (const r of fromJunction ?? []) profileIds.add(r.profile_id);
    } else {
      for (const p of allProofreaders) profileIds.add(p.id);
    }
    if (profileIds.size === 0) {
      return { ok: false, error: question.proofreader_type_id
        ? "לא נמצאו מגיהים בקטגוריה הרלוונטית לשאלה. הוסף מגיה/ה עם הסוג המתאים או סמן סוג הגהה לשאלה."
        : "לא נמצאו מגיהים במערכת. הוסף מגיה/ה בניהול צוות וסמן סוג הגהה." };
    }
    const ids = Array.from(profileIds);
    const emails: string[] = [];
    for (const id of ids) {
      const { data: u } = await supabase.auth.admin.getUserById(id);
      if (u?.user?.email?.trim()) emails.push(u.user.email.trim());
    }
    if (emails.length === 0) return { ok: false, error: "לא נמצא אימייל למגיהים" };

    console.log("[sendReminderToProofreaders] נשלחת תזכורת לכתובות:", emails);

    for (const to of emails) {
      await sendInactivityReminder(to, "proofreader", question.content?.slice(0, 80));
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export type AssignResult = { ok: true } | { ok: false; error: string };

/** Create a question_answer row (one assignment per topic+respondent) and notify (מייל + וואטסאפ לפי העדפה). Does not update questions table. */
export async function assignQuestion(
  questionId: string,
  respondentId: string,
  topicId?: string | null,
  subTopicId?: string | null,
  managerMessage?: string | null
): Promise<AssignResult> {
  try {
    const supabase = getSupabaseAdmin();
    let proofreader_type_id: string | null = null;
    if (topicId) {
      const { data: topic } = await supabase
        .from("topics")
        .select("proofreader_type_id")
        .eq("id", topicId)
        .single();
      proofreader_type_id = topic?.proofreader_type_id ?? null;
    }
    const { error } = await supabase.from("question_answers").insert({
      question_id: questionId,
      topic_id: topicId || null,
      sub_topic_id: subTopicId || null,
      assigned_respondent_id: respondentId,
      proofreader_type_id,
      stage: "with_respondent",
      updated_at: new Date().toISOString(),
    });

    if (error) return { ok: false, error: error.message };

    try {
      const { data: qRow } = await supabase
        .from("questions")
        .select("short_id")
        .eq("id", questionId)
        .single();
      const questionLabel = (qRow as { short_id?: string | null } | null)?.short_id ?? null;

      let topicName: string | null = null;
      let subTopicName: string | null = null;
      if (topicId) {
        const { data: t } = await supabase.from("topics").select("name_he").eq("id", topicId).single();
        topicName = t?.name_he ?? null;
      }
      if (subTopicId) {
        const { data: s } = await supabase.from("sub_topics").select("name_he").eq("id", subTopicId).single();
        subTopicName = s?.name_he ?? null;
      }

      const { data: profile } = await supabase
        .from("profiles")
        .select("full_name_he, communication_preference, gender, phone")
        .eq("id", respondentId)
        .single();
      if (profile) {
        await sendRespondentAssignmentNotifications({
          supabase,
          respondentId,
          questionId,
          questionLabel,
          topicName,
          subTopicName,
          managerMessage: managerMessage?.trim() || null,
          profile: {
            full_name_he: profile.full_name_he as string | null,
            communication_preference: profile.communication_preference as string | null,
            gender: profile.gender as string | null,
            phone: profile.phone as string | null,
          },
          whatsappIdempotencyKey: `respondent_assign_${questionId}_${respondentId}`,
        });
      }
    } catch (mailErr) {
      console.error("assignQuestion: assignment notification failed", mailErr);
    }
    revalidatePath("/admin");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

/** Replace respondent/topic for an existing question_answer (שינוי שיבוץ במקום יצירת שיבוץ נוסף). */
export async function replaceQuestionAssignment(
  answerId: string,
  respondentId: string,
  topicId?: string | null,
  subTopicId?: string | null,
  managerMessage?: string | null
): Promise<AssignResult> {
  try {
    const supabase = getSupabaseAdmin();

    const { data: answer, error: fetchErr } = await supabase
      .from("question_answers")
      .select("question_id")
      .eq("id", answerId)
      .single();
    if (fetchErr || !answer) return { ok: false, error: "שיבוץ לא נמצא" };
    const questionId = (answer as { question_id: string }).question_id;

    let proofreader_type_id: string | null = null;
    if (topicId) {
      const { data: topic } = await supabase
        .from("topics")
        .select("proofreader_type_id")
        .eq("id", topicId)
        .single();
      proofreader_type_id = topic?.proofreader_type_id ?? null;
    }

    const { error } = await supabase
      .from("question_answers")
      .update({
        topic_id: topicId || null,
        sub_topic_id: subTopicId || null,
        assigned_respondent_id: respondentId,
        proofreader_type_id,
        stage: "with_respondent",
        updated_at: new Date().toISOString(),
      })
      .eq("id", answerId);
    if (error) return { ok: false, error: error.message };

    // שליחת מייל לשיבוץ החדש – בדומה ל-assignQuestion
    try {
      const { data: qRow } = await supabase
        .from("questions")
        .select("short_id, content")
        .eq("id", questionId)
        .single();
      const questionLabel = (qRow as { short_id?: string | null } | null)?.short_id ?? null;

      let topicName: string | null = null;
      let subTopicName: string | null = null;
      if (topicId) {
        const { data: t } = await supabase.from("topics").select("name_he").eq("id", topicId).single();
        topicName = t?.name_he ?? null;
      }
      if (subTopicId) {
        const { data: s } = await supabase.from("sub_topics").select("name_he").eq("id", subTopicId).single();
        subTopicName = s?.name_he ?? null;
      }

      const { data: profile } = await supabase
        .from("profiles")
        .select("full_name_he, communication_preference, gender, phone")
        .eq("id", respondentId)
        .single();
      if (profile) {
        await sendRespondentAssignmentNotifications({
          supabase,
          respondentId,
          questionId,
          questionLabel,
          topicName,
          subTopicName,
          managerMessage: managerMessage?.trim() || null,
          profile: {
            full_name_he: profile.full_name_he as string | null,
            communication_preference: profile.communication_preference as string | null,
            gender: profile.gender as string | null,
            phone: profile.phone as string | null,
          },
          whatsappIdempotencyKey: `respondent_reassign_${answerId}_${respondentId}`,
        });
      }
    } catch (mailErr) {
      console.error("replaceQuestionAssignment: assignment notification failed", mailErr);
    }

    revalidatePath("/admin");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export type UpdateStageResult = { ok: true } | { ok: false; error: string };

const VALID_STAGES: QuestionStage[] = [
  "waiting_assignment",
  "with_respondent",
  "in_proofreading_lobby",
  "in_linguistic_review",
  "ready_for_sending",
  "pending_manager",
  "sent_archived",
];

export async function updateQuestionStage(
  questionId: string,
  stage: QuestionStage
): Promise<UpdateStageResult> {
  if (!VALID_STAGES.includes(stage)) {
    return { ok: false, error: "סטטוס לא תקין" };
  }
  try {
    const supabase = getSupabaseAdmin();
    // שלב קודם לפני העדכון – כדי למנוע שליחת מיילים כפולה אם לא באמת השתנה
    const { data: before } = await supabase
      .from("questions")
      .select("stage")
      .eq("id", questionId)
      .single();

    const payload: { stage: QuestionStage; updated_at: string; sent_at?: string } = {
      stage,
      updated_at: new Date().toISOString(),
    };
    if (stage === "sent_archived") {
      payload.sent_at = new Date().toISOString();
    }
    const { error } = await supabase
      .from("questions")
      .update(payload)
      .eq("id", questionId);
    if (error) return { ok: false, error: error.message };

    // שליחת מיילים בהתאם לשינוי סטטוס
    if (before?.stage !== stage) {
      if (stage === "in_proofreading_lobby") {
        // מייל למגיהים כששאלה נכנסת ללובי
        await notifyLobbyNewQuestion(questionId).catch(() => {});
      } else if (stage === "in_linguistic_review") {
        // מייל לעורכים לשוניים כששאלה נכנסת לעריכה לשונית
        await notifyLinguisticNewQuestion(questionId).catch(() => {});
      }
      // לשלב המשיב – המייל הראשוני נשלח דרך assignQuestion, לכן לא שולחים כאן שוב
    }

    revalidatePath("/admin");
    revalidatePath("/admin/archive");
    revalidatePath("/admin/trash");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export interface QuestionAnswerRow {
  id: string;
  question_id: string;
  topic_id: string | null;
  sub_topic_id: string | null;
  assigned_respondent_id: string | null;
  assigned_proofreader_id: string | null;
  stage: QuestionStage;
  response_text: string | null;
  proofreader_note: string | null;
  pdf_url: string | null;
  pdf_generated_at: string | null;
  proofreader_type_id: string | null;
  topic_name_he?: string | null;
  sub_topic_name_he?: string | null;
  respondent_name?: string | null;
  proofreader_name?: string | null;
}

/** Load all question_answers for a question (for modal when question has multiple answers). */
export async function getQuestionAnswers(questionId: string): Promise<QuestionAnswerRow[]> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("question_answers")
      .select(
        "id, question_id, topic_id, sub_topic_id, assigned_respondent_id, assigned_proofreader_id, stage, response_text, proofreader_note, pdf_url, pdf_generated_at, proofreader_type_id, topics(name_he), sub_topics(name_he)"
      )
      .eq("question_id", questionId)
      .order("created_at", { ascending: true });
    if (error) return [];
    const rows = (data ?? []) as (QuestionAnswerRow & { topics?: { name_he?: string } | null; sub_topics?: { name_he?: string } | null })[];
    const profileIds = [...new Set(rows.flatMap((r) => [r.assigned_respondent_id, r.assigned_proofreader_id]).filter(Boolean))] as string[];
    let names: Record<string, string> = {};
    if (profileIds.length > 0) {
      const { data: profiles } = await supabase.from("profiles").select("id, full_name_he").in("id", profileIds);
      if (profiles) names = Object.fromEntries(profiles.map((p) => [p.id, p.full_name_he ?? ""]));
    }
    return rows.map((r) => ({
      id: r.id,
      question_id: r.question_id,
      topic_id: r.topic_id ?? null,
      sub_topic_id: r.sub_topic_id ?? null,
      assigned_respondent_id: r.assigned_respondent_id ?? null,
      assigned_proofreader_id: r.assigned_proofreader_id ?? null,
      stage: r.stage,
      response_text: r.response_text ?? null,
      proofreader_note: r.proofreader_note ?? null,
      pdf_url: r.pdf_url ?? null,
      pdf_generated_at: r.pdf_generated_at ?? null,
      proofreader_type_id: r.proofreader_type_id ?? null,
      topic_name_he: r.topics?.name_he ?? null,
      sub_topic_name_he: r.sub_topics?.name_he ?? null,
      respondent_name: r.assigned_respondent_id ? (names[r.assigned_respondent_id]?.trim() || null) : null,
      proofreader_name: r.assigned_proofreader_id ? (names[r.assigned_proofreader_id]?.trim() || null) : null,
    }));
  } catch {
    return [];
  }
}

/** Update stage of a single question_answer (for modal when row is from question_answers). */
export async function updateQuestionAnswerStage(
  answerId: string,
  stage: QuestionStage
): Promise<UpdateStageResult> {
  if (!VALID_STAGES.includes(stage)) return { ok: false, error: "סטטוס לא תקין" };
  try {
    const supabase = getSupabaseAdmin();
    const { data: answer, error: fetchErr } = await supabase
      .from("question_answers")
      .select("question_id")
      .eq("id", answerId)
      .single();
    if (fetchErr || !answer) return { ok: false, error: "תשובה לא נמצאה" };
    const questionId = (answer as { question_id: string }).question_id;

    const { data: before } = await supabase.from("question_answers").select("stage").eq("id", answerId).single();
    const payload: { stage: QuestionStage; updated_at: string } = {
      stage,
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabase.from("question_answers").update(payload).eq("id", answerId);
    if (error) return { ok: false, error: error.message };

    if (before?.stage !== stage) {
      if (stage === "in_proofreading_lobby") await notifyLobbyNewQuestion(questionId).catch(() => {});
      else if (stage === "in_linguistic_review") await notifyLinguisticNewQuestion(questionId).catch(() => {});
    }
    revalidatePath("/admin");
    revalidatePath("/admin/archive");
    revalidatePath("/admin/trash");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export type DeleteQuestionResult = { ok: true } | { ok: false; error: string };
export type DeleteQuestionAnswerResult = { ok: true } | { ok: false; error: string };
export type PermanentlyDeleteQuestionAnswerResult = { ok: true } | { ok: false; error: string };
export type RestoreQuestionAnswerResult = { ok: true } | { ok: false; error: string };

export async function deleteQuestion(questionId: string): Promise<DeleteQuestionResult> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from("questions")
      .update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", questionId);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/admin");
    revalidatePath("/admin/trash");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

/** Soft-delete a single answer (question_answers row) without moving the whole question to trash. */
export async function deleteQuestionAnswer(answerId: string): Promise<DeleteQuestionAnswerResult> {
  try {
    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();
    const { error } = await supabase
      .from("question_answers")
      .update({ deleted_at: now, updated_at: now })
      .eq("id", answerId);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/admin");
    revalidatePath("/admin/trash");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

/** Restore a single answer from trash (clear deleted_at). */
export async function restoreQuestionAnswer(answerId: string): Promise<RestoreQuestionAnswerResult> {
  try {
    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();
    const { error } = await supabase
      .from("question_answers")
      .update({ deleted_at: null, updated_at: now })
      .eq("id", answerId);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/admin");
    revalidatePath("/admin/trash");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export async function restoreQuestion(questionId: string): Promise<UpdateStageResult> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from("questions")
      .update({ deleted_at: null, updated_at: new Date().toISOString() })
      .eq("id", questionId);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/admin");
    revalidatePath("/admin/trash");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export type PermanentlyDeleteQuestionResult = { ok: true } | { ok: false; error: string };

export async function permanentlyDeleteQuestion(questionId: string): Promise<PermanentlyDeleteQuestionResult> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("questions").delete().eq("id", questionId);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/admin");
    revalidatePath("/admin/trash");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

/** Permanently delete a single answer row from question_answers. */
export async function permanentlyDeleteQuestionAnswer(answerId: string): Promise<PermanentlyDeleteQuestionAnswerResult> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("question_answers").delete().eq("id", answerId);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/admin");
    revalidatePath("/admin/trash");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

// ---- Proofreader types (סוגי הגהה) ----
export interface ProofreaderTypeOption {
  id: string;
  name_he: string;
  slug: string;
  sort_order: number;
}

export async function getProofreaderTypes(): Promise<ProofreaderTypeOption[]> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("proofreader_types")
      .select("id, name_he, slug, sort_order")
      .order("sort_order");
    if (error) return [];
    return (data ?? []) as ProofreaderTypeOption[];
  } catch {
    return [];
  }
}

export async function createProofreaderType(data: {
  name_he: string;
  slug: string;
  sort_order?: number;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseAdmin();
    const { data: row, error } = await supabase
      .from("proofreader_types")
      .insert({
        name_he: data.name_he.trim(),
        slug: data.slug.trim() || data.name_he.trim().replace(/\s+/g, "-"),
        sort_order: data.sort_order ?? 0,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    revalidateAdminTopics();
    return { ok: true, id: row.id };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export async function updateProofreaderType(
  id: string,
  data: { name_he?: string; slug?: string; sort_order?: number }
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseAdmin();
    const payload: Record<string, unknown> = {};
    if (data.name_he !== undefined) payload.name_he = data.name_he.trim();
    if (data.slug !== undefined) payload.slug = data.slug.trim();
    if (data.sort_order !== undefined) payload.sort_order = data.sort_order;
    const { error } = await supabase.from("proofreader_types").update(payload).eq("id", id);
    if (error) return { ok: false, error: error.message };
    revalidateAdminTopics();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export async function deleteProofreaderType(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("proofreader_types").delete().eq("id", id);
    if (error) return { ok: false, error: error.message };
    revalidateAdminTopics();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

// ---- Topics & sub-topics (נושאים ותת-נושאים) ----
export interface SubTopicOption {
  id: string;
  topic_id: string;
  name_he: string;
}

export interface TopicOption {
  id: string;
  name_he: string;
  slug: string;
  proofreader_type_id: string;
  proofreader_type_name_he?: string;
  sub_topics: SubTopicOption[];
}

export async function getTopicsWithSubTopics(): Promise<TopicOption[]> {
  try {
    const supabase = getSupabaseAdmin();
    const { data: topics, error: te } = await supabase
      .from("topics")
      .select("id, name_he, slug, proofreader_type_id")
      .order("name_he");
    if (te || !topics?.length) {
      const { data: types } = await supabase.from("proofreader_types").select("id, name_he");
      const typeMap = Object.fromEntries((types ?? []).map((t: { id: string; name_he: string }) => [t.id, t.name_he]));
      return (topics ?? []).map((t) => ({
        ...t,
        proofreader_type_name_he: typeMap[t.proofreader_type_id],
        sub_topics: [],
      }));
    }
    const typeIds = [...new Set(topics.map((t) => t.proofreader_type_id))];
    const { data: types } = await supabase.from("proofreader_types").select("id, name_he");
    const typeMap = Object.fromEntries((types ?? []).map((t: { id: string; name_he: string }) => [t.id, t.name_he]));
    const { data: subTopics } = await supabase
      .from("sub_topics")
      .select("id, topic_id, name_he")
      .in("topic_id", topics.map((t) => t.id));
    const byTopic: Record<string, SubTopicOption[]> = {};
    for (const t of topics) byTopic[t.id] = [];
    for (const s of subTopics ?? []) {
      if (byTopic[s.topic_id]) byTopic[s.topic_id].push(s);
    }
    return topics.map((t) => ({
      id: t.id,
      name_he: t.name_he,
      slug: t.slug,
      proofreader_type_id: t.proofreader_type_id,
      proofreader_type_name_he: typeMap[t.proofreader_type_id],
      sub_topics: byTopic[t.id] ?? [],
    }));
  } catch {
    return [];
  }
}

export async function createTopic(data: {
  name_he: string;
  slug?: string;
  proofreader_type_id: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseAdmin();
    const slug = data.slug?.trim() || data.name_he.trim().replace(/\s+/g, "-");
    const { data: row, error } = await supabase
      .from("topics")
      .insert({
        name_he: data.name_he.trim(),
        slug,
        proofreader_type_id: data.proofreader_type_id,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    revalidateAdminTopics();
    return { ok: true, id: row.id };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export async function updateTopic(
  id: string,
  data: { name_he?: string; slug?: string; proofreader_type_id?: string }
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseAdmin();
    const payload: Record<string, unknown> = {};
    if (data.name_he !== undefined) payload.name_he = data.name_he.trim();
    if (data.slug !== undefined) payload.slug = data.slug.trim();
    if (data.proofreader_type_id !== undefined) payload.proofreader_type_id = data.proofreader_type_id;
    const { error } = await supabase.from("topics").update(payload).eq("id", id);
    if (error) return { ok: false, error: error.message };
    revalidateAdminTopics();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export async function deleteTopic(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("topics").delete().eq("id", id);
    if (error) return { ok: false, error: error.message };
    revalidateAdminTopics();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

/** מזהי המשיבים המשויכים לנושא */
export async function getTopicRespondentIds(topicId: string): Promise<string[]> {
  try {
    const supabase = getSupabaseAdmin();
    const { data } = await supabase.from("respondent_topics").select("profile_id").eq("topic_id", topicId);
    return (data ?? []).map((r: { profile_id: string }) => r.profile_id);
  } catch {
    return [];
  }
}

/** עדכון שיוך משיבים לנושא */
export async function setTopicRespondents(
  topicId: string,
  profileIds: string[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseAdmin();
    await supabase.from("respondent_topics").delete().eq("topic_id", topicId);
    const ids = profileIds.filter(Boolean);
    if (ids.length > 0) {
      const { error } = await supabase.from("respondent_topics").insert(
        ids.map((profile_id) => ({ profile_id, topic_id: topicId }))
      );
      if (error) return { ok: false, error: error.message };
    }
    revalidateAdminTopics();
    revalidatePath("/admin/team");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export async function createSubTopic(data: { topic_id: string; name_he: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseAdmin();
    const { data: row, error } = await supabase
      .from("sub_topics")
      .insert({ topic_id: data.topic_id, name_he: data.name_he.trim() })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    revalidateAdminTopics();
    return { ok: true, id: row.id };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export async function updateSubTopic(id: string, data: { name_he?: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseAdmin();
    if (data.name_he === undefined) return { ok: true };
    const { error } = await supabase.from("sub_topics").update({ name_he: data.name_he.trim() }).eq("id", id);
    if (error) return { ok: false, error: error.message };
    revalidateAdminTopics();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export async function deleteSubTopic(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("sub_topics").delete().eq("id", id);
    if (error) return { ok: false, error: error.message };
    revalidateAdminTopics();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export interface TeamProfileRow {
  id: string;
  full_name_he: string | null;
  email: string | null;
  phone: string | null;
  gender: "M" | "F";
  /** קהל פונים: בחורים / בחורות / גם וגם */
  asker_audience: AskerAudience;
  is_respondent: boolean;
  is_proofreader: boolean;
  is_linguistic_editor: boolean;
  is_technical_lead: boolean;
  proofreader_type_id: string | null;
  proofreader_type_name_he: string | null;
  /** כל סוגי ההגהה של המגיה (מטבלת צירוף) */
  proofreader_type_ids: string[];
  communication_preference: "whatsapp" | "email" | "both";
  concurrency_limit: number;
  cooldown_days: number;
  /** נושאים שמשויכים למשיב/ה (רק למשיבים) */
  topic_ids: string[];
  /** טווחי גיל שהמשיב/ה יכול/ה לענות להם */
  respondent_age_ranges: AskerAgeRangeLabel[];
}

export async function getTeamProfiles(): Promise<TeamProfileRow[]> {
  try {
    const supabase = getSupabaseAdmin();
    const { data: profiles, error } = await supabase
    .from("profiles")
    .select(
      "id, full_name_he, gender, asker_audience, is_respondent, is_proofreader, is_linguistic_editor, is_technical_lead, proofreader_type_id, communication_preference, concurrency_limit, cooldown_days, phone"
    )
    .order("full_name_he");

  if (error) return [];

  const ids = (profiles ?? []).map((p) => p.id);
  const emailMap: Record<string, string> = {};
  if (ids.length > 0) {
    const { data: authData } = await supabase.auth.admin.listUsers({ perPage: 1000 });
    const users = authData?.users ?? [];
    for (const u of users) {
      if (u.email) emailMap[u.id] = u.email;
    }
  }

  const { data: ppt } = await supabase.from("profile_proofreader_types").select("profile_id, proofreader_type_id");
  const typeIdsByProfile: Record<string, string[]> = {};
  for (const id of ids) typeIdsByProfile[id] = [];
  for (const row of ppt ?? []) {
    if (typeIdsByProfile[row.profile_id]) typeIdsByProfile[row.profile_id].push(row.proofreader_type_id);
  }
  const allTypeIds = [...new Set((profiles ?? []).map((p) => p.proofreader_type_id).filter(Boolean))] as string[];
  for (const tid of Object.values(typeIdsByProfile).flat()) allTypeIds.push(tid);
  const typeMap: Record<string, string> = {};
  if (allTypeIds.length > 0) {
    const { data: types } = await supabase.from("proofreader_types").select("id, name_he").in("id", [...new Set(allTypeIds)]);
    for (const t of types ?? []) typeMap[t.id] = t.name_he;
  }

  const { data: rt } = await supabase.from("respondent_topics").select("profile_id, topic_id");
  const topicsByProfile: Record<string, string[]> = {};
  for (const id of ids) topicsByProfile[id] = [];
  for (const row of rt ?? []) {
    if (topicsByProfile[row.profile_id]) topicsByProfile[row.profile_id].push(row.topic_id);
  }

  const { data: rar } = await supabase
    .from("respondent_age_ranges")
    .select("profile_id, age_range");
  const ageRangesByProfile: Record<string, AskerAgeRangeLabel[]> = {};
  for (const id of ids) ageRangesByProfile[id] = [];
  for (const row of rar ?? []) {
    if (!ageRangesByProfile[row.profile_id]) continue;
    const age = String(row.age_range ?? "").trim();
    if ((ASKER_AGE_RANGE_LABELS as readonly string[]).includes(age)) {
      ageRangesByProfile[row.profile_id]!.push(age as AskerAgeRangeLabel);
    }
  }

  return (profiles ?? []).map((p) => {
    const typeIds = typeIdsByProfile[p.id]?.length ? typeIdsByProfile[p.id] : (p.proofreader_type_id ? [p.proofreader_type_id] : []);
    const primaryId = p.proofreader_type_id ?? typeIds[0] ?? null;
    const names = typeIds.map((tid) => typeMap[tid]).filter(Boolean);
    return {
      id: p.id,
      full_name_he: p.full_name_he ?? null,
      email: emailMap[p.id] ?? null,
      phone: p.phone ?? null,
      gender: p.gender as "M" | "F",
      asker_audience: parseAskerAudience((p as { asker_audience?: string }).asker_audience),
      is_respondent: p.is_respondent ?? false,
      is_proofreader: p.is_proofreader ?? false,
      is_linguistic_editor: p.is_linguistic_editor ?? false,
      is_technical_lead: (p as { is_technical_lead?: boolean }).is_technical_lead ?? false,
      proofreader_type_id: primaryId,
      proofreader_type_name_he: names.length ? names.join(", ") : (primaryId ? typeMap[primaryId] ?? null : null),
      proofreader_type_ids: typeIds,
      communication_preference: (p.communication_preference ?? "email") as TeamProfileRow["communication_preference"],
      concurrency_limit: p.concurrency_limit ?? 1,
      cooldown_days: p.cooldown_days ?? 0,
      topic_ids: topicsByProfile[p.id] ?? [],
      respondent_age_ranges: ageRangesByProfile[p.id] ?? [],
    };
  });
  } catch {
    return [];
  }
}

export type UpdateTeamMemberResult = { ok: true } | { ok: false; error: string };

export async function updateTeamMember(
  profileId: string,
  data: {
    full_name_he: string | null;
    gender: "M" | "F";
    asker_audience: AskerAudience;
    is_respondent: boolean;
    is_proofreader: boolean;
    is_linguistic_editor: boolean;
    is_technical_lead: boolean;
    proofreader_type_id: string | null;
    proofreader_type_ids: string[];
    communication_preference: "whatsapp" | "email" | "both";
    phone: string | null;
    concurrency_limit: number;
    cooldown_days: number;
    topic_ids: string[];
    respondent_age_ranges: AskerAgeRangeLabel[];
  }
): Promise<UpdateTeamMemberResult> {
  try {
    const supabase = getSupabaseAdmin();
    const typeIds = (data.proofreader_type_ids ?? []).filter(Boolean);
    const proofreader_type_id = data.is_proofreader && typeIds.length > 0 ? typeIds[0] : null;
    const { error } = await supabase
      .from("profiles")
      .update({
        full_name_he: data.full_name_he || null,
        gender: data.gender,
        asker_audience: parseAskerAudience(data.asker_audience),
        is_respondent: data.is_respondent,
        is_proofreader: data.is_proofreader,
        is_linguistic_editor: data.is_linguistic_editor,
        is_technical_lead: data.is_technical_lead,
        proofreader_type_id,
        communication_preference: data.communication_preference,
        phone: data.phone?.trim() || null,
        concurrency_limit: data.concurrency_limit,
        cooldown_days: data.cooldown_days,
        updated_at: new Date().toISOString(),
      })
      .eq("id", profileId);

    if (error) return { ok: false, error: error.message };

    await supabase.from("profile_proofreader_types").delete().eq("profile_id", profileId);
    if (typeIds.length > 0) {
      await supabase.from("profile_proofreader_types").insert(
        typeIds.map((proofreader_type_id) => ({ profile_id: profileId, proofreader_type_id }))
      );
    }

    await supabase.from("respondent_topics").delete().eq("profile_id", profileId);
    if (data.topic_ids?.length) {
      await supabase.from("respondent_topics").insert(
        data.topic_ids.map((topic_id) => ({ profile_id: profileId, topic_id }))
      );
    }
    await supabase.from("respondent_age_ranges").delete().eq("profile_id", profileId);
    if (data.is_respondent && data.respondent_age_ranges?.length) {
      await supabase.from("respondent_age_ranges").insert(
        data.respondent_age_ranges.map((age_range) => ({ profile_id: profileId, age_range }))
      );
    }
    revalidatePath("/admin/team");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export type CreateTeamMemberResult = { ok: true; userId: string } | { ok: false; error: string };

export async function createTeamMember(data: {
  email: string;
  password: string;
  full_name_he: string | null;
  gender: "M" | "F";
  asker_audience: AskerAudience;
  is_respondent: boolean;
  is_proofreader: boolean;
  is_linguistic_editor: boolean;
  is_technical_lead: boolean;
  proofreader_type_ids: string[];
  communication_preference: "whatsapp" | "email" | "both";
  phone: string | null;
  concurrency_limit: number;
  cooldown_days: number;
  topic_ids: string[];
  respondent_age_ranges: AskerAgeRangeLabel[];
}): Promise<CreateTeamMemberResult> {
  try {
    const supabase = getSupabaseAdmin();
    const normalizedEmail = data.email.trim().toLowerCase();

    // מנסים ליצור משתמש חדש ב-auth; אם כבר קיים, נאתר אותו לפי האימייל ונמשיך ליצירת פרופיל
    const { data: authData, error: authError } = await supabase.auth.admin.createUser({
      email: normalizedEmail,
      password: data.password,
      email_confirm: true,
    });

    let userId = authData.user?.id as string | undefined;

    if (authError) {
      const message = authError.message || "";
      const isAlreadyRegistered =
        message.includes("already registered") ||
        message.includes("User already exists") ||
        message.includes("User already registered");

      // אם זו לא שגיאה של "משתמש כבר קיים" – מחזירים שגיאה רגילה
      if (!isAlreadyRegistered) {
        return { ok: false, error: authError.message };
      }

      // המשתמש כבר קיים ב-auth – מחפשים אותו לפי אימייל
      const { data: listData, error: listError } = await supabase.auth.admin.listUsers({ perPage: 1000 });
      if (listError) {
        return { ok: false, error: authError.message };
      }
      const existing = (listData?.users ?? []).find(
        (u) => u.email && u.email.trim().toLowerCase() === normalizedEmail
      );
      userId = existing?.id;
    }

    if (!userId) return { ok: false, error: "לא נוצר משתמש" };

    const typeIds = (data.proofreader_type_ids ?? []).filter(Boolean);
    const proofreader_type_id = data.is_proofreader && typeIds.length > 0 ? typeIds[0] : null;
    const profileRow = {
      id: userId,
      full_name_he: data.full_name_he || null,
      gender: data.gender,
      asker_audience: parseAskerAudience(data.asker_audience),
      is_respondent: data.is_respondent,
      is_proofreader: data.is_proofreader,
      is_linguistic_editor: data.is_linguistic_editor,
      is_technical_lead: data.is_technical_lead,
      proofreader_type_id,
      communication_preference: data.communication_preference,
      phone: data.phone?.trim() || null,
      concurrency_limit: data.concurrency_limit,
      cooldown_days: data.cooldown_days,
    };
    const { error: profileError } = await supabase
      .from("profiles")
      .upsert(profileRow, { onConflict: "id" });

    if (profileError) return { ok: false, error: profileError.message };

    await supabase.from("profile_proofreader_types").delete().eq("profile_id", userId);
    if (typeIds.length > 0) {
      await supabase.from("profile_proofreader_types").insert(
        typeIds.map((proofreader_type_id) => ({ profile_id: userId, proofreader_type_id }))
      );
    }

    await supabase.from("respondent_topics").delete().eq("profile_id", userId);
    if (data.topic_ids?.length) {
      await supabase.from("respondent_topics").insert(
        data.topic_ids.map((topic_id) => ({ profile_id: userId, topic_id }))
      );
    }
    await supabase.from("respondent_age_ranges").delete().eq("profile_id", userId);
    if (data.is_respondent && data.respondent_age_ranges?.length) {
      await supabase.from("respondent_age_ranges").insert(
        data.respondent_age_ranges.map((age_range) => ({ profile_id: userId, age_range }))
      );
    }
    revalidatePath("/admin/team");
    return { ok: true, userId };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export type SetTeamMemberPasswordResult = { ok: true } | { ok: false; error: string };

/** קביעת סיסמה ידנית לאיש צוות קיים — למנהל/אחראי טכני בלבד */
export async function setTeamMemberPassword(
  profileId: string,
  password: string
): Promise<SetTeamMemberPasswordResult> {
  try {
    const { canAccessAdminFromServerCookie } = await import("@/lib/supabase/page-auth");
    const allowed = await canAccessAdminFromServerCookie();
    if (!allowed) return { ok: false, error: "אין הרשאה" };

    const nextPassword = (password ?? "").trim();
    if (nextPassword.length < 6) {
      return { ok: false, error: "הסיסמה חייבת להכיל לפחות 6 תווים." };
    }

    const id = (profileId ?? "").trim();
    if (!id) return { ok: false, error: "חסר מזהה משתמש" };

    const supabase = getSupabaseAdmin();
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("id")
      .eq("id", id)
      .maybeSingle();
    if (profileError) return { ok: false, error: safeError(profileError.message) };
    if (!profile) return { ok: false, error: "איש הצוות לא נמצא" };

    const { error } = await supabase.auth.admin.updateUserById(id, {
      password: nextPassword,
    });
    if (error) return { ok: false, error: safeError(error.message) };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export type DeleteTeamMemberResult = { ok: true } | { ok: false; error: string };

export async function deleteTeamMember(profileId: string): Promise<DeleteTeamMemberResult> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.auth.admin.deleteUser(profileId);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

/** שאלות לפי אימייל שואל — לחלון התראה שימוש חוזר */
export interface QuestionByEmailItem {
  id: string;
  short_id: string | null;
  title: string | null;
  stage: QuestionStage;
  created_at: string;
}

export async function getQuestionsByEmail(email: string): Promise<QuestionByEmailItem[]> {
  try {
    const supabase = getSupabaseAdmin();
    const e = (email ?? "").trim().toLowerCase();
    if (!e) return [];
    const { data, error } = await supabase
      .from("questions")
      .select("id, short_id, title, stage, created_at")
      .ilike("asker_email", e)
      .order("created_at", { ascending: false });
    if (error) return [];
    return (data ?? []).map((r) => ({
      id: r.id,
      short_id: r.short_id ?? null,
      title: r.title ?? null,
      stage: r.stage as QuestionStage,
      created_at: r.created_at,
    }));
  } catch {
    return [];
  }
}

/** אותן שאלות מאותו פונה — לפי מזהה שאלה, בלי להחזיר את כתובת המייל ללקוח */
export async function getQuestionsBySameAsker(questionId: string): Promise<QuestionByEmailItem[]> {
  try {
    const supabase = getSupabaseAdmin();
    const id = (questionId ?? "").trim();
    if (!id) return [];
    const { data: q, error: qErr } = await supabase
      .from("questions")
      .select("asker_email")
      .eq("id", id)
      .maybeSingle();
    if (qErr || !q?.asker_email?.trim()) return [];
    return getQuestionsByEmail(q.asker_email);
  } catch {
    return [];
  }
}

export type AskerContactRow = {
  id: string;
  short_id: string | null;
  title: string | null;
  stage: QuestionStage;
  created_at: string;
  asker_email: string | null;
  asker_phone: string | null;
  asker_delivery_preference: "email" | "whatsapp" | "both" | null;
};

/** טבלת מקורות פנייה — לאחראי טכני בלבד */
export async function getAskerContactsForTechnicalLead(limit = 300): Promise<
  { ok: true; rows: AskerContactRow[] } | { ok: false; error: string }
> {
  try {
    const { getAuthFromServerCookie } = await import("@/lib/supabase/page-auth");
    const auth = await getAuthFromServerCookie();
    if (!auth.ok || !auth.userId) return { ok: false, error: "לא מחובר" };
    if (auth.profile?.is_technical_lead !== true) {
      return { ok: false, error: "אין הרשאה — רק לאחראי טכני" };
    }

    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("questions")
      .select(
        "id, short_id, title, stage, created_at, asker_email, asker_phone, asker_delivery_preference"
      )
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) return { ok: false, error: safeError(error.message) };

    const rows: AskerContactRow[] = (data ?? []).map((r) => ({
      id: r.id,
      short_id: r.short_id ?? null,
      title: r.title ?? null,
      stage: r.stage as QuestionStage,
      created_at: r.created_at,
      asker_email: r.asker_email ?? null,
      asker_phone: r.asker_phone ?? null,
      asker_delivery_preference:
        r.asker_delivery_preference === "whatsapp" ||
        r.asker_delivery_preference === "both" ||
        r.asker_delivery_preference === "email"
          ? r.asker_delivery_preference
          : null,
    }));
    return { ok: true, rows };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

/** כמות שאלות לכל אימייל (להתראת שימוש חוזר מעל 5) */
export async function getEmailCounts(emails: string[]): Promise<Record<string, number>> {
  try {
    const supabase = getSupabaseAdmin();
    const normalized = [...new Set(emails.map((e) => (e ?? "").trim().toLowerCase()).filter(Boolean))];
    if (normalized.length === 0) return {};
    const out: Record<string, number> = {};
    for (const email of normalized) {
      const { count, error } = await supabase
        .from("questions")
        .select("id", { count: "exact", head: true })
        .ilike("asker_email", email);
      if (!error && count != null) out[email] = count;
    }
    return out;
  } catch {
    return {};
  }
}

/** מספר סידורי של שאלה מתוך כל השאלות מאותו אימייל (1 = הראשונה לפי תאריך) */
export type EmailQuestionOrdinal = { index: number; total: number };

export async function getEmailQuestionOrdinals(
  emails: string[]
): Promise<Record<string, EmailQuestionOrdinal>> {
  try {
    const supabase = getSupabaseAdmin();
    const normalized = [...new Set(emails.map((e) => (e ?? "").trim().toLowerCase()).filter(Boolean))];
    if (normalized.length === 0) return {};

    const out: Record<string, EmailQuestionOrdinal> = {};
    for (const email of normalized) {
      const { data, error } = await supabase
        .from("questions")
        .select("id, created_at")
        .ilike("asker_email", email)
        .order("created_at", { ascending: true });
      if (error || !data?.length) continue;
      const total = data.length;
      data.forEach((row, i) => {
        out[row.id] = { index: i + 1, total };
      });
    }
    return out;
  } catch {
    return {};
  }
}

/** נתונים לדיאגרמות: שאלות שנכנסו ותשובות שנשלחו לפי יום */
export interface AnalyticsDayRow {
  date: string;
  count: number;
}

export interface AnalyticsChartData {
  createdByDay: AnalyticsDayRow[];
  sentByDay: AnalyticsDayRow[];
}

export interface WhatsAppAnalyticsKpis {
  inboundMessages: number;
  outboundMessages: number;
  totalConversations: number;
  inboxVisibleConversations: number;
  unreadInboxConversations: number;
  botStarted: number;
  botCompleted: number;
  botNotCompleted: number;
}

export interface WhatsAppAnalyticsData {
  kpis: WhatsAppAnalyticsKpis;
  inboundByDay: AnalyticsDayRow[];
  outboundByDay: AnalyticsDayRow[];
  botStartedByDay: AnalyticsDayRow[];
  botCompletedByDay: AnalyticsDayRow[];
}

/** נתונים לדיאגרמת עוגה: כמות שאלות לפי נושא */
export interface AnalyticsTopicRow {
  topic_id: string | null;
  topic_name_he: string;
  count: number;
}

export async function getAnalyticsByTopic(filters: AnalyticsFilters = {}): Promise<AnalyticsTopicRow[]> {
  try {
    const supabase = getSupabaseAdmin();
    const days = Math.min(365, Math.max(7, filters.days ?? 100));
    const from = new Date();
    from.setDate(from.getDate() - days + 1);
    from.setHours(0, 0, 0, 0);
    const fromIso = from.toISOString();

    let query = supabase
      .from("questions")
      .select("topic_id, topics(name_he)")
      .gte("created_at", fromIso)
      .is("deleted_at", null);

    if (filters.topicId) query = query.eq("topic_id", filters.topicId);
    if (filters.subTopicId) query = query.eq("sub_topic_id", filters.subTopicId);
    if (filters.respondentId) query = query.eq("assigned_respondent_id", filters.respondentId);
    if (filters.proofreaderId) query = query.eq("assigned_proofreader_id", filters.proofreaderId);
    if (filters.emailFilter?.trim()) query = query.ilike("asker_email", `%${filters.emailFilter.trim()}%`);

    const { data: rows } = await query;
    const byTopic: Record<string, number> = {};
    const nameByTopic: Record<string, string> = { _ללא_נושא_: "ללא נושא" };
    type TopicRow = { topic_id: string | null; topics?: { name_he: string } | { name_he: string }[] | null };
    for (const r of (rows ?? []) as TopicRow[]) {
      const id = r.topic_id ?? "_ללא_נושא_";
      byTopic[id] = (byTopic[id] ?? 0) + 1;
      const topicName = r.topics == null ? null : Array.isArray(r.topics) ? r.topics[0]?.name_he : r.topics.name_he;
      if (id !== "_ללא_נושא_" && topicName && !nameByTopic[id]) nameByTopic[id] = topicName;
    }
    const topicIds = Object.keys(byTopic).filter((k) => k !== "_ללא_נושא_");
    if (topicIds.length > 0 && Object.keys(nameByTopic).length - 1 < topicIds.length) {
      const { data: topics } = await supabase.from("topics").select("id, name_he").in("id", topicIds);
      if (topics) for (const t of topics) nameByTopic[t.id] = t.name_he ?? "אחר";
    }
    return Object.entries(byTopic)
      .map(([topic_id, count]) => ({
        topic_id: topic_id === "_ללא_נושא_" ? null : topic_id,
        topic_name_he: nameByTopic[topic_id] ?? "אחר",
        count,
      }))
      .sort((a, b) => b.count - a.count);
  } catch {
    return [];
  }
}

export interface AnalyticsFilters {
  days?: number;
  topicId?: string | null;
  subTopicId?: string | null;
  respondentId?: string | null;
  proofreaderId?: string | null;
  emailFilter?: string | null;
}

/** שורת שאלה לטבלת הסינון בנתונים — כל השדות הרלוונטיים */
export interface AnalyticsQuestionRow {
  id: string;
  short_id: string | null;
  title: string | null;
  content: string;
  stage: QuestionStage;
  created_at: string;
  sent_at: string | null;
  asker_email: string | null;
  topic_name_he: string | null;
  sub_topic_name_he: string | null;
  respondent_name: string | null;
  proofreader_name: string | null;
  response_type: "short" | "detailed" | null;
  publication_consent: string | null;
}

const ANALYTICS_QUESTIONS_SELECT =
  "id, short_id, title, content, stage, created_at, sent_at, asker_email, response_type, publication_consent, assigned_respondent_id, assigned_proofreader_id, topic_id, sub_topic_id, topics(name_he), sub_topics(name_he)";

/** שאלות מסוננות לטבלה — רק הסינון העליון; הדיאגרמות לא תלויות בזה */
export async function getAnalyticsFilteredQuestions(
  filters: AnalyticsFilters
): Promise<AnalyticsQuestionRow[]> {
  try {
    const supabase = getSupabaseAdmin();
    const days = Math.min(365, Math.max(1, filters.days ?? 100));
    const from = new Date();
    from.setDate(from.getDate() - days + 1);
    from.setHours(0, 0, 0, 0);
    const fromIso = from.toISOString();

    let query = supabase
      .from("questions")
      .select(ANALYTICS_QUESTIONS_SELECT)
      .gte("created_at", fromIso)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(500);

    if (filters.topicId) query = query.eq("topic_id", filters.topicId);
    if (filters.subTopicId) query = query.eq("sub_topic_id", filters.subTopicId);
    if (filters.respondentId) query = query.eq("assigned_respondent_id", filters.respondentId);
    if (filters.proofreaderId) query = query.eq("assigned_proofreader_id", filters.proofreaderId);
    if (filters.emailFilter?.trim()) query = query.ilike("asker_email", `%${filters.emailFilter.trim()}%`);

    const { data: rows, error } = await query;
    if (error) return [];
    type Row = Record<string, unknown> & {
      id: string;
      short_id: string | null;
      title: string | null;
      content: string;
      stage: QuestionStage;
      created_at: string;
      sent_at: string | null;
      asker_email: string | null;
      response_type: "short" | "detailed" | null;
      publication_consent: string | null;
      assigned_respondent_id: string | null;
      assigned_proofreader_id: string | null;
      topics?: { name_he: string } | { name_he: string }[] | null;
      sub_topics?: { name_he: string } | { name_he: string }[] | null;
    };
    const list = (rows ?? []) as Row[];
    const nameFromRelation = (v: Row["topics"]): string | null =>
      v == null ? null : Array.isArray(v) ? v[0]?.name_he ?? null : v.name_he ?? null;
    const respondentIds = [...new Set(list.map((r) => r.assigned_respondent_id).filter(Boolean))] as string[];
    const proofreaderIds = [...new Set(list.map((r) => r.assigned_proofreader_id).filter(Boolean))] as string[];
    const profileIds = [...new Set([...respondentIds, ...proofreaderIds])];
    let profileNames: Record<string, string> = {};
    if (profileIds.length > 0) {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, full_name_he")
        .in("id", profileIds);
      if (profiles) profileNames = Object.fromEntries(profiles.map((p) => [p.id, p.full_name_he ?? ""]));
    }
    return list.map((r) => ({
      id: r.id,
      short_id: r.short_id ?? null,
      title: r.title ?? null,
      content: r.content,
      stage: r.stage,
      created_at: r.created_at,
      sent_at: r.sent_at ?? null,
      asker_email: r.asker_email ?? null,
      topic_name_he: nameFromRelation(r.topics),
      sub_topic_name_he: nameFromRelation(r.sub_topics),
      respondent_name: r.assigned_respondent_id ? (profileNames[r.assigned_respondent_id]?.trim() || null) : null,
      proofreader_name: r.assigned_proofreader_id ? (profileNames[r.assigned_proofreader_id]?.trim() || null) : null,
      response_type: r.response_type ?? null,
      publication_consent: r.publication_consent ?? null,
    }));
  } catch {
    return [];
  }
}

export async function getAnalyticsChartData(filters: AnalyticsFilters = {}): Promise<AnalyticsChartData> {
  try {
    const supabase = getSupabaseAdmin();
    const days = Math.min(365, Math.max(7, filters.days ?? 100));
    const from = new Date();
    from.setDate(from.getDate() - days + 1);
    from.setHours(0, 0, 0, 0);
    const fromIso = from.toISOString();

    let createdQuery = supabase
      .from("questions")
      .select("created_at")
      .gte("created_at", fromIso)
      .is("deleted_at", null);
    let sentQuery = supabase
      .from("questions")
      .select("sent_at")
      .eq("stage", "sent_archived")
      .not("sent_at", "is", null)
      .gte("sent_at", fromIso);

    if (filters.topicId) {
      createdQuery = createdQuery.eq("topic_id", filters.topicId);
      sentQuery = sentQuery.eq("topic_id", filters.topicId);
    }
    if (filters.subTopicId) {
      createdQuery = createdQuery.eq("sub_topic_id", filters.subTopicId);
      sentQuery = sentQuery.eq("sub_topic_id", filters.subTopicId);
    }
    if (filters.respondentId) {
      createdQuery = createdQuery.eq("assigned_respondent_id", filters.respondentId);
      sentQuery = sentQuery.eq("assigned_respondent_id", filters.respondentId);
    }
    if (filters.proofreaderId) {
      createdQuery = createdQuery.eq("assigned_proofreader_id", filters.proofreaderId);
      sentQuery = sentQuery.eq("assigned_proofreader_id", filters.proofreaderId);
    }
    if (filters.emailFilter?.trim()) {
      createdQuery = createdQuery.ilike("asker_email", `%${filters.emailFilter.trim()}%`);
      sentQuery = sentQuery.ilike("asker_email", `%${filters.emailFilter.trim()}%`);
    }

    const [createdRes, sentRes] = await Promise.all([createdQuery, sentQuery]);
    const createdRows = (createdRes.data ?? []) as { created_at: string }[];
    const sentRows = (sentRes.data ?? []) as { sent_at: string | null }[];

    const createdByDay: Record<string, number> = {};
    const sentByDay: Record<string, number> = {};
    for (let d = 0; d < days; d++) {
      const date = new Date(from);
      date.setDate(date.getDate() + d);
      const key = date.toISOString().slice(0, 10);
      createdByDay[key] = 0;
      sentByDay[key] = 0;
    }
    for (const r of createdRows) {
      const key = r.created_at.slice(0, 10);
      if (createdByDay[key] != null) createdByDay[key]++;
    }
    for (const r of sentRows) {
      if (!r.sent_at) continue;
      const key = r.sent_at.slice(0, 10);
      if (sentByDay[key] != null) sentByDay[key]++;
    }

    return {
      createdByDay: Object.entries(createdByDay)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, count]) => ({ date, count })),
      sentByDay: Object.entries(sentByDay)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, count]) => ({ date, count })),
    };
  } catch {
    return { createdByDay: [], sentByDay: [] };
  }
}

export async function getWhatsAppAnalyticsData(daysInput = 100): Promise<WhatsAppAnalyticsData> {
  const empty = {
    kpis: {
      inboundMessages: 0,
      outboundMessages: 0,
      totalConversations: 0,
      inboxVisibleConversations: 0,
      unreadInboxConversations: 0,
      botStarted: 0,
      botCompleted: 0,
      botNotCompleted: 0,
    },
    inboundByDay: [],
    outboundByDay: [],
    botStartedByDay: [],
    botCompletedByDay: [],
  } satisfies WhatsAppAnalyticsData;

  try {
    const supabase = getSupabaseAdmin();
    const days = Math.min(365, Math.max(7, Number(daysInput) || 100));
    const from = new Date();
    from.setDate(from.getDate() - days + 1);
    from.setHours(0, 0, 0, 0);
    const fromIso = from.toISOString();

    const [
      { count: inboundMessages },
      { count: outboundMessages },
      { count: totalConversations },
      { count: inboxVisibleConversations },
      { count: unreadInboxConversations },
      { count: botStarted },
      { count: botCompleted },
      { data: inboundRows },
      { data: outboundRows },
      { data: botStartedRows },
      { data: botCompletedRows },
    ] = await Promise.all([
      supabase.from("whatsapp_inbound_messages").select("*", { count: "exact", head: true }).gte("received_at", fromIso),
      supabase.from("whatsapp_outbound_messages").select("*", { count: "exact", head: true }).gte("created_at", fromIso),
      supabase.from("whatsapp_conversations").select("*", { count: "exact", head: true }),
      supabase.from("whatsapp_conversations").select("*", { count: "exact", head: true }).in("inbox_kind", ["anonymous", "team"]),
      supabase
        .from("whatsapp_conversations")
        .select("*", { count: "exact", head: true })
        .in("inbox_kind", ["anonymous", "team"])
        .gt("unread_count", 0),
      supabase
        .from("whatsapp_conversations")
        .select("*", { count: "exact", head: true })
        .eq("inbox_kind", "bot_intake")
        .gte("created_at", fromIso),
      supabase.from("question_intake_drafts").select("*", { count: "exact", head: true }).gte("created_at", fromIso),
      supabase.from("whatsapp_inbound_messages").select("received_at").gte("received_at", fromIso),
      supabase.from("whatsapp_outbound_messages").select("created_at").gte("created_at", fromIso),
      supabase.from("whatsapp_conversations").select("created_at").eq("inbox_kind", "bot_intake").gte("created_at", fromIso),
      supabase.from("question_intake_drafts").select("created_at").gte("created_at", fromIso),
    ]);

    const mkDaily = (): Record<string, number> => {
      const out: Record<string, number> = {};
      for (let d = 0; d < days; d++) {
        const date = new Date(from);
        date.setDate(date.getDate() + d);
        out[date.toISOString().slice(0, 10)] = 0;
      }
      return out;
    };
    const inboundByDay = mkDaily();
    const outboundByDay = mkDaily();
    const botStartedByDay = mkDaily();
    const botCompletedByDay = mkDaily();

    for (const r of (inboundRows ?? []) as Array<{ received_at: string }>) {
      const k = r.received_at.slice(0, 10);
      if (inboundByDay[k] != null) inboundByDay[k] += 1;
    }
    for (const r of (outboundRows ?? []) as Array<{ created_at: string }>) {
      const k = r.created_at.slice(0, 10);
      if (outboundByDay[k] != null) outboundByDay[k] += 1;
    }
    for (const r of (botStartedRows ?? []) as Array<{ created_at: string }>) {
      const k = r.created_at.slice(0, 10);
      if (botStartedByDay[k] != null) botStartedByDay[k] += 1;
    }
    for (const r of (botCompletedRows ?? []) as Array<{ created_at: string }>) {
      const k = r.created_at.slice(0, 10);
      if (botCompletedByDay[k] != null) botCompletedByDay[k] += 1;
    }

    const toRows = (obj: Record<string, number>): AnalyticsDayRow[] =>
      Object.entries(obj)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, count]) => ({ date, count }));

    const started = botStarted ?? 0;
    const completed = botCompleted ?? 0;
    return {
      kpis: {
        inboundMessages: inboundMessages ?? 0,
        outboundMessages: outboundMessages ?? 0,
        totalConversations: totalConversations ?? 0,
        inboxVisibleConversations: inboxVisibleConversations ?? 0,
        unreadInboxConversations: unreadInboxConversations ?? 0,
        botStarted: started,
        botCompleted: completed,
        botNotCompleted: Math.max(0, started - completed),
      },
      inboundByDay: toRows(inboundByDay),
      outboundByDay: toRows(outboundByDay),
      botStartedByDay: toRows(botStartedByDay),
      botCompletedByDay: toRows(botCompletedByDay),
    };
  } catch {
    return empty;
  }
}

/** שמירת תשובה מעורך לשוני – משתמש ב-service role כדי לעבור RLS (גם למגיהים לשוניים). */
export async function saveLinguisticResponse(
  questionId: string,
  answerId: string | null,
  responseText: string,
  linguisticSignature?: string | null,
  questionContent?: string | null
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseAdmin();
    const trimmed = String(responseText ?? "").trim();
    if (answerId) {
      const { error } = await supabase
        .from("question_answers")
        .update({ response_text: trimmed || null, updated_at: new Date().toISOString() })
        .eq("id", answerId);
      if (error) return { ok: false, error: error.message };
    } else {
      const { error } = await supabase
        .from("questions")
        .update({ response_text: trimmed || null, updated_at: new Date().toISOString() })
        .eq("id", questionId);
      if (error) return { ok: false, error: error.message };
    }
    const questionPatch: { linguistic_signature: string | null; updated_at: string; content?: string } = {
      linguistic_signature: sanitizeLinguisticSignatureStored(linguisticSignature).trim() || null,
      updated_at: new Date().toISOString(),
    };
    if (questionContent !== undefined) {
      questionPatch.content = String(questionContent ?? "").trim();
    }
    const { error: sigError } = await supabase
      .from("questions")
      .update(questionPatch)
      .eq("id", questionId);
    if (sigError) {
      const msg = (sigError.message ?? "").toLowerCase();
      if (msg.includes("linguistic_signature")) {
        return {
          ok: false,
          error:
            "עמודת החתימה חסרה במסד הנתונים. הרץ את המיגרציה (linguistic_signature) ב-Supabase.",
        };
      }
      return { ok: false, error: sigError.message };
    }
    return { ok: true };
  } catch (e) {
    console.error("saveLinguisticResponse", e);
    return { ok: false, error: e instanceof Error ? e.message : "שגיאה בשמירה" };
  }
}

// =========================
// WhatsApp intake drafts (admin approval)
// =========================

export type DraftStatus = "in_progress" | "waiting_admin_approval" | "approved" | "cancelled";

export interface QuestionIntakeDraftItem {
  id: string;
  phone: string;
  status: DraftStatus;
  created_at: string;
  asker_gender: "M" | "F" | null;
  asker_age: string | null;
  title: string | null;
  content_preview: string;
  response_type: "short" | "detailed" | null;
  publication_consent: "publish" | "blur" | "none" | "not_asked" | null;
  delivery_preference: "whatsapp" | "email" | "both" | null;
  asker_email: string | null;
  edit_count: number;
}

export interface DraftInboxMessageItem {
  id: string;
  received_at: string;
  message_type: string | null;
  text_body: string | null;
  provider_message_id: string;
}

export interface QuestionIntakeDraftDetails extends QuestionIntakeDraftItem {
  content: string;
  inbound_messages: DraftInboxMessageItem[];
}

export async function getWaitingQuestionIntakeDrafts(): Promise<QuestionIntakeDraftItem[]> {
  const supabase = getSupabaseAdmin();
  try {
    const { getAuthFromServerCookie } = await import("@/lib/supabase/page-auth");
    const { canSeeAskerContact } = await import("@/lib/asker-contact-privacy");
    const auth = await getAuthFromServerCookie();
    const allowEmail = canSeeAskerContact(auth.profile);

    const { data, error } = await supabase
      .from("question_intake_drafts")
      .select("id, phone, status, created_at, asker_gender, asker_age, title, content, response_type, publication_consent, delivery_preference, asker_email, edit_count")
      .eq("status", "waiting_admin_approval")
      .order("created_at", { ascending: false });
    if (error) return [];
    return (data ?? []).map((d) => ({
      id: d.id,
      phone: d.phone,
      status: d.status as DraftStatus,
      created_at: d.created_at,
      asker_gender: (d.asker_gender as "M" | "F" | null) ?? null,
      asker_age: d.asker_age ?? null,
      title: d.title ?? null,
      content_preview: (d.content ?? "").slice(0, 120),
      response_type: (d.response_type as any) ?? null,
      publication_consent: (d.publication_consent as any) ?? null,
      delivery_preference: (d.delivery_preference as any) ?? null,
      asker_email: allowEmail ? d.asker_email ?? null : null,
      edit_count: d.edit_count ?? 0,
    }));
  } catch {
    return [];
  }
}

export async function getQuestionIntakeDraftDetails(draftId: string): Promise<QuestionIntakeDraftDetails | null> {
  const supabase = getSupabaseAdmin();
  try {
    const { getAuthFromServerCookie } = await import("@/lib/supabase/page-auth");
    const { canSeeAskerContact } = await import("@/lib/asker-contact-privacy");
    const auth = await getAuthFromServerCookie();
    const allowEmail = canSeeAskerContact(auth.profile);

    const { data: draft, error: dErr } = await supabase
      .from("question_intake_drafts")
      .select("id, phone, status, created_at, asker_gender, asker_age, title, content, response_type, publication_consent, delivery_preference, asker_email, edit_count")
      .eq("id", draftId)
      .maybeSingle();
    if (dErr || !draft) return null;

    const phone = draft.phone as string;
    const createdAt = draft.created_at as string;
    const askerEmail = allowEmail ? draft.asker_email ?? null : null;
    const { data: inbound, error: iErr } = await supabase
      .from("whatsapp_inbound_messages")
      .select("id, received_at, message_type, text_body, provider_message_id")
      .eq("from_phone", phone)
      .gte("received_at", createdAt)
      .order("received_at", { ascending: false })
      .limit(25);

    if (iErr) {
      return {
        id: draft.id,
        phone,
        status: draft.status as DraftStatus,
        created_at: draft.created_at,
        asker_gender: (draft.asker_gender as "M" | "F" | null) ?? null,
        asker_age: draft.asker_age ?? null,
        title: draft.title ?? null,
        content_preview: (draft.content ?? "").slice(0, 120),
        content: draft.content ?? "",
        response_type: (draft.response_type as any) ?? null,
        publication_consent: (draft.publication_consent as any) ?? null,
        delivery_preference: (draft.delivery_preference as any) ?? null,
        asker_email: askerEmail,
        edit_count: draft.edit_count ?? 0,
        inbound_messages: [],
      };
    }

    return {
      id: draft.id,
      phone,
      status: draft.status as DraftStatus,
      created_at: draft.created_at,
      asker_gender: (draft.asker_gender as "M" | "F" | null) ?? null,
      asker_age: draft.asker_age ?? null,
      title: draft.title ?? null,
      content_preview: (draft.content ?? "").slice(0, 120),
      content: draft.content ?? "",
      response_type: (draft.response_type as any) ?? null,
      publication_consent: (draft.publication_consent as any) ?? null,
      delivery_preference: (draft.delivery_preference as any) ?? null,
      asker_email: askerEmail,
      edit_count: draft.edit_count ?? 0,
      inbound_messages: (inbound ?? []) as DraftInboxMessageItem[],
    };
  } catch {
    return null;
  }
}

export async function updateQuestionIntakeDraft(
  draftId: string,
  patch: Partial<{
    asker_gender: "M" | "F" | null;
    asker_age: string | null;
    title: string | null;
    content: string | null;
    response_type: "short" | "detailed" | null;
    publication_consent: "publish" | "blur" | "none" | "not_asked" | null;
    delivery_preference: "whatsapp" | "email" | "both" | null;
    asker_email: string | null;
  }>
): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = getSupabaseAdmin();
  try {
    const update: Record<string, unknown> = {};
    if (patch.asker_gender !== undefined) update.asker_gender = patch.asker_gender;
    if (patch.asker_age !== undefined) {
      if (patch.asker_age == null || patch.asker_age.trim() === "") {
        update.asker_age = null;
      } else {
        const trimmed = patch.asker_age.trim();
        const normalizedRange = normalizeAskerAgeRangeInput(trimmed);
        // Allow legacy numeric ages (historical drafts) OR the new fixed ranges.
        if (normalizedRange) {
          update.asker_age = normalizedRange;
        } else if (/^\d{1,3}$/.test(trimmed)) {
          update.asker_age = trimmed;
        } else {
          return { ok: false, error: "גיל לא תקין" };
        }
      }
    }
    if (patch.title !== undefined) update.title = patch.title;
    if (patch.content !== undefined) update.content = patch.content;
    if (patch.response_type !== undefined) update.response_type = patch.response_type;
    if (patch.publication_consent !== undefined) update.publication_consent = patch.publication_consent;
    if (patch.delivery_preference !== undefined) update.delivery_preference = patch.delivery_preference;
    if (patch.asker_email !== undefined) update.asker_email = patch.asker_email;

    update.updated_at = new Date().toISOString();

    const { error } = await supabase.from("question_intake_drafts").update(update).eq("id", draftId);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export async function approveQuestionIntakeDraft(
  draftId: string
): Promise<{ ok: true; short_id?: string } | { ok: false; error: string }> {
  const supabase = getSupabaseAdmin();
  try {
    const { data: draft, error: dErr } = await supabase
      .from("question_intake_drafts")
      .select("id, phone, status, asker_gender, asker_age, title, content, response_type, publication_consent, delivery_preference, asker_email")
      .eq("id", draftId)
      .maybeSingle();
    if (dErr || !draft) return { ok: false, error: "טיוטה לא נמצאה" };
    if ((draft as any).status !== "waiting_admin_approval") {
      return { ok: false, error: "אפשר לאשר רק טיוטות שממתינות לאישור" };
    }
    if (!draft.title || !draft.content) return { ok: false, error: "חסרים פרטים בטיוטה" };

    const { data: q, error: qErr } = await supabase
      .from("questions")
      .insert({
        stage: "waiting_assignment",
        title: draft.title,
        content: draft.content,
        asker_email: draft.asker_email ?? null,
        asker_phone: draft.phone,
        asker_gender: draft.asker_gender ?? null,
        asker_age: draft.asker_age ?? null,
        response_type: draft.response_type ?? "short",
        publication_consent: "not_asked",
        asker_delivery_preference: draft.delivery_preference ?? null,
        terms_accepted: true,
        updated_at: new Date().toISOString(),
      })
      .select("id, short_id")
      .single();

    if (qErr || !q) return { ok: false, error: qErr?.message ?? "Insert failed" };

    const shortId = (q.short_id ?? null) as string | null;

    const { error: upErr } = await supabase
      .from("question_intake_drafts")
      .update({
        status: "approved",
        approved_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", draftId);
    if (upErr) {
      // Still return success for insert; but log.
      console.error("approveQuestionIntakeDraft: update draft failed", upErr);
    }

    // Update conversation state to done only if this draft is still the active one.
    // This prevents a late approval of an old draft from closing a conversation
    // that the user has already restarted.
    const { data: conv, error: convErr } = await supabase
      .from("whatsapp_conversations")
      .select("context")
      .eq("phone", draft.phone)
      .maybeSingle();

    const activeDraftId = (conv?.context as any)?.activeDraftId as string | undefined;
    if (convErr) {
      console.error("approveQuestionIntakeDraft: fetch conversation context failed", convErr);
    }

    if (activeDraftId === draftId) {
      await supabase
        .from("whatsapp_conversations")
        .update({
          state: "done",
          // Clear context to avoid keeping a stale activeDraftId forever.
          context: {} as any,
          updated_at: new Date().toISOString(),
        })
        .eq("phone", draft.phone);
    }

    return { ok: true, short_id: shortId ?? undefined };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export async function discardQuestionIntakeDraft(
  draftId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = getSupabaseAdmin();
  try {
    const { data: draft, error: dErr } = await supabase
      .from("question_intake_drafts")
      .select("id, phone, status")
      .eq("id", draftId)
      .maybeSingle();
    if (dErr || !draft) return { ok: false, error: "טיוטה לא נמצאה" };
    if ((draft as any).status !== "waiting_admin_approval") {
      return { ok: false, error: "אפשר להשליך רק טיוטות שממתינות לאישור" };
    }

    // If this draft is the active one for the phone conversation, clear it.
    const { data: conv, error: convErr } = await supabase
      .from("whatsapp_conversations")
      .select("context")
      .eq("phone", draft.phone)
      .maybeSingle();

    if (!convErr && conv?.context) {
      const activeDraftId = (conv.context as any)?.activeDraftId as string | undefined;
      if (activeDraftId === draftId) {
        await supabase
          .from("whatsapp_conversations")
          .update({ context: {} as any, updated_at: new Date().toISOString() })
          .eq("phone", draft.phone);
      }
    }

    const { error: upErr } = await supabase
      .from("question_intake_drafts")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("id", draftId);

    if (upErr) return { ok: false, error: upErr.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

export type DualProofreadersAdminConfig = {
  proofreader_a_id: string | null;
  proofreader_b_id: string | null;
  proofreader_a_name: string | null;
  proofreader_b_name: string | null;
};

export async function getDualProofreadersConfig(): Promise<DualProofreadersAdminConfig> {
  try {
    const supabase = getSupabaseAdmin();
    const { data } = await supabase
      .from("system_dual_proofreaders")
      .select("proofreader_a_id, proofreader_b_id")
      .eq("id", 1)
      .maybeSingle();
    const aId = (data as { proofreader_a_id?: string | null } | null)?.proofreader_a_id ?? null;
    const bId = (data as { proofreader_b_id?: string | null } | null)?.proofreader_b_id ?? null;
    const ids = [aId, bId].filter(Boolean) as string[];
    let names: Record<string, string> = {};
    if (ids.length > 0) {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, full_name_he")
        .in("id", ids);
      names = Object.fromEntries(
        (profiles ?? []).map((p) => [p.id, (p.full_name_he ?? "").trim()])
      );
    }
    return {
      proofreader_a_id: aId,
      proofreader_b_id: bId,
      proofreader_a_name: aId ? names[aId] || null : null,
      proofreader_b_name: bId ? names[bId] || null : null,
    };
  } catch {
    return {
      proofreader_a_id: null,
      proofreader_b_id: null,
      proofreader_a_name: null,
      proofreader_b_name: null,
    };
  }
}

export async function updateDualProofreadersConfig(input: {
  proofreader_a_id: string | null;
  proofreader_b_id: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const a = input.proofreader_a_id?.trim() || null;
    const b = input.proofreader_b_id?.trim() || null;
    if (a && b && a === b) {
      return { ok: false, error: "יש לבחור שתי מגיהות שונות" };
    }
    const supabase = getSupabaseAdmin();
    if (a || b) {
      const ids = [a, b].filter(Boolean) as string[];
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, is_proofreader")
        .in("id", ids);
      const byId = Object.fromEntries((profiles ?? []).map((p) => [p.id, p]));
      for (const id of ids) {
        if (!byId[id]?.is_proofreader) {
          return { ok: false, error: "יש לבחור רק אנשי צוות עם תפקיד מגיה/ה" };
        }
      }
    }
    const { error } = await supabase.from("system_dual_proofreaders").upsert({
      id: 1,
      proofreader_a_id: a,
      proofreader_b_id: b,
      updated_at: new Date().toISOString(),
    });
    if (error) return { ok: false, error: error.message };
    revalidatePath("/admin/team");
    revalidatePath("/admin");
    revalidatePath("/proofreader");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: safeError((e as Error)?.message) };
  }
}

