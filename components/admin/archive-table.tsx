"use client";

import { updateQuestionStage } from "@/app/admin/actions";
import { PdfShareButton } from "@/components/admin/pdf-share-button";
import { PdfViewModal } from "@/components/admin/pdf-view-modal";
import { QuestionDetailsModal } from "@/components/admin/question-details-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { QuestionRow, QuestionStage } from "@/lib/types";
import { ACTIVE_STAGES, STAGE_LABELS } from "@/lib/types";
import { useRouter } from "next/navigation";
import { Fragment, useState, type MouseEvent } from "react";
import { afterModalClose, cn } from "@/lib/utils";

function IconEye({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
function IconDownload({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" x2="12" y1="15" y2="3" />
    </svg>
  );
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function ChevronIcon({ className, open }: { className?: string; open?: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn(className, "transition-transform", open && "rotate-180")}
      aria-hidden
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

const RESPONSE_TYPE_LABEL: Record<string, string> = {
  short: "קצר ולעניין",
  detailed: "תשובה מפורטת",
};

function askerGenderLabel(g: "M" | "F" | null | undefined): string {
  if (g === "M") return "בחור";
  if (g === "F") return "בחורה";
  return "—";
}

function publicationLabel(
  consent: string | null | undefined,
  askerGender: "M" | "F" | null | undefined
): string {
  const male = askerGender === "M";
  if (consent === "publish") return male ? "מסכים לפרסם" : "מסכימה לפרסם";
  if (consent === "blur") return male ? "מסכים בטשטוש נתונים" : "מסכימה בטשטוש נתונים";
  if (consent === "none") return "לא לפרסום";
  if (consent === "not_asked") return "לא נשאל";
  return "—";
}

const STAGE_BADGE_CLASS = "bg-slate-100 text-slate-700 border-slate-200/60";
const PDF_BUTTON_CLASS = "border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700 hover:border-red-400";

interface ArchiveTableProps {
  questions: QuestionRow[];
}

export function ArchiveTable({ questions }: ArchiveTableProps) {
  const router = useRouter();
  const [detailQuestion, setDetailQuestion] = useState<QuestionRow | null>(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [viewPdfQuestionId, setViewPdfQuestionId] = useState<string | null>(null);
  const [returnModalQuestion, setReturnModalQuestion] = useState<QuestionRow | null>(null);
  const [returnSelectedStage, setReturnSelectedStage] = useState<QuestionStage | "">("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const toggleExpand = (id: string, e: MouseEvent) => {
    e.stopPropagation();
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRowClick = (q: QuestionRow) => {
    setDetailQuestion(q);
    setDetailModalOpen(true);
  };

  const handleOpenReturnModal = (e: React.MouseEvent, q: QuestionRow) => {
    e.stopPropagation();
    setReturnModalQuestion(q);
    setReturnSelectedStage("");
  };

  const handleReturnToActive = async () => {
    if (!returnModalQuestion || !returnSelectedStage || returnSelectedStage === "sent_archived") return;
    setPendingId(returnModalQuestion.id);
    const result = await updateQuestionStage(returnModalQuestion.id, returnSelectedStage as QuestionStage);
    setPendingId(null);
    if (result.ok) {
      setReturnModalQuestion(null);
      setReturnSelectedStage("");
      router.refresh();
    } else alert(result.error);
  };

  return (
    <>
    <Card className="overflow-hidden rounded-2xl">
      <CardContent className="p-0">
        <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-8" />
              <TableHead>ID שאלה</TableHead>
              <TableHead>נושא | תת נושא</TableHead>
              <TableHead>סטטוס</TableHead>
              <TableHead>משיב/ה</TableHead>
              <TableHead>תאריך סיום טיפול</TableHead>
              <TableHead>PDF</TableHead>
              <TableHead>החזרה לסטטוס פעיל</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {questions.length === 0 ? (
              <TableRow className="border-0 !bg-transparent odd:!bg-transparent even:!bg-transparent hover:!bg-transparent">
                <TableCell colSpan={8} className="py-8 text-center text-secondary">
                  אין שאלות בארכיון
                </TableCell>
              </TableRow>
            ) : (
              questions.map((q) => {
                const pdfDownloadUrl = `/api/questions/${q.id}/pdf/download?for=archive&cb=${encodeURIComponent(
                  q.pdf_generated_at ?? String(Date.now())
                )}`;
                const topicSub = [q.topic_name_he, q.sub_topic_name_he].filter(Boolean).join(" | ") || "—";
                const expanded = expandedIds.has(q.id);
                return (
                  <Fragment key={q.id}>
                  <TableRow
                    className={cn(
                      "cursor-pointer hover:bg-slate-100/70 motion-reduce:transition-none",
                      expanded && "bg-muted/70"
                    )}
                    onClick={() => handleRowClick(q)}
                  >
                    <TableCell className="w-8 px-1 text-center">
                      <button
                        type="button"
                        onClick={(e) => toggleExpand(q.id, e)}
                        className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                        aria-expanded={expanded}
                        aria-label={expanded ? "כווץ פרטים" : "הרחב פרטים"}
                        title={expanded ? "כווץ" : "פרטים נוספים"}
                      >
                        <ChevronIcon className="size-4" open={expanded} />
                      </button>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-secondary" onClick={(e) => e.stopPropagation()}>
                      {q.short_id ?? `${q.id.slice(0, 8)}…`}
                    </TableCell>
                    <TableCell className="max-w-[320px]">
                      <p className="text-sm font-medium text-slate-800">{q.title || "—"}</p>
                      <p className="text-xs text-slate-600">{topicSub}</p>
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Badge
                        variant="outline"
                        className={cn("rounded-md border font-medium", STAGE_BADGE_CLASS)}
                      >
                        {STAGE_LABELS[q.stage]}
                      </Badge>
                    </TableCell>
                    <TableCell className="min-w-[80px] text-sm text-secondary" onClick={(e) => e.stopPropagation()}>
                      {q.respondent_name?.trim() || "—"}
                    </TableCell>
                    <TableCell className="text-sm text-secondary" onClick={(e) => e.stopPropagation()}>
                      {q.sent_at ? formatDate(q.sent_at) : "—"}
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-nowrap items-center justify-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className={cn("shrink-0", PDF_BUTTON_CLASS)}
                          onClick={(e) => { e.stopPropagation(); setViewPdfQuestionId(q.id); }}
                          title="צפייה ב-PDF"
                        >
                          <IconEye className="h-4 w-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className={cn("shrink-0", PDF_BUTTON_CLASS)}
                          asChild
                        >
                          <a href={pdfDownloadUrl} download title="הורדת PDF">
                            <IconDownload className="h-4 w-4" />
                          </a>
                        </Button>
                        {q.pdf_url ? (
                          <PdfShareButton
                            questionId={q.id}
                            forParam="archive"
                            pdfGeneratedAt={q.pdf_generated_at}
                            title={q.title}
                            shortId={q.short_id}
                            buttonClassName={cn("shrink-0", PDF_BUTTON_CLASS)}
                          />
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(e) => handleOpenReturnModal(e, q)}
                      >
                        החזרה לסטטוס פעיל
                      </Button>
                    </TableCell>
                  </TableRow>
                  {expanded && (
                    <TableRow
                      className="border-0 !bg-muted/80 hover:!bg-muted/80"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <TableCell colSpan={8} className="px-4 py-3 md:px-6">
                        <div className="grid gap-3 text-start text-xs md:grid-cols-3 md:gap-4 md:text-sm">
                          <div>
                            <p className="text-[10px] font-medium text-muted-foreground md:text-xs">פונה</p>
                            <p className="font-medium text-foreground">{askerGenderLabel(q.asker_gender)}</p>
                          </div>
                          <div>
                            <p className="text-[10px] font-medium text-muted-foreground md:text-xs">גיל</p>
                            <p className="font-medium text-foreground">{q.asker_age ?? "—"}</p>
                          </div>
                          <div>
                            <p className="text-[10px] font-medium text-muted-foreground md:text-xs">מסלול</p>
                            <p className="font-medium text-foreground">
                              {q.response_type
                                ? RESPONSE_TYPE_LABEL[q.response_type] ?? q.response_type
                                : "—"}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-medium text-muted-foreground md:text-xs">הסכמת פרסום</p>
                            <p className="font-medium text-foreground">
                              {publicationLabel(q.publication_consent, q.asker_gender)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-medium text-muted-foreground md:text-xs">תאריך פנייה</p>
                            <p className="font-medium text-foreground">{formatDate(q.created_at)}</p>
                          </div>
                          <div className="md:col-span-3">
                            <p className="mb-1 text-[10px] font-medium text-muted-foreground md:text-xs">תוכן השאלה</p>
                            <p className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded-xl border border-card-border bg-card p-2 text-[11px] leading-relaxed text-secondary md:text-xs">
                              {q.content?.trim() || "—"}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                  </Fragment>
                );
              })
            )}
          </TableBody>
        </Table>
        </div>
      </CardContent>
    </Card>

    <QuestionDetailsModal
      question={detailQuestion}
      open={detailModalOpen}
      onOpenChange={(open) => {
        setDetailModalOpen(open);
        if (!open) afterModalClose(() => setDetailQuestion(null));
      }}
      onResponseSaved={(payload) => {
        setDetailQuestion((prev) =>
          prev && prev.id === payload.questionId
            ? {
                ...prev,
                response_text: payload.responseText,
                linguistic_signature: payload.linguisticSignature,
              }
            : prev
        );
      }}
      showPdfActions
    />

    <PdfViewModal
      open={!!viewPdfQuestionId}
      onOpenChange={(open) => !open && setViewPdfQuestionId(null)}
      questionId={viewPdfQuestionId}
      forParam="archive"
      title={questions.find((q) => q.id === viewPdfQuestionId)?.title}
      shortId={questions.find((q) => q.id === viewPdfQuestionId)?.short_id}
      pdfGeneratedAt={questions.find((q) => q.id === viewPdfQuestionId)?.pdf_generated_at}
    />

    <Dialog open={!!returnModalQuestion} onOpenChange={(open) => !open && setReturnModalQuestion(null)}>
      <DialogContent className="sm:max-w-md" dir="rtl">
        <DialogHeader>
          <DialogTitle>החזרה לסטטוס פעיל</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-secondary text-start">
          בחר/י את הסטטוס שאליו להחזיר את השאלה:
        </p>
        <Select
          value={returnSelectedStage}
          onValueChange={(v) => setReturnSelectedStage(v as QuestionStage)}
        >
          <SelectTrigger className="min-w-[180px] text-right w-full">
            <SelectValue placeholder="בחר/י סטטוס" />
          </SelectTrigger>
          <SelectContent>
            {ACTIVE_STAGES.map((s) => (
              <SelectItem key={s} value={s} className="text-right">
                {STAGE_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => setReturnModalQuestion(null)}>
            ביטול
          </Button>
          <Button
            onClick={handleReturnToActive}
            disabled={!returnSelectedStage || returnSelectedStage === "sent_archived" || !!(returnModalQuestion && pendingId === returnModalQuestion.id)}
          >
            {returnModalQuestion && pendingId === returnModalQuestion.id ? "מעדכן…" : "החזר לפעיל"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
