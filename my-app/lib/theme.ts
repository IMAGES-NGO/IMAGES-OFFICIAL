export const THEME_KEY = "theme";

/** The saved choice, otherwise the device setting. Same logic as `themeScript`. */
export function applyStoredTheme() {
  let theme: string | null = null;
  try {
    theme = localStorage.getItem(THEME_KEY);
  } catch {
    // Storage can be blocked.
  }
  if (!theme) theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.classList.toggle("dark", theme === "dark");
}

/**
 * Runs in <head> before first paint so dark mode users do not see a white flash.
 * Kept as plain text because it runs before React; mirror any change in applyStoredTheme.
 */
export const themeScript = `(function(){var t;try{t=localStorage.getItem("${THEME_KEY}")}catch(e){}if(!t)t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.classList.toggle("dark",t==="dark")})()`;
