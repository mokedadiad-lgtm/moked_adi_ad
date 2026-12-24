import type { ProofreaderReviewRow } from "@/lib/dual-proofreaders";

/** הערות למשיבה — בלי שמות המגיהות. */
export function notesWithoutProofreaderNames(reviews: ProofreaderReviewRow[]): string {
  return reviews
    .map((r) => r.note?.trim() ?? "")
    .filter(Boolean)
    .join("\n\n");
}

export function combinedNotesWithNames(
  reviews: Array<{
    proofreader_id: string;
    outcome: "approved" | "noted";
    note: string | null;
    completed_at: string;
  }>,
  names: Record<string, string>
): string {
  return [...reviews]
    .sort((a, b) => new Date(a.completed_at).getTime() - new Date(b.completed_at).getTime())
    .map((r) => {
      const name = names[r.proofreader_id]?.trim() || "מגיהה";
      const detail = r.note?.trim() || (r.outcome === "approved" ? "אושר" : "הערה");
      return `${name}: ${detail}`;
    })
    .join("\n");
}
