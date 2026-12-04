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
