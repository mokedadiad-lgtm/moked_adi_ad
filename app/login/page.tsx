import { BrandLogo } from "@/components/brand-logo";
import { LoginForm } from "@/components/login/login-form";
import { BRAND_NAME } from "@/lib/brand";

export const metadata = {
  title: 'כניסת צוות | פשו"ת שידוך',
  description: "התחברות למערכת ניהול המוקד",
};

export default function LoginPage() {
  return (
    <div className="min-h-screen md:grid md:grid-cols-2" dir="rtl">
      {/* פאנל מותג — דסקטופ */}
      <aside
        className="relative hidden overflow-hidden md:flex md:flex-col md:items-center md:justify-center md:px-10 md:py-12"
        style={{
          background:
            "linear-gradient(160deg, color-mix(in srgb, var(--primary) 18%, #fff) 0%, #faf7f9 42%, color-mix(in srgb, var(--primary) 8%, #f3e8ee) 100%)",
        }}
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              "radial-gradient(circle at 20% 20%, color-mix(in srgb, var(--primary) 22%, transparent) 0%, transparent 42%), radial-gradient(circle at 85% 75%, color-mix(in srgb, var(--primary) 16%, transparent) 0%, transparent 45%)",
          }}
          aria-hidden
        />
        <div className="relative z-[1] flex max-w-sm flex-col items-center gap-6 text-center">
          <BrandLogo
            priority
            imageClassName="max-w-[160px] lg:max-w-[190px]"
          />
          <div className="space-y-2">
            <p className="text-3xl font-bold tracking-tight text-[var(--primary)] lg:text-4xl">
              {BRAND_NAME}
            </p>
            <p className="text-base text-slate-600">מערכת ניהול המוקד — כניסת צוות</p>
          </div>
        </div>
      </aside>

      {/* טופס */}
      <main className="relative flex min-h-screen flex-col items-center justify-center bg-background px-4 py-8 sm:px-8 md:min-h-0 md:bg-white">
        <div className="flex w-full max-w-[420px] flex-col items-center gap-5 md:gap-7">
          <div className="flex flex-col items-center gap-2 md:hidden">
            <BrandLogo
              priority
              imageClassName="max-w-[88px]"
            />
            <p className="text-sm font-medium text-slate-500">כניסת צוות</p>
          </div>
          <div className="hidden w-full text-center md:block">
            <h1 className="text-2xl font-bold text-slate-900">ברוכים הבאים</h1>
            <p className="mt-1 text-sm text-slate-500">התחברו כדי להמשיך לעבודה במערכת</p>
          </div>
          <div className="w-full">
            <LoginForm />
          </div>
        </div>
      </main>
    </div>
  );
}
