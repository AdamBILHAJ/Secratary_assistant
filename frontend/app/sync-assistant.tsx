"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  fetchTimetableSyncStatus,
  triggerTimetableSync,
  type TimetableSyncResult,
  type TimetableSyncStatus,
} from "@/lib/api";

import { Badge, Card, EmptyState, Skeleton, Spinner, cn, focusRing } from "./ui";

const ANCHOR_WEEK_START = "2026-09-07";

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "Not synced yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function RefreshIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="h-4 w-4"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M20.25 12a8.25 8.25 0 1 1-2.42-5.83M20.25 4.5v4.5h-4.5"
      />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      className="h-4 w-4"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 15.75V18a2.25 2.25 0 0 0 2.25 2.25h9.5A2.25 2.25 0 0 0 19 18v-2.25"
      />
    </svg>
  );
}

function StatusSkeleton() {
  return (
    <Card aria-hidden>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((item) => (
          <div
            key={item}
            className="rounded-xl border border-hairline bg-panel-muted/60 p-3"
          >
            <Skeleton className="h-3 w-20" />
            <Skeleton className="mt-3 h-5 w-28" />
          </div>
        ))}
      </div>
      <Skeleton className="mt-5 h-4 w-2/3" />
      <Skeleton className="mt-2 h-4 w-1/2" />
    </Card>
  );
}

function CountCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-hairline bg-panel-muted/60 p-3">
      <dt className="text-xs text-ink-subtle">{label}</dt>
      <dd className="mt-2 text-2xl font-semibold tabular-nums text-ink">
        {value.toLocaleString()}
      </dd>
    </div>
  );
}

export default function SyncAssistant() {
  const [status, setStatus] = useState<TimetableSyncStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<TimetableSyncResult | null>(null);

  const statusAbortRef = useRef<AbortController | null>(null);
  const syncAbortRef = useRef<AbortController | null>(null);

  const refreshStatus = useCallback(async () => {
    statusAbortRef.current?.abort();
    const controller = new AbortController();
    statusAbortRef.current = controller;

    setStatusLoading(true);
    setStatusError(null);

    try {
      const next = await fetchTimetableSyncStatus(controller.signal);
      if (!controller.signal.aborted) setStatus(next);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setStatusError(
        reason instanceof Error
          ? reason.message
          : "Could not load the timetable sync status.",
      );
    } finally {
      if (!controller.signal.aborted) setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    statusAbortRef.current = controller;
    let active = true;

    const load = async () => {
      try {
        const next = await fetchTimetableSyncStatus(controller.signal);
        if (!active) return;
        setStatus(next);
        setStatusError(null);
      } catch (reason) {
        if (!active || controller.signal.aborted) return;
        setStatusError(
          reason instanceof Error
            ? reason.message
            : "Could not load the timetable sync status.",
        );
      } finally {
        if (active && !controller.signal.aborted) setStatusLoading(false);
      }
    };

    void load();

    return () => {
      active = false;
      statusAbortRef.current?.abort();
      syncAbortRef.current?.abort();
    };
  }, []);

  const handleFileChange = (file: File | null) => {
    setSelectedFile(file);
    setSyncError(null);
    setSyncResult(null);
  };

  const handleSync = async () => {
    if (!selectedFile) {
      setSyncError("Choose a timetable PDF before starting the sync.");
      return;
    }

    const isPdf =
      selectedFile.name.toLowerCase().endsWith(".pdf") ||
      selectedFile.type === "application/pdf";
    if (!isPdf) {
      setSyncError("The selected file must be a PDF document.");
      return;
    }

    syncAbortRef.current?.abort();
    const controller = new AbortController();
    syncAbortRef.current = controller;

    setSyncing(true);
    setSyncError(null);
    setSyncResult(null);

    try {
      const result = await triggerTimetableSync(selectedFile, {
        weekStart: ANCHOR_WEEK_START,
        replaceExisting,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setSyncResult(result);
      await refreshStatus();
    } catch (reason) {
      if (controller.signal.aborted) return;
      setSyncError(
        reason instanceof Error
          ? reason.message
          : "Could not synchronise the timetable.",
      );
    } finally {
      if (!controller.signal.aborted) setSyncing(false);
    }
  };

  const snapshotState = status?.snapshot.status ?? "missing";
  const snapshotTone =
    snapshotState === "ready" ? "ok" : snapshotState === "invalid" ? "warn" : "neutral";
  const snapshotLabel =
    snapshotState === "ready"
      ? "JSON cache ready"
      : snapshotState === "invalid"
        ? "JSON cache invalid"
        : "JSON cache missing";

  const announcements = statusLoading
    ? "Loading timetable sync status."
    : syncing
      ? "Uploading and synchronising the timetable PDF."
      : syncResult
        ? "Timetable synchronised successfully."
        : "";

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="text-base font-semibold text-ink">
              Timetable snapshot
            </h2>
            <p className="mt-1 text-sm leading-6 text-ink-muted">
              Weeks are anchored to Monday 7 September 2026. Q1 and Q2 alternate
              every seven days. Schedule questions use a local JSON cache backed
              by MongoDB.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshStatus()}
            disabled={statusLoading}
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-lg border border-hairline px-3 text-xs font-medium text-ink-muted transition-colors hover:bg-panel-muted disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9",
              focusRing,
            )}
          >
            {statusLoading ? <Spinner /> : <RefreshIcon />}
            Refresh status
          </button>
        </div>

        <div aria-live="polite" aria-busy={statusLoading} className="mt-5">
          {statusLoading ? <StatusSkeleton /> : null}

          {statusError ? (
            <div
              role="alert"
              className="rounded-xl border border-hairline bg-bad-soft px-4 py-3 text-sm leading-6 text-bad"
            >
              <p>{statusError}</p>
              <button
                type="button"
                onClick={() => void refreshStatus()}
                disabled={statusLoading}
                className={cn(
                  "mt-2 inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-semibold underline decoration-current/40 underline-offset-2 hover:no-underline disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9",
                  focusRing,
                )}
              >
                Retry
              </button>
            </div>
          ) : null}

          {status && !statusLoading && !statusError ? (
            <div className="space-y-4">
              <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <CountCard label="Classes" value={status.counts.classes} />
                <CountCard label="Rooms" value={status.counts.rooms} />
                <CountCard label="Sessions" value={status.counts.sessions} />
                <div className="rounded-xl border border-hairline bg-brand-soft p-3">
                  <dt className="text-xs text-brand">Active week</dt>
                  <dd className="mt-2 text-2xl font-semibold text-ink">
                    {status.active_week}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={snapshotTone}>{snapshotLabel}</Badge>
                {status.snapshot.sync_version !== null ? (
                  <Badge tone="neutral">
                    Version {status.snapshot.sync_version}
                  </Badge>
                ) : null}
              </div>

              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-ink-subtle">Last synced</dt>
                  <dd className="mt-1 text-ink">
                    {formatTimestamp(status.last_synced_at)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-subtle">Week start</dt>
                  <dd className="mt-1 tabular-nums text-ink">
                    {status.week_start || ANCHOR_WEEK_START}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-subtle">Source file</dt>
                  <dd className="mt-1 break-words text-ink">
                    {status.source_file ?? "—"}
                  </dd>
                </div>
              </dl>

              {status.warnings.length > 0 ? (
                <ul className="space-y-1.5 rounded-xl border border-hairline bg-warn-soft px-3.5 py-2.5 text-xs leading-5 text-warn">
                  {status.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : null}

              {!status.ready ? (
                <Card className="border-dashed bg-panel-muted/40">
                  <EmptyState
                    title="No timetable stored yet"
                    description="Upload a timetable PDF to load classes, rooms, and sessions into MongoDB and the local cache."
                  />
                </Card>
              ) : null}
            </div>
          ) : null}
        </div>
      </Card>

      <Card>
        <div className="max-w-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-ink">Upload timetable</h2>
            <Badge tone={syncing ? "brand" : status?.ready ? "ok" : "neutral"}>
              {syncing ? "Working" : status?.ready ? "Up to date" : "Needs sync"}
            </Badge>
          </div>
          <p className="mt-1 text-sm leading-6 text-ink-muted">
            Choose the exported class timetable PDF. It is validated, parsed from
            a temporary file, stored in MongoDB, and mirrored to a fast local
            JSON snapshot.
          </p>
        </div>

        <div className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="timetable-pdf"
              className="block text-xs font-medium text-ink"
            >
              Timetable PDF
            </label>
            <input
              id="timetable-pdf"
              name="timetable-pdf"
              type="file"
              accept=".pdf,application/pdf"
              onChange={(event) => handleFileChange(event.target.files?.[0] ?? null)}
              className={cn(
                "mt-2 block w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-sm text-ink-muted file:mr-3 file:min-h-9 file:rounded-md file:border-0 file:bg-brand-soft file:px-3 file:text-xs file:font-semibold file:text-brand",
                focusRing,
              )}
            />
            <p className="mt-2 text-xs text-ink-subtle">
              {selectedFile
                ? `${selectedFile.name} · ${formatBytes(selectedFile.size)}`
                : "No file selected. PDF up to 25 MB."}
            </p>
          </div>

          <label className="flex items-start gap-3 text-sm text-ink-muted">
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(event) => setReplaceExisting(event.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#0066CC]"
            />
            <span>
              Replace every stored session instead of merging with this file.
              <span className="mt-1 block text-xs text-ink-subtle">
                Use this when the new PDF is the complete timetable.
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={syncing || !selectedFile}
              className={cn(
                "inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand-solid px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-solid-hover disabled:cursor-not-allowed disabled:opacity-60",
                focusRing,
              )}
            >
              {syncing ? (
                <>
                  <Spinner />
                  Uploading…
                </>
              ) : (
                <>
                  <UploadIcon />
                  Upload &amp; sync
                </>
              )}
            </button>
            <p className="text-xs text-ink-subtle">
              Temporary uploads are removed after parsing.
            </p>
          </div>
        </div>

        <p className="sr-only" role="status" aria-live="polite">
          {announcements}
        </p>

        {syncError ? (
          <div
            role="alert"
            className="mt-5 rounded-xl border border-hairline bg-bad-soft px-4 py-3 text-sm leading-6 text-bad"
          >
            <p>{syncError}</p>
            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={syncing || !selectedFile}
              className={cn(
                "mt-2 inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-semibold underline decoration-current/40 underline-offset-2 hover:no-underline disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9",
                focusRing,
              )}
            >
              Try again
            </button>
          </div>
        ) : null}

        {syncResult ? (
          <Card role="status" aria-live="polite" className="mt-5 bg-ok-soft">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <Badge tone="ok">Sync complete</Badge>
                <p className="mt-2 text-sm leading-6 text-ink">
                  {syncResult.message}
                </p>
                <p className="mt-2 text-xs text-ink-muted">
                  {syncResult.entry_count.toLocaleString()} sessions ·{" "}
                  {syncResult.class_count.toLocaleString()} classes ·{" "}
                  {syncResult.room_count.toLocaleString()} rooms ·{" "}
                  {syncResult.active_week} · {syncResult.sync_mode} mode ·{" "}
                  {formatTimestamp(syncResult.synced_at ?? syncResult.storage.synced_at)}
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  JSON cache: {syncResult.snapshot.status} · v
                  {syncResult.snapshot.sync_version ?? "—"}
                </p>
              </div>
              <Badge tone="brand">{syncResult.source_file}</Badge>
            </div>

            {syncResult.warnings.length > 0 ? (
              <ul className="mt-3 space-y-1.5 text-xs leading-5 text-warn">
                {syncResult.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
          </Card>
        ) : null}
      </Card>
    </div>
  );
}
