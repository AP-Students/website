"use client";
import { useCallback, useEffect, useRef } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { flushAnalytics, prepareAnalytics } from "@/lib/analytics/client";
import type { AnalyticsSource } from "@/lib/analytics/model";

/** One accumulator per attempt. Article time also requires the block to intersect the viewport. */
export function useQuestionAnalytics(
  source: AnalyticsSource | undefined,
  question: string,
  enabled: boolean,
  initial?: Record<string, number>,
) {
  const container = useRef<HTMLDivElement>(null);
  const totals = useRef<Record<string, number>>({ ...initial });
  const current = useRef({ question, enabled });
  const visible = useRef(true);
  const last = useRef<number | null>(null);
  const sourceJson = source ? JSON.stringify(source) : "";
  const previousSource = useRef(sourceJson);
  const initialTimes = useRef(initial);
  initialTimes.current = initial;
  const flush = useCallback(() => {
    const now = performance.now();
    if (last.current !== null)
      totals.current[current.current.question] =
        (totals.current[current.current.question] ?? 0) +
        Math.max(0, now - last.current);
    last.current =
      current.current.enabled &&
      !!auth.currentUser &&
      visible.current &&
      document.visibilityState === "visible" &&
      document.hasFocus()
        ? now
        : null;
    return { ...totals.current };
  }, []);
  // Settle the old question before switching the active key.
  useEffect(() => {
    if (previousSource.current !== sourceJson) {
      totals.current = { ...initialTimes.current };
      last.current = null;
      previousSource.current = sourceJson;
    }
    flush();
    current.current = { question, enabled: enabled && !!sourceJson };
    flush();
  }, [question, enabled, sourceJson, flush]);
  useEffect(() => {
    if (!sourceJson) return;
    const parsed = JSON.parse(sourceJson) as AnalyticsSource;
    let owner = auth.currentUser?.uid;
    const prepare = () => {
      if (auth.currentUser?.uid !== owner) {
        totals.current = {};
        last.current = null;
        owner = auth.currentUser?.uid;
      }
      flush();
      void prepareAnalytics(parsed).catch((error) =>
        console.error("Unable to prepare analytics", error),
      );
      void flushAnalytics();
    };
    const unsubscribe = onAuthStateChanged(auth, prepare);
    const update = () => {
      flush();
    };
    const online = () => {
      void flushAnalytics();
    };
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", update);
    const interval = window.setInterval(update, 250);
    const retry = window.setInterval(online, 30000);
    let observer: IntersectionObserver | undefined;
    if (container.current) {
      observer = new IntersectionObserver(
        (entries) => {
          flush();
          visible.current = entries[0]?.isIntersecting ?? false;
          flush();
        },
        { threshold: 0.1 },
      );
      observer.observe(container.current);
    }
    return () => {
      flush();
      last.current = null;
      unsubscribe();
      observer?.disconnect();
      clearInterval(interval);
      clearInterval(retry);
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", update);
    };
  }, [sourceJson, flush]);
  const snapshot = useCallback(() => {
    const values = flush();
    return Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k, Math.round(v)]),
    );
  }, [flush]);
  const stop = useCallback(() => {
    const values = snapshot();
    current.current.enabled = false;
    last.current = null;
    return values;
  }, [snapshot]);
  const reset = useCallback(() => {
    totals.current = {};
    last.current = null;
    current.current.enabled = enabled && !!sourceJson;
    flush();
  }, [enabled, sourceJson, flush]);
  const restore = useCallback(
    (saved: Record<string, number> | undefined) => {
      if (saved) {
        flush();
        for (const [key, ms] of Object.entries(saved))
          totals.current[key] = Math.max(totals.current[key] ?? 0, ms);
      }
    },
    [flush],
  );
  return { container, snapshot, stop, reset, restore };
}
