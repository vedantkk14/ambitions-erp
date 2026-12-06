import { useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  UserRound,
} from "lucide-react";
import { Button } from "../components/ui/button";
import "./auth.css";

type AuthMode = "login" | "signup";
const logo = new URL("../../logos/ambitions-logo.png", import.meta.url).href;

export function getAuthMode(): AuthMode | null {
  const route = window.location.hash.slice(1);
  return route === "login" || route === "signup" ? route : null;
}

export function AuthPage({ mode }: { mode: AuthMode }) {
  const isSignup = mode === "signup";
  const [showPassword, setShowPassword] = useState(false);

  function openDemo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    window.location.hash = "Dashboard";
  }

  return (
    <div className="auth-screen">
      <div className="auth-screen-art" aria-hidden="true">
        <span className="auth-screen-art-grid" />
        <span className="auth-screen-art-panel auth-screen-art-panel-one" />
        <span className="auth-screen-art-panel auth-screen-art-panel-two" />
        <span className="auth-screen-art-rule" />
      </div>
    <div className="auth-page">
      <aside className="auth-brand-panel" aria-labelledby="auth-workspace-title">
        <div className="auth-pattern" aria-hidden="true" />
        <a href="#Dashboard" className="auth-brand-logo" aria-label="Ambitions dashboard">
          <img src={logo} alt="Ambitions Metal Products LLC" width="282" height="65" />
        </a>
        <div className="auth-brand-copy">
          <span className="auth-brand-line" aria-hidden="true" />
          <p className="auth-brand-eyebrow">AMBITIONS ERP</p>
          <h2 id="auth-workspace-title">Built for the{" "}<br />work ahead.</h2>
          <p>Bring your sales, production, and inventory together in one workspace.</p>
          <div className="auth-brand-footer">AMBITIONS METAL PRODUCTS LLC <span>·</span> DUBAI, UAE</div>
        </div>
      </aside>
      <div className="auth-main">
        <main className="auth-layout">
          <section className="auth-form-panel" aria-labelledby="auth-title">
            <div className="auth-form-inner">
              <p className="auth-form-eyebrow">YOUR WORKSPACE</p>
              <h1 id="auth-title">
                {isSignup ? "Create your account" : "Welcome to Ambitions"}
              </h1>
              <p className="auth-intro">
                {isSignup ? "Enter your details to set up your profile." : "Sign in to continue to your workspace."}
              </p>
              <form
                className="auth-form"
                onSubmit={openDemo}
                aria-describedby="auth-demo"
              >
                {isSignup && (
                  <label className="auth-field">
                    <span>Full name</span>
                    <div className="auth-input">
                      <UserRound size={17} aria-hidden="true" />
                      <input
                        autoComplete="name"
                        placeholder="Alex Morgan"
                        required
                      />
                    </div>
                  </label>
                )}
                <label className="auth-field">
                  <span>Work email</span>
                  <div className="auth-input">
                    <Mail size={17} aria-hidden="true" />
                    <input
                      type="email"
                      autoComplete="email"
                      placeholder="you@company.com"
                      required
                    />
                  </div>
                </label>
                <div className="auth-field">
                  <label htmlFor="auth-password">Password</label>
                  <div className="auth-input auth-password">
                    <LockKeyhole size={17} aria-hidden="true" />
                    <input
                      id="auth-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete={
                        isSignup ? "new-password" : "current-password"
                      }
                      placeholder="Enter a password"
                      minLength={isSignup ? 8 : undefined}
                      aria-describedby={isSignup ? "password-hint" : undefined}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={
                        showPassword ? "Hide password" : "Show password"
                      }
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {isSignup && (
                    <span className="auth-hint" id="password-hint">
                      Use at least 8 characters.
                    </span>
                  )}
                </div>
                <Button type="submit" className="auth-submit">
                  {isSignup ? "Create demo account" : "Sign in to demo"}{" "}
                  <ArrowRight size={17} aria-hidden="true" />
                </Button>
                <p id="auth-demo" className="auth-hint auth-demo">
                  Demo workspace · Use sample details. Credentials aren’t saved.
                </p>
              </form>
              <p className="auth-switch">{isSignup ? "Already have an account?" : "New to Ambitions?"}{" "}<a href={isSignup ? "#login" : "#signup"}>{isSignup ? "Sign in" : "Create an account"}</a></p>
            </div>
          </section>
        </main>
        <footer className="auth-footer">
          <a href="#Dashboard" className="auth-back">
            <ArrowLeft size={16} /> Back to dashboard
          </a>
        </footer>
      </div>

    </div>
    </div>
  );
}
