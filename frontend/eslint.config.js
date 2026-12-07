import js from "@eslint/js";
import ts from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";

export default ts.config(
  { ignores: ["dist/**", "node_modules/**"] },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": hooks },
    languageOptions: { globals: Object.fromEntries([
      "window", "document", "navigator", "localStorage", "sessionStorage", "console", "fetch",
      "setTimeout", "clearTimeout", "setInterval", "clearInterval", "URL", "URLSearchParams",
      "FormData", "Blob", "Response", "Request", "Headers", "Event", "PopStateEvent", "BroadcastChannel",
      "AbortController", "DOMException", "performance", "requestAnimationFrame", "cancelAnimationFrame",
    ].map((name) => [name, "readonly"])) },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-undef": "off",
    },
  },
);
