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
  fetchBlueprints,
  generateWordDocument,
  type BlueprintSummary,
} from "@/lib/api";
import { useTranslation } from "@/lib/i18n";

import { Badge, Card, Skeleton, Spinner, cn, focusRing } from "./ui";

type GeneratedState = {
  url: string;
  filename: string;
  summary: string;
  explanation: string;
  sizeBytes: number;
};

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function PlusIcon() {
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
        d="M12 4.5v15m7.5-7.5h-15"
      />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      className="h-4 w-4"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3"
      />
    </svg>
  );
}

function GenerationSkeleton() {
  return (
    <Card aria-hidden>
      <Skeleton className="h-5 w-32" />
      <Skeleton className="mt-4 h-4 w-full" />
      <Skeleton className="mt-2 h-4 w-2/3" />
    </Card>
  );
}

export default function WordAssistant() {
  const { t } = useTranslation();

  const promptId = useId();
  const classId = useId();
  const blueprintId = useId();
  const promptHintId = `${promptId}-hint`;
  const promptErrorId = `${promptId}-error`;
  const classHintId = `${classId}-hint`;
  const blueprintHintId = `${blueprintId}-hint`;

  const [prompt, setPrompt] = useState("");
  const [targetClass, setTargetClass] = useState("");
  const [selectedBlueprintId, setSelectedBlueprintId] = useState("");

  const [blueprints, setBlueprints] = useState<BlueprintSummary[]>([]);
  const [blueprintsLoading, setBlueprintsLoading] = useState(true);
  const [blueprintsError, setBlueprintsError] = useState<string | null>(null);
  const [blueprintReload, setBlueprintReload] = useState(0);

  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<GeneratedState | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);

  const formRef = useRef<HTMLFormElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    fetchBlueprints(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setBlueprints(response.blueprints);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setBlueprints([]);
        setBlueprintsError(t.word.styleHintUnavailable);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBlueprintsLoading(false);
      });

    return () => controller.abort();
  }, [blueprintReload, t.word.styleHintUnavailable]);

  useEffect(() => {
    return () => {
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    };
  }, [downloadUrl]);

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
      const node = promptRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(nextPrompt.length, nextPrompt.length);
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setPromptError(t.word.promptError);
      promptRef.current?.focus();
      return;
    }

    setPromptError(null);
    setError(null);
    setGenerating(true);
    setGenerated(null);
    setDownloadUrl(null);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const document = await generateWordDocument(
        {
          prompt: cleanPrompt,
          target_class: targetClass.trim() || undefined,
          blueprint_id: selectedBlueprintId || undefined,
        },
        controller.signal,
      );

      if (controller.signal.aborted) return;

      const url = URL.createObjectURL(document.blob);
      setDownloadUrl(url);
      setGenerated({
        url,
        filename: document.filename,
        summary: document.summary || t.word.ready,
        explanation: document.explanation,
        sizeBytes: document.blob.size,
      });
    } catch {
      if (controller.signal.aborted) return;
      setError(t.word.genericError);
    } finally {
      if (!controller.signal.aborted) setGenerating(false);
    }
  };

  const handlePromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  };

  const promptDescription = [promptHintId, promptError ? promptErrorId : null]
    .filter(Boolean)
    .join(" ");

  const blueprintHint = blueprintsLoading
    ? t.word.styleHintLoading
    : blueprintsError
      ? t.word.styleHintUnavailable
      : blueprints.length === 0
        ? t.word.styleHintEmpty
        : t.word.styleHintReady(blueprints.length);

  return (
    <div className="space-y-6">
      <Card>
        <div>
          <h2 className="text-base font-semibold text-ink">
            {t.word.describeTitle}
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-muted">
            {t.word.describeDescription}
          </p>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-ink-subtle">
            {t.word.tryLabel}
          </span>
          {t.word.examples.map((example) => (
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
          ref={formRef}
          onSubmit={handleSubmit}
          aria-busy={generating}
          className="mt-5 space-y-5"
        >
          <div>
            <label
              htmlFor={promptId}
              className="text-sm font-medium text-ink"
            >
              {t.word.contentLabel}
            </label>
            <p id={promptHintId} className="mt-1 text-xs text-ink-subtle">
              {t.word.contentHint}
            </p>
            <textarea
              ref={promptRef}
              id={promptId}
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value);
                if (promptError) setPromptError(null);
              }}
              onKeyDown={handlePromptKeyDown}
              rows={5}
              aria-required="true"
              aria-invalid={promptError ? true : undefined}
              aria-describedby={promptDescription}
              enterKeyHint="send"
              placeholder={t.word.contentPlaceholder}
              className={cn(
                "mt-2 min-h-36 w-full resize-y rounded-xl border border-hairline bg-panel px-3.5 py-3 text-sm leading-6 text-ink transition-colors placeholder:text-ink-subtle focus:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
                promptError && "border-bad",
              )}
            />
            {promptError ? (
              <p id={promptErrorId} role="alert" className="mt-2 text-sm text-bad">
                {promptError}
              </p>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor={classId}
                className="text-sm font-medium text-ink"
              >
                {t.word.classLabel}{" "}
                <span className="font-normal text-ink-subtle">
                  ({t.word.optional})
                </span>
              </label>
              <input
                id={classId}
                value={targetClass}
                onChange={(event) => setTargetClass(event.target.value)}
                aria-describedby={classHintId}
                placeholder={t.word.classPlaceholder}
                autoComplete="off"
                spellCheck={false}
                className="mt-1.5 min-h-11 w-full rounded-lg border border-hairline bg-panel px-3 text-sm text-ink transition-colors placeholder:text-ink-subtle focus:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:min-h-10"
              />
              <p id={classHintId} className="mt-1.5 text-xs text-ink-subtle">
                {t.word.classHint}
              </p>
            </div>

            <div>
              <label
                htmlFor={blueprintId}
                className="text-sm font-medium text-ink"
              >
                {t.word.styleLabel}{" "}
                <span className="font-normal text-ink-subtle">
                  ({t.word.optional})
                </span>
              </label>
              <select
                id={blueprintId}
                value={selectedBlueprintId}
                onChange={(event) =>
                  setSelectedBlueprintId(event.target.value)
                }
                disabled={blueprintsLoading || blueprints.length === 0}
                aria-describedby={blueprintHintId}
                className="mt-1.5 min-h-11 w-full rounded-lg border border-hairline bg-panel px-3 text-sm text-ink transition-colors focus:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10"
              >
                <option value="">
                  {blueprintsLoading
                    ? t.word.styleLoading
                    : blueprints.length === 0
                      ? t.word.styleNone
                      : t.word.styleAuto}
                </option>
                {blueprints.map((blueprint) => (
                  <option key={blueprint.id} value={blueprint.id}>
                    {blueprint.title}
                  </option>
                ))}
              </select>
              <p id={blueprintHintId} className="mt-1.5 text-xs text-ink-subtle">
                {blueprintHint}
              </p>
            </div>
          </div>

          {blueprintsError ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline bg-warn-soft px-3.5 py-2.5 text-xs text-warn">
              <span>{blueprintsError}</span>
              <button
                type="button"
                onClick={() => {
                  setBlueprintsLoading(true);
                  setBlueprintsError(null);
                  setBlueprintReload((token) => token + 1);
                }}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-lg px-2 font-semibold underline decoration-current/40 underline-offset-2 hover:no-underline sm:min-h-9",
                  focusRing,
                )}
              >
                {t.word.retry}
              </button>
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="rounded-xl border border-hairline bg-bad-soft px-3.5 py-3 text-sm text-bad"
            >
              <p className="leading-6">{error}</p>
              <button
                type="button"
                onClick={() => formRef.current?.requestSubmit()}
                disabled={generating}
                className={cn(
                  "mt-2 inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-semibold underline decoration-current/40 underline-offset-2 hover:no-underline disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-9",
                  focusRing,
                )}
              >
                {t.word.tryAgain}
              </button>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={generating}
              className={cn(
                "inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand-solid px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-solid-hover disabled:cursor-not-allowed disabled:opacity-60",
                focusRing,
              )}
            >
              {generating ? (
                <>
                  <Spinner />
                  {t.word.generating}
                </>
              ) : (
                <>
                  <PlusIcon />
                  {t.word.generate}
                </>
              )}
            </button>
            <p className="text-xs text-ink-subtle">{t.word.originalHint}</p>
          </div>
        </form>
      </Card>

      <p className="sr-only" role="status" aria-live="polite">
        {generating ? t.word.screenReaderGenerating : ""}
      </p>

      {generating ? <GenerationSkeleton /> : null}

      {generated && !generating ? (
        <Card
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="bg-ok-soft"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <Badge tone="ok">{t.word.ready}</Badge>
              <p className="mt-2 text-sm leading-6 text-ink">
                {generated.summary}
              </p>
              <p className="mt-2 truncate text-xs text-ink-subtle">
                {generated.filename} · {formatBytes(generated.sizeBytes)}
              </p>

              {generated.explanation ? (
                <details className="mt-3 text-xs text-ink-muted">
                  <summary
                    className={cn(
                      "inline-flex min-h-11 cursor-pointer items-center rounded-lg px-1 font-medium text-ink-muted sm:min-h-9",
                      focusRing,
                    )}
                  >
                    {t.word.whatChanged}
                  </summary>
                  <p className="mt-2 max-w-2xl leading-5">
                    {generated.explanation}
                  </p>
                </details>
              ) : null}
            </div>

            <a
              href={generated.url}
              download={generated.filename}
              className={cn(
                "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg bg-brand-solid px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-solid-hover",
                focusRing,
              )}
            >
              <DownloadIcon />
              {t.word.download}
            </a>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
