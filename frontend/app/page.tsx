"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import {
  API_URL,
  AUTH_EXPIRED_EVENT,
  clearAuthSession,
  fetchCurrentUser,
  getAuthToken,
  signOut,
  type AuthSession,
  type AuthUser,
  type HealthResponse,
} from "@/lib/api";
import { LanguageSwitcher, useTranslation } from "@/lib/i18n";

import AdminPanel from "./admin-panel";
import AuthGate from "./auth-gate";
import HelpGuide from "./help-guide";
import ScheduleAssistant from "./schedule-assistant";
import SyncAssistant from "./sync-assistant";
import WordAssistant from "./word-assistant";
import { Spinner, cn, focusRing } from "./ui";

type WorkspaceView = "schedule" | "documents" | "sync" | "help" | "admin";

type ViewDefinition = {
  id: WorkspaceView;
  label: string;
  title: string;
  description: string;
};

// Kept in technical English for the developer; only the Admin panel uses it.
const ADMIN_VIEW: ViewDefinition = {
  id: "admin",
  label: "Admin",
  title: "Admin",
  description:
    "Review service health, refresh the schedule cache, and lock the workspace.",
};

type ServiceState = "checking" | "online" | "degraded" | "offline";

const serviceStateStyles: Record<
  ServiceState,
  { dot: string; text: string }
> = {
  checking: { dot: "bg-ink-subtle", text: "text-ink-muted" },
  online: { dot: "bg-ok", text: "text-ok" },
  degraded: { dot: "bg-warn", text: "text-warn" },
  offline: { dot: "bg-bad", text: "text-bad" },
};

function useServiceHealth(statusErrorMessage: string) {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    const checkHealth = async () => {
      try {
        const response = await fetch(`${API_URL}/api/health`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const body = (await response.json()) as HealthResponse;
        if (controller.signal.aborted) return;

        setHealth(body);
        if (!response.ok && body.status !== "degraded") {
          setError(statusErrorMessage);
        }
      } catch {
        if (controller.signal.aborted) return;
        setHealth(null);
        setError(statusErrorMessage);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setCheckedAt(new Date().toISOString());
        }
      }
    };

    void checkHealth();

    return () => controller.abort();
  }, [reloadToken, statusErrorMessage]);

  return {
    health,
    error,
    loading,
    checkedAt,
    refresh: () => {
      setLoading(true);
      setError(null);
      setReloadToken((token) => token + 1);
    },
  };
}

function SystemStatus({
  health,
  error,
  loading,
  checkedAt,
  onRefresh,
}: {
  health: HealthResponse | null;
  error: string | null;
  loading: boolean;
  checkedAt: string | null;
  onRefresh: () => void;
}) {
  const { locale, t } = useTranslation();
  const state: ServiceState = loading
    ? "checking"
    : health?.status === "ok"
      ? "online"
      : health?.status === "degraded"
        ? "degraded"
        : "offline";
  const meta = serviceStateStyles[state];
  const mongo = health?.dependencies.mongodb;
  const checkedLabel = checkedAt
    ? new Date(checkedAt).toLocaleTimeString(locale, {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

  return (
    <details className="group w-full sm:w-auto">
      <summary
        className={cn(
          "flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-2 text-xs text-ink-muted sm:min-h-9",
          focusRing,
        )}
      >
        <span className={cn("h-2 w-2 rounded-full", meta.dot)} aria-hidden />
        <span role="status" aria-live="polite" className={meta.text}>
          {t.status[state]}
        </span>
        <span className="text-ink-subtle group-open:hidden">
          {t.shell.details}
        </span>
        <span className="hidden text-ink-subtle group-open:inline">
          {t.shell.close}
        </span>
      </summary>

      <div className="mt-3 w-full rounded-xl border border-hairline bg-panel p-3 text-xs text-ink-muted sm:w-80">
        <dl className="space-y-2">
          <div className="flex justify-between gap-4">
            <dt>{t.status.api}</dt>
            <dd className="text-ink">
              {health
                ? t.status.responding
                : error
                  ? t.status.unavailable
                  : "—"}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>{t.status.database}</dt>
            <dd className="text-ink">
              {mongo
                ? mongo.status === "connected"
                  ? t.status.connected
                  : t.status.unavailable
                : "—"}
            </dd>
          </div>
          {typeof mongo?.latency_ms === "number" ? (
            <div className="flex justify-between gap-4">
              <dt>{t.status.databaseResponse}</dt>
              <dd className="text-ink tabular-nums">{mongo.latency_ms} ms</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-4">
            <dt>{t.status.lastChecked}</dt>
            <dd className="text-ink tabular-nums">{checkedLabel}</dd>
          </div>
        </dl>

        {error ? <p className="mt-3 text-bad">{error}</p> : null}

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className={cn(
            "mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg border border-hairline px-3 text-xs font-medium text-ink transition-colors hover:bg-panel-muted disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9",
            focusRing,
          )}
        >
          {loading ? <Spinner /> : null}
          {loading ? t.status.checkingNow : t.status.refresh}
        </button>
      </div>
    </details>
  );
}

function PageHeading({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="mb-6 max-w-3xl">
      <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
        {title}
      </h1>
      <p className="mt-2 text-sm leading-6 text-ink-muted sm:text-base">
        {description}
      </p>
    </div>
  );
}

function AuthLoading() {
  const { t } = useTranslation();

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="border-b border-chrome-border bg-chrome">
        <div className="mx-auto w-full max-w-6xl px-4 py-4 sm:px-6">
          <p className="text-sm font-semibold tracking-tight text-ink">SHIFT</p>
          <p className="text-xs text-ink-subtle">{t.shell.brandSubtitle}</p>
          <p className="text-[11px] text-ink-subtle">{t.shell.department}</p>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-4 sm:px-6">
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-2xl border border-hairline bg-panel px-5 py-4 text-sm text-ink-muted shadow-sm"
        >
          <Spinner />
          {t.shell.checkingSession}
        </div>
      </main>
    </div>
  );
}

function WorkspacePanel({
  id,
  active,
  labelledBy,
  children,
}: {
  id: string;
  active: boolean;
  labelledBy: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={!active}
    >
      {children}
    </section>
  );
}

export default function Home() {
  const { language, t } = useTranslation();
  const [view, setView] = useState<WorkspaceView>("schedule");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const { health, error, loading, checkedAt, refresh } = useServiceHealth(
    t.status.error,
  );

  const baseViews: ViewDefinition[] = [
    {
      id: "schedule",
      label: t.nav.schedule,
      title: t.nav.scheduleTitle,
      description: t.nav.scheduleDescription,
    },
    {
      id: "documents",
      label: t.nav.documents,
      title: t.nav.documentsTitle,
      description: t.nav.documentsDescription,
    },
    {
      id: "sync",
      label: t.nav.timetable,
      title: t.nav.timetableTitle,
      description: t.nav.timetableDescription,
    },
    {
      id: "help",
      label: t.nav.help,
      title: t.nav.helpTitle,
      description: t.nav.helpDescription,
    },
  ];
  const views = [
    ...baseViews,
    ...(user?.role === "admin" ? [ADMIN_VIEW] : []),
  ];
  const effectiveView =
    user?.role !== "admin" && view === "admin" ? "schedule" : view;
  const activeView = views.find((item) => item.id === effectiveView) ?? baseViews[0];
  const viewFor = (id: WorkspaceView) =>
    views.find((item) => item.id === id) ?? baseViews[0];

  useEffect(() => {
    document.title = `${activeView.title} · SHIFT — Smart Hub for ISET Facilities & Timetables`;
  }, [activeView.title]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const restoreSession = async () => {
      if (!getAuthToken()) {
        await Promise.resolve();
        if (!cancelled) setAuthChecking(false);
        return;
      }

      try {
        const restored = await fetchCurrentUser(controller.signal);
        if (!cancelled) setUser(restored);
      } catch {
        if (!cancelled && !controller.signal.aborted) {
          clearAuthSession();
          setUser(null);
        }
      } finally {
        if (!cancelled && !controller.signal.aborted) setAuthChecking(false);
      }
    };

    void restoreSession();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const handleExpired = () => setUser(null);
    window.addEventListener(AUTH_EXPIRED_EVENT, handleExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handleExpired);
  }, []);

  const handleAuthenticated = (session: AuthSession) => {
    setUser(session.user);
    setView("schedule");
  };

  const handleSignOut = () => {
    signOut();
    setUser(null);
    setView("schedule");
  };

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const forwardKey = language === "ar" ? "ArrowLeft" : "ArrowRight";
    const backwardKey = language === "ar" ? "ArrowRight" : "ArrowLeft";
    let nextIndex: number | null = null;

    if (event.key === forwardKey) {
      nextIndex = (index + 1) % views.length;
    } else if (event.key === backwardKey) {
      nextIndex = (index - 1 + views.length) % views.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = views.length - 1;
    }

    if (nextIndex === null) return;

    event.preventDefault();
    setView(views[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  if (authChecking) return <AuthLoading />;
  if (!user) return <AuthGate onAuthenticated={handleAuthenticated} />;

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="sticky top-0 z-20 border-b border-chrome-border bg-chrome">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap sm:px-6">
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
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight text-ink">
              SHIFT
            </p>
            <p className="truncate text-xs text-ink-subtle">
              {t.shell.brandSubtitle}
            </p>
            <p className="truncate text-[11px] text-ink-subtle">
              {t.shell.department}
            </p>
          </div>
          <div className="ms-auto flex items-center gap-2">
            <LanguageSwitcher />
            <div className="hidden text-end sm:block">
              <p className="max-w-40 truncate text-xs font-medium text-ink">
                {user.full_name || user.username}
              </p>
              <p className="text-[11px] text-ink-subtle">
                {user.role === "admin"
                  ? t.shell.administrator
                  : t.shell.member}
              </p>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className={cn(
                "inline-flex min-h-9 items-center rounded-lg border border-hairline bg-canvas px-3 text-xs font-medium text-ink",
                "transition-colors hover:bg-panel-muted",
                focusRing,
              )}
            >
              {t.shell.signOut}
            </button>
          </div>
        </div>

        <nav aria-label={t.shell.workspaceSections} className="bg-chrome">
          <div
            role="tablist"
            aria-label={t.shell.workspaceSections}
            className="mx-auto flex w-full max-w-6xl gap-1 overflow-x-auto px-4 sm:px-6"
          >
            {views.map((item, index) => {
              const active = item.id === effectiveView;
              return (
                <button
                  key={item.id}
                  ref={(node) => {
                    tabRefs.current[index] = node;
                  }}
                  type="button"
                  role="tab"
                  id={`tab-${item.id}`}
                  aria-selected={active}
                  aria-controls={`panel-${item.id}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setView(item.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                  className={cn(
                    "relative shrink-0 border-b-2 px-3 py-3 text-sm font-medium transition-colors",
                    active
                      ? "border-brand text-ink"
                      : "border-transparent text-ink-muted hover:text-ink",
                    focusRing,
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:py-10">
        <WorkspacePanel
          id="panel-schedule"
          active={effectiveView === "schedule"}
          labelledBy="tab-schedule"
        >
          <PageHeading
            title={viewFor("schedule").title}
            description={viewFor("schedule").description}
          />
          <ScheduleAssistant />
        </WorkspacePanel>

        <WorkspacePanel
          id="panel-documents"
          active={effectiveView === "documents"}
          labelledBy="tab-documents"
        >
          <PageHeading
            title={viewFor("documents").title}
            description={viewFor("documents").description}
          />
          <WordAssistant />
        </WorkspacePanel>

        <WorkspacePanel
          id="panel-sync"
          active={effectiveView === "sync"}
          labelledBy="tab-sync"
        >
          <PageHeading
            title={viewFor("sync").title}
            description={viewFor("sync").description}
          />
          <SyncAssistant />
        </WorkspacePanel>

        <WorkspacePanel
          id="panel-help"
          active={effectiveView === "help"}
          labelledBy="tab-help"
        >
          <PageHeading
            title={viewFor("help").title}
            description={viewFor("help").description}
          />
          <HelpGuide />
        </WorkspacePanel>

        {user.role === "admin" ? (
          <WorkspacePanel
            id="panel-admin"
            active={effectiveView === "admin"}
            labelledBy="tab-admin"
          >
            <PageHeading
              title={ADMIN_VIEW.title}
              description={ADMIN_VIEW.description}
            />
            <AdminPanel onSignOut={handleSignOut} />
          </WorkspacePanel>
        ) : null}
      </main>

      <footer className="border-t border-chrome-border bg-chrome">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <p className="text-xs font-medium text-ink">SHIFT</p>
            <p className="text-[11px] text-ink-subtle">
              {t.shell.brandSubtitle} · {t.shell.department}
            </p>
          </div>
          <SystemStatus
            health={health}
            error={error}
            loading={loading}
            checkedAt={checkedAt}
            onRefresh={refresh}
          />
        </div>
      </footer>
    </div>
  );
}
