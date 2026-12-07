"use client";

import { useLayoutEffect } from "react";
import { Moon, Sun } from "lucide-react";
import { THEME_KEY, applyStoredTheme } from "@/lib/theme";

export default function ThemeToggle({ className = "" }: { className?: string }) {
  // React clears the class on <html> when it remounts in development, so apply it again.
  useLayoutEffect(() => {
    // A plain function: the Content-Security-Policy blocks eval-style code in production.
    applyStoredTheme();
  }, []);

  const toggle = () => {
    const dark = document.documentElement.classList.toggle("dark");
    try {
      localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
    } catch {
      // Storage can be blocked; the theme still applies for this visit.
    }
  };

  // CSS picks the icon, so server and client render the same markup.
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label="Toggle dark mode"
      title="Toggle dark mode"
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-zinc-300/60 transition-colors hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${className}`}
    >
      <Moon className="h-4 w-4 dark:hidden" />
      <Sun className="hidden h-4 w-4 dark:block" />
    </button>
  );
}
