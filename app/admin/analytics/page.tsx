import {
  getAnalyticsByTopic,
  getAnalyticsChartData,
  getAnalyticsFilteredQuestions,
  getProofreadersList,
  getRespondents,
  getTopicsWithSubTopics,
  getWhatsAppAnalyticsData,
} from "@/app/admin/actions";
import { PageHeader } from "@/components/page-header";
import { AnalyticsView } from "@/components/admin/analytics-view";
import { canSeeAskerContact } from "@/lib/asker-contact-privacy";
import { getAuthFromServerCookie } from "@/lib/supabase/page-auth";

export const revalidate = 0;

/** דיאגרמות תמיד לפי 100 ימים אחרונים, בלי סינון נושא/משיב/וכו׳ */
const CHART_DAYS = 100;

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{
    days?: string;
    topicId?: string;
    subTopicId?: string;
    respondentId?: string;
    proofreaderId?: string;
    email?: string;
  }>;
}) {
  const params = await searchParams;
  const auth = await getAuthFromServerCookie();
  const allowContact = canSeeAskerContact(auth.profile);
  const days = Math.min(365, Math.max(1, parseInt(params.days ?? "100", 10) || 100));
  const tableFilters = {
    days,
    topicId: params.topicId?.trim() || null,
    subTopicId: params.subTopicId?.trim() || null,
    respondentId: params.respondentId?.trim() || null,
    proofreaderId: params.proofreaderId?.trim() || null,
    emailFilter: allowContact ? params.email?.trim() || null : null,
  };

  const chartFilters = { days: CHART_DAYS };

  const [
    chartData,
    topicData,
    filteredQuestionsRaw,
    whatsappData,
    topics,
    respondents,
    proofreaders,
  ] = await Promise.all([
    getAnalyticsChartData(chartFilters),
    getAnalyticsByTopic(chartFilters),
    getAnalyticsFilteredQuestions(tableFilters),
    getWhatsAppAnalyticsData(days),
    getTopicsWithSubTopics(),
    getRespondents(),
    getProofreadersList(),
  ]);

  const filteredQuestions = allowContact
    ? filteredQuestionsRaw
    : filteredQuestionsRaw.map((q) => ({ ...q, asker_email: null }));

  const subTopics = topics.flatMap((t) => t.sub_topics ?? []);

  return (
    <div className="space-y-6">
      <PageHeader
        title="נתונים ודיאגרמות"
        subtitle={
          allowContact
            ? "סינון וניתוח לפי נושאים, תאריכים, משיבים, מגיהים ואימייל"
            : "סינון וניתוח לפי נושאים, תאריכים, משיבים ומגיהים"
        }
      />
      <AnalyticsView
        chartData={chartData}
        topicData={topicData}
        filteredQuestions={filteredQuestions}
        whatsappData={whatsappData}
        topics={topics}
        subTopics={subTopics}
        respondents={respondents}
        proofreaders={proofreaders}
        canSeeAskerContact={allowContact}
        initialFilters={{
          days: tableFilters.days,
          topicId: tableFilters.topicId,
          subTopicId: tableFilters.subTopicId,
          respondentId: tableFilters.respondentId,
          proofreaderId: tableFilters.proofreaderId,
          email: allowContact ? tableFilters.emailFilter ?? undefined : undefined,
        }}
      />
    </div>
  );
}
