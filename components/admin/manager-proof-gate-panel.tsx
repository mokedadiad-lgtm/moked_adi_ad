"use client";

import {
  continueProofToLinguistic,
  returnProofToRespondent,
  saveManagerProofDraft,
} from "@/app/admin/proof-gate-actions";
import { RichTextEditor } from "@/components/respondent/rich-text-editor";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { notesWithoutProofreaderNames } from "@/lib/manager-proof-gate";
import { getRichTextEditorInstanceKey } from "@/lib/rich-editor-instance-key";
import type { QuestionRow } from "@/lib/types";
import { useEffect, useState } from "react";

function draftNoteForRespondent(question: QuestionRow): string {
  const reviews = question.dual_proof_reviews ?? [];
  const saved = question.proofreader_note?.trim() ?? "";
  const names = (question.dual_proof_slots ?? [])
    .map((s) => s.name?.trim())
    .filter((n): n is string => Boolean(n));
  const savedHasProofreaderName = names.some((name) => saved.includes(name));
  if (saved && !savedHasProofreaderName) return saved;
  return notesWithoutProofreaderNames(reviews) || saved;
}

export function ManagerProofGatePanel({
  question,
  onDone,
}: {
  question: QuestionRow;
  onDone: () => void;
}) {
  const reviews = question.dual_proof_reviews ?? [];
  const bothDone =
    question.stage === "pending_manager" || (question.dual_proof_completed ?? 0) >= 2;
  const [responseText, setResponseText] = useState(question.response_text ?? "");
  const [note, setNote] = useState(draftNoteForRespondent(question));
  const [pending, setPending] = useState<"save" | "return" | "continue" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    setResponseText(question.response_text ?? "");
    setNote(draftNoteForRespondent(question));
    setError(null);
    setWarning(null);
  }, [question.id, question.answer_id, question.response_text, question.proofreader_note, question.stage]);

  const payload = {
    questionId: question.id,
    answerId: question.answer_id ?? null,
    responseText,
    proofreaderNote: note,
  };

  const run = async (kind: "save" | "return" | "continue") => {
    setPending(kind);
    setError(null);
    setWarning(null);
    const result =
      kind === "save"
        ? await saveManagerProofDraft(payload)
        : kind === "return"
          ? await returnProofToRespondent(payload)
          : await continueProofToLinguistic(payload);
    setPending(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (result.warning) setWarning(result.warning);
    if (kind !== "save") onDone();
  };

  return (
    <div className="space-y-3 rounded-lg border border-violet-200 bg-violet-50/40 p-3 text-start" dir="rtl">
      <p className="text-sm font-semibold text-violet-950">
        {bothDone ? "החלטת מנהלת המערכת" : "הגהה בתהליך — אפשר כבר לראות הערות ולערוך את התשובה"}
      </p>
      <ul className="space-y-1.5 rounded-lg border border-violet-200 bg-white/80 px-3 py-2 text-xs text-slate-800">
        {(question.dual_proof_slots ?? []).map((s, i) => (
          <li key={s.id ?? `slot-${i}`}>
            <span className="font-medium">{s.name || "מגיהה"}</span>
            {": "}
            {s.review
              ? `${s.review.outcome === "approved" ? "אישור" : "הערה"}${
                  s.review.note?.trim() ? ` — ${s.review.note.trim()}` : ""
                }`
              : "טרם סיימה"}
          </li>
        ))}
      </ul>

      <div>
        <p className="mb-1 text-xs font-medium text-slate-600">תשובה</p>
        <div className="rounded-xl border border-card-border bg-white p-2">
          <RichTextEditor
            key={getRichTextEditorInstanceKey(question.id, question.answer_id)}
            value={responseText}
            onChange={setResponseText}
            placeholder="עריכת התשובה"
            disabled={pending !== null}
            className="w-full"
          />
        </div>
      </div>

      <div>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-600">הערות למשיבה (בלי שמות המגיהות)</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setNote(notesWithoutProofreaderNames(reviews))}
            disabled={pending !== null}
          >
            מלא מההערות בלי שמות
          </Button>
        </div>
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="min-h-[90px] text-start"
          placeholder="אפשר לערוך את ההערות לפני החזרה למשיבה"
          disabled={pending !== null}
        />
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {warning && <p className="text-sm text-amber-700">{warning}</p>}

      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => run("save")} disabled={pending !== null}>
          {pending === "save" ? "שומר…" : "שמור שינויים"}
        </Button>
        {bothDone && (
          <>
            <Button
              type="button"
              size="sm"
              className="bg-red-600 text-white hover:bg-red-700"
              onClick={() => run("return")}
              disabled={pending !== null}
            >
              {pending === "return" ? "מחזיר…" : "החזר למשיבה עם ההערות"}
            </Button>
            <Button type="button" size="sm" onClick={() => run("continue")} disabled={pending !== null}>
              {pending === "continue" ? "מעביר…" : "המשך לעריכה לשונית"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
