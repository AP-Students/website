"use client";

import { RenderContent } from "@/components/article-creator/custom_questions/RenderAdvancedTextbox";
import { useUser } from "@/components/hooks/UserContext";
import { useFrqDraft } from "@/components/hooks/useFrqDraft";
import FRQFooter from "@/components/frq/FRQFooter";
import DirectionsDropdown from "@/components/frq/test/directionsDropdown";
import { downloadResponsesAsPdf } from "@/components/frq/test/downloadResponsesPdf";
import QuestionPane, {
  getPartAnchorId,
} from "@/components/frq/test/questionPane";
import ReviewPage from "@/components/frq/test/reviewPage";
import { SubmissionModal, TimeUpModal } from "@/components/frq/test/testModals";
import { usePendingPartScroll } from "@/components/frq/usePendingPartScroll";
import { getUngradedFrqsCollectionRef } from "@/lib/firestore/frqRefs";
import { reportWithRetry } from "@/lib/gamification/notifyActivityFailure";
import { reportFrqSubmission } from "@/lib/gamification/reportActivity";
import {
  buildStudentQuestions,
  findQuestionIndexForPart,
  getDirectionsPlacement,
  getResponsePartIds,
  getSectionHeading,
  questionHasStimulus,
} from "@/lib/frq/studentView";
import {
  DEFAULT_TIME_LIMIT_MINUTES,
  toQuestionInput,
} from "@/lib/frq/template";
import type { FRQTemplate } from "@/types/frq";
import CalculatorPanel from "@/components/questions/CalculatorPanel";
import { resolveCalculatorPermission } from "@/lib/calculator";
import { cn } from "@/lib/utils";
import type { ReferenceSheet } from "@/types/firestore";
import ReferenceSheetPanel from "@/components/questions/ReferenceSheetPanel";
import PausedOverlay from "@/components/questions/PausedOverlay";
import { useTestTimer } from "@/components/hooks/useTestTimer";
import { formatClock } from "@/lib/testTimer";
import { addDoc, serverTimestamp } from "firebase/firestore";
import { BookOpen, Calculator, LogOut } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuestionAnalytics } from "@/components/hooks/useQuestionAnalytics";
import { recordQuestionAttempt } from "@/lib/analytics/client";

type FRQTestRendererProps = {
  template: FRQTemplate | null;
  loading?: boolean;
  error?: string | null;
  /**
   * The resolved sheet, or null when `template.referenceSheetEnabled` is true
   * but it could not be loaded (deleted, or a fetch error) — that distinction
   * is what lets the toolbar show "unavailable" instead of just hiding the
   * button, matching how a real failure should read to the student.
   */
  referenceSheet?: ReferenceSheet | null;
};

const FRQTestRenderer = ({
  template,
  loading = false,
  error = null,
  referenceSheet = null,
}: FRQTestRendererProps) => {
  const router = useRouter();
  const pathname = usePathname();
  const { user, loading: userLoading } = useUser();
  const [showReferenceSheet, setShowReferenceSheet] = useState(false);
  const [showReferenceSheetError, setShowReferenceSheetError] = useState(false);
  // Open on arrival so the student reads the directions once before starting,
  // as the MCQ test does. Lives here rather than in the dropdown so returning
  // from the review page doesn't pop it open again.
  const [showDirections, setShowDirections] = useState(true);
  const referenceSheetEnabled = template?.referenceSheetEnabled ?? false;
  const referenceSheetUnavailable = referenceSheetEnabled && !referenceSheet;

  // The student pages through questions, not parts: one page carries a
  // question's stimulus and every part hanging off it. A legacy flat document
  // normalizes into a single question, so it still renders as one page holding
  // all of its parts, which is what it looked like before this change.
  const questions = useMemo(
    () => (template ? buildStudentQuestions(template) : []),
    [template],
  );

  const [submitting, setSubmitting] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [responses, setResponses] = useState<Record<string, string>>({});
  // Keyed by part id, not by position. A page now holds several parts, so an
  // index key could not say which part it meant, and a positional key rebinds
  // to a different part when the template changes shape under a saved draft.
  const [markedForReview, setMarkedForReview] = useState<
    Record<string, boolean>
  >({});
  // Keeps running past zero so the student can see how far over they went.
  const timer = useTestTimer(
    (template?.timeLimitMinutes ?? DEFAULT_TIME_LIMIT_MINUTES) * 60,
    hasSubmitted,
  );
  const [timerHidden, setTimerHidden] = useState(false);
  const [showTimeUpPopup, setShowTimeUpPopup] = useState(false);
  const [showReviewPage, setShowReviewPage] = useState(false);
  const [showSubmissionModal, setShowSubmissionModal] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const calculatorButtonRef = useRef<HTMLButtonElement>(null);
  const analytics = useQuestionAnalytics(
    template?.id
      ? {
          kind: "frq",
          subject: template.subject,
          unitId: template.unitId,
          id: template.id,
        }
      : undefined,
    questions[currentQuestionIndex]?.id ?? "",
    !hasSubmitted &&
      !timer.paused &&
      !showReviewPage &&
      !showDirections &&
      !showReferenceSheet,
  );

  const readAnalyticsTime = analytics.snapshot;
  const stopAnalyticsTime = analytics.stop;
  const restoreAnalyticsTime = analytics.restore;

  // A refresh, a closed laptop or a stray back-navigation used to lose the
  // whole attempt. The draft is now saved while the student writes, and they
  // pick up where they left off on any device. A signed-out visitor's work is
  // kept in the browser: they need an account to submit, and signing in
  // navigates away from this page.
  const draft = useFrqDraft(
    template,
    userLoading ? undefined : (user?.uid ?? null),
    responses,
    readAnalyticsTime,
  );
  const loadedDraft = draft.loaded;
  useEffect(() => {
    restoreAnalyticsTime(draft.loadedTimes);
  }, [draft.loadedTimes, restoreAnalyticsTime]);
  const templateId = template?.id ?? "";
  // A different test arriving in this same renderer opens its directions once,
  // like the first did. Keyed on the id, so returning from the review page
  // leaves the student's choice alone.
  useEffect(() => {
    setShowDirections(true);
  }, [templateId]);

  // Seed responses from the draft, then keep every part id present so the
  // review grid and submission payload never have holes. The map stays keyed
  // by part id, so work saved before question paging still resolves.
  useEffect(() => {
    if (!loadedDraft) return;

    setResponses(
      Object.fromEntries(
        getResponsePartIds(questions).map((partId) => [
          partId,
          loadedDraft[partId] ?? "",
        ]),
      ),
    );
    setCurrentQuestionIndex(0);
  }, [questions, loadedDraft]);

  const setPendingScrollPartId = usePendingPartScroll(
    getPartAnchorId,
    currentQuestionIndex,
  );

  useEffect(() => {
    if (timer.timeUp && !hasSubmitted) {
      setShowTimeUpPopup(true);
    }
  }, [timer.timeUp, hasSubmitted]);

  const calculatorAllowed = resolveCalculatorPermission(
    undefined,
    template?.calculatorDefault,
    questions[currentQuestionIndex]?.calculatorOverride,
  );

  // Moving to a question where the calculator isn't allowed force-closes the
  // panel, which unmounts its iframe and discards whatever state it held —
  // the simplest way to guarantee a student can't carry a live calculator
  // into a question it's not permitted on.
  useEffect(() => {
    if (!calculatorAllowed) setShowCalculator(false);
  }, [calculatorAllowed]);

  /**
   * Both destinations write the same submission document. "self" then opens the
   * grading page on it immediately; "queue" leaves it for staff. Writing first
   * either way is what lets a self-grade be reviewed later and keeps one code
   * path for the payload.
   */
  const submitForGrading = useCallback(
    async (destination: "queue" | "self" = "queue") => {
      // Reached from the time-up popup. The submission modal is where a
      // signed-out visitor is offered sign-in, with their answers kept.
      if (!user) {
        setShowTimeUpPopup(false);
        setShowSubmissionModal(true);
        return;
      }

      if (!template?.id) {
        return;
      }

      setSubmitting(true);

      try {
        // Payload shape is unchanged: `responses` stays a flat part-id map, so
        // the grading queue reads submissions written before question paging
        // exactly as it reads new ones.
        const submissionRef = await addDoc(getUngradedFrqsCollectionRef(), {
          templateId: template.id,
          subject: template.subject,
          unitId: template.unitId,
          studentId: user.uid,
          responses,
          submittedAt: serverTimestamp(),
        });

        setHasSubmitted(true);
        void recordQuestionAttempt({
          source: {
            kind: "frq",
            subject: template.subject,
            unitId: template.unitId,
            id: template.id,
          },
          template,
          times: stopAnalyticsTime(),
          submissionId: submissionRef.id,
          attemptId: submissionRef.id,
        });
        setShowSubmissionModal(false);
        setShowTimeUpPopup(false);

        // The FRQ itself is already saved; a failed XP save offers a retry.
        reportWithRetry(
          () => reportFrqSubmission(submissionRef.id),
          "Error recording FRQ activity:",
          `xp-frq-${submissionRef.id}`,
          user.uid,
        );

        // Only clear the draft once the write has actually landed, so a failed
        // submission still leaves the student's work recoverable.
        draft.finish();

        if (destination === "self") {
          router.push(`/frq-grading/${submissionRef.id}`);
          return;
        }

        window.alert("Your FRQ was submitted for grading.");
      } catch (submissionError) {
        console.error("Error submitting FRQ for grading:", submissionError);

        window.alert(
          submissionError instanceof Error
            ? `We could not submit your FRQ: ${submissionError.message}`
            : "We could not submit your FRQ. Please try again.",
        );
      } finally {
        setSubmitting(false);
      }
    },
    [draft, responses, router, template, user, stopAnalyticsTime],
  );

  const formattedTime = formatClock(timer.remaining);

  const currentQuestion = questions[currentQuestionIndex];
  const testName = template?.title ?? "FRQ";

  // Index-aligned with the question grid so the footer can offer every part as
  // its own shortcut.
  const questionParts = useMemo(
    () =>
      questions.map((question) =>
        question.parts.map(({ part, label }) => ({ id: part.id, label })),
      ),
    [questions],
  );

  const handleNext = () => {
    if (currentQuestionIndex === questions.length - 1) {
      setShowReviewPage(true);
      return;
    }

    setCurrentQuestionIndex((currentIndex) => currentIndex + 1);
  };

  const jumpToPart = (partId: string) => {
    const questionIndex = findQuestionIndexForPart(questions, partId);

    // -1 means the part is no longer student-facing. Doing nothing beats
    // opening question 1, which would look like the shortcut went to the
    // wrong place.
    if (questionIndex === -1) {
      return;
    }

    setCurrentQuestionIndex(questionIndex);
    setShowReviewPage(false);
    setPendingScrollPartId(partId);
  };

  const toggleMark = (partId: string) => {
    setMarkedForReview((currentValues) => ({
      ...currentValues,
      [partId]: !(currentValues[partId] ?? false),
    }));
  };

  const updateResponse = (partId: string, value: string) => {
    draft.noteEdit();
    setResponses((currentResponses) => ({
      ...currentResponses,
      [partId]: value,
    }));
  };

  if (loading || (template && !loadedDraft)) {
    return <p className="p-8">Loading FRQ test...</p>;
  }

  if (error) {
    return <p className="p-8">{error}</p>;
  }

  if (!template) {
    return <p className="p-8">FRQ test not found.</p>;
  }

  if (questions.length === 0) {
    return (
      <p className="p-8">
        This FRQ has no questions yet. Check back once a porter has finished
        writing it.
      </p>
    );
  }

  if (!currentQuestion) {
    return <p className="p-8">FRQ test not found.</p>;
  }

  const sectionHeading = getSectionHeading(template);

  const directionsPlacement = getDirectionsPlacement(template);

  // The left pane holds one thing: the directions when they live there (every
  // legacy document, whose stimulus *is* its directions), otherwise the open
  // question's stimulus. A question with neither gets one column instead of a
  // blank pane.
  const leftPaneContent =
    directionsPlacement === "pane"
      ? toQuestionInput(template.directions, template.directionsFiles)
      : questionHasStimulus(currentQuestion)
        ? toQuestionInput(
            currentQuestion.stimulus,
            currentQuestion.stimulusFiles,
          )
        : null;

  const timeUpModal = showTimeUpPopup ? (
    <TimeUpModal
      submitting={submitting}
      onContinue={() => setShowTimeUpPopup(false)}
      onSubmit={() => void submitForGrading()}
    />
  ) : null;

  const submissionModal = showSubmissionModal ? (
    <SubmissionModal
      submitting={submitting}
      signedIn={Boolean(user)}
      returnPath={pathname ?? "/"}
      onDownload={() =>
        downloadResponsesAsPdf({ testName, questions, responses })
      }
      onSubmit={() => void submitForGrading("queue")}
      onSelfGrade={() => void submitForGrading("self")}
      onClose={() => setShowSubmissionModal(false)}
    />
  ) : null;

  const pausedOverlay = timer.paused ? (
    <PausedOverlay
      timeLeft={
        timer.timeUp
          ? `${formatClock(timer.overtime)} over time`
          : formattedTime
      }
      onResume={timer.resume}
    />
  ) : null;

  if (hasSubmitted) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-gray-50 px-6 text-black">
        <h1 className="text-4xl font-bold">Test submitted</h1>

        <p className="max-w-md text-center text-gray-600">
          Your responses for {testName} are in the grading queue. You will be
          able to see your score and feedback once a grader has reviewed them.
        </p>

        <button
          type="button"
          className="rounded-full bg-blue-700 px-6 py-3 font-semibold text-white"
          onClick={() => router.back()}
        >
          Return to the unit
        </button>
      </main>
    );
  }

  if (showReviewPage) {
    return (
      <main className="min-h-screen bg-gray-50 px-6 py-12 text-black">
        {timeUpModal}
        {submissionModal}
        {pausedOverlay}

        <ReviewPage
          heading={sectionHeading.reviewHeading}
          questions={questions}
          responses={responses}
          markedForReview={markedForReview}
          onJumpToPart={jumpToPart}
          onReturnToTest={() => setShowReviewPage(false)}
          onOpenSubmission={() => setShowSubmissionModal(true)}
        />
      </main>
    );
  }

  return (
    <main className="min-h-screen w-full bg-white text-black">
      {timeUpModal}
      {submissionModal}
      {pausedOverlay}
      {referenceSheet && (
        <ReferenceSheetPanel
          sheet={referenceSheet}
          open={showReferenceSheet}
          onOpenChange={setShowReferenceSheet}
        />
      )}
      {showReferenceSheetError && (
        <div
          role="alertdialog"
          aria-label="Reference sheet unavailable"
          className="fixed inset-x-0 top-16 z-[2000] mx-auto max-w-md border-2 border-red-300 bg-red-50 p-5 text-red-700 shadow-lg"
        >
          <p>
            The reference sheet for this test could not be loaded. Your answers
            are unaffected — you can continue the test without it.
          </p>
          <button
            onClick={() => setShowReferenceSheetError(false)}
            className="mt-4 font-semibold text-red-800"
          >
            Close
          </button>
        </div>
      )}
      <CalculatorPanel
        open={showCalculator && calculatorAllowed}
        onOpenChange={setShowCalculator}
        calculatorType={template.calculatorType ?? "graphing"}
        triggerRef={calculatorButtonRef}
      />
      <section className="flex min-h-screen w-full flex-col border-4 border-black">
        <header className="relative flex items-start justify-between px-6 py-3">
          <div>
            <p className="text-sm font-bold">{sectionHeading.label}</p>
            <p className="text-xs">{sectionHeading.subtitle}</p>
            {directionsPlacement === "header" && (
              <DirectionsDropdown
                directions={template.directions}
                directionsFiles={template.directionsFiles}
                open={showDirections}
                onOpenChange={setShowDirections}
              />
            )}
          </div>

          <div className="text-center">
            {timer.timeUp ? (
              <p
                className="font-sans text-lg font-bold text-red-600"
                aria-label={
                  timerHidden
                    ? undefined
                    : `Overtime ${formatClock(timer.overtime)}`
                }
              >
                {timerHidden ? "" : `+${formatClock(timer.overtime)}`}
              </p>
            ) : (
              <p className="font-sans text-lg font-bold">
                {timerHidden ? "" : formattedTime}
              </p>
            )}
            {timer.timeUp && !timerHidden && (
              <p className="text-xs font-semibold text-red-600">Overtime</p>
            )}

            <div className="flex justify-center gap-1">
              <button
                type="button"
                className="rounded border border-gray-400 px-2 py-0.5 text-xs"
                onClick={() => setTimerHidden((currentValue) => !currentValue)}
              >
                {timerHidden ? "Show" : "Hide"}
              </button>
              <button
                type="button"
                className="rounded border border-gray-400 px-2 py-0.5 text-xs"
                onClick={timer.pause}
              >
                Pause
              </button>
            </div>
          </div>

          <div className="flex items-center gap-4">
            {referenceSheetEnabled && (
              <button
                type="button"
                className={
                  referenceSheetUnavailable
                    ? "flex items-center gap-2 text-sm font-bold text-gray-400"
                    : "flex items-center gap-2 text-sm font-bold text-blue-600"
                }
                title={
                  referenceSheetUnavailable
                    ? "This reference sheet could not be loaded."
                    : undefined
                }
                onClick={() =>
                  referenceSheetUnavailable
                    ? setShowReferenceSheetError(true)
                    : setShowReferenceSheet(true)
                }
              >
                <BookOpen size={16} />
                Reference Sheet
              </button>
            )}
            <button
              ref={calculatorButtonRef}
              type="button"
              onClick={() => calculatorAllowed && setShowCalculator(true)}
              aria-disabled={!calculatorAllowed}
              aria-label={
                calculatorAllowed
                  ? "Open calculator"
                  : "Calculator not permitted for this question"
              }
              className={
                calculatorAllowed
                  ? "flex items-center gap-2 text-sm font-bold text-blue-600"
                  : "flex cursor-not-allowed items-center gap-2 text-sm font-bold text-gray-400"
              }
              title={
                calculatorAllowed
                  ? "Open calculator"
                  : "Calculator not permitted for this question"
              }
            >
              <Calculator size={16} />
              Calculator
            </button>

            <button
              type="button"
              className="flex items-center gap-2 text-sm font-bold text-red-500"
              onClick={() => router.back()}
            >
              <LogOut size={16} />
              Exit Test
            </button>
          </div>

          <div
            aria-hidden="true"
            className="absolute bottom-0 left-0 h-[2px] w-full"
            style={{
              backgroundImage:
                "repeating-linear-gradient(to right, #111 0 20px, transparent 20px 24px)",
            }}
          />
        </header>

        <div
          className={cn(
            "grid flex-1 grid-cols-1",
            leftPaneContent && "lg:grid-cols-2",
          )}
        >
          {/*
            `pb-20` clears the fixed 56px footer. A page used to hold one part
            and rarely scrolled; stacking a question's parts makes it routine,
            and without the padding the last response box ends underneath the
            footer with no way to scroll further.
          */}
          {leftPaneContent && (
            <section className="overflow-y-auto border-b-2 border-solid border-gray-500 p-8 pb-20 lg:border-b-0 lg:border-r-[3px]">
              <RenderContent content={leftPaneContent} origin="question" />
            </section>
          )}

          <section
            className={cn(
              "overflow-y-auto p-8 pb-20",
              !leftPaneContent && "mx-auto w-full max-w-4xl",
            )}
          >
            <QuestionPane
              question={currentQuestion}
              responses={responses}
              markedForReview={markedForReview}
              onResponseChange={updateResponse}
              onToggleMark={toggleMark}
            />
          </section>
        </div>

        <FRQFooter
          testName={testName}
          currentFrqIndex={currentQuestionIndex}
          totalFrqs={questions.length}
          questionParts={questionParts}
          onJumpToPart={jumpToPart}
          onPrevious={() => {
            setCurrentQuestionIndex((currentIndex) =>
              Math.max(currentIndex - 1, 0),
            );
          }}
          onNext={handleNext}
          onJumpToFrq={(index) => {
            setCurrentQuestionIndex(index);
            setShowReviewPage(false);
          }}
        />
      </section>
    </main>
  );
};

export default FRQTestRenderer;
