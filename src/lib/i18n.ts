/**
 * Tiny typed i18n: each feature owns a string table; keys are type-checked.
 * Interpolation: `{name}`. Add locales later by swapping the table per language.
 */
export function createI18n<const D extends Record<string, string>>(table: D) {
  type Key = keyof D & string;
  function t(key: Key, vars?: Record<string, string | number>): string {
    const s: string = table[key] ?? key;
    return vars ? s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`)) : s;
  }
  /** Translate a message that may be a key (validation/API errors); fall back to the raw text. */
  function tMsg(msg?: string): string {
    if (!msg) return "";
    return msg in table ? t(msg as Key) : msg;
  }
  return { t, tMsg };
}
