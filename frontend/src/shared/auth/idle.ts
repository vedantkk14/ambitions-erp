export const IDLE_MS = 30 * 60 * 1000;
export const WARNING_MS = 28 * 60 * 1000;
export function idleState(lastActivity: number, now: number) {
  const elapsed = now - lastActivity;
  return { expired: elapsed >= IDLE_MS, warning: elapsed >= WARNING_MS, remaining: Math.max(0, Math.ceil((IDLE_MS - elapsed) / 1000)) };
}
