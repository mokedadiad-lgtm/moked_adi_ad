import { getSupabaseBrowser } from "@/lib/supabase/client";

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function getAccessToken(): Promise<string | null> {
  const supabase = getSupabaseBrowser();
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

async function saveSubscription(sub: PushSubscription): Promise<boolean> {
  const token = await getAccessToken();
  if (!token) return false;
  const save = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ subscription: sub.toJSON() }),
  });
  return save.ok;
}

/**
 * אם ההרשאה כבר granted — רושם SW, משחזר/יוצר מנוי, ושומר לשרת.
 * לא מבקש הרשאה מחדש (בלי לחיצת משתמש).
 */
export async function syncGrantedPushSubscription(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return false;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return false;
  }

  const res = await fetch("/api/push/vapid-key");
  const j = (await res.json()) as { configured?: boolean; publicKey?: string | null };
  if (!j.configured || !j.publicKey) return false;

  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub =
    existing ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(j.publicKey) as BufferSource,
    }));

  return saveSubscription(sub);
}
