"use client";

import {
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import {
  signIn,
  signUp,
  type AuthSession,
  type SignupInput,
} from "@/lib/api";

import { Badge, Card, Spinner, cn, focusRing } from "./ui";

type AuthTab = "signin" | "signup";

const TABS: Array<{ id: AuthTab; label: string }> = [
  { id: "signin", label: "Sign in" },
  { id: "signup", label: "Sign up" },
];

const inputClass = cn(
  "mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3 py-2.5 text-sm text-ink",
  "placeholder:text-ink-subtle",
  focusRing,
);

const buttonClass = cn(
  "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-solid px-4 text-sm font-semibold text-white",
  "transition-colors hover:bg-brand-solid-hover disabled:cursor-not-allowed disabled:opacity-60",
  focusRing,
);

export default function AuthGate({
  onAuthenticated,
}: {
  onAuthenticated: (session: AuthSession) => void;
}) {
  const [tab, setTab] = useState<AuthTab>("signin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [signup, setSignup] = useState<SignupInput>({
    full_name: "",
    username: "",
    email: "",
    password: "",
  });
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % TABS.length;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + TABS.length) % TABS.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = TABS.length - 1;
    if (nextIndex === null) return;

    event.preventDefault();
    setTab(TABS[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  const handleSignIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const session = await signIn({ identifier, password });
      setPassword("");
      onAuthenticated(session);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not sign in. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSignUp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await signUp(signup);
      setSignup((current) => ({ ...current, password: "" }));
      setNotice(
        result.email.sent
          ? "Request submitted. An approval email is on its way to belhaadam17@gmail.com."
          : "Request submitted. It stays pending until an administrator approves it.",
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not submit the request. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="border-b border-chrome-border bg-chrome">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-4 py-4 sm:px-6">
          <div
            aria-hidden
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-soft text-brand"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              className="h-5 w-5"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M3.75 6.75A2.25 2.25 0 0 1 6 4.5h12a2.25 2.25 0 0 1 2.25 2.25v10.5A2.25 2.25 0 0 1 18 19.5H6a2.25 2.25 0 0 1-2.25-2.25V6.75Z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M7.5 9h9M7.5 12h5.25M7.5 15h7.5"
              />
            </svg>
          </div>
          <div>
            <p className="text-sm font-semibold tracking-tight text-ink">
              Department Workspace
            </p>
            <p className="text-xs text-ink-subtle">ISET Radès · IT department</p>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-lg">
          <div className="mb-6 text-center">
            <Badge tone="brand">Secure access</Badge>
            <h1 className="mt-3 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              Welcome back
            </h1>
            <p className="mt-2 text-sm leading-6 text-ink-muted">
              Sign in to manage schedules, documents, and workspace settings.
            </p>
          </div>

          <Card className="p-6 sm:p-8">
            <div
              role="tablist"
              aria-label="Account access"
              className="flex gap-1 rounded-xl border border-hairline bg-panel-muted p-1"
            >
              {TABS.map((item, index) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    ref={(node) => {
                      tabRefs.current[index] = node;
                    }}
                    type="button"
                    role="tab"
                    id={`auth-tab-${item.id}`}
                    aria-selected={active}
                    aria-controls={`auth-panel-${item.id}`}
                    tabIndex={active ? 0 : -1}
                    onClick={() => {
                      setTab(item.id);
                      setError(null);
                      setNotice(null);
                    }}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                    className={cn(
                      "min-h-10 flex-1 rounded-lg px-3 text-sm font-medium transition-colors",
                      active
                        ? "bg-canvas text-ink shadow-sm"
                        : "text-ink-muted hover:text-ink",
                      focusRing,
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <section
              id="auth-panel-signin"
              role="tabpanel"
              aria-labelledby="auth-tab-signin"
              hidden={tab !== "signin"}
            >
              <form onSubmit={handleSignIn} className="mt-6 space-y-5">
                <div>
                  <label htmlFor="signin-identity" className="text-sm font-medium text-ink">
                    Username or email
                  </label>
                  <input
                    id="signin-identity"
                    name="identifier"
                    type="text"
                    autoComplete="username"
                    placeholder="volk or you@example.com"
                    value={identifier}
                    onChange={(event) => setIdentifier(event.target.value)}
                    className={inputClass}
                    required
                  />
                  <p className="mt-2 text-xs text-ink-subtle">
                    The administrator account is <span className="font-medium text-ink">volk</span>.
                  </p>
                </div>

                <div>
                  <label htmlFor="signin-password" className="text-sm font-medium text-ink">
                    Password
                  </label>
                  <input
                    id="signin-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className={inputClass}
                    required
                  />
                </div>

                <button type="submit" disabled={busy} className={buttonClass}>
                  {busy ? <Spinner /> : null}
                  {busy ? "Signing in…" : "Sign in"}
                </button>
              </form>
            </section>

            <section
              id="auth-panel-signup"
              role="tabpanel"
              aria-labelledby="auth-tab-signup"
              hidden={tab !== "signup"}
            >
              <form onSubmit={handleSignUp} className="mt-6 space-y-4">
                <div>
                  <label htmlFor="signup-name" className="text-sm font-medium text-ink">
                    Full name
                  </label>
                  <input
                    id="signup-name"
                    name="full_name"
                    type="text"
                    autoComplete="name"
                    placeholder="Your name"
                    value={signup.full_name}
                    onChange={(event) =>
                      setSignup((current) => ({
                        ...current,
                        full_name: event.target.value,
                      }))
                    }
                    className={inputClass}
                    required
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="signup-username" className="text-sm font-medium text-ink">
                      Username
                    </label>
                    <input
                      id="signup-username"
                      name="username"
                      type="text"
                      autoComplete="username"
                      placeholder="yourname"
                      value={signup.username}
                      onChange={(event) =>
                        setSignup((current) => ({
                          ...current,
                          username: event.target.value,
                        }))
                      }
                      className={inputClass}
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="signup-email" className="text-sm font-medium text-ink">
                      Email
                    </label>
                    <input
                      id="signup-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={signup.email}
                      onChange={(event) =>
                        setSignup((current) => ({
                          ...current,
                          email: event.target.value,
                        }))
                      }
                      className={inputClass}
                      required
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="signup-password" className="text-sm font-medium text-ink">
                    Password
                  </label>
                  <input
                    id="signup-password"
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="At least 8 characters"
                    minLength={8}
                    value={signup.password}
                    onChange={(event) =>
                      setSignup((current) => ({
                        ...current,
                        password: event.target.value,
                      }))
                    }
                    className={inputClass}
                    required
                  />
                </div>

                <button type="submit" disabled={busy} className={buttonClass}>
                  {busy ? <Spinner /> : null}
                  {busy ? "Submitting…" : "Request access"}
                </button>
              </form>
            </section>

            <div
              role="status"
              aria-live="polite"
              className="mt-5 min-h-6 rounded-lg text-sm leading-6"
            >
              {error ? <p className="text-bad">{error}</p> : null}
              {notice ? <p className="text-ok">{notice}</p> : null}
            </div>
          </Card>

          <p className="mt-5 text-center text-xs leading-5 text-ink-subtle">
            New accounts stay pending until the administrator approves the
            Resend email sent to <span className="font-medium text-ink">belhaadam17@gmail.com</span>.
          </p>
        </div>
      </main>
    </div>
  );
}
