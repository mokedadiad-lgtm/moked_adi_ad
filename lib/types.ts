export type QuestionStage =
  | "waiting_assignment"
  | "with_respondent"
  | "in_proofreading_lobby"
  | "in_linguistic_review"
  | "ready_for_sending"
  | "pending_manager"
  | "sent_archived";

export const STAGE_LABELS: Record<QuestionStage, string> = {
  waiting_assignment: "מחכה לשיבוץ",
  with_respondent: "אצל משיב/ה",
  in_proofreading_lobby: "בלובי ההגהה",
  in_linguistic_review: "בעריכה לשונית",
  ready_for_sending: "מוכן לשליחה",
  pending_manager: "בהמתנה אצל מנהל המערכת",
  sent_archived: "נשלח ואורכב",
};

export const STAGE_ORDER: QuestionStage[] = [
  "waiting_assignment",
  "with_respondent",
  "in_proofreading_lobby",
  "in_linguistic_review",
  "ready_for_sending",
  "pending_manager",
  "sent_archived",
];

/** Stages that have a card at top of dashboard (excludes pending_manager and sent_archived) */
export const ACTIVE_STAGES: QuestionStage[] = [
  "waiting_assignment",
  "with_respondent",
  "in_proofreading_lobby",
  "in_linguistic_review",
  "ready_for_sending",
];

/** Stages to fetch for admin table (active + pending_manager) */
export const ADMIN_TABLE_STAGES: QuestionStage[] = [...ACTIVE_STAGES, "pending_manager"];

export interface QuestionRow {
  id: string;
  /** Display ID: 2 letters + 4 digits (e.g. AB1234) */
  short_id?: string | null;
  stage: QuestionStage;
  /** כותרת השאלה (מטופס השואל) */
  title?: string | null;
  content: string;
  created_at: string;
  sent_at?: string | null;
  asker_email?: string | null;
  /** מספר וואטסאפ לשואל — לשליחת PDF לפי asker_delivery_preference */
  asker_phone?: string | null;
  /** אחרי הסתרת פרטי קשר — האם קיים מייל (בלי לחשוף את הערך) */
  has_asker_email?: boolean;
  /** אחרי הסתרת פרטי קשר — האם קיים טלפון (בלי לחשוף את הערך) */
  has_asker_phone?: boolean;
  /** ערוץ משלוח התשובה לשואל: מייל, וואטסאפ, או שניהם */
  asker_delivery_preference?: "email" | "whatsapp" | "both" | null;
  asker_age: string | null;
  asker_gender?: "M" | "F" | null;
  response_type: "short" | "detailed" | null;
  publication_consent?: "publish" | "blur" | "none" | "not_asked" | null;
  respondent_name?: string | null;
  proofreader_name?: string | null;
  topic_id?: string | null;
  sub_topic_id?: string | null;
  topic_name_he?: string | null;
  sub_topic_name_he?: string | null;
  response_text?: string | null;
  proofreader_note?: string | null;
  pdf_url?: string | null;
  /** מתי נוצר ה-PDF לאחרונה (להצגה ליד כפתור יצירת PDF) */
  pdf_generated_at?: string | null;
  /** סוג הגהה (מהנושא) — לפירוט בכרטיס לובי ההגהה */
  proofreader_type_id?: string | null;
  deleted_at?: string | null;
  /** כשהשורה מהטבלה מגיעה מ-question_answers — מזהה התשובה (למודל ולפעולות) */
  answer_id?: string | null;
  /** זמן עדכון אחרון לשימוש בעיכובים (מ־question_answers.updated_at או questions.updated_at) */
  delay_source_updated_at?: string | null;
  /** מתי בוצע מיזוג תשובות (לשאלה עם כמה תשובות); עד אז לא ניתן ליצור PDF */
  answers_merged_at?: string | null;
  /** מספר תשובות (question_answers) לשאלה — להצגת כפתור מיזוג וחסימת PDF */
  answers_count?: number;
  /** חתימה ל-PDF (עריכה לשונית) — מוצגת מיושרת לשמאל */
  linguistic_signature?: string | null;
  /** התקדמות שער הגהה כפול (0–2) */
  dual_proof_completed?: number;
  dual_proof_required?: number;
  dual_proof_reviews?: {
    proofreader_id: string;
    proofreader_name?: string | null;
    outcome: "approved" | "noted";
    note: string | null;
    completed_at: string;
  }[];
  dual_proof_slots?: {
    id: string | null;
    name: string | null;
    review: {
      proofreader_id: string;
      proofreader_name?: string | null;
      outcome: "approved" | "noted";
      note: string | null;
      completed_at: string;
    } | null;
  }[];
}

/** שאלות שלא עודכנו מעל 5 ימים — לסרגל עיכובים בלוח הבקרה */
export interface DelayedQuestionItem {
  id: string;
  short_id: string | null;
  title: string | null;
  stage: QuestionStage;
  answer_id?: string | null;
}
