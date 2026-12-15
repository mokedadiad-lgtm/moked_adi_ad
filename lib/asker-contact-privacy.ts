import type { QuestionRow } from "@/lib/types";

/** האם המשתמש רשאי לראות מייל/טלפון של פונים — רק אחראי טכני (לא מנהל רגיל) */
export function canSeeAskerContact(profile: {
  is_technical_lead?: boolean | null;
} | null | undefined): boolean {
  return profile?.is_technical_lead === true;
}

type AskerContactFields = {
  asker_email?: string | null;
  asker_phone?: string | null;
  has_asker_email?: boolean;
  has_asker_phone?: boolean;
};

/** מסיר מייל/טלפון מהאובייקט ללקוח, ומשאיר דגלים לבדיקות משלוח */
export function redactAskerContactFields<T extends AskerContactFields>(row: T): T {
  return {
    ...row,
    has_asker_email: Boolean(row.asker_email?.trim()) || row.has_asker_email === true,
    has_asker_phone: Boolean(row.asker_phone?.trim()) || row.has_asker_phone === true,
    asker_email: null,
    asker_phone: null,
  };
}

export function redactAskerContactsInQuestions(rows: QuestionRow[], allow: boolean): QuestionRow[] {
  if (allow) return rows;
  return rows.map((q) => redactAskerContactFields(q));
}
