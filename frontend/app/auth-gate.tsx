"use client";

import {
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import {
  SignupConflictError,
  signIn,
  signUp,
  type AuthSession,
  type SignupConflict,
  type SignupInput,
} from "@/lib/api";

import { useTranslation, LanguageSwitcher } from "@/lib/i18n";

import { Badge, Card, Spinner, cn, focusRing } from "./ui";

type AuthTab = "signin" | "signup";

const TABS: Array<{ id: AuthTab }> = [
  { id: "signin" },
  { id: "signup" },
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

type AuthCopy = ReturnType<typeof useTranslation>["t"]["auth"];

function conflictMessage(conflict: SignupConflict, copy: AuthCopy): string {
  if (conflict.field === "username") {
    if (conflict.status === "pending") return copy.signUpUsernamePending;
    if (conflict.status === "rejected") return copy.signUpUsernameRejected;
    return copy.signUpUsernameTaken;
  }
  if (conflict.status === "pending") return copy.signUpEmailPending;
  if (conflict.status === "rejected") return copy.signUpEmailRejected;
  return copy.signUpEmailTaken;
}

function signUpErrorMessage(error: unknown, copy: AuthCopy): string {
  if (!(error instanceof SignupConflictError) || error.conflicts.length === 0) {
    return copy.signUpError;
  }
  return Array.from(
    new Set(error.conflicts.map((conflict) => conflictMessage(conflict, copy))),
  ).join(" ");
}

export default function AuthGate({
  onAuthenticated,
}: {
  onAuthenticated: (session: AuthSession) => void;
}) {
  const { language, t } = useTranslation();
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
    const forwardKey = language === "ar" ? "ArrowLeft" : "ArrowRight";
    const backwardKey = language === "ar" ? "ArrowRight" : "ArrowLeft";
    let nextIndex: number | null = null;
    if (event.key === forwardKey) nextIndex = (index + 1) % TABS.length;
    if (event.key === backwardKey) {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    }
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
    } catch {
      setError(t.auth.signInError);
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
        result.email.sent ? t.auth.noticeEmailSent : t.auth.noticePending,
      );
    } catch (error) {
      setError(signUpErrorMessage(error, t.auth));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="border-b border-chrome-border bg-chrome">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-3 px-4 py-4 sm:flex-nowrap sm:px-6">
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
            <p className="text-sm font-semibold tracking-tight text-ink">SHIFT</p>
            <p className="text-xs text-ink-subtle">
              {t.shell.brandSubtitle}
            </p>
            <p className="text-[11px] text-ink-subtle">{t.shell.department}</p>
          </div>
          <LanguageSwitcher className="ms-auto" />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-lg">
          <div className="mb-6 text-center">
            <Badge tone="brand">{t.auth.secureAccess}</Badge>
            <h1 className="mt-3 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              {t.auth.welcome}
            </h1>
            <p className="mt-2 text-sm leading-6 text-ink-muted">
              {t.auth.intro}
            </p>
          </div>

          <Card className="p-6 sm:p-8">
            <div
              role="tablist"
              aria-label={t.auth.accountAccess}
              className="flex gap-1 rounded-xl border border-hairline bg-panel-muted p-1"
            >
              {TABS.map((item, index) => {
                const active = tab === item.id;
                const label =
                  item.id === "signin" ? t.auth.signInTab : t.auth.signUpTab;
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
                    {label}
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
                    {t.auth.identity}
                  </label>
                  <input
                    id="signin-identity"
                    name="identifier"
                    type="text"
                    autoComplete="username"
                    placeholder={t.auth.identityPlaceholder}
                    value={identifier}
                    onChange={(event) => setIdentifier(event.target.value)}
                    className={inputClass}
                    required
                  />
                  <p className="mt-2 text-xs text-ink-subtle">
                    {t.auth.adminHint}
                  </p>
                </div>

                <div>
                  <label htmlFor="signin-password" className="text-sm font-medium text-ink">
                    {t.auth.password}
                  </label>
                  <input
                    id="signin-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    placeholder={t.auth.passwordPlaceholder}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className={inputClass}
                    required
                  />
                </div>

                <button type="submit" disabled={busy} className={buttonClass}>
                  {busy ? <Spinner /> : null}
                  {busy ? t.auth.signingIn : t.auth.signIn}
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
                    {t.auth.fullName}
                  </label>
                  <input
                    id="signup-name"
                    name="full_name"
                    type="text"
                    autoComplete="name"
                    placeholder={t.auth.fullNamePlaceholder}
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
                      {t.auth.username}
                    </label>
                    <input
                      id="signup-username"
                      name="username"
                      type="text"
                      autoComplete="username"
                      placeholder={t.auth.usernamePlaceholder}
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
                      {t.auth.email}
                    </label>
                    <input
                      id="signup-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder={t.auth.emailPlaceholder}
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
                    {t.auth.password}
                  </label>
                  <input
                    id="signup-password"
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    placeholder={t.auth.passwordHint}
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
                  {busy ? t.auth.submitting : t.auth.requestAccess}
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
            {t.auth.pendingFooter}
          </p>
        </div>
      </main>
    </div>
  );
}
