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

import AdminPanel from "./admin-panel";
import AuthGate from "./auth-gate";
import ScheduleAssistant from "./schedule-assistant";
import SyncAssistant from "./sync-assistant";
import WordAssistant from "./word-assistant";
import { Spinner, cn, focusRing } from "./ui";

type WorkspaceView = "schedule" | "documents" | "sync" | "admin";

type ViewDefinition = {
  id: WorkspaceView;
  label: string;
  title: string;
  description: string;
};

const BASE_VIEWS: ViewDefinition[] = [
  {
    id: "schedule",
    label: "Schedules",
    title: "Room & schedule assistant",
    description:
      "Check room availability, find free rooms, and read the timetable in plain language.",
  },
  {
    id: "documents",
    label: "Documents",
    title: "Word document assistant",
    description:
      "Create a department document from a prompt, a class schedule, or an approved template.",
  },
  {
    id: "sync",
    label: "Timetable Sync",
    title: "Timetable sync",
    description:
      "Upload a timetable PDF, review MongoDB and JSON cache status, and sync classes, rooms, and sessions.",
  },
];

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
  { label: string; dot: string; text: string }
> = {
  checking: {
    label: "Checking services",
    dot: "bg-ink-subtle",
    text: "text-ink-muted",
  },
  online: {
    label: "Services online",
    dot: "bg-ok",
    text: "text-ok",
  },
  degraded: {
    label: "Database unavailable",
    dot: "bg-warn",
    text: "text-warn",
  },
  offline: {
    label: "Services offline",
    dot: "bg-bad",
    text: "text-bad",
  },
};

function useServiceHealth() {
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
          setError("The service responded with an error. Try again in a moment.");
        }
      } catch {
        if (controller.signal.aborted) return;
        setHealth(null);
        setError(
          "Can't reach the service. Check that the backend is running, then try again.",
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setCheckedAt(
            new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            }),
          );
        }
      }
    };

    void checkHealth();

    return () => controller.abort();
  }, [reloadToken]);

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
  const state: ServiceState = loading
    ? "checking"
    : health?.status === "ok"
      ? "online"
      : health?.status === "degraded"
        ? "degraded"
        : "offline";
  const meta = serviceStateStyles[state];
  const mongo = health?.dependencies.mongodb;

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
          {meta.label}
        </span>
        <span className="text-ink-subtle group-open:hidden">Details</span>
        <span className="hidden text-ink-subtle group-open:inline">Close</span>
      </summary>

      <div className="mt-3 w-full rounded-xl border border-hairline bg-panel p-3 text-xs text-ink-muted sm:w-80">
        <dl className="space-y-2">
          <div className="flex justify-between gap-4">
            <dt>API</dt>
            <dd className="text-ink">
              {health ? "Responding" : error ? "Unavailable" : "—"}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>Database</dt>
            <dd className="text-ink">
              {mongo
                ? mongo.status === "connected"
                  ? "Connected"
                  : "Unavailable"
                : "—"}
            </dd>
          </div>
          {typeof mongo?.latency_ms === "number" ? (
            <div className="flex justify-between gap-4">
              <dt>Database response</dt>
              <dd className="text-ink tabular-nums">{mongo.latency_ms} ms</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-4">
            <dt>Last checked</dt>
            <dd className="text-ink tabular-nums">{checkedAt ?? "—"}</dd>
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
          {loading ? "Checking…" : "Refresh status"}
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
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="border-b border-chrome-border bg-chrome">
        <div className="mx-auto w-full max-w-6xl px-4 py-4 sm:px-6">
          <p className="text-sm font-semibold tracking-tight text-ink">
            Department Workspace
          </p>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-4 sm:px-6">
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-2xl border border-hairline bg-panel px-5 py-4 text-sm text-ink-muted shadow-sm"
        >
          <Spinner />
          Checking your session…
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
  const [view, setView] = useState<WorkspaceView>("schedule");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const { health, error, loading, checkedAt, refresh } = useServiceHealth();

  const views = [
    ...BASE_VIEWS,
    ...(user?.role === "admin" ? [ADMIN_VIEW] : []),
  ];
  const effectiveView =
    user?.role !== "admin" && view === "admin" ? "schedule" : view;
  const activeView = views.find((item) => item.id === effectiveView) ?? BASE_VIEWS[0];

  useEffect(() => {
    document.title = `${activeView.title} · Department Workspace`;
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
    let nextIndex: number | null = null;

    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % views.length;
    } else if (event.key === "ArrowLeft") {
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
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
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
              Department Workspace
            </p>
            <p className="truncate text-xs text-ink-subtle">
              Schedules, documents, and requests
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <div className="hidden text-right sm:block">
              <p className="max-w-40 truncate text-xs font-medium text-ink">
                {user.full_name || user.username}
              </p>
              <p className="text-[11px] text-ink-subtle">
                {user.role === "admin" ? "Administrator" : "Member"}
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
              Sign out
            </button>
          </div>
        </div>

        <nav aria-label="Workspace sections" className="bg-chrome">
          <div
            role="tablist"
            aria-label="Workspace sections"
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
            title={BASE_VIEWS[0].title}
            description={BASE_VIEWS[0].description}
          />
          <ScheduleAssistant />
        </WorkspacePanel>

        <WorkspacePanel
          id="panel-documents"
          active={effectiveView === "documents"}
          labelledBy="tab-documents"
        >
          <PageHeading
            title={BASE_VIEWS[1].title}
            description={BASE_VIEWS[1].description}
          />
          <WordAssistant />
        </WorkspacePanel>

        <WorkspacePanel
          id="panel-sync"
          active={effectiveView === "sync"}
          labelledBy="tab-sync"
        >
          <PageHeading
            title={BASE_VIEWS[2].title}
            description={BASE_VIEWS[2].description}
          />
          <SyncAssistant />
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
          <p className="text-xs text-ink-subtle">Department Workspace</p>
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
