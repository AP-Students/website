"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, RefreshCw } from "lucide-react";
import Navbar from "@/components/global/navbar";
import Footer from "@/components/global/footer";
import { useUser } from "@/components/hooks/UserContext";
import { Button } from "@/components/ui/button";
import { authenticatedFetch } from "@/lib/analytics/client";
import VisitorChart, {
  type VisitorBucket,
  type VisitorMetric,
} from "@/components/admin/visitors/VisitorChart";

type VisitorReport = {
  timezone: string;
  generatedAt: string;
  totals: {
    visitorsLifetime: number;
    visits30Days: number;
    visitors30Days: number;
    visitorsToday: number;
  };
  hourDistribution: VisitorBucket[];
  daily: VisitorBucket[];
  monthly: VisitorBucket[];
  hourlyToday: VisitorBucket[];
};

const numberFormat = new Intl.NumberFormat();

export default function VisitorAnalyticsPage() {
  const { user, loading } = useUser();
  const isAdmin = user?.access === "admin";
  const [report, setReport] = useState<VisitorReport | null>(null);
  const [metric, setMetric] = useState<VisitorMetric>("visits");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    setBusy(true);
    void authenticatedFetch("/api/admin/visitors")
      .then((body) => {
        if (!active) return;
        setReport(body as VisitorReport);
        setError("");
      })
      .catch((cause) => {
        if (active) setError((cause as Error).message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [isAdmin, refresh]);

  if (loading) {
    return (
      <p className="p-8" role="status">
        Authenticating user…
      </p>
    );
  }

  if (!isAdmin) {
    return (
      <main className="mx-auto max-w-xl space-y-4 p-8">
        <h1 className="text-2xl font-bold">Access denied</h1>
        <p>Visitor analytics is available to admins.</p>
        <Link className="underline" href={user ? "/" : "/login"}>
          {user ? "Return home" : "Sign in"}
        </Link>
      </main>
    );
  }

  return (
    <>
      <Navbar />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft size={15} />
            Admin dashboard
          </Link>
          <Button
            variant="outline"
            onClick={() => setRefresh((value) => value + 1)}
            disabled={busy}
            className="gap-2"
          >
            <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
            Refresh
          </Button>
        </div>

        <header>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
            Visitor Analytics
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Anonymous browser estimates and visit sessions. Times use Phoenix
            time.
          </p>
        </header>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900"
          >
            Unable to load visitor data: {error}
          </div>
        )}

        {report ? (
          <>
            <section
              aria-label="Visitor totals"
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
            >
              <MetricCard
                label="Unique browsers · lifetime"
                value={report.totals.visitorsLifetime}
                detail="Deduplicated by anonymous browser ID"
              />
              <MetricCard
                label="Unique browsers · 30 days"
                value={report.totals.visitors30Days}
                detail="Deduplicated by anonymous browser ID"
              />
              <MetricCard
                label="Visits · 30 days"
                value={report.totals.visits30Days}
                detail="Sessions started after 30 minutes of inactivity"
              />
              <MetricCard
                label="Unique browsers · today"
                value={report.totals.visitorsToday}
                detail="Phoenix calendar day"
              />
            </section>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                Showing{" "}
                {metric === "visits"
                  ? "session starts"
                  : "distinct anonymous browsers"}
                .
              </p>
              <div
                className="inline-flex rounded-lg border p-1"
                aria-label="Chart metric"
              >
                <MetricButton
                  value="visits"
                  current={metric}
                  onClick={setMetric}
                >
                  Visits
                </MetricButton>
                <MetricButton
                  value="visitors"
                  current={metric}
                  onClick={setMetric}
                >
                  Unique browsers
                </MetricButton>
              </div>
            </div>

            <section className="grid gap-4 lg:grid-cols-2">
              <VisitorChart
                title="Time-of-day distribution"
                description="Session starts by hour across the last 30 days."
                buckets={report.hourDistribution}
                metric={metric}
                tickEvery={6}
              />
              <VisitorChart
                title={`Daily ${metric === "visits" ? "visits" : "unique visitors"}`}
                description="The last 30 Phoenix calendar days."
                buckets={report.daily}
                metric={metric}
                tickEvery={5}
              />
              <VisitorChart
                title={`Monthly ${metric === "visits" ? "visits" : "unique visitors"}`}
                description="The last 12 Phoenix calendar months."
                buckets={report.monthly}
                metric={metric}
                tickEvery={1}
              />
              <VisitorChart
                title={`Hourly ${metric === "visits" ? "visits" : "unique visitors"} today`}
                description="Session starts by hour for today in Phoenix."
                buckets={report.hourlyToday}
                metric={metric}
                tickEvery={6}
              />
            </section>

            <p className="text-right text-xs text-muted-foreground">
              Updated{" "}
              {new Intl.DateTimeFormat(undefined, {
                timeZone: report.timezone,
                timeStyle: "short",
              }).format(new Date(report.generatedAt))}{" "}
              · {report.timezone}
            </p>
          </>
        ) : (
          !error && (
            <p
              role="status"
              className="py-12 text-center text-muted-foreground"
            >
              {busy
                ? "Loading visitor data…"
                : "No visitor data available yet."}
            </p>
          )
        )}
      </main>
      <Footer />
    </>
  );
}

function MetricCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: number;
  detail: string;
}) {
  return (
    <div className="rounded-xl border p-5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-2 text-3xl font-bold tabular-nums">
        {numberFormat.format(value)}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

function MetricButton({
  value,
  current,
  onClick,
  children,
}: {
  value: VisitorMetric;
  current: VisitorMetric;
  onClick: (metric: VisitorMetric) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={current === value}
      onClick={() => onClick(value)}
      className={`rounded-md px-3 py-1.5 text-sm ${current === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
    >
      {children}
    </button>
  );
}
