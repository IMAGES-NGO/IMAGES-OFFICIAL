"use client";

import { useEffect } from "react";
import { useSession, signOut } from "next-auth/react";

// 15 minutes inactivity timeout
const INACTIVITY_TIMEOUT = 15 * 60 * 1000;
const CHECK_EVERY = 15 * 1000;
// Shared by every tab, so working in one tab keeps the others signed in.
const ACTIVITY_KEY = "lastActivity";

export default function AutoLogout() {
  const { status } = useSession();

  useEffect(() => {
    if (status !== "authenticated") return;

    // Used on its own if the browser blocks storage.
    let lastSeen = Date.now();
    let lastWrite = 0;

    const markActive = () => {
      lastSeen = Date.now();
      if (lastSeen - lastWrite < 1000) return; // mousemove fires constantly
      lastWrite = lastSeen;
      try {
        localStorage.setItem(ACTIVITY_KEY, String(lastSeen));
      } catch {}
    };

    const check = () => {
      let shared = 0;
      try {
        shared = Number(localStorage.getItem(ACTIVITY_KEY)) || 0;
      } catch {}
      if (Date.now() - Math.max(lastSeen, shared) >= INACTIVITY_TIMEOUT) {
        signOut({ callbackUrl: "/login?reason=idle" });
      }
    };

    const events = ["mousemove", "keydown", "click", "scroll", "touchstart"];
    markActive();
    events.forEach((event) => window.addEventListener(event, markActive));
    const timer = setInterval(check, CHECK_EVERY);

    return () => {
      clearInterval(timer);
      events.forEach((event) => window.removeEventListener(event, markActive));
    };
  }, [status]);

  // This component doesn't render anything visible
  return null;
}
