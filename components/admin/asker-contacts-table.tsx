"use client";

import type { AskerContactRow } from "@/app/admin/actions";
import { STAGE_LABELS } from "@/lib/types";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const PREF_LABEL: Record<string, string> = {
  email: "מייל",
  whatsapp: "וואטסאפ",
  both: "מייל + וואטסאפ",
};

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("he-IL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function AskerContactsTable({ rows }: { rows: AskerContactRow[] }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">מקורות פנייה ({rows.length})</CardTitle>
        <p className="text-xs text-muted-foreground">
          מייל וטלפון של פונים — נגיש רק לאחראי טכני, לבדיקת תקינות המשלוחים.
        </p>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>ID</TableHead>
              <TableHead>כותרת</TableHead>
              <TableHead>סטטוס</TableHead>
              <TableHead>תאריך</TableHead>
              <TableHead>ערוץ</TableHead>
              <TableHead>אימייל</TableHead>
              <TableHead>טלפון / וואטסאפ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                  אין שאלות להצגה
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-xs">
                    {r.short_id ?? r.id.slice(0, 8)}
                  </TableCell>
                  <TableCell className="max-w-[220px] truncate text-sm" title={r.title ?? undefined}>
                    {r.title || "—"}
                  </TableCell>
                  <TableCell className="text-xs">{STAGE_LABELS[r.stage]}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs">{formatDate(r.created_at)}</TableCell>
                  <TableCell className="text-xs">
                    {r.asker_delivery_preference
                      ? PREF_LABEL[r.asker_delivery_preference] ?? r.asker_delivery_preference
                      : "—"}
                  </TableCell>
                  <TableCell className="max-w-[180px] truncate font-mono text-xs" dir="ltr">
                    {r.asker_email?.trim() || "—"}
                  </TableCell>
                  <TableCell className="font-mono text-xs" dir="ltr">
                    {r.asker_phone?.trim() || "—"}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
