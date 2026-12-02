"use client";
import { useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Info,
  UsersRound,
} from "lucide-react";
import "./analytics.css";
import { RenderContent } from "@/components/article-creator/custom_questions/RenderAdvancedTextbox";
import type {
  AnalyticsSource,
  QuestionSnapshot,
  summarize,
} from "@/lib/analytics/model";
import { numericalQuestions } from "@/lib/analytics/model";

type Row = ReturnType<typeof summarize>["rows"][number];
export const percent = (value: number | null) =>
  value === null ? "—" : `${value.toFixed(1)}%`;
export const duration = (ms: number | null) =>
  ms === null
    ? "Unavailable"
    : ms < 60000
      ? `${(ms / 1000).toFixed(1)}s`
      : `${Math.floor(Math.round(ms / 1000) / 60)}m ${String(Math.round(ms / 1000) % 60).padStart(2, "0")}s`;
const textOr = (value: string | undefined, fallback: string) =>
  value?.trim() ? value : fallback;
const key = (q: QuestionSnapshot) => `${q.id}:${q.version}`;
type Segment = { label: string; count: number; color: string };

function segments(row: Row): Segment[] {
  if (row.question.type === "frq")
    return [
      {
        label: "No credit",
        count: row.distribution
          .filter((d) => d.score === 0)
          .reduce((n, d) => n + d.count, 0),
        color: "bg-rose-600 text-white",
      },
      {
        label: "Partial credit",
        count: row.distribution
          .filter((d) => d.score > 0 && d.score < row.question.maximum)
          .reduce((n, d) => n + d.count, 0),
        color: "bg-amber-200 text-amber-950",
      },
      {
        label: "Full credit",
        count: row.distribution
          .filter((d) => d.score === row.question.maximum)
          .reduce((n, d) => n + d.count, 0),
        color: "bg-green-700 text-white",
      },
    ];
  return [
    {
      label: "Unanswered",
      count: row.unanswered,
      color: "bg-slate-400 text-white",
    },
    {
      label: "Incorrect choice",
      count: row.incorrect - row.unanswered,
      color: "bg-rose-600 text-white",
    },
    { label: "Correct", count: row.correct, color: "bg-green-700 text-white" },
  ];
}
function ResultsBar({ row }: { row: Row }) {
  const parts = segments(row);
  const summary = parts
    .map((s) => `${s.count} ${s.label.toLowerCase()}`)
    .join(", ");
  const bar = row.responses ? (
    <span
      role="img"
      aria-label={summary}
      className="flex h-7 w-full overflow-hidden rounded-sm"
    >
      {parts
        .filter((s) => s.count)
        .map((s) => (
          <span
            key={s.label}
            title={`${s.label}: ${s.count} (${percent((s.count / row.responses) * 100)})`}
            className={`flex min-w-0 items-center justify-center text-xs font-semibold tabular-nums ${s.color}`}
            style={{ width: `${(s.count / row.responses) * 100}%` }}
          >
            <span className={s.count / row.responses < 0.06 ? "sr-only" : ""}>
              {s.count}
            </span>
          </span>
        ))}
    </span>
  ) : (
    <span className="flex h-7 items-center justify-center rounded-sm border border-dashed text-xs text-muted-foreground">
      {row.question.type === "frq" ? "No grading data" : "No submissions"}
    </span>
  );
  return <div>{bar}</div>;
}
function Count({
  count,
  total,
  mode,
}: {
  count: number;
  total: number;
  mode: string;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2 text-right text-sm tabular-nums">
      <span className="text-xs text-muted-foreground">
        {total ? percent((count / total) * 100) : "—"}
      </span>
      <span
        title={`${count} ${mode === "first" ? "students" : "responses"}`}
        className="inline-flex min-w-12 items-center justify-end gap-1.5 font-semibold"
      >
        <span>{count}</span>
        <UsersRound aria-hidden="true" size={16} />
        <span className="sr-only">
          {mode === "first" ? "students" : "responses"}
        </span>
      </span>
    </div>
  );
}

export default function QuestionResults({
  rows,
  source,
  sourceLabel,
  mode,
  grading,
}: {
  rows: Row[];
  source: AnalyticsSource;
  sourceLabel: string;
  mode: string;
  grading: string;
}) {
  const [selected, setSelected] = useState("");
  const [showMetadata, setShowMetadata] = useState(true);
  const [selectedScore, setSelectedScore] = useState<number | null>(null);
  const ordered = useMemo(() => numericalQuestions(rows), [rows]);
  const multipleVersions = useMemo(
    () =>
      new Set(
        rows
          .filter((r) =>
            rows.some(
              (other) =>
                other.question.id === r.question.id &&
                other.question.version !== r.question.version,
            ),
          )
          .map((r) => r.question.id),
      ),
    [rows],
  );
  const index = ordered.findIndex((r) => key(r.question) === selected);
  const row = ordered[index];
  const isFrq = row ? row.question.type === "frq" : source.kind === "frq";
  const open = (r: Row) => {
    setSelected(key(r.question));
    setSelectedScore(null);
  };
  const legend = (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
      {(isFrq
        ? [
            { label: "No credit", color: "bg-rose-600" },
            { label: "Partial credit", color: "bg-amber-200" },
            { label: "Full credit", color: "bg-green-700" },
          ]
        : [
            { label: "Unanswered", color: "bg-slate-400" },
            { label: "Incorrect choice", color: "bg-rose-600" },
            { label: "Correct", color: "bg-green-700" },
          ]
      ).map((l) => (
        <span key={l.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={`size-2.5 rounded-sm ${l.color}`}
          />
          {l.label}
        </span>
      ))}
    </div>
  );
  return (
    <section
      aria-label="Question statistics"
      className="analytics-results overflow-hidden rounded-xl border bg-background shadow-sm"
    >
      <div className="border-b px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">
            {row ? "Question results" : "Results by question"}
          </h2>
          {row ? (
            <button
              type="button"
              onClick={() => setSelected("")}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline dark:text-primary"
            >
              <ArrowLeft size={15} />
              All question results
            </button>
          ) : null}
        </div>
        <div className="mt-3">{legend}</div>
      </div>
      {!row ? (
        <>
          <div className="hidden grid-cols-[minmax(0,1fr)_80px_100px_220px_24px] items-center gap-5 border-b bg-muted/30 px-6 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:grid">
            <span>Question</span>
            <span>Topic</span>
            <span>Median time</span>
            <span>Results</span>
            <span />
          </div>
          {!ordered.length && (
            <p className="p-8 text-center text-sm text-muted-foreground">
              No questions in this version. Choose another version to see
              recorded results.
            </p>
          )}
          <div className="divide-y">
            {ordered.map((r, i) => (
              <button
                type="button"
                aria-label={`Open ${r.question.label}${multipleVersions.has(r.question.id) ? `, version ${r.question.version.slice(0, 8)}` : ""}`}
                onClick={() => open(r)}
                key={key(r.question)}
                className={`group grid w-full cursor-pointer gap-3 px-5 py-4 text-left transition-colors hover:bg-orange-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary dark:hover:bg-orange-950/30 md:grid-cols-[minmax(0,1fr)_80px_100px_220px_24px] md:items-center md:gap-5 md:px-6 ${i % 2 === 0 ? "bg-muted/30" : ""}`}
              >
                <div className="min-w-0 text-sm leading-6 text-foreground">
                  <div className="line-clamp-2 [&_div]:inline [&_p]:inline">
                    <span className="font-semibold">
                      {r.question.label.replace("Question ", "Q")}.
                    </span>{" "}
                    <RenderContent
                      content={{
                        value: textOr(r.question.prompt, "View question"),
                        files: [],
                      }}
                      origin="question"
                    />
                  </div>
                  {multipleVersions.has(r.question.id) && (
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      Version {r.question.version.slice(0, 8)}
                    </span>
                  )}
                </div>
                <span className="text-xs text-muted-foreground">
                  <span className="md:sr-only">Topic </span>
                  {textOr(r.question.topic, "—")}
                </span>
                <span className="inline-flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
                  <Clock3 className="md:hidden" size={13} />
                  {duration(r.medianMs)}
                </span>
                <div className="min-w-0">
                  <ResultsBar row={r} />
                  <div className="mt-1 flex justify-between text-[11px] tabular-nums text-muted-foreground">
                    <span>
                      {r.responses}{" "}
                      {isFrq
                        ? "graded"
                        : mode === "first"
                          ? "students"
                          : "responses"}
                    </span>
                    <span>
                      {isFrq ? percent(r.averagePercent) : percent(r.accuracy)}
                      {isFrq ? " avg." : " correct"}
                    </span>
                  </div>
                </div>
                <span
                  aria-hidden="true"
                  className="justify-self-end p-1 text-primary transition-transform group-hover:translate-x-0.5 dark:text-primary"
                >
                  <ChevronRight size={18} />
                </span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4 border-b bg-muted/30 px-5 py-4 sm:px-6">
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-primary dark:text-primary">
                {row.question.label}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {row.responses}{" "}
                {isFrq ? "graded submissions" : "submitted responses"} ·{" "}
                {row.students} students ·{" "}
                {isFrq ? percent(row.averagePercent) : percent(row.accuracy)}{" "}
                {isFrq ? "average" : "accuracy"}
              </p>
            </div>
            <div className="w-full sm:w-56">
              <ResultsBar row={row} />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous question"
                disabled={index <= 0}
                onClick={() => open(ordered[index - 1]!)}
                className="rounded p-1 text-primary hover:bg-orange-50 disabled:opacity-25"
              >
                <ChevronLeft size={20} />
              </button>
              <span className="text-xs tabular-nums text-muted-foreground">
                {index + 1} / {ordered.length}
              </span>
              <button
                type="button"
                aria-label="Next question"
                disabled={index >= ordered.length - 1}
                onClick={() => open(ordered[index + 1]!)}
                className="rounded p-1 text-primary hover:bg-orange-50 disabled:opacity-25"
              >
                <ChevronRight size={20} />
              </button>
            </div>
          </div>
          <div
            className={`grid gap-8 p-5 sm:p-6 ${showMetadata ? "lg:grid-cols-[minmax(0,1fr)_250px]" : ""}`}
          >
            <div aria-label="Question detail" className="min-w-0 space-y-6">
              {row.question.contentInput &&
                (row.question.contentInput.value ||
                  row.question.contentInput.files.length > 0) && (
                  <div className="rounded-lg border bg-muted/20 p-4 text-sm">
                    <RenderContent
                      content={row.question.contentInput}
                      origin="content"
                    />
                  </div>
                )}
              <div className="text-base leading-7">
                {row.question.promptInput ? (
                  <RenderContent
                    content={row.question.promptInput}
                    origin="question"
                  />
                ) : (
                  <p className="whitespace-pre-wrap">{row.question.prompt}</p>
                )}
              </div>
              {isFrq ? (
                <>
                  {row.question.rubric.map((part) => (
                    <div key={part.partId} className="space-y-2">
                      <h4 className="text-sm font-semibold">
                        {textOr(part.title, "Question part")}
                      </h4>
                      {part.promptInput && (
                        <RenderContent
                          content={part.promptInput}
                          origin="question"
                        />
                      )}
                    </div>
                  ))}
                  <div>
                    <h4 className="mb-3 text-sm font-semibold">
                      Score distribution{" "}
                      <span className="font-normal text-muted-foreground">
                        · {row.question.maximum} points possible
                      </span>
                    </h4>
                    {!row.responses && (
                      <p className="mb-3 text-sm text-muted-foreground">
                        No grading data for these filters.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {[
                        ...new Set([
                          0,
                          ...(Number.isInteger(row.question.maximum) &&
                          row.question.maximum <= 50
                            ? Array.from(
                                { length: row.question.maximum + 1 },
                                (_, i) => i,
                              )
                            : []),
                          ...row.distribution.map((d) => d.score),
                          row.question.maximum,
                        ]),
                      ]
                        .sort((a, b) => a - b)
                        .map((score) => {
                          const d = row.distribution.find(
                            (d) => d.score === score,
                          );
                          return (
                            <button
                              key={score}
                              type="button"
                              onClick={() => setSelectedScore(score)}
                              aria-pressed={selectedScore === score}
                              className={`min-w-20 rounded-lg border px-3 py-3 text-center ${selectedScore === score ? "border-primary bg-orange-50 text-primary dark:bg-orange-950 dark:text-primary" : "hover:bg-muted/50"}`}
                            >
                              <span className="mb-2 flex items-center justify-center gap-1 text-xs">
                                <UsersRound size={13} />
                                {d?.count ?? 0}
                              </span>
                              <span className="text-lg font-bold">{score}</span>
                              <span className="mt-1 block text-[11px] text-muted-foreground">
                                {row.responses
                                  ? percent(
                                      ((d?.count ?? 0) / row.responses) * 100,
                                    )
                                  : "—"}
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  </div>
                  {selectedScore !== null && (
                    <div className="rounded-lg border-l-4 border-primary bg-muted/30 p-4 text-sm">
                      <p className="font-semibold">
                        Score {selectedScore} / {row.question.maximum}
                      </p>
                      <p className="mt-1 text-muted-foreground">
                        {row.distribution.find((d) => d.score === selectedScore)
                          ?.count ?? 0}{" "}
                        graded responses received this score.
                      </p>
                    </div>
                  )}
                  <details
                    className="rounded-lg border p-4"
                    open={selectedScore !== null}
                  >
                    <summary className="cursor-pointer text-sm font-semibold">
                      Scoring guidelines
                    </summary>
                    <div className="mt-4 space-y-5">
                      {row.question.rubric.map((part) => (
                        <div key={part.partId}>
                          <p className="mb-2 text-sm font-semibold">
                            {textOr(part.title, "Question part")}
                          </p>
                          <ul className="space-y-3">
                            {part.criteria.map((c) => (
                              <li
                                key={c.id}
                                className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 text-sm"
                              >
                                <div>
                                  {c.descriptionInput ? (
                                    <RenderContent
                                      content={c.descriptionInput}
                                    />
                                  ) : (
                                    "Criterion description unavailable"
                                  )}
                                </div>
                                <span className="font-semibold">
                                  {c.points}{" "}
                                  {c.points === 1 ? "point" : "points"}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </details>
                </>
              ) : (
                <>
                  {row.question.type === "multi-answer" && (
                    <p className="text-xs text-muted-foreground">
                      Multiple answers may be selected. Option selection rates
                      can total more than 100%.
                    </p>
                  )}
                  <div className="space-y-3">
                    {row.choices.map((choice) => (
                      <div
                        key={choice.id}
                        className={`relative overflow-hidden rounded-lg border ${choice.correct ? "border-green-600 bg-green-50/70 dark:bg-green-950/30" : "border-border"}`}
                      >
                        <div
                          aria-hidden="true"
                          className={`absolute inset-y-0 left-0 ${choice.correct ? "bg-green-100/60 dark:bg-green-900/20" : "bg-slate-100/70 dark:bg-slate-800/30"}`}
                          style={{ width: `${choice.percent}%` }}
                        />
                        <div className="relative flex items-start gap-3 p-4">
                          <span
                            className={`flex size-8 shrink-0 items-center justify-center rounded-full border text-sm ${choice.correct ? "border-green-600 text-green-800 dark:text-green-300" : "border-slate-400"}`}
                          >
                            {choice.label}
                          </span>
                          <div className="min-w-0 flex-1 text-sm leading-6">
                            <RenderContent
                              content={
                                choice.input ?? {
                                  value: choice.text,
                                  files: [],
                                }
                              }
                            />
                            {choice.correct && (
                              <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-green-800 dark:text-green-300">
                                <Check size={14} strokeWidth={3} />
                                Correct answer
                              </span>
                            )}
                          </div>
                          <Count
                            count={choice.count}
                            total={row.responses}
                            mode={mode}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-4">
                    <div>
                      <p
                        className="text-sm font-medium"
                        title="Unanswered submitted questions count as incorrect"
                      >
                        Unanswered
                      </p>
                    </div>
                    <Count
                      count={row.unanswered}
                      total={row.responses}
                      mode={mode}
                    />
                  </div>
                  {!row.responses && (
                    <p className="text-sm text-muted-foreground">
                      No submissions for these filters.
                    </p>
                  )}
                  {row.question.explanationInput?.value && (
                    <div className="rounded-lg border-l-4 border-green-600 bg-muted/30 p-4 text-sm">
                      <p className="mb-2 font-semibold">Answer explanation</p>
                      <RenderContent
                        content={row.question.explanationInput}
                        origin="explanation"
                      />
                    </div>
                  )}
                </>
              )}
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t pt-4 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Clock3 size={14} />
                  Median active time{" "}
                  <strong className="text-foreground">
                    {duration(row.medianMs)}
                  </strong>
                </span>
                <span>{row.timed} timed responses</span>
                {!isFrq && (
                  <span>
                    {row.correct} correct · {row.incorrect} incorrect
                  </span>
                )}
              </div>
            </div>
            {showMetadata && (
              <aside
                aria-label="Question metadata"
                className="min-w-0 space-y-5 border-t pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0"
              >
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Info size={16} />
                  Question Details
                </div>
                <dl className="space-y-4 text-sm">
                  <div>
                    <dt className="mb-1 text-xs text-muted-foreground">
                      Source
                    </dt>
                    <dd className="break-words font-medium">{sourceLabel}</dd>
                  </div>
                  <div>
                    <dt className="mb-1 text-xs text-muted-foreground">
                      Subject
                    </dt>
                    <dd className="capitalize">
                      {source.subject.replace(/-/g, " ")}
                    </dd>
                  </div>
                  {row.question.topic && (
                    <div>
                      <dt className="mb-1 text-xs text-muted-foreground">
                        Topic
                      </dt>
                      <dd>{row.question.topic}</dd>
                    </div>
                  )}
                  {row.question.skill && (
                    <div>
                      <dt className="mb-1 text-xs text-muted-foreground">
                        Skill
                      </dt>
                      <dd>{row.question.skill}</dd>
                    </div>
                  )}
                  <div>
                    <dt className="mb-1 text-xs text-muted-foreground">
                      Question type
                    </dt>
                    <dd>
                      {isFrq
                        ? "Free response"
                        : row.question.type === "multi-answer"
                          ? "Multiple answer"
                          : "Multiple choice"}
                    </dd>
                  </div>
                  {isFrq && (
                    <div>
                      <dt className="mb-1 text-xs text-muted-foreground">
                        Grading source
                      </dt>
                      <dd>
                        {grading === "self" ? "Self grades" : "Official grades"}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="mb-1 text-xs text-muted-foreground">
                      Version
                    </dt>
                    <dd className="font-mono text-xs">
                      {row.question.version.slice(0, 12)}
                    </dd>
                  </div>
                </dl>
              </aside>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowMetadata((v) => !v)}
            aria-expanded={showMetadata}
            className="flex w-full items-center justify-center gap-2 border-t bg-muted/20 py-3 text-sm text-primary hover:bg-muted/40 dark:text-primary"
          >
            Question Details{" "}
            <ChevronDown
              size={15}
              className={showMetadata ? "rotate-180" : ""}
            />
          </button>
        </>
      )}
    </section>
  );
}
