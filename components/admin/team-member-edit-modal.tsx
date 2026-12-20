"use client";

import type { ProofreaderTypeOption, TeamProfileRow, TopicOption } from "@/app/admin/actions";
import { deleteTeamMember, setTeamMemberPassword, updateTeamMember } from "@/app/admin/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ASKER_AGE_RANGE_LABELS, type AskerAgeRangeLabel } from "@/lib/asker-age-ranges";
import {
  ASKER_AUDIENCE_LABELS,
  parseAskerAudience,
  type AskerAudience,
} from "@/lib/asker-audience";
import { useEffect, useState } from "react";

const COMM_LABELS: Record<string, string> = {
  email: "דוא\"ל בלבד",
  whatsapp: "וואטסאפ בלבד",
  both: "גם וגם",
};

interface TeamMemberEditModalProps {
  profile: TeamProfileRow | null;
  proofreaderTypes: ProofreaderTypeOption[];
  topics: TopicOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

export function TeamMemberEditModal({
  profile,
  proofreaderTypes,
  topics,
  open,
  onOpenChange,
  onSuccess,
}: TeamMemberEditModalProps) {
  const [full_name_he, setFullNameHe] = useState("");
  const [gender, setGender] = useState<"M" | "F">("M");
  const [asker_audience, setAskerAudience] = useState<AskerAudience>("both");
  const [is_respondent, setIsRespondent] = useState(false);
  const [is_proofreader, setIsProofreader] = useState(false);
  const [is_linguistic_editor, setIsLinguisticEditor] = useState(false);
  const [is_technical_lead, setIsTechnicalLead] = useState(false);
  const [proofreader_type_ids, setProofreaderTypeIds] = useState<string[]>([]);
  const [communication_preference, setCommunicationPreference] = useState<"whatsapp" | "email" | "both">("email");
  const [phone, setPhone] = useState("");
  const [concurrency_limit, setConcurrencyLimit] = useState(1);
  const [cooldown_days, setCooldownDays] = useState(0);
  const [topic_ids, setTopicIds] = useState<string[]>([]);
  const [respondent_age_ranges, setRespondentAgeRanges] = useState<AskerAgeRangeLabel[]>([]);
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordConfirm, setNewPasswordConfirm] = useState("");
  const [passwordPending, setPasswordPending] = useState(false);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (profile) {
      setFullNameHe(profile.full_name_he ?? "");
      setGender(profile.gender);
      setAskerAudience(parseAskerAudience(profile.asker_audience));
      setIsRespondent(profile.is_respondent);
      setIsProofreader(profile.is_proofreader);
      setIsLinguisticEditor(profile.is_linguistic_editor);
      setIsTechnicalLead(profile.is_technical_lead ?? false);
      setProofreaderTypeIds(profile.proofreader_type_ids?.length ? profile.proofreader_type_ids : (profile.proofreader_type_id ? [profile.proofreader_type_id] : []));
      setCommunicationPreference(profile.communication_preference ?? "email");
      setPhone(profile.phone ?? "");
      setConcurrencyLimit(profile.concurrency_limit ?? 1);
      setCooldownDays(profile.cooldown_days ?? 0);
      setTopicIds(profile.topic_ids ?? []);
      setRespondentAgeRanges(profile.respondent_age_ranges ?? []);
      setError(null);
      setDeleteConfirm(false);
      setNewPassword("");
      setNewPasswordConfirm("");
      setPasswordSuccess(null);
    }
  }, [profile, proofreaderTypes]);

  const handleSubmit = async () => {
    if (!profile) return;
    if (is_proofreader && proofreader_type_ids.length === 0) {
      setError("מגיה/ה חייב/ת שיהיה לפחות סוג הגהה אחד.");
      return;
    }
    if (is_respondent && respondent_age_ranges.length === 0) {
      setError("למשיב/ה יש לבחור לפחות טווח גיל אחד.");
      return;
    }
    setPending(true);
    setError(null);
    const result = await updateTeamMember(profile.id, {
      full_name_he: full_name_he.trim() || null,
      gender,
      asker_audience,
      is_respondent,
      is_proofreader,
      is_linguistic_editor,
      is_technical_lead,
      proofreader_type_id: null,
      proofreader_type_ids: is_proofreader ? proofreader_type_ids : [],
      communication_preference,
      phone: phone.trim() || null,
      concurrency_limit,
      cooldown_days,
      topic_ids: is_respondent ? topic_ids : [],
      respondent_age_ranges: is_respondent ? respondent_age_ranges : [],
    });
    setPending(false);
    if (result.ok) {
      onSuccess();
      onOpenChange(false);
    } else {
      setError(result.error);
    }
  };

  const handleSetPassword = async () => {
    if (!profile) return;
    setPasswordSuccess(null);
    setError(null);
    if (newPassword.trim().length < 6) {
      setError("הסיסמה חייבת להכיל לפחות 6 תווים.");
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      setError("הסיסמאות לא תואמות.");
      return;
    }
    setPasswordPending(true);
    const result = await setTeamMemberPassword(profile.id, newPassword);
    setPasswordPending(false);
    if (result.ok) {
      setNewPassword("");
      setNewPasswordConfirm("");
      setPasswordSuccess(
        profile.gender === "F"
          ? "הסיסמה עודכנה. אפשר להעביר אותה אליה."
          : "הסיסמה עודכנה. אפשר להעביר אותה אליו."
      );
    } else {
      setError(result.error);
    }
  };

  const handleDelete = async () => {
    if (!profile || !deleteConfirm) return;
    setDeleting(true);
    setError(null);
    const result = await deleteTeamMember(profile.id);
    setDeleting(false);
    if (result.ok) {
      onSuccess();
      onOpenChange(false);
    } else {
      setError(result.error);
    }
  };

  if (!profile) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] w-[95vw] max-w-2xl flex-col gap-0 overflow-hidden p-0 px-0 pt-10 pb-0" dir="rtl">
        <DialogHeader className="shrink-0 px-4 sm:px-6">
          <DialogTitle>עריכת איש צוות</DialogTitle>
        </DialogHeader>

        <div className="min-h-0 w-full flex-1 overflow-y-auto">
        <div className="grid gap-4 px-4 pb-1 text-right sm:px-6" dir="rtl">
          <div className="space-y-2">
            <Label htmlFor="team-full_name_he">שם מלא</Label>
            <Input
              id="team-full_name_he"
              value={full_name_he}
              onChange={(e) => setFullNameHe(e.target.value)}
              placeholder="שם מלא בעברית"
              className="text-right"
            />
          </div>

          {profile.email ? (
            <div className="space-y-1">
              <Label>אימייל להתחברות</Label>
              <p className="rounded-xl border border-card-border bg-slate-50 px-3 py-2 font-mono text-sm text-slate-700" dir="ltr">
                {profile.email}
              </p>
            </div>
          ) : null}

          <div className="space-y-3 rounded-xl border border-card-border bg-slate-50 p-3">
            <div>
              <p className="text-sm font-semibold text-slate-800">קביעת סיסמה חדשה</p>
              <p className="text-xs text-slate-500">
                {profile.gender === "F"
                  ? "הסיסמה לא נשלחת במייל. אחרי העדכון יש להעביר אותה אליה."
                  : "הסיסמה לא נשלחת במייל. אחרי העדכון יש להעביר אותה אליו."}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="team-new-password">סיסמה חדשה</Label>
              <Input
                id="team-new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="לפחות 6 תווים"
                className="text-right bg-white"
                disabled={passwordPending}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="team-new-password-confirm">אימות סיסמה</Label>
              <Input
                id="team-new-password-confirm"
                type="password"
                autoComplete="new-password"
                value={newPasswordConfirm}
                onChange={(e) => setNewPasswordConfirm(e.target.value)}
                placeholder="הקלד/י שוב"
                className="text-right bg-white"
                disabled={passwordPending}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={handleSetPassword}
              disabled={passwordPending || !newPassword}
            >
              {passwordPending ? "מעדכן סיסמה…" : "עדכן סיסמה"}
            </Button>
            {passwordSuccess ? (
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{passwordSuccess}</p>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label>מגדר</Label>
            <Select value={gender} onValueChange={(v) => setGender(v as "M" | "F")}>
              <SelectTrigger className="w-full text-right">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="F">נקבה</SelectItem>
                <SelectItem value="M">זכר</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>מיועד/ת לפונים</Label>
            <Select
              value={asker_audience}
              onValueChange={(v) => setAskerAudience(v as AskerAudience)}
            >
              <SelectTrigger className="w-full text-right">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="F">{ASKER_AUDIENCE_LABELS.F}</SelectItem>
                <SelectItem value="M">{ASKER_AUDIENCE_LABELS.M}</SelectItem>
                <SelectItem value="both">{ASKER_AUDIENCE_LABELS.both}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-3">
            <Label className="text-right">תפקידים</Label>
            <div className="flex flex-col gap-2 rounded-xl border border-card-border bg-slate-50 p-3">
              <label className="flex cursor-pointer items-center gap-3 justify-start">
                <Checkbox checked={is_respondent} onCheckedChange={(v) => setIsRespondent(!!v)} />
                <span className="text-sm text-slate-600">משיב/ה</span>
              </label>
              <label className="flex cursor-pointer items-center gap-3 justify-start">
                <Checkbox checked={is_proofreader} onCheckedChange={(v) => setIsProofreader(!!v)} />
                <span className="text-sm text-slate-600">מגיה/ה</span>
              </label>
              <label className="flex cursor-pointer items-center gap-3 justify-start">
                <Checkbox checked={is_linguistic_editor} onCheckedChange={(v) => setIsLinguisticEditor(!!v)} />
                <span className="text-sm text-slate-600">עורך/ת לשוני/ת</span>
              </label>
              <label className="flex cursor-pointer items-center gap-3 justify-start">
                <Checkbox checked={is_technical_lead} onCheckedChange={(v) => setIsTechnicalLead(!!v)} />
                <span className="text-sm text-slate-600">אחראי טכני</span>
              </label>
            </div>
          </div>

          {is_proofreader && (
            <div className="space-y-2">
              <Label className="text-right">סוגי הגהה (אפשר לבחור כמה)</Label>
              <div className="flex flex-wrap gap-4 justify-end">
                {proofreaderTypes.map((pt) => (
                  <label key={pt.id} className="flex cursor-pointer items-center gap-2">
                    <Checkbox
                      checked={proofreader_type_ids.includes(pt.id)}
                      onCheckedChange={(checked) => {
                        if (checked) setProofreaderTypeIds((prev) => [...prev, pt.id]);
                        else setProofreaderTypeIds((prev) => prev.filter((id) => id !== pt.id));
                      }}
                    />
                    <span className="text-sm text-slate-700">{pt.name_he}</span>
                  </label>
                ))}
                {proofreaderTypes.length === 0 && (
                  <span className="text-sm text-slate-500">אין סוגים מוגדרים</span>
                )}
              </div>
            </div>
          )}

          {(is_respondent || is_proofreader) && (
            <>
              <div className="space-y-2">
                <Label className="text-right">העדפת תקשורת</Label>
                <Select
                  value={communication_preference}
                  onValueChange={(v) => setCommunicationPreference(v as "whatsapp" | "email" | "both")}
                >
                  <SelectTrigger className="w-full text-right">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="email">{COMM_LABELS.email}</SelectItem>
                    <SelectItem value="whatsapp">{COMM_LABELS.whatsapp}</SelectItem>
                    <SelectItem value="both">{COMM_LABELS.both}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-phone">טלפון (וואטסאפ)</Label>
                <Input
                  id="edit-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="05X-XXXXXXX"
                  className="text-right"
                />
              </div>

              {is_respondent && (
                <>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="concurrency_limit">מכסה שאלות במקביל</Label>
                      <Input
                        id="concurrency_limit"
                        type="number"
                        min={0}
                        value={concurrency_limit}
                        onChange={(e) => setConcurrencyLimit(parseInt(e.target.value, 10) || 0)}
                        className="text-right"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="cooldown_days">ימי צינון (בין שאלה לשאלה)</Label>
                      <Input
                        id="cooldown_days"
                        type="number"
                        min={0}
                        value={cooldown_days}
                        onChange={(e) => setCooldownDays(parseInt(e.target.value, 10) || 0)}
                        className="text-right"
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-right">לאיזה גילאים המשיב/ה יכול/ה לענות? (אפשר לבחור כמה)</Label>
                    <ul className="flex flex-col gap-1 rounded-xl border border-card-border bg-slate-50 p-3 list-none">
                      {ASKER_AGE_RANGE_LABELS.map((range) => (
                        <li key={range}>
                          <label className="flex cursor-pointer items-center gap-2 justify-start">
                            <Checkbox
                              checked={respondent_age_ranges.includes(range)}
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  setRespondentAgeRanges((prev) =>
                                    prev.includes(range) ? prev : [...prev, range]
                                  );
                                } else {
                                  setRespondentAgeRanges((prev) => prev.filter((r) => r !== range));
                                }
                              }}
                            />
                            <span className="text-sm text-slate-600">{range}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}

              {is_respondent && (
                <div className="space-y-2">
                  <Label className="text-right">נושאים משויכים (שהמשיב/ה יכול/ה לקבל)</Label>
                  <ul className="flex flex-col gap-1 rounded-xl border border-card-border bg-slate-50 p-3 list-none">
                    {topics.map((t) => (
                      <li key={t.id}>
                        <label className="flex cursor-pointer items-center gap-2 justify-start">
                          <Checkbox
                            checked={topic_ids.includes(t.id)}
                            onCheckedChange={(v) =>
                              setTopicIds((prev) =>
                                v ? [...prev, t.id] : prev.filter((id) => id !== t.id)
                              )
                            }
                          />
                          <span className="text-sm text-slate-600">{t.name_he}</span>
                        </label>
                      </li>
                    ))}
                    {topics.length === 0 && (
                      <li className="text-sm text-secondary text-right">אין נושאים במערכת.</li>
                    )}
                  </ul>
                </div>
              )}
            </>
          )}

          {error && (
            <p className="rounded-lg bg-red-50 p-2 text-right text-sm text-red-700">{error}</p>
          )}
        </div>
        </div>

        <DialogFooter className="shrink-0 flex flex-col gap-2 px-4 pb-4 pt-2 sm:flex-row sm:justify-between sm:px-6">
          <div className="flex flex-col gap-2">
            <label className="flex cursor-pointer items-center gap-2 justify-start text-sm text-slate-600">
              <Checkbox checked={deleteConfirm} onCheckedChange={(v) => setDeleteConfirm(!!v)} />
              <span>אני מבין/ה שמחיקה תסיר את המשתמש מהמערכת</span>
            </label>
            <Button
              type="button"
              variant="outline"
              className="border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
              onClick={handleDelete}
              disabled={!deleteConfirm || deleting}
            >
              {deleting ? "מוחק…" : "מחק איש צוות"}
            </Button>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              ביטול
            </Button>
            <Button type="button" variant="default" className="bg-primary" onClick={handleSubmit} disabled={pending}>
              {pending ? "שומר…" : "שמור שינויים"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
