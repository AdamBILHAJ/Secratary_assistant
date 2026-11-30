"use client";

import { useTranslation } from "@/lib/i18n";

import { Card } from "./ui";

export default function HelpGuide() {
  const { t } = useTranslation();

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-3xl">
            <h2 className="text-lg font-semibold tracking-tight text-ink">
              {t.help.title}
            </h2>
            <p className="mt-2 text-sm leading-6 text-ink-muted">
              {t.help.intro}
            </p>
          </div>
          <div
            aria-hidden
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-base font-semibold text-brand"
          >
            ?
          </div>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {t.help.sections.map((section, sectionIndex) => (
          <Card key={section.id} className="flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <span
                aria-hidden
                className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-[11px] font-semibold text-brand"
              >
                {String(sectionIndex + 1).padStart(2, "0")}
              </span>
              <div className="min-w-0">
                <h3 className="text-base font-semibold tracking-tight text-ink">
                  {section.title}
                </h3>
                <p className="mt-1 text-sm leading-6 text-ink-muted">
                  {section.summary}
                </p>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                {t.help.stepsLabel}
              </h4>
              <ol className="mt-3 space-y-3">
                {section.steps.map((step, stepIndex) => (
                  <li
                    key={step}
                    className="flex gap-3 text-start text-sm leading-6 text-ink-muted"
                  >
                    <span
                      aria-hidden
                      className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-panel-muted text-[11px] font-semibold text-ink"
                    >
                      {stepIndex + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="rounded-xl border border-hairline bg-panel-muted p-3">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                {t.help.examplesLabel}
              </h4>
              <ul className="mt-2 space-y-2">
                {section.examples.map((example) => (
                  <li
                    key={example}
                    className="rounded-lg border border-hairline bg-canvas px-3 py-2 text-start text-sm leading-6 text-ink"
                  >
                    {example}
                  </li>
                ))}
              </ul>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
