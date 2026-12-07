import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/ui/button";
import { toast } from "../../components/ui/toast";
import { useAuth } from "./AuthProvider";
import { ApiError, authApi, type AuthResult } from "./api";

interface Session { id: string; ip: string | null; user_agent: string; last_activity_at: string; is_current: boolean }
export function SecurityPage() {
  const auth = useAuth();
  const sessions = useQuery({ queryKey: ["auth", "sessions"], queryFn: () => authApi<Session[]>("sessions/") });
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [codes, setCodes] = useState<string[]>([]);
  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending) return;
    const form = event.currentTarget; const data = new FormData(form);
    if (data.get("new_password") !== data.get("confirm")) { setError("Passwords must match."); return; }
    setPending(true); setError("");
    try {
      auth.accept(await authApi<AuthResult>("password/change/", { current_password: data.get("current_password"), new_password: data.get("new_password") }));
      form.reset(); await sessions.refetch(); toast({ title: "Password changed", description: "Your other sessions have been revoked." });
    } catch (e) { setError(e instanceof ApiError && e.details ? Object.values(e.details).flat().join(" ") : e instanceof Error ? e.message : "Unable to change password."); }
    finally { setPending(false); }
  }
  async function regenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending) return;
    const form = event.currentTarget; const data = new FormData(form); setPending(true); setError("");
    try {
      const result = await authApi<{ backup_codes: string[] }>("mfa/backup-codes/regenerate/", { current_password: data.get("current_password"), code: data.get("code") });
      setCodes(result.backup_codes); form.reset(); toast({ title: "Backup codes replaced", description: "Save the new codes. Your previous codes no longer work." });
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to replace backup codes."); }
    finally { setPending(false); }
  }
  return <div className="mx-auto grid max-w-4xl gap-6 py-6"><h1 className="text-2xl font-semibold">Account security</h1>
    {error && <p role="alert" className="auth-error">{error}</p>}
    <section className="rounded-xl border bg-card p-6"><h2 className="mb-4 text-lg font-semibold">Change password</h2>
      <form className="grid max-w-md gap-4" onSubmit={(e) => { void change(e); }}>
        <label className="auth-field">Current password<input className="q-input" name="current_password" type="password" autoComplete="current-password" required /></label>
        <label className="auth-field">New password<input className="q-input" name="new_password" type="password" autoComplete="new-password" minLength={12} required /></label>
        <label className="auth-field">Confirm new password<input className="q-input" name="confirm" type="password" autoComplete="new-password" minLength={12} required /></label>
        <Button disabled={pending}>Change password</Button>
      </form></section>
    <section className="rounded-xl border bg-card p-6"><h2 className="text-lg font-semibold">Multi-factor authentication</h2>
      <p className="my-3">{auth.user?.mfa_enabled ? "Authenticator enabled" : "Authenticator is not configured"}</p>
      {auth.user?.mfa_enabled && <form className="grid max-w-md gap-4" onSubmit={(e) => { void regenerate(e); }}>
        <label className="auth-field">Current password<input className="q-input" name="current_password" type="password" autoComplete="current-password" required /></label>
        <label className="auth-field">Authenticator code<input className="q-input" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required /></label>
        <Button variant="outline" disabled={pending}>Regenerate backup codes</Button>
      </form>}
      {codes.length > 0 && <div className="mt-4 grid gap-3"><p>Shown once. Store these codes securely.</p><pre className="auth-backup">{codes.join("\n")}</pre>
        <Button variant="outline" onClick={() => { const url = URL.createObjectURL(new Blob([codes.join("\n")], { type: "text/plain" })); const link = document.createElement("a"); link.href = url; link.download = "ambitions-backup-codes.txt"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }}>Download codes</Button><Button variant="outline" onClick={() => setCodes([])}>I've saved these codes</Button></div>}
    </section>
    <section className="rounded-xl border bg-card p-6"><h2 className="mb-4 text-lg font-semibold">Active sessions</h2>
      {sessions.isPending ? <p role="status">Loading sessions…</p> : sessions.isError ? <div role="alert">Unable to load sessions. <Button variant="outline" onClick={() => { void sessions.refetch(); }}>Retry</Button></div> : !sessions.data?.length ? <p>No active sessions.</p> :
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">Device</th><th className="p-2">IP</th><th className="p-2">Last active</th><th className="p-2">Action</th></tr></thead><tbody>
          {sessions.data.map((session) => <tr key={session.id} className="border-t"><td className="max-w-64 break-words p-2">{session.user_agent || "Unknown device"}{session.is_current && <span className="ml-2 text-primary">This device</span>}</td><td className="p-2">{session.ip ?? "—"}</td><td className="whitespace-nowrap p-2">{new Date(session.last_activity_at).toLocaleString("en-AE", { timeZone: "Asia/Dubai" })}</td>
            <td className="p-2"><Button variant="outline" disabled={pending} onClick={() => { setPending(true); void authApi<void>(`sessions/${session.id}/`, undefined, "DELETE").then(async () => { if (session.is_current) await auth.logout(); else await sessions.refetch(); }).catch((e: unknown) => setError(e instanceof Error ? e.message : "Unable to revoke session.")).finally(() => setPending(false)); }}>Revoke</Button></td></tr>)}
        </tbody></table></div>}
      <Button className="mt-6" variant="outline" disabled={pending} onClick={() => { setPending(true); void auth.logout(true).catch((e: unknown) => setError(e instanceof Error ? e.message : "Unable to sign out.")).finally(() => setPending(false)); }}>Sign out of all devices</Button>
    </section>
  </div>;
}
