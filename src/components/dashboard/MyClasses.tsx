"use client";
import Link from "next/link";
import { ChevronRight, Info } from "lucide-react";
import { sectionData } from "@/components/landingPage/APLibrary";
import { useEffect, useRef, useState } from "react";
import { updateMySubjects } from "@/lib/manageUser";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { findCourse, toSlug } from "@/lib/dashboard/subjects";
import { useClassProgress } from "@/components/hooks/useClassProgress";

const ERROR_PREVIEW_LENGTH = 80;

interface CourseSaveError {
  summary: string;
  details?: string;
}

const SAFE_FIRESTORE_ERROR_CODES = new Set([
  "aborted",
  "already-exists",
  "cancelled",
  "data-loss",
  "deadline-exceeded",
  "failed-precondition",
  "internal",
  "invalid-argument",
  "not-found",
  "out-of-range",
  "permission-denied",
  "resource-exhausted",
  "unauthenticated",
  "unavailable",
  "unknown",
  "unimplemented",
]);

function getSafeFirestoreErrorCode(error: unknown): string | null {
  const rawCode =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
      ? error.code
      : null;
  if (!rawCode) return null;

  const code = rawCode.startsWith("firestore/")
    ? rawCode.slice("firestore/".length)
    : rawCode;
  return SAFE_FIRESTORE_ERROR_CODES.has(code) ? code : null;
}

function getCourseSaveError(error: unknown): CourseSaveError {
  const code = getSafeFirestoreErrorCode(error);

  switch (code) {
    case "permission-denied":
      return {
        summary: "You don't have permission to update your classes.",
        details:
          "Firestore rejected the update because the signed-in account lacks permission.",
      };
    case "unavailable":
      return {
        summary:
          "Couldn't connect to save your classes. Check your connection and try again.",
        details:
          "Firestore was temporarily unavailable, so the update didn't complete.",
      };
    case "not-found":
      return {
        summary: "Couldn't find your account data. Refresh the page and try again.",
        details:
          "Firestore couldn't find the account document required for this update.",
      };
    default:
      return {
        summary: "Couldn't save your classes. Please try again.",
        details: code ? `Firebase error code: ${code}.` : undefined,
      };
  }
}

function SaveErrorMessage({ error }: { error: CourseSaveError }) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerDown = useRef(false);
  const openedByHover = useRef(false);
  const suppressFocusOpen = useRef(false);
  const isLong = error.summary.length > ERROR_PREVIEW_LENGTH;
  const hasMoreDetails = Boolean(
    error.details && error.details !== error.summary,
  );
  const showDetails = isLong || hasMoreDetails;

  const clearCloseTimer = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const openDetails = () => {
    clearCloseTimer();
    setOpen(true);
  };

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimer.current = setTimeout(() => {
      setOpen(false);
      openedByHover.current = false;
      closeTimer.current = null;
    }, 150);
  };

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );

  return (
    <div className="flex min-w-0 items-start gap-1 text-sm text-red-600">
      <p
        className={`min-w-0 flex-1 whitespace-pre-wrap break-words ${isLong ? "line-clamp-2" : ""}`}
        role="alert"
      >
        {error.summary}
      </p>
      {showDetails && (
        <Popover
          open={open}
          onOpenChange={(nextOpen) => {
            setOpen(nextOpen);
            if (!nextOpen) {
              clearCloseTimer();
              openedByHover.current = false;
            }
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={
                hasMoreDetails ? "Show save error details" : "Show full error"
              }
              className="mt-0.5 shrink-0 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
              onPointerDown={() => {
                pointerDown.current = true;
              }}
              onPointerUp={() => {
                pointerDown.current = false;
              }}
              onPointerCancel={() => {
                pointerDown.current = false;
              }}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") {
                  openedByHover.current = true;
                  openDetails();
                }
              }}
              onPointerLeave={(event) => {
                if (event.pointerType === "mouse") scheduleClose();
              }}
              onFocus={() => {
                const shouldOpen =
                  !pointerDown.current && !suppressFocusOpen.current;
                suppressFocusOpen.current = false;
                if (shouldOpen) openDetails();
              }}
              onBlur={scheduleClose}
              onClick={(event) => {
                if (openedByHover.current) event.preventDefault();
              }}
            >
              <Info aria-hidden="true" className="h-4 w-4" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="end"
            className="max-w-[calc(100vw-2rem)] whitespace-pre-wrap break-words p-3 text-sm"
            onOpenAutoFocus={(event) => {
              if (openedByHover.current) event.preventDefault();
            }}
            onCloseAutoFocus={() => {
              suppressFocusOpen.current = true;
              setTimeout(() => {
                suppressFocusOpen.current = false;
              }, 0);
            }}
            onPointerEnter={openDetails}
            onPointerLeave={scheduleClose}
            onFocus={openDetails}
            onBlur={scheduleClose}
          >
            {isLong && <p>{error.summary}</p>}
            {hasMoreDetails && error.details && (
              <p className={isLong ? "mt-2" : ""}>{error.details}</p>
            )}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

export default function MyClasses({
  uid,
  subjectSlugs,
}: {
  uid: string;
  subjectSlugs: string[];
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<CourseSaveError | null>(null);
  const { progress, error: progressError } = useClassProgress(
    uid,
    subjectSlugs,
  );

  const startEditing = () => {
    setSelected(subjectSlugs);
    setError(null);
    setIsEditing(true);
  };

  const toggle = (slug: string) => {
    setSelected((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug],
    );
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await updateMySubjects(uid, selected);
      setIsEditing(false);
    } catch (saveError) {
      console.error("Error saving classes:", saveError);
      setError(getCourseSaveError(saveError));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-2xl font-bold">My Classes:</h2>
        {!isEditing && (
          <Button variant="outline" size="sm" onClick={startEditing}>
            Edit
          </Button>
        )}
      </div>
      {isEditing ? (
        <div className="flex flex-col gap-4 rounded-lg border border-gray-300 bg-white p-4 shadow">
          {sectionData.map((section) => (
            <div key={section.title}>
              <h3
                className="mb-2 font-semibold"
                style={{ color: section.borderColor }}
              >
                {section.title}
              </h3>
              <div className="flex flex-wrap gap-2">
                {section.courses.map((course) => {
                  const slug = toSlug(course);
                  const isOn = selected.includes(slug);
                  return (
                    <button
                      key={slug}
                      type="button"
                      onClick={() => toggle(slug)}
                      className="rounded-full border px-3 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      style={
                        isOn
                          ? {
                              backgroundColor: section.borderColor,
                              borderColor: section.borderColor,
                              color: "white",
                            }
                          : {
                              borderColor: `${section.borderColor}80`,
                              color: section.borderColor,
                            }
                      }
                    >
                      {course}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {error && <SaveErrorMessage error={error} />}

          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => setIsEditing(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      ) : subjectSlugs.length === 0 ? (
        <p className="text-gray-500">You haven&apos;t added any classes yet.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {subjectSlugs.map((slug) => {
            const course = findCourse(slug);
            if (!course) return null;
            const classProgress = progress[slug];

            return (
              <Link
                key={slug}
                href={`/subject/${slug}`}
                className="flex items-center justify-between rounded-lg border bg-white px-4 py-3 text-lg font-bold transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                style={{
                  color: course.color,
                  borderColor: `${course.color}80`,
                }}
              >
                <span className="flex grow flex-col gap-1">
                  {course.name}
                  {classProgress &&
                    (classProgress.total === 0 ? (
                      <span className="text-xs font-normal text-gray-500">
                        No tests yet
                      </span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <span
                          role="progressbar"
                          aria-label={`${course.name} tests done`}
                          aria-valuemin={0}
                          aria-valuemax={classProgress.total}
                          aria-valuenow={classProgress.done}
                          className="h-2 w-full max-w-48 rounded-full bg-gray-200"
                        >
                          <span
                            className="block h-full rounded-full"
                            style={{
                              width: `${(classProgress.done / classProgress.total) * 100}%`,
                              backgroundColor: course.color,
                            }}
                          />
                        </span>
                        <span className="whitespace-nowrap text-xs font-normal text-gray-500">
                          {classProgress.done} / {classProgress.total} tests
                        </span>
                      </span>
                    ))}
                </span>
                <ChevronRight />
              </Link>
            );
          })}
          {progressError && (
            <p className="text-sm text-red-600">
              Couldn&apos;t load your class progress. Refresh to try again.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
