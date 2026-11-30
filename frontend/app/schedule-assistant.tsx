"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import {
  askSchedule,
  type ScheduleAskResponse,
  type ScheduleSession,
} from "@/lib/api";

import { useTranslation } from "@/lib/i18n";

import { Badge, Card, EmptyState, Skeleton, Spinner, cn, focusRing } from "./ui";

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

function formatTime(value: unknown): string {
  const text = displayValue(value);
  return text === "—" ? text : text.replace(/\s*[-–]\s*/g, "–");
}

function sessionTime(session: ScheduleSession): string {
  const value =
    session.time_slot ??
    (session.start_time && session.end_time
      ? `${session.start_time}-${session.end_time}`
      : undefined);

  return formatTime(value);
}

function sessionRows(session: ScheduleSession) {
  return {
    day: displayValue(session.day),
    time: sessionTime(session),
    class_name: displayValue(session.class_name),
    subject: displayValue(session.subject),
    teacher: displayValue(session.teacher),
    room: displayValue(session.room),
    week: displayValue(session.week),
    group: displayValue(session.group),
  };
}

function ResultSkeleton() {
  return (
    <Card aria-hidden>
      <Skeleton className="h-5 w-28" />
      <Skeleton className="mt-4 h-4 w-full" />
      <Skeleton className="mt-2 h-4 w-5/6" />
      <div className="mt-5 flex gap-2">
        <Skeleton className="h-6 w-20" />
        <Skeleton className="h-6 w-24" />
      </div>
    </Card>
  );
}

function ResultSummary({ result }: { result: ScheduleAskResponse }) {
  const { t } = useTranslation();
  const filterEntries = Object.entries(result.filters ?? {}).filter(
    ([key, value]) =>
      key in t.schedule.filters &&
      value !== null &&
      value !== undefined &&
      value !== "" &&
      !Array.isArray(value),
  );
  const routingNote = result.routing_note
    ? t.schedule.routingNotes[result.routing_note]
    : undefined;

  return (
    <Card>
      <h3 className="sr-only">{t.schedule.answerLabel}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="brand">{t.schedule.actions[result.action]}</Badge>
        {result.available !== null ? (
          <Badge tone={result.available ? "ok" : "bad"}>
            {result.available ? t.schedule.available : t.schedule.occupied}
          </Badge>
        ) : null}
      </div>

      <p className="mt-3 text-sm leading-6 text-ink">{result.answer}</p>

      {routingNote ? (
        <p className="mt-2 text-xs leading-5 text-warn">{routingNote}</p>
      ) : null}

      {filterEntries.length > 0 ? (
        <dl className="mt-4 flex flex-wrap gap-2">
          {filterEntries.map(([key, value]) => (
            <div
              key={key}
              className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-panel-muted px-2.5 py-1 text-xs"
            >
              <dt className="text-ink-subtle">{t.schedule.filters[key]}</dt>
              <dd className="font-medium text-ink">{displayValue(value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </Card>
  );
}

function SessionTable({ sessions }: { sessions: ScheduleSession[] }) {
  const { t } = useTranslation();

  return (
    <div className="mt-3 hidden overflow-x-auto md:block">
      <table className="w-full min-w-[820px] text-start text-sm">
        <caption className="sr-only">{t.schedule.matchingRows}</caption>
        <thead>
          <tr className="border-b border-hairline text-xs text-ink-subtle">
            <th scope="col" className="py-2 pe-3 font-medium">
              {t.schedule.filters.day}
            </th>
            <th scope="col" className="py-2 pe-3 font-medium">
              {t.schedule.filters.time_slot}
            </th>
            <th scope="col" className="py-2 pe-3 font-medium">
              {t.schedule.filters.class_name}
            </th>
            <th scope="col" className="py-2 pe-3 font-medium">
              {t.schedule.filters.subject}
            </th>
            <th scope="col" className="py-2 pe-3 font-medium">
              {t.schedule.filters.teacher}
            </th>
            <th scope="col" className="py-2 pe-3 font-medium">
              {t.schedule.filters.room}
            </th>
            <th scope="col" className="py-2 pe-3 font-medium">
              {t.schedule.filters.week_badge}
            </th>
            <th scope="col" className="py-2 font-medium">
              {t.schedule.filters.group}
            </th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((session, index) => {
            const row = sessionRows(session);

            return (
              <tr
                key={session.entry_key ?? index}
                className="border-b border-hairline last:border-0"
              >
                <td className="py-2.5 pe-3 capitalize text-ink">{row.day}</td>
                <td className="py-2.5 pe-3 tabular-nums text-ink-muted">
                  {row.time}
                </td>
                <td className="py-2.5 pe-3 text-ink-muted">{row.class_name}</td>
                <td className="py-2.5 pe-3 text-ink">{row.subject}</td>
                <td className="py-2.5 pe-3 text-ink-muted">{row.teacher}</td>
                <td className="py-2.5 pe-3 text-ink-muted">{row.room}</td>
                <td className="py-2.5 pe-3 text-ink-muted">{row.week}</td>
                <td className="py-2.5 text-ink-muted">{row.group}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SessionCards({ sessions }: { sessions: ScheduleSession[] }) {
  const { t } = useTranslation();

  return (
    <ul className="mt-3 space-y-3 md:hidden">
      {sessions.map((session, index) => {
        const row = sessionRows(session);

        return (
          <li
            key={session.entry_key ?? index}
            className="rounded-xl border border-hairline bg-panel-muted/60 p-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">
                  <span className="capitalize">{row.day}</span>{" "}
                  <span className="font-normal tabular-nums text-ink-muted">
                    · {row.time}
                  </span>
                </p>
                <p className="mt-1 break-words text-sm text-ink">
                  {row.subject}
                </p>
              </div>
              <Badge tone="neutral">{row.room}</Badge>
            </div>

            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
              <div>
                <dt className="text-ink-subtle">
                  {t.schedule.filters.class_name}
                </dt>
                <dd className="mt-0.5 text-ink-muted">{row.class_name}</dd>
              </div>
              <div>
                <dt className="text-ink-subtle">
                  {t.schedule.filters.teacher}
                </dt>
                <dd className="mt-0.5 text-ink-muted">{row.teacher}</dd>
              </div>
              <div>
                <dt className="text-ink-subtle">
                  {t.schedule.filters.week_badge}
                </dt>
                <dd className="mt-0.5 text-ink-muted">{row.week}</dd>
              </div>
              <div>
                <dt className="text-ink-subtle">
                  {t.schedule.filters.group}
                </dt>
                <dd className="mt-0.5 text-ink-muted">{row.group}</dd>
              </div>
            </dl>
          </li>
        );
      })}
    </ul>
  );
}

export default function ScheduleAssistant() {
  const { t } = useTranslation();
  const promptId = useId();
  const fieldId = useId();
  const promptHintId = `${promptId}-hint`;
  const promptErrorId = `${promptId}-error`;

  const [prompt, setPrompt] = useState("");
  const [room, setRoom] = useState("");
  const [day, setDay] = useState("");
  const [timeSlot, setTimeSlot] = useState("");
  const [weekBadge, setWeekBadge] = useState("");
  const [group, setGroup] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [result, setResult] = useState<ScheduleAskResponse | null>(null);
  const [showAllConflicts, setShowAllConflicts] = useState(false);
  const [showAllSessions, setShowAllSessions] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const applyExample = (examplePrompt: string) => {
    const nextPrompt = prompt.trim()
      ? `${prompt.trimEnd()}\n${examplePrompt}`
      : examplePrompt;

    setPrompt(nextPrompt);
    setPromptError(null);

    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(nextPrompt.length, nextPrompt.length);
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setPromptError(t.schedule.promptError);
      textareaRef.current?.focus();
      return;
    }

    setPromptError(null);
    setError(null);

    const hints = [
      room.trim() && `room ${room.trim()}`,
      day.trim() && `day ${day.trim()}`,
      timeSlot.trim() && `time ${timeSlot.trim()}`,
      weekBadge.trim() && `week ${weekBadge.trim()}`,
      group.trim() && `group ${group.trim()}`,
    ].filter((value): value is string => Boolean(value));

    const finalPrompt = hints.length
      ? `${cleanPrompt}\nContext: ${hints.join("; ")}.`
      : cleanPrompt;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);

    try {
      const nextResult = await askSchedule(finalPrompt, controller.signal);
      if (controller.signal.aborted) return;
      setResult(nextResult);
      setShowAllConflicts(false);
      setShowAllSessions(false);
    } catch {
      if (controller.signal.aborted) return;
      setError(t.schedule.error);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const handlePromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  const sessions = result?.matching_sessions ?? [];
  const conflicts = result?.conflicts ?? [];
  const visibleSessions = showAllSessions ? sessions : sessions.slice(0, 20);
  const visibleConflicts = showAllConflicts ? conflicts : conflicts.slice(0, 8);

  const fields = [
    {
      id: `${fieldId}-room`,
      label: t.schedule.room,
      value: room,
      setter: setRoom,
      placeholder: t.schedule.roomPlaceholder,
    },
    {
      id: `${fieldId}-day`,
      label: t.schedule.day,
      value: day,
      setter: setDay,
      placeholder: t.schedule.dayPlaceholder,
    },
    {
      id: `${fieldId}-time`,
      label: t.schedule.time,
      value: timeSlot,
      setter: setTimeSlot,
      placeholder: t.schedule.timePlaceholder,
    },
    {
      id: `${fieldId}-week`,
      label: t.schedule.week,
      value: weekBadge,
      setter: setWeekBadge,
      placeholder: t.schedule.weekPlaceholder,
    },
    {
      id: `${fieldId}-group`,
      label: t.schedule.group,
      value: group,
      setter: setGroup,
      placeholder: t.schedule.groupPlaceholder,
    },
  ];

  const promptDescription = [promptHintId, promptError ? promptErrorId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="space-y-6">
      <Card>
        <div>
          <h2 className="text-base font-semibold text-ink">
            {t.schedule.askTitle}
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-muted">
            {t.schedule.askDescription}
          </p>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-ink-subtle">
            {t.schedule.tryLabel}
          </span>
          {t.schedule.examples.map((example) => (
            <button
              key={example.label}
              type="button"
              onClick={() => applyExample(example.prompt)}
              className={cn(
                "inline-flex min-h-11 items-center rounded-full border border-hairline bg-panel px-3 text-xs font-medium text-ink-muted transition-colors hover:bg-panel-muted hover:text-ink sm:min-h-9",
                focusRing,
              )}
            >
              {example.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={handleSubmit}
          aria-busy={loading}
          className="mt-5 space-y-5"
        >
          <div>
            <label
              htmlFor={promptId}
              className="text-sm font-medium text-ink"
            >
              {t.schedule.questionLabel}
            </label>
            <p id={promptHintId} className="mt-1 text-xs text-ink-subtle">
              {t.schedule.questionHint}
            </p>
            <textarea
              ref={textareaRef}
              id={promptId}
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value);
                if (promptError) setPromptError(null);
              }}
              onKeyDown={handlePromptKeyDown}
              rows={3}
              aria-required="true"
              aria-invalid={promptError ? true : undefined}
              aria-describedby={promptDescription}
              enterKeyHint="send"
              placeholder={t.schedule.questionPlaceholder}
              className={cn(
                "mt-2 min-h-28 w-full resize-y rounded-xl border border-hairline bg-panel px-3.5 py-3 text-sm leading-6 text-ink transition-colors placeholder:text-ink-subtle focus:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
                promptError && "border-bad",
              )}
            />
            {promptError ? (
              <p id={promptErrorId} role="alert" className="mt-2 text-sm text-bad">
                {promptError}
              </p>
            ) : null}
          </div>

          <fieldset className="rounded-xl border border-hairline bg-panel-muted/60 p-4">
            <legend className="px-1 text-xs font-semibold text-ink-subtle">
              {t.schedule.optionalDetails}
            </legend>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {fields.map((field) => (
                <div key={field.id}>
                  <label
                    htmlFor={field.id}
                    className="text-xs font-medium text-ink-muted"
                  >
                    {field.label}
                  </label>
                  <input
                    id={field.id}
                    value={field.value}
                    onChange={(event) => field.setter(event.target.value)}
                    placeholder={field.placeholder}
                    autoComplete="off"
                    spellCheck={false}
                    className="mt-1.5 min-h-11 w-full rounded-lg border border-hairline bg-panel px-3 text-sm text-ink transition-colors placeholder:text-ink-subtle focus:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:min-h-10"
                  />
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-ink-subtle">
              {t.schedule.detailsHint}
            </p>
          </fieldset>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={loading}
              className={cn(
                "inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand-solid px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-solid-hover disabled:cursor-not-allowed disabled:opacity-60",
                focusRing,
              )}
            >
              {loading ? (
                <>
                  <Spinner />
                  {t.schedule.checking}
                </>
              ) : (
                t.schedule.askButton
              )}
            </button>
            <p className="text-xs text-ink-subtle">{t.schedule.shortcut}</p>
          </div>
        </form>
      </Card>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-hairline bg-bad-soft px-4 py-3 text-sm leading-6 text-bad"
        >
          {error}
        </div>
      ) : null}

      <div aria-live="polite" aria-busy={loading} className="space-y-4">
        {loading && !result ? <ResultSkeleton /> : null}

        {!loading && !result && !error ? (
          <Card className="border-dashed bg-panel-muted/40">
            <EmptyState
              title={t.schedule.noAnswerTitle}
              description={t.schedule.noAnswerDescription}
            />
          </Card>
        ) : null}

        {result ? (
          <div
            className={cn(
              "space-y-4 transition-opacity",
              loading && "opacity-60",
            )}
          >
            {loading ? (
              <p className="text-xs text-ink-subtle">{t.schedule.updating}</p>
            ) : null}

            <ResultSummary result={result} />

            {result.available_rooms.length > 0 ? (
              <Card>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-ink">
                    {t.schedule.freeRooms}
                  </h3>
                  <Badge tone="ok">{result.available_rooms.length}</Badge>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {result.available_rooms.map((roomCode) => (
                    <span
                      key={roomCode}
                      className="rounded-lg border border-hairline bg-ok-soft px-2.5 py-1 text-xs font-medium text-ok"
                    >
                      {roomCode}
                    </span>
                  ))}
                </div>
              </Card>
            ) : null}

            {result.action === "find_available_rooms" &&
            result.available_rooms.length === 0 ? (
              <Card className="border-dashed bg-panel-muted/40">
                <EmptyState
                  title={t.schedule.noFreeTitle}
                  description={t.schedule.noFreeDescription}
                />
              </Card>
            ) : null}

            {conflicts.length > 0 ? (
              <Card>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-ink">
                    {t.schedule.conflicts}
                  </h3>
                  <Badge tone="bad">{conflicts.length}</Badge>
                </div>
                <ul className="mt-3 divide-y divide-hairline">
                  {visibleConflicts.map((conflict, index) => (
                    <li
                      key={conflict.entry_key ?? index}
                      className="flex flex-col gap-1 py-2 text-sm sm:flex-row sm:items-baseline sm:justify-between"
                    >
                      <span className="font-medium text-ink">
                        {displayValue(conflict.room)} ·{" "}
                        {displayValue(conflict.subject ?? t.schedule.session)}
                      </span>
                      <span className="text-xs tabular-nums text-ink-subtle">
                        {displayValue(conflict.day)} · {sessionTime(conflict)}
                      </span>
                    </li>
                  ))}
                </ul>
                {conflicts.length > 8 ? (
                  <button
                    type="button"
                    onClick={() => setShowAllConflicts((value) => !value)}
                    className={cn(
                      "mt-3 inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-semibold text-brand underline decoration-brand/40 underline-offset-2 hover:no-underline sm:min-h-9",
                      focusRing,
                    )}
                  >
                    {showAllConflicts
                      ? t.schedule.showFewerConflicts
                      : t.schedule.showAllConflicts(conflicts.length)}
                  </button>
                ) : null}
              </Card>
            ) : null}

            <Card>
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-ink">
                  {t.schedule.matchingRows}
                </h3>
                <Badge tone="neutral">{sessions.length}</Badge>
              </div>

              {sessions.length === 0 ? (
                <p className="mt-3 text-sm text-ink-muted">
                  {t.schedule.noMatchingRows}
                </p>
              ) : (
                <>
                  <SessionTable sessions={visibleSessions} />
                  <SessionCards sessions={visibleSessions} />

                  {sessions.length > 20 ? (
                    <button
                      type="button"
                      onClick={() => setShowAllSessions((value) => !value)}
                      className={cn(
                        "mt-3 inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-semibold text-brand underline decoration-brand/40 underline-offset-2 hover:no-underline sm:min-h-9",
                        focusRing,
                      )}
                    >
                      {showAllSessions
                        ? t.schedule.showFewerRows
                        : t.schedule.showAllRows(sessions.length)}
                    </button>
                  ) : null}
                </>
              )}
            </Card>
          </div>
        ) : null}
      </div>
    </div>
  );
}
