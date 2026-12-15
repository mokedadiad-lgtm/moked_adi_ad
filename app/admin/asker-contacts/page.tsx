import { getAskerContactsForTechnicalLead } from "@/app/admin/actions";
import { AskerContactsTable } from "@/components/admin/asker-contacts-table";
import { PageHeader } from "@/components/page-header";
import { canAccessTechnicalLeadFromServerCookie } from "@/lib/supabase/page-auth";
import { redirect } from "next/navigation";

export const revalidate = 0;

export default async function AskerContactsPage() {
  const allowed = await canAccessTechnicalLeadFromServerCookie();
  if (!allowed) {
    redirect("/admin");
  }

  const result = await getAskerContactsForTechnicalLead();
  if (!result.ok) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="מקורות פנייה"
          subtitle="מייל וטלפון של פונים — לאחראי טכני בלבד"
        />
        <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {result.error}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="מקורות פנייה"
        subtitle="מייל וטלפון של פונים — לאחראי טכני בלבד"
      />
      <AskerContactsTable rows={result.rows} />
    </div>
  );
}
