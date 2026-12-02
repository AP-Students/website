"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, RefreshCw, SlidersHorizontal } from "lucide-react";
import Navbar from "@/components/global/navbar";
import Footer from "@/components/global/footer";
import { useUser } from "@/components/hooks/UserContext";
import { Button } from "@/components/ui/button";
import QuestionResults, {
  percent,
} from "@/components/admin/analytics/QuestionResults";
import { authenticatedFetch } from "@/lib/analytics/client";
import { findCourse } from "@/lib/dashboard/subjects";
import {
  canViewAnalytics,
  type AnalyticsSource,
  type QuestionSnapshot,
  type summarize,
} from "@/lib/analytics/model";

type Source = {
  key: string;
  source: AnalyticsSource;
  label: string;
  published: boolean;
};
type Results = ReturnType<typeof summarize> & {
  versions: QuestionSnapshot[];
  label: string;
  startedAt: number | null;
  updatedAt: number;
};
const control =
  "mt-1.5 w-full min-w-0 rounded-md border bg-background px-3 py-2.5 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary";

export default function AnalyticsPage() {
  const { user, loading } = useUser();
  const allowed = canViewAnalytics(user?.access);
  const [sources, setSources] = useState<Source[]>([]);
  const [selected, setSelected] = useState("");
  const [subject, setSubject] = useState("");
  const [kind, setKind] = useState("");
  const [mode, setMode] = useState("first");
  const [grading, setGrading] = useState("official");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [version, setVersion] = useState("current");
  const [versions, setVersions] = useState<QuestionSnapshot[]>([]);
  const [data, setData] = useState<Results | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const zone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    [],
  );
  const zoneAbbreviation = (date: string) =>
    new Intl.DateTimeFormat(undefined, {
      timeZone: zone,
      timeZoneName: "short",
    })
      .formatToParts(date ? new Date(`${date}T12:00:00Z`) : new Date())
      .find((p) => p.type === "timeZoneName")?.value ?? zone;
  const source = sources.find((s) => s.key === selected);
  const subjects = useMemo(
    () =>
      [...new Set(sources.map((s) => s.source.subject))]
        .map((slug) => ({ slug, name: findCourse(slug)?.name ?? slug }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [sources],
  );
  const query = useMemo(
    () =>
      source
        ? new URLSearchParams({
            source: JSON.stringify(source.source),
            mode,
            grading,
            from,
            to,
            zone,
            version,
          }).toString()
        : "",
    [source, mode, grading, from, to, zone, version],
  );
  const previousQuery = useRef("");
  useEffect(() => {
    setSelected(
      new URLSearchParams(window.location.search).get("source") ?? "",
    );
  }, []);
  useEffect(() => {
    if (source) {
      setSubject(source.source.subject);
      setKind(source.source.kind);
    }
  }, [source]);
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    setCatalogBusy(true);
    void authenticatedFetch("/api/admin/analytics")
      .then((body) => {
        if (active) {
          setSources(body.sources as Source[]);
          setCatalogError("");
        }
      })
      .catch((e) => {
        if (active) setCatalogError((e as Error).message);
      })
      .finally(() => {
        if (active) setCatalogBusy(false);
      });
    return () => {
      active = false;
    };
  }, [allowed, refresh]);
  useEffect(() => {
    if (!allowed || !query) return;
    let active = true;
    let controller: AbortController | null = null;
    let inFlight = false;
    if (previousQuery.current !== query) setData(null);
    previousQuery.current = query;
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      controller = new AbortController();
      setBusy(true);
      try {
        const result = await authenticatedFetch(
          `/api/admin/analytics?${query}`,
          { signal: controller.signal },
        );
        if (active) {
          setData(result as Results);
          setVersions(result.versions as QuestionSnapshot[]);
          setError("");
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      } finally {
        inFlight = false;
        if (active) setBusy(false);
      }
    };
    void load();
    const interval = window.setInterval(() => {
      void load();
    }, 30000);
    return () => {
      active = false;
      controller?.abort();
      clearInterval(interval);
    };
  }, [allowed, query, refresh]);
  const changeKind = (value: string) => {
    setKind(value);
    setSelected("");
    setData(null);
    setVersions([]);
    setVersion("current");
    setError("");
  };
  const changeSource = (value: string) => {
    setSelected(value);
    setData(null);
    setVersions([]);
    setVersion("current");
    setError("");
  };
  const changeSubject = (value: string) => {
    setSubject(value);
    changeKind("");
  };
  if (loading)
    return (
      <p className="p-8" role="status">
        Authenticating user…
      </p>
    );
  if (!allowed)
    return (
      <main className="mx-auto max-w-xl space-y-4 p-8">
        <h1 className="text-2xl font-bold">Access denied</h1>
        <p>Question analytics is available to admins, members, and graders.</p>
        <Link className="underline" href={user ? "/" : "/login"}>
          {user ? "Return home" : "Sign in"}
        </Link>
      </main>
    );
  const isFrq = source?.source.kind === "frq";
  const average = data
    ? (() => {
        const total = data.rows.reduce(
          (n, r) => n + r.responses * r.question.maximum,
          0,
        );
        return total
          ? (data.rows.reduce(
              (n, r) => n + (r.averageScore ?? 0) * r.responses,
              0,
            ) /
              total) *
              100
          : null;
      })()
    : null;
  return (
    <>
      <Navbar />
      <main className="analytics-page mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-8">
        <Link
          href="/admin"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft size={14} />
          Admin dashboard
        </Link>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
              Question Analytics
            </h1>
          </div>
          {source && (
            <Button
              variant="outline"
              onClick={() => setRefresh((n) => n + 1)}
              disabled={busy || catalogBusy}
              className="gap-2"
            >
              <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
              Refresh
            </Button>
          )}
        </header>
        <section
          aria-label="Analytics filters"
          className="rounded-xl border bg-background shadow-sm"
        >
          <div
            className={`grid gap-5 p-5 sm:p-6 ${kind ? "sm:grid-cols-2 lg:grid-cols-[200px_200px_minmax(0,1fr)]" : subject ? "sm:grid-cols-2" : "sm:max-w-sm"}`}
          >
            <label className="min-w-0 text-xs font-semibold text-muted-foreground">
              <span className="mr-2 inline-flex size-5 items-center justify-center rounded-full bg-orange-50 text-[10px] text-primary dark:bg-orange-950 dark:text-primary">
                1
              </span>
              Subject
              <select
                aria-label="Subject"
                className={control}
                value={subject}
                onChange={(e) => changeSubject(e.target.value)}
                disabled={catalogBusy}
              >
                <option value="">
                  {catalogBusy ? "Loading subjects…" : "Choose a subject"}
                </option>
                {subjects.map((s) => (
                  <option key={s.slug} value={s.slug}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {subject && (
              <label className="min-w-0 text-xs font-semibold text-muted-foreground">
                <span className="mr-2 inline-flex size-5 items-center justify-center rounded-full bg-orange-50 text-[10px] text-primary dark:bg-orange-950 dark:text-primary">
                  2
                </span>
                Content type
                <select
                  className={control}
                  value={kind}
                  onChange={(e) => changeKind(e.target.value)}
                >
                  <option value="">Choose content type</option>
                  <option value="mcq">MCQ sets</option>
                  <option value="article">Article questions</option>
                  <option value="frq">FRQ sets</option>
                </select>
              </label>
            )}
            {subject && kind && (
              <label className="min-w-0 text-xs font-semibold text-muted-foreground">
                <span className="mr-2 inline-flex size-5 items-center justify-center rounded-full bg-orange-50 text-[10px] text-primary dark:bg-orange-950 dark:text-primary">
                  3
                </span>
                {kind === "article" ? "Article" : "Question set"}
                <select
                  aria-label="Set or article"
                  className={control}
                  value={selected}
                  onChange={(e) => changeSource(e.target.value)}
                  disabled={catalogBusy}
                >
                  <option value="">
                    {catalogBusy
                      ? "Loading content…"
                      : `Choose ${kind === "article" ? "an article" : "a question set"}`}
                  </option>
                  {sources
                    .filter(
                      (s) =>
                        s.source.subject === subject && s.source.kind === kind,
                    )
                    .map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                        {s.published ? "" : " (unpublished or archived)"}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </div>
          {source && (
            <div className="border-t bg-muted/10 px-5 py-4 sm:px-6">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                <SlidersHorizontal size={13} />
                Refine results
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-xs font-medium text-muted-foreground">
                  Attempts
                  <select
                    className={control}
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option value="first">First-ever attempts</option>
                    <option value="all">All attempts</option>
                  </select>
                </label>
                <label className="text-xs font-medium text-muted-foreground">
                  From ({zoneAbbreviation(from)})
                  <input
                    type="date"
                    className={control}
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </label>
                <label className="text-xs font-medium text-muted-foreground">
                  Through ({zoneAbbreviation(to)})
                  <input
                    type="date"
                    className={control}
                    value={to}
                    min={from || undefined}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </label>
                <label className="text-xs font-medium text-muted-foreground">
                  Question versions
                  <select
                    className={control}
                    value={version}
                    onChange={(e) => setVersion(e.target.value)}
                  >
                    <option value="current">Current versions</option>
                    <option value="all">All versions, shown separately</option>
                    {[
                      ...new Map(versions.map((q) => [q.version, q])).values(),
                    ].map((q) => (
                      <option key={q.version} value={q.version}>
                        {q.label} · {q.version.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </label>
                {isFrq && (
                  <label className="text-xs font-medium text-muted-foreground">
                    Grading source
                    <select
                      className={control}
                      value={grading}
                      onChange={(e) => setGrading(e.target.value)}
                    >
                      <option value="official">Official grades</option>
                      <option value="self">Self grades</option>
                    </select>
                  </label>
                )}
              </div>
            </div>
          )}
        </section>
        {catalogError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900"
          >
            <p>Unable to load content: {catalogError}</p>
            <button
              type="button"
              className="underline"
              onClick={() => setRefresh((n) => n + 1)}
            >
              Retry
            </button>
          </div>
        )}
        {source && error && (
          <p
            role="alert"
            className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900"
          >
            {error}.{" "}
            {data
              ? "Showing the last successful results."
              : "Try Refresh to load statistics."}
          </p>
        )}
        {source && (
          <div
            role="status"
            className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"
          >
            <span>
              {busy
                ? "Updating analytics…"
                : data
                  ? `Last updated ${new Date(data.updatedAt).toLocaleTimeString()}`
                  : "Loading results…"}
            </span>
          </div>
        )}
        {source && data && (
          <>
            <div>
              <h2 className="text-xl font-bold">{data.label}</h2>
            </div>
            <section
              aria-label="Source summary"
              className="grid grid-cols-1 gap-3 sm:grid-cols-3"
            >
              <div className="rounded-xl border p-5">
                <p className="text-xs text-muted-foreground">
                  {isFrq ? "Average score" : "Overall accuracy"}
                </p>
                <p className="mt-2 text-3xl font-bold tabular-nums">
                  {isFrq
                    ? average === null
                      ? "No grading data"
                      : percent(average)
                    : data.accuracy === null
                      ? "No submissions"
                      : percent(data.accuracy)}
                </p>
              </div>
              <div className="rounded-xl border p-5">
                <p className="text-xs text-muted-foreground">
                  {isFrq ? "Graded question responses" : "Graded responses"}
                </p>
                <p className="mt-2 text-3xl font-bold tabular-nums">
                  {isFrq
                    ? data.rows.reduce((n, r) => n + r.responses, 0)
                    : data.responses}
                </p>
              </div>
              <div className="rounded-xl border p-5">
                <p className="text-xs text-muted-foreground">
                  Questions / versions
                </p>
                <p className="mt-2 text-3xl font-bold tabular-nums">
                  {data.rows.length}
                </p>
              </div>
            </section>
            <QuestionResults
              rows={data.rows}
              source={source.source}
              sourceLabel={data.label}
              mode={mode}
              grading={grading}
            />
          </>
        )}
      </main>
      <Footer />
    </>
  );
}
