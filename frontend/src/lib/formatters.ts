const numberFormat = new Intl.NumberFormat("en-AE", {
  maximumFractionDigits: 0,
});
const compactFormat = new Intl.NumberFormat("en-AE", {
  notation: "compact",
  maximumFractionDigits: 2,
});
export const number = (value: number) => numberFormat.format(value);
export const currency = (value: number) => `AED ${number(value)}`;
export const compactCurrency = (value: number) =>
  `AED ${compactFormat.format(value)}`;
export const compact = (value: number) => compactFormat.format(value);
export const shortDate = (date: string) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Dubai",
  }).format(new Date(date));
export const clockTime = (date: Date) =>
  new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Dubai",
  }).format(date);
export const fullDate = (date: Date) =>
  new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Dubai",
  }).format(date);
export function greeting(date: Date) {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone: "Asia/Dubai",
    }).format(date),
  );
  return hour < 12
    ? "Good morning"
    : hour < 18
      ? "Good afternoon"
      : "Good evening";
}
export function timelineNow(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
    timeZone: "Asia/Dubai",
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  const minute = Number(parts.find((p) => p.type === "minute")?.value);
  return Math.min(98, Math.max(2, ((hour + minute / 60 - 7) / 10) * 100));
}

const longDateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Dubai",
});
const dateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Dubai",
});
const quantityFormat = new Intl.NumberFormat("en-AE", {
  maximumFractionDigits: 3,
});
const moneyFormats = new Map<string, Intl.NumberFormat>();
/** "04 Dec 2026" in Asia/Dubai. Accepts yyyy-mm-dd or a full ISO timestamp. */
export const longDate = (iso: string) => longDateFormat.format(new Date(iso));
export const dateTime = (iso: string) => dateTimeFormat.format(new Date(iso));
export const quantity = (value: number) => quantityFormat.format(value);
/** Formats an integer amount in minor units (fils, halalas, cents). */
export function money(minor: number, currency: string, compactNotation = false) {
  const key = `${currency}:${compactNotation}`;
  let format = moneyFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat("en-AE", {
      style: "currency",
      currency,
      currencyDisplay: "code",
      ...(compactNotation
        ? { notation: "compact", maximumFractionDigits: 2 }
        : { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    });
    moneyFormats.set(key, format);
  }
  return format.format(minor / 100);
}
/** Today's date in Dubai as yyyy-mm-dd. */
export const dubaiToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Dubai",
  }).format(now);
export function addDays(iso: string, days: number) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
