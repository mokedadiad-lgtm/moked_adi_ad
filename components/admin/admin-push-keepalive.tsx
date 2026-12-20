"use client";

import { syncGrantedPushSubscription } from "@/lib/push/browser-subscribe";
import { useEffect } from "react";

/** משחזר מנוי פוש אם הדפדפן איבד אותו אבל ההרשאה עדיין מאושרת */
export function AdminPushKeepAlive() {
  useEffect(() => {
    let cancelled = false;

    const run = () => {
      if (cancelled) return;
      void syncGrantedPushSubscription().catch(() => {});
    };

    run();

    const onVisible = () => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", onVisible);

    const onMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === "pushsubscriptionchange") run();
    };
    navigator.serviceWorker?.addEventListener("message", onMessage);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker?.removeEventListener("message", onMessage);
    };
  }, []);

  return null;
}
