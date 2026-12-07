import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";
import { z } from "zod";
import { Button } from "../components/ui/button";
import { InputOTP } from "../components/ui/input-otp";
import { useAuth } from "../shared/auth/AuthProvider";
import { ApiError, go, publicApi, safeNext, type AuthResult } from "../shared/auth/api";
import "./auth.css";

export function publicAuthPath() {
  const path = window.location.pathname.replace(/\/$/, "");
  if (/^\/(login(?:\/mfa(?:-setup)?)?|forgot-password|reset-password|accept-invite)$/.test(path)) return path;
  return /^#(?:login|signup)$/.test(window.location.hash) ? "/login" : null;
}
const logo = new URL("../../logos/ambitions-logo.png", import.meta.url).href;
const loginSchema = z.object({ email: z.string().trim().email("Enter a valid email address."), password: z.string().min(1, "Enter your password.") });
function message(error: unknown) {
  if (error instanceof ApiError) return error.status === 429 ? "Too many attempts. Try again in a few minutes." : error.message;
  return "Unable to connect. Please try again.";
}
function PasswordField({ label, name, confirm = false, minimum = false }: { label: string; name: string; confirm?: boolean; minimum?: boolean }) {
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const [length, setLength] = useState(0);
  return <div className="auth-field"><label htmlFor={name}>{label}</label><div className="auth-input auth-password">
    <LockKeyhole size={17} aria-hidden="true" /><input id={name} name={name} type={shown ? "text" : "password"} required maxLength={1024} placeholder={confirm ? "Confirm your password" : minimum ? "Create a strong password" : "Enter your password"}
      autoComplete={minimum || confirm ? "new-password" : "current-password"} minLength={minimum ? 12 : undefined}
      onChange={(e) => setLength(e.target.value.length)}
      onKeyUp={(e) => setCaps(e.getModifierState("CapsLock"))} onKeyDown={(e) => setCaps(e.getModifierState("CapsLock"))} />
    <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"}>{shown ? <EyeOff size={18} /> : <Eye size={18} />}</button>
  </div>{caps && <p className="auth-hint" role="status">Caps Lock is on.</p>}{minimum && <p className="auth-hint" aria-live="polite">{length >= 12 ? "Minimum length met." : `${Math.max(0, 12 - length)} more characters needed.`} Avoid common or previously breached passwords.</p>}</div>;
}
export function AuthLayout({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return <div className="auth-screen"><div className="auth-screen-art" aria-hidden="true"><span className="auth-screen-art-grid" /><span className="auth-screen-art-panel auth-screen-art-panel-one" /><span className="auth-screen-art-panel auth-screen-art-panel-two" /><span className="auth-screen-art-rule" /></div>
    <div className="auth-page"><aside className="auth-brand-panel" aria-labelledby="auth-workspace-title"><span className="auth-pattern" aria-hidden="true" />
      <div className="auth-brand-logo"><img src={logo} alt="Ambitions Metal Products LLC" width="282" height="65" /></div>
      <div className="auth-brand-copy"><span className="auth-brand-line" /><p className="auth-brand-eyebrow">AMBITIONS ERP</p>
        <h2 id="auth-workspace-title">Built for the<br />work ahead.</h2><p>Bring your sales, production, and inventory together in one workspace.</p>
        <div className="auth-brand-footer">AMBITIONS METAL PRODUCTS LLC <span>·</span> DUBAI, UAE</div></div></aside>
      <div className="auth-main"><main className="auth-layout"><section className="auth-form-panel" aria-labelledby="auth-title"><div className="auth-form-inner">
        <div className="auth-form-heading">
          <img className="auth-mobile-logo" src={logo} alt="Ambitions Metal Products LLC" width="180" />
          <p className="auth-form-eyebrow">YOUR WORKSPACE</p>
          <h1 id="auth-title" tabIndex={-1}>{title}</h1><p className="auth-intro">{intro}</p>
        </div>
        <div className="auth-form-body">{children}</div>
      </div></section></main><footer className="auth-footer auth-hint"><span>Ambitions Metal Products LLC</span><span>Made for what's next.</span></footer></div>
    </div></div>;
}
export function AuthPage({ path }: { path: string }) {
  const auth = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [backup, setBackup] = useState(false);
  const [otp, setOtp] = useState("");
  const [setup, setSetup] = useState<{ secret: string; qr_svg_data_uri: string } | null>(null);
  const [result, setResult] = useState<AuthResult | null>(null);
  const [saved, setSaved] = useState(false);
  const busy = useRef(false);
  const setupFlight = useRef<Promise<{ secret: string; qr_svg_data_uri: string }> | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const params = new URLSearchParams(window.location.search);
  const next = safeNext(params.get("next"));
  const isMfa = path.startsWith("/login/mfa");
  const isSetup = path === "/login/mfa-setup";
  const isReset = path === "/reset-password";
  const isInvite = path === "/accept-invite";
  const isForgot = path === "/forgot-password";
  useEffect(() => { document.querySelector<HTMLHeadingElement>(".auth-form-inner h1")?.focus(); }, [path]);
  useEffect(() => {
    if (isMfa && !auth.mfaToken) { go("/login?expired=1"); return; }
    if (isSetup && auth.mfaToken) {
      let active = true;
      setupFlight.current ??= publicApi("mfa/setup/start/", { mfa_token: auth.mfaToken });
      void setupFlight.current.then((data) => { if (active) setSetup(data); }).catch((e: unknown) => { if (active) setError(message(e)); setupFlight.current = null; });
      return () => { active = false; };
    }
  }, [isMfa, isSetup, auth.mfaToken]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true; setPending(true); setError("");
    const data = new FormData(event.currentTarget);
    try {
      if (isMfa) {
        const code = String(data.get("code") ?? "").trim();
        const response = await publicApi<AuthResult>(isSetup ? "mfa/setup/confirm/" : "mfa/verify/", {
          mfa_token: auth.mfaToken, [backup ? "backup_code" : "code"]: code,
        });
        if (isSetup) setResult(response);
        else { auth.accept(response); go(next); }
      } else if (isForgot) {
        await publicApi("password/reset/request/", { email: data.get("email") }); setDone(true);
      } else if (isReset || isInvite) {
        const password = String(data.get("password"));
        if (password.length < 12 || password !== data.get("confirm")) { setError("Passwords must match and contain at least 12 characters."); return; }
        if (isInvite) {
          const response = await publicApi<AuthResult>("invitations/accept/", { token: params.get("token"), password });
          auth.accept(response); if (response.access) go(next);
        } else {
          await publicApi("password/reset/confirm/", { token: params.get("token"), new_password: password }); setDone(true);
        }
      } else {
        const parsed = loginSchema.safeParse({ email: data.get("email"), password: data.get("password") });
        if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
        await auth.login(parsed.data.email, parsed.data.password);
        if (!window.location.pathname.startsWith("/login/mfa")) go(next);
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "invalid_mfa_token") { go("/login?expired=1"); return; }
      setError(e instanceof ApiError && e.details ? Object.values(e.details).flat().join(" ") : message(e));
      if (codeRef.current) { codeRef.current.value = ""; codeRef.current.focus(); }
      setOtp("");
    } finally { busy.current = false; setPending(false); }
  }
  const title = isSetup ? "Secure your account" : isMfa ? "Verify your sign-in" : isForgot ? "Forgot password?" : isReset ? "Reset your password" : isInvite ? "Accept your invitation" : "Welcome to Ambitions";
  const intro = isMfa ? "Use an authenticator app to protect your workspace." : isForgot ? "Enter your work email to request a reset link." : isReset || isInvite ? "Choose a strong password for your account." : "Sign in to continue to your workspace.";
  return <AuthLayout title={title} intro={intro}>
    {error && <p className="auth-error" role="alert" aria-live="assertive">{error}</p>}
    {params.has("expired") && <p className="auth-hint" role="status">Your verification has expired. Please sign in again.</p>}
    {done ? <div role="status"><p>{isForgot ? "If an account exists, we've sent a reset link." : "Your password has been reset. Sign in with your new password."}</p><a className="auth-link" href="/login">Back to sign in</a></div>
      : result?.backup_codes ? <div className="grid gap-4"><p>Save these backup codes. Each code works once, and they won't be shown again.</p>
        <pre className="auth-backup">{result.backup_codes.join("\n")}</pre><div className="flex gap-3">
          <Button variant="outline" onClick={() => { void navigator.clipboard.writeText(result.backup_codes!.join("\n")).catch(() => setError("Copy is unavailable. Download the codes instead.")); }}>Copy all</Button>
          <Button variant="outline" onClick={() => { const url = URL.createObjectURL(new Blob([result.backup_codes!.join("\n")], { type: "text/plain" })); const link = document.createElement("a"); link.href = url; link.download = "ambitions-backup-codes.txt"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }}>Download .txt</Button></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />I've saved these codes</label>
        <Button disabled={!saved} onClick={() => { auth.accept(result); go(next); }}>Continue to dashboard</Button>
      </div> : <form className="auth-form" onSubmit={(e) => { void submit(e); }}>
        {(!isMfa && !isReset && !isInvite) && <label className="auth-field" htmlFor="email">Work email<div className="auth-input"><Mail size={17} aria-hidden="true" /><input id="email" name="email" type="email" autoComplete="username" placeholder="you@company.com" required autoFocus /></div></label>}
        {!isMfa && !isForgot && <PasswordField label={isReset || isInvite ? "New password" : "Password"} name="password" minimum={isReset || isInvite} />}
        {(isReset || isInvite) && <PasswordField label="Confirm password" name="confirm" confirm />}
        {isSetup && !setup && <p role="status">Preparing your authenticator…</p>}
        {isSetup && setup && <div className="grid gap-3"><img className="auth-qr" src={setup.qr_svg_data_uri} width="220" height="220" alt="Scan this QR code with your authenticator app" />
          <p className="auth-hint">Scan with Microsoft Authenticator, Google Authenticator or another TOTP app. Or enter this setup key:</p><code className="break-all text-sm">{setup.secret}</code>
          <Button type="button" variant="outline" onClick={() => { void navigator.clipboard.writeText(setup.secret).catch(() => setError("Copy is unavailable. Enter the setup key manually.")); }}>Copy setup key</Button></div>}
        {isMfa && <><label className="auth-field" htmlFor="code">{backup ? "Backup code" : "6-digit verification code"}
          {backup ? <div className="auth-input"><input ref={codeRef} id="code" name="code" required type="text" autoComplete="one-time-code" maxLength={100} /></div>
            : <InputOTP ref={codeRef} id="code" name="code" required maxLength={6} autoComplete="one-time-code" value={otp} onChange={setOtp} onComplete={() => codeRef.current?.form?.requestSubmit()} />}</label>
          {!isSetup && <button className="auth-link" type="button" onClick={() => { setBackup(!backup); if (codeRef.current) codeRef.current.value = ""; }}>{backup ? "Use an authenticator code" : "Use a backup code instead"}</button>}</>}
        <Button type="submit" className="auth-submit" disabled={pending || (isSetup && !setup)}>{pending ? "Please wait…" : isMfa ? "Verify" : isForgot ? "Send reset link" : isReset ? "Reset password" : isInvite ? "Accept invitation" : "Sign in"}{!pending && <ArrowRight size={17} aria-hidden="true" />}</Button>
        {!isMfa && !isForgot && !isReset && !isInvite && <a className="auth-link" href="/forgot-password">Forgot password?</a>}
        {(isForgot || isMfa) && <a className="auth-link" href="/login">Back to sign in</a>}
      </form>}
  </AuthLayout>;
}
