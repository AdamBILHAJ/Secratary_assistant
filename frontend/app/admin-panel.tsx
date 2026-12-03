"use client";

import { useCallback, useEffect, useState } from "react";

import {
  fetchAdminOverview,
  refreshAdminSnapshot,
  type AdminOverview,
} from "@/lib/api";

import { Badge, Card, Skeleton, Spinner, cn, focusRing } from "./ui";

type Tone = "neutral" | "ok" | "warn" | "bad";

const secondaryButtonClass = cn(
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-hairline px-4 text-sm font-medium text-ink",
  "transition-colors hover:bg-panel-muted disabled:cursor-not-allowed disabled:opacity-60",
  focusRing,
);

function toneForStatus(status: string | undefined): Tone {
  if (status === "ok" || status === "connected" || status === "ready") return "ok";
  if (status === "missing" || status === "invalid" || status === "stale")
    return "warn";
  if (status === "degraded" || status === "disconnected") return "bad";
  return "neutral";
}

function formatValue(value: string | null | undefined): string {
  if (!value) return "Not available";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString();
}

function StatusTile({
  label,
  value,
  detail,
  tone,
  loading,
}: {
  label: string;
  value: string;
  detail: string;
  tone: Tone;
  loading: boolean;
}) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
        {label}
      </p>
      {loading ? (
        <Skeleton className="mt-3 h-6 w-24" />
      ) : (
        <div className="mt-3">
          <Badge tone={tone}>{value}</Badge>
        </div>
      )}
      {loading ? (
        <Skeleton className="mt-3 h-4 w-full" />
      ) : (
        <p className="mt-3 text-xs leading-5 text-ink-muted">{detail}</p>
      )}
    </Card>
  );
}

function Metric({
  label,
  value,
}: {
  label: string;
  value: string | number | null;
}) {
  return (
    <div className="rounded-xl border border-hairline bg-panel-muted p-4">
      <dt className="text-xs font-medium text-ink-subtle">{label}</dt>
      <dd className="mt-2 text-xl font-semibold tabular-nums text-ink">
        {value === null || value === undefined ? "—" : value}
      </dd>
    </div>
  );
}

export default function AdminPanel({ onSignOut }: { onSignOut: () => void }) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await fetchAdminOverview(signal);
      setOverview(result);
      setError(null);
    } catch (caught) {
      if (signal?.aborted) return;
      setError(
        caught instanceof Error ? caught.message : "Could not load admin status.",
      );
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!cancelled) void load(controller.signal);
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [load]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    setNotice(null);
    try {
      const result = await refreshAdminSnapshot();
      setOverview(result);
      setNotice(
        result.refresh_note ??
          "Status refreshed. The local schedule cache is up to date.",
      );
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not refresh status.",
      );
    } finally {
      setRefreshing(false);
    }
  };

  const snapshot = overview?.snapshot;

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-2xl">
            <Badge tone="brand">Administrator</Badge>
            <h2 className="mt-3 text-lg font-semibold tracking-tight text-ink">
              Workspace control
            </h2>
            <p className="mt-2 text-sm leading-6 text-ink-muted">
              Review service health, refresh the schedule cache, or lock this
              workspace when you step away.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:w-48">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className={cn(
                "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-solid px-4 text-sm font-semibold text-white",
                "transition-colors hover:bg-brand-solid-hover disabled:cursor-not-allowed disabled:opacity-60",
                focusRing,
              )}
            >
              {refreshing ? <Spinner /> : null}
              {refreshing ? "Refreshing…" : "Refresh status"}
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className={secondaryButtonClass}
            >
              Sign out &amp; lock
            </button>
          </div>
        </div>

        <div
          role="status"
          aria-live="polite"
          className="mt-5 min-h-6 text-sm leading-6"
        >
          {error ? <p className="text-bad">{error}</p> : null}
          {notice ? <p className="text-ok">{notice}</p> : null}
        </div>
      </Card>

      {error && !overview ? (
        <Card>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-ink">
                Admin status is unavailable
              </p>
              <p className="mt-1 text-sm text-ink-muted">
                Check the API connection, then retry.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setLoading(true);
                void load();
              }}
              className={secondaryButtonClass}
            >
              Try again
            </button>
          </div>
        </Card>
      ) : null}

      <section aria-label="Service status" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatusTile
          label="Service"
          value={
            overview?.service.status === "ok" ? "Operational" : "Degraded"
          }
          detail={overview?.service.version ?? "Version unavailable"}
          tone={toneForStatus(overview?.service.status)}
          loading={loading && !overview}
        />
        <StatusTile
          label="MongoDB"
          value={overview?.mongodb.status === "connected" ? "Connected" : "Offline"}
          detail={
            overview?.mongodb.latency_ms !== undefined
              ? `${overview.mongodb.latency_ms} ms response`
              : "Connection status unavailable"
          }
          tone={toneForStatus(overview?.mongodb.status)}
          loading={loading && !overview}
        />
        <StatusTile
          label="JSON snapshot"
          value={
            snapshot?.status === "ready"
              ? "Ready"
              : snapshot?.status === "stale"
                ? "Stale"
                : snapshot?.status === "invalid"
                  ? "Invalid"
                  : "Missing"
          }
          detail={
            snapshot?.synced_at
              ? `Synced ${formatValue(snapshot.synced_at)}`
              : "No sync recorded yet"
          }
          tone={toneForStatus(snapshot?.status)}
          loading={loading && !overview}
        />
        <StatusTile
          label="Gemini"
          value={overview?.gemini.configured ? "Configured" : "Fallback mode"}
          detail={overview?.gemini.model ?? "Local summaries are active"}
          tone={overview?.gemini.configured ? "ok" : "warn"}
          loading={loading && !overview}
        />
      </section>

      <Card>
        <h2 className="text-base font-semibold text-ink">Workspace metrics</h2>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="Pending sign-ups" value={overview?.pending_signups ?? null} />
          <Metric label="Sessions" value={snapshot?.counts.sessions ?? null} />
          <Metric label="Classes" value={snapshot?.counts.classes ?? null} />
          <Metric label="Rooms" value={snapshot?.counts.rooms ?? null} />
        </dl>

        <dl className="mt-5 grid gap-3 border-t border-hairline pt-5 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium text-ink-subtle">Snapshot path</dt>
            <dd className="mt-1 break-all text-sm text-ink">
              {snapshot?.path ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-ink-subtle">Source file</dt>
            <dd className="mt-1 break-all text-sm text-ink">
              {snapshot?.source_file ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-ink-subtle">Sync version</dt>
            <dd className="mt-1 text-sm tabular-nums text-ink">
              {snapshot?.sync_version ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-ink-subtle">Last checked</dt>
            <dd className="mt-1 text-sm text-ink">
              {overview ? formatValue(overview.refreshed_at) : "—"}
            </dd>
          </div>
        </dl>
      </Card>
    </div>
  );
}
