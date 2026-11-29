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
  type ScheduleAction,
  type ScheduleAskResponse,
  type ScheduleSession,
} from "@/lib/api";

import { Badge, Card, EmptyState, Skeleton, Spinner, cn, focusRing } from "./ui";

const QUICK_EXAMPLES = [
  {
    label: "Check a room",
    prompt: "Is room C9 free on Monday at 10:15–11:45?",
  },
  {
    label: "Find free rooms",
    prompt: "Find available rooms on Tuesday from 08:30 to 10:00 in Q1.",
  },
  {
    label: "Ask about a class",
    prompt: "Which subjects does teacher Dupont teach in Q2?",
  },
  {
    label: "Ask about a schedule",
    prompt: "What classes are scheduled on Wednesday afternoon for L1-TI-1?",
  },
];

const ACTION_LABELS: Record<ScheduleAction, string> = {
  check_room_availability: "Room availability",
  find_available_rooms: "Free-room search",
  query_schedule: "Schedule question",
};

const FILTER_LABELS: Record<string, string> = {
  room: "Room",
  day: "Day",
  date: "Date",
  time_slot: "Time",
  week_badge: "Week",
  group: "Group",
  class_name: "Class",
  teacher: "Teacher",
  subject: "Subject",
  active_week: "Active week",
};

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
  const filterEntries = Object.entries(result.filters ?? {}).filter(
    ([key, value]) =>
      key in FILTER_LABELS &&
      value !== null &&
      value !== undefined &&
      value !== "" &&
      !Array.isArray(value),
  );

  return (
    <Card>
      <h3 className="sr-only">Answer</h3>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="brand">{ACTION_LABELS[result.action]}</Badge>
        {result.available !== null ? (
          <Badge tone={result.available ? "ok" : "bad"}>
            {result.available ? "Available" : "Occupied"}
          </Badge>
        ) : null}
      </div>

      <p className="mt-3 text-sm leading-6 text-ink">{result.answer}</p>

      {result.routing_note ? (
        <p className="mt-2 text-xs leading-5 text-warn">{result.routing_note}</p>
      ) : null}

      {filterEntries.length > 0 ? (
        <dl className="mt-4 flex flex-wrap gap-2">
          {filterEntries.map(([key, value]) => (
            <div
              key={key}
              className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-panel-muted px-2.5 py-1 text-xs"
            >
              <dt className="text-ink-subtle">{FILTER_LABELS[key]}</dt>
              <dd className="font-medium text-ink">{displayValue(value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </Card>
  );
}

function SessionTable({ sessions }: { sessions: ScheduleSession[] }) {
  return (
    <div className="mt-3 hidden overflow-x-auto md:block">
      <table className="w-full min-w-[820px] text-left text-sm">
        <caption className="sr-only">Matching timetable rows</caption>
        <thead>
          <tr className="border-b border-hairline text-xs text-ink-subtle">
            <th scope="col" className="py-2 pr-3 font-medium">
              Day
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Time
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Class
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Subject
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Teacher
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Room
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              Week
            </th>
            <th scope="col" className="py-2 font-medium">
              Group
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
                <td className="py-2.5 pr-3 capitalize text-ink">{row.day}</td>
                <td className="py-2.5 pr-3 tabular-nums text-ink-muted">
                  {row.time}
                </td>
                <td className="py-2.5 pr-3 text-ink-muted">{row.class_name}</td>
                <td className="py-2.5 pr-3 text-ink">{row.subject}</td>
                <td className="py-2.5 pr-3 text-ink-muted">{row.teacher}</td>
                <td className="py-2.5 pr-3 text-ink-muted">{row.room}</td>
                <td className="py-2.5 pr-3 text-ink-muted">{row.week}</td>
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
                <dt className="text-ink-subtle">Class</dt>
                <dd className="mt-0.5 text-ink-muted">{row.class_name}</dd>
              </div>
              <div>
                <dt className="text-ink-subtle">Teacher</dt>
                <dd className="mt-0.5 text-ink-muted">{row.teacher}</dd>
              </div>
              <div>
                <dt className="text-ink-subtle">Week</dt>
                <dd className="mt-0.5 text-ink-muted">{row.week}</dd>
              </div>
              <div>
                <dt className="text-ink-subtle">Group</dt>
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
      setPromptError("Ask a question about a room or the timetable.");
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
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not answer the schedule question.",
      );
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
      label: "Room",
      value: room,
      setter: setRoom,
      placeholder: "C9",
    },
    {
      id: `${fieldId}-day`,
      label: "Day",
      value: day,
      setter: setDay,
      placeholder: "Monday or lundi",
    },
    {
      id: `${fieldId}-time`,
      label: "Time",
      value: timeSlot,
      setter: setTimeSlot,
      placeholder: "10:15–11:45",
    },
    {
      id: `${fieldId}-week`,
      label: "Week",
      value: weekBadge,
      setter: setWeekBadge,
      placeholder: "Q1 / Q2",
    },
    {
      id: `${fieldId}-group`,
      label: "Group",
      value: group,
      setter: setGroup,
      placeholder: "G1",
    },
  ];

  const promptDescription = [promptHintId, promptError ? promptErrorId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="space-y-6">
      <Card>
        <div>
          <h2 className="text-base font-semibold text-ink">Ask a question</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-muted">
            Ask in plain language. Add optional details below if you want to
            narrow the answer.
          </p>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-ink-subtle">Try</span>
          {QUICK_EXAMPLES.map((example) => (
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
              Your question
            </label>
            <p id={promptHintId} className="mt-1 text-xs text-ink-subtle">
              Ask about a room, a class, a teacher, or a free time slot.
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
              placeholder="Example: Is room C9 free on Monday at 10:15–11:45?"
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
              Optional details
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
              These details are added to your question as context.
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
                  Checking…
                </>
              ) : (
                "Ask assistant"
              )}
            </button>
            <p className="text-xs text-ink-subtle">
              <kbd className="rounded border border-hairline bg-panel-muted px-1.5 py-0.5 font-sans text-[11px]">
                ⌘
              </kbd>
              /
              <kbd className="rounded border border-hairline bg-panel-muted px-1.5 py-0.5 font-sans text-[11px]">
                Ctrl
              </kbd>{" "}
              + Enter to ask
            </p>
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
              title="No answer yet"
              description="Ask a question above, or choose an example to get started."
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
              <p className="text-xs text-ink-subtle">Updating answer…</p>
            ) : null}

            <ResultSummary result={result} />

            {result.available_rooms.length > 0 ? (
              <Card>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-ink">Free rooms</h3>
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
                  title="No free rooms"
                  description="No rooms matched that day and time. Try a wider time range or another week."
                />
              </Card>
            ) : null}

            {conflicts.length > 0 ? (
              <Card>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-ink">Conflicts</h3>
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
                        {displayValue(conflict.subject ?? "Session")}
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
                      ? "Show fewer conflicts"
                      : `Show all ${conflicts.length} conflicts`}
                  </button>
                ) : null}
              </Card>
            ) : null}

            <Card>
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-ink">
                  Matching timetable rows
                </h3>
                <Badge tone="neutral">{sessions.length}</Badge>
              </div>

              {sessions.length === 0 ? (
                <p className="mt-3 text-sm text-ink-muted">
                  No timetable rows matched this question.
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
                        ? "Show fewer rows"
                        : `Show all ${sessions.length} rows`}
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
