import {
  getEmailQuestionOrdinals,
  getProofreaderTypes,
  getTopicsWithSubTopics,
} from "@/app/admin/actions";
import { PageHeader } from "@/components/page-header";
import { getActiveQuestions } from "@/lib/admin-active-questions";
import { AdminDashboard } from "@/components/admin/admin-dashboard";
import { canSeeAskerContact, redactAskerContactsInQuestions } from "@/lib/asker-contact-privacy";
import { getAuthFromServerCookie } from "@/lib/supabase/page-auth";

export const revalidate = 0;

export default async function AdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ open?: string }>;
}) {
  const params = await searchParams;
  const [questionsRaw, topics, proofreaderTypes, auth] = await Promise.all([
    getActiveQuestions(),
    getTopicsWithSubTopics(),
    getProofreaderTypes(),
    getAuthFromServerCookie(),
  ]);

  const allowContact = canSeeAskerContact(auth.profile);
  const questions = redactAskerContactsInQuestions(questionsRaw, allowContact);

  const uniqueEmails = [
    ...new Set(
      questionsRaw.map((r) => (r.asker_email ?? "").trim().toLowerCase()).filter(Boolean)
    ),
  ];
  const emailOrdinals =
    uniqueEmails.length > 0 ? await getEmailQuestionOrdinals(uniqueEmails) : {};

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader
        title="לוח בקרה"
        subtitle="סקירה וניהול משימות פעילות"
        compact
      />
      <AdminDashboard
        questions={questions}
        topics={topics}
        proofreaderTypes={proofreaderTypes}
        initialOpenQuestionId={params.open ?? undefined}
        emailOrdinals={emailOrdinals}
      />
    </div>
  );
}
