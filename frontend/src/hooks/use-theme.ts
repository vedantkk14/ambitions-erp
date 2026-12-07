import { useEffect, useState } from "react";
function initialTheme() {
  try {
    const saved = localStorage.getItem("ambitions-theme");
    if (saved) return saved === "dark";
  } catch {
    /* Storage may be disabled. */
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}
export function useTheme() {
  const [dark, setDark] = useState(initialTheme);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("ambitions-theme", dark ? "dark" : "light");
    } catch {
      /* Keep session theme without persistence. */
    }
  }, [dark]);
  return { dark, toggle: () => setDark((v) => !v) };
}
