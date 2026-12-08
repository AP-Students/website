"use client";

export type VisitorMetric = "visits" | "visitors";

export type VisitorBucket = {
  key: string;
  label: string;
  visits: number;
  visitors: number;
};

type VisitorChartProps = {
  title: string;
  description: string;
  buckets: VisitorBucket[];
  metric: VisitorMetric;
  tickEvery?: number;
};

export default function VisitorChart({
  title,
  description,
  buckets,
  metric,
  tickEvery = 1,
}: VisitorChartProps) {
  const maximum = Math.max(1, ...buckets.map((bucket) => bucket[metric]));
  const middle = Math.ceil(maximum / 2);
  const metricLabel = metric === "visits" ? "visits" : "unique browsers";

  return (
    <section className="rounded-xl border bg-background p-5 shadow-sm">
      <h2 className="text-lg font-bold">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      <div
        role="img"
        aria-label={`${title}: ${metricLabel} by time`}
        className="mt-5 grid grid-cols-[2.5rem_minmax(0,1fr)] gap-2"
      >
        <div className="flex h-44 flex-col justify-between pb-5 text-right text-[10px] tabular-nums text-muted-foreground">
          <span>{maximum}</span>
          <span>{middle}</span>
          <span>0</span>
        </div>
        <div>
          <div className="relative h-44 border-b border-l">
            <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed" />
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed" />
            <div className="absolute inset-0 flex items-end justify-around gap-px px-1">
              {buckets.map((bucket) => {
                const value = bucket[metric];
                return (
                  <div
                    key={bucket.key}
                    title={`${bucket.key}: ${value} ${metricLabel}`}
                    className="group flex h-full min-w-0 flex-1 items-end justify-center"
                  >
                    <div
                      className="w-full max-w-5 rounded-t-sm bg-primary/80 transition-colors group-hover:bg-primary"
                      style={{ height: `${(value / maximum) * 100}%` }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mt-1 flex justify-between gap-1 text-[10px] text-muted-foreground">
            {buckets.map((bucket, index) => (
              <span key={bucket.key} className="min-w-0 flex-1 text-center">
                {index % tickEvery === 0 ? bucket.label : ""}
              </span>
            ))}
          </div>
        </div>
      </div>
      <p className="mt-3 text-right text-xs text-muted-foreground">
        {metric === "visitors"
          ? "Distinct anonymous browsers per bucket"
          : "Session starts"}
      </p>
    </section>
  );
}
