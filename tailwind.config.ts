import type { Config } from "tailwindcss";
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  safelist: [
    "kpi-dark",
    "kpi-blue",
    "kpi-default",
    "event-green",
    "event-blue",
    "event-orange",
    "event-gray",
  ],
  theme: {
    extend: {
      colors: {
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        card: "hsl(var(--card))",
        muted: "hsl(var(--muted))",
        "muted-foreground": "hsl(var(--muted-foreground))",
        border: "hsl(var(--border))",
        primary: "hsl(var(--primary))",
        "primary-foreground": "hsl(var(--primary-foreground))",
        accent: "#E8552D",
        positive: "#2F8F5B",
        highlight: "hsl(var(--highlight))",
      },
      fontFamily: { sans: ["Inter", "sans-serif"] },
      borderRadius: { "3xl": "1.5rem" },
      boxShadow: {
        card: "0 6px 30px -16px rgba(24,39,28,.10)",
        float: "0 8px 30px -10px rgba(20,30,24,.18)",
      },
      keyframes: {
        entrance: {
          from: { opacity: "0", transform: "translateY(12px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: { entrance: "entrance .5s ease-out both" },
    },
  },
  plugins: [],
} satisfies Config;
