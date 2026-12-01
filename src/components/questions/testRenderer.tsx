"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Calculator, Check, X } from "lucide-react";
import Header from "./digital-testing/Header";
import QuestionPanel from "./digital-testing/QuestionPanel";
import Footer from "./digital-testing/Footer";
import type { QuestionFormat } from "@/types/questions";
import type { ReferenceSheet } from "@/types/firestore";
import { RenderContent } from "../../components/article-creator/custom_questions/RenderAdvancedTextbox";
import Highlighter, { type Highlight } from "./digital-testing/Highlighter";
import ReviewPage, { isQuestionCorrect } from "./digital-testing/ReviewPage";
import CompletionPage from "./digital-testing/CompletionPage";
import CalculatorPanel from "./CalculatorPanel";
import {
  resolveCalculatorPermission,
  type CalculatorPermission,
  type CalculatorType,
} from "@/lib/calculator";
import SaveButton from "@/components/subject/save-button";
import { reportWithRetry } from "@/lib/gamification/notifyActivityFailure";
import { reportMcqTest } from "@/lib/gamification/reportActivity";
import { auth } from "@/lib/firebase";
import { useTestAutosave } from "@/components/hooks/useTestAutosave";
import type { McqTestState } from "@/types/dashboard";
import type { Timestamp } from "firebase/firestore";
import { toast } from "sonner";
import clsx from "clsx";
import { cn } from "@/lib/utils";
import "katex/dist/katex.min.css";
import { useQuestionAnalytics } from "@/components/hooks/useQuestionAnalytics";
import { recordQuestionAttempt } from "@/lib/analytics/client";

interface Props {
  inputQuestions: QuestionFormat[];
  time: number;
  adminMode?: boolean;
  /** Shows a "Check answer" button on each question. */
  allowCheckAnswer?: boolean;
  directions?: string;
  testName: string;
  /** Enables the Save button. Omitted in admin previews. */
  testId?: string;
  calculatorCourseDefault?: CalculatorPermission;
  calculatorDefault?: CalculatorPermission;
  calculatorType?: CalculatorType;
  /** Whether this test has a reference sheet assigned, regardless of whether it loaded. */
  referenceSheetEnabled?: boolean;
  /** The resolved sheet, or null if enabled but unavailable (deleted, fetch error). */
  referenceSheet?: ReferenceSheet | null;
  /** Where this test lives; when set, a finished test counts toward the streak. */
  attemptSource?: { subject: string; unitId: string; testId: string };
  /** Question to open on (0-based); out-of-range values open the first. */
  initialQuestionIndex?: number;
  /** A save to pick the test back up from, already checked with `resumeTest`. */
  resume?: { state: McqTestState; startedAt: Timestamp };
  /** False when an earlier save couldn't be read: saving now could overwrite it. */
  saveProgress?: boolean;
}

const initialQuestions: QuestionFormat[] = [
  {
    question: { value: "What is the capital of France?", files: [] },
    type: "mcq",
    options: [
      { id: "1", value: { value: "Paris", files: [] } },
      { id: "2", value: { value: "London", files: [] } },
      { id: "3", value: { value: "Rome", files: [] } },
      { id: "4", value: { value: "Berlin", files: [] } },
    ],
    answers: ["1"],
    explanation: { value: "Paris is the capital city of France.", files: [] },
    content: {
      value:
        "Paris is the capital city of France. (EXAMPLE article or document)",
      files: [],
    },
    bookmarked: false,
    topic: "1.1",
  },
  {
    question: { value: "What is the capital of Japan?", files: [] },
    type: "mcq",
    options: [
      { id: "1", value: { value: "Tokyo", files: [] } },
      { id: "2", value: { value: "Kyoto", files: [] } },
      { id: "3", value: { value: "Osaka", files: [] } },
      { id: "4", value: { value: "Hiroshima", files: [] } },
    ],
    answers: ["1"],
    explanation: { value: "Tokyo is the capital city of Japan.", files: [] },
    content: {
      value:
        "Tokyo is the capital city of Japan. (EXAMPLE article or document)",
      files: [],
    },
    bookmarked: false,
    topic: "1.2",
  },
];

export default function DigitalTestingPage({
  time,
  inputQuestions,
  adminMode = false,
  allowCheckAnswer = false,
  directions,
  testName,
  testId,
  calculatorCourseDefault,
  calculatorDefault,
  calculatorType = "graphing",
  referenceSheetEnabled = false,
  referenceSheet,
  attemptSource,
  initialQuestionIndex = 0,
  resume,
  saveProgress = true,
}: Props) {
  const [questions, setQuestions] = useState<QuestionFormat[]>(
    inputQuestions || initialQuestions,
  );
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(
    resume
      ? resume.state.currentIndex
      : initialQuestionIndex > 0 && initialQuestionIndex < questions.length
        ? initialQuestionIndex
        : 0,
  );
  const [selectedAnswers, setSelectedAnswers] = useState<
    Record<number, string[]>
  >(resume?.state.answers ?? {});
  // A test picked back up counts down from the time it had left.
  const startingSeconds = resume?.state.secondsRemaining ?? time * 60;
  // Questions whose answer has been checked. Their answer is locked in and
  // shown as right or wrong, as if the test were already submitted. Saved
  // with the test, so a reload can't unlock an answer once it's been checked.
  const [checked, setChecked] = useState<Record<number, boolean>>(() =>
    Object.fromEntries(
      (resume?.state.checked ?? []).map((index) => [index, true]),
    ),
  );
  const checkedList = useMemo(
    () =>
      Object.keys(checked)
        .map(Number)
        .filter((index) => checked[index])
        .sort((a, b) => a - b),
    [checked],
  );

  // The test as it stands, for the autosave. Kept in a ref so the countdown
  // updating it every second doesn't re-render the test.
  const progress = useRef<McqTestState>({
    answers: selectedAnswers,
    currentIndex: currentQuestionIndex,
    secondsRemaining: startingSeconds,
    checked: checkedList,
  });
  useEffect(() => {
    progress.current = {
      ...progress.current,
      answers: selectedAnswers,
      currentIndex: currentQuestionIndex,
      checked: checkedList,
    };
  }, [selectedAnswers, currentQuestionIndex, checkedList]);
  const recordTimeLeft = useCallback((secondsRemaining: number) => {
    progress.current = { ...progress.current, secondsRemaining };
  }, []);
  const savingProgress = !adminMode && saveProgress && !!attemptSource;
  const autosave = useTestAutosave(
    savingProgress ? attemptSource : undefined,
    testName,
    progress,
    resume?.startedAt,
  );
  // A checked answer is saved straight away rather than on the next tick, so
  // reloading right after checking can't bring back an unlocked answer.
  const savedCheckCount = useRef(checkedList.length);
  useEffect(() => {
    if (checkedList.length > savedCheckCount.current) autosave.saveNow();
    savedCheckCount.current = checkedList.length;
  }, [checkedList, autosave]);

  // A test that opens where the student left it says so, so the answers
  // already filled in and the shorter timer aren't a surprise.
  useEffect(() => {
    if (!resume) return;
    const { currentIndex, secondsRemaining } = resume.state;
    toast.info(
      secondsRemaining > 0
        ? `Picked up where you left off: question ${currentIndex + 1}, ${Math.max(1, Math.round(secondsRemaining / 60))} min left.`
        : "Time ran out on this test, so your saved answers were submitted.",
      { id: "test-resumed" },
    );
  }, [resume]);

  const [contentHighlights, setContentHighlights] = useState<Highlight[][]>(
    initialQuestions.map(() => []),
  );

  const [showEliminationTools, setShowEliminationTools] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const currentChecked = !!checked[currentQuestionIndex];
  const [showReviewPage, setShowReviewPage] = useState(false);
  const [showCompletionPage, setShowCompletionPage] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const [analyticsPaused, setAnalyticsPaused] = useState(true);
  const analyticsSource =
    attemptSource && !adminMode
      ? {
          kind: "mcq" as const,
          subject: attemptSource.subject,
          unitId: attemptSource.unitId,
          id: attemptSource.testId,
        }
      : undefined;
  const analytics = useQuestionAnalytics(
    analyticsSource,
    String(currentQuestionIndex),
    !submitted && !showReviewPage && !analyticsPaused && !currentChecked,
    resume?.state.activeMs,
  );
  const readAnalyticsTime = analytics.snapshot;
  const analyticsEnabled = !!analyticsSource;
  useEffect(() => {
    if (!analyticsEnabled) return;
    const saveTiming = () => {
      progress.current.activeMs = readAnalyticsTime();
    };
    const interval = window.setInterval(saveTiming, 1000);
    return () => {
      saveTiming();
      clearInterval(interval);
    };
  }, [readAnalyticsTime, analyticsEnabled]);
  const calculatorButtonRef = useRef<HTMLButtonElement>(null);

  const calculatorAllowed = resolveCalculatorPermission(
    calculatorCourseDefault,
    calculatorDefault,
    questions[currentQuestionIndex]?.calculatorOverride,
  );

  // Moving to a question where the calculator isn't allowed force-closes the
  // panel, which unmounts its iframe and discards whatever state it held —
  // the simplest way to guarantee a student can't carry a live calculator
  // into a question it's not permitted on.
  useEffect(() => {
    if (!calculatorAllowed) setShowCalculator(false);
  }, [calculatorAllowed]);

  useEffect(() => {
    setQuestions(inputQuestions);
  }, [inputQuestions]);

  const handleSetSubmitted = (value: boolean) => {
    // Header unmounts while the completion page is up, so continuing on to the
    // results remounts it with a fresh countdown. Ignore repeat submits so that
    // restarted timer can't drag the user back to the completion page.
    if (value && submitted) return;
    setSubmitted(value);
    if (value && !adminMode) {
      const times = analytics.stop();
      void recordQuestionAttempt({
        source: analyticsSource,
        questions,
        answers: selectedAnswers,
        times,
        attemptId: crypto.randomUUID(),
      });
      setShowCompletionPage(true);
      // A submitted test isn't in progress any more.
      autosave.finish();
      // The results are already on screen; a failed XP save offers a retry.
      const uid = auth.currentUser?.uid;
      // A signed-out visitor has no streak or XP to add to.
      if (attemptSource && uid) {
        reportWithRetry(
          () => reportMcqTest({ ...attemptSource, answers: selectedAnswers }),
          "Error recording MCQ test:",
          `xp-mcq-${attemptSource.subject}-${attemptSource.unitId}-${attemptSource.testId}`,
          uid,
        );
      }
    }
  };

  // Track highlights for all --- uses index as key to corrospond to question, and array to hold highlights (might need to move to Highlighter file)
  const handleContentHighlights = (newHighlights: Highlight[]) => {
    const updatedHighlights = [...contentHighlights];
    updatedHighlights[currentQuestionIndex] = newHighlights;
    setContentHighlights(updatedHighlights);
  };

  const toggleBookmark = () => {
    const updatedQuestions = [...questions];
    if (updatedQuestions[currentQuestionIndex]) {
      updatedQuestions[currentQuestionIndex] = {
        ...updatedQuestions[currentQuestionIndex],
        bookmarked: !updatedQuestions[currentQuestionIndex].bookmarked,
      };
      setQuestions(updatedQuestions);
    }
    setQuestions(updatedQuestions);
  };

  const handleSelectAnswer = (optionId: string) => {
    if (currentChecked) return;
    setSelectedAnswers((prev) => ({
      ...prev,
      [currentQuestionIndex]:
        questions[currentQuestionIndex]!.type === "mcq"
          ? [optionId]
          : prev[currentQuestionIndex]?.includes(optionId)
            ? prev[currentQuestionIndex].filter((id) => id !== optionId)
            : [...(prev[currentQuestionIndex] ?? []), optionId],
    }));
  };

  const currentQuestion = questions[currentQuestionIndex];
  const checkedCorrect =
    currentChecked &&
    !!currentQuestion &&
    isQuestionCorrect(
      currentQuestion,
      selectedAnswers[currentQuestionIndex] ?? [],
    );

  if (showCompletionPage && !adminMode) {
    return (
      <CompletionPage
        onContinue={() => {
          setShowCompletionPage(false);
          setShowReviewPage(true);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col">
      {!adminMode && (
        <Header
          setSubmitted={handleSetSubmitted}
          submitted={submitted}
          timeRemaining={startingSeconds}
          onTimeChange={recordTimeLeft}
          onAnalyticsPauseChange={setAnalyticsPaused}
          progressSaved={savingProgress && auth.currentUser !== null}
          directions={directions}
          referenceSheetEnabled={referenceSheetEnabled}
          referenceSheet={referenceSheet}
        />
      )}
      {showReviewPage ? (
        <ReviewPage
          goToQuestion={setCurrentQuestionIndex}
          currentQuestionIndex={currentQuestionIndex}
          questions={questions}
          selectedAnswers={selectedAnswers}
          setShowReviewPage={setShowReviewPage}
          submitted={submitted}
        />
      ) : (
        <div className="flex flex-1 overflow-hidden pt-8">
          {/* If there isn't content on the left, don't show left panel */}
          {questions.length > 0 &&
            (questions[currentQuestionIndex]!.content.value.trim() ||
              questions[currentQuestionIndex]!.content.files.length > 0) && (
              <div className="mr-5 h-[calc(100vh-170px)] flex-1 overflow-y-auto border-2 border-gray-300 px-4 py-2">
                <Highlighter
                  questionIndex={currentQuestionIndex}
                  highlights={contentHighlights[currentQuestionIndex]!}
                  onUpdateHighlights={handleContentHighlights}
                >
                  <RenderContent
                    content={questions[currentQuestionIndex]!.content}
                    origin="content"
                  />
                </Highlighter>
              </div>
            )}
          <div
            className={cn(
              "flex h-[calc(100vh-170px)] flex-1 flex-col overflow-y-auto p-5",
              questions.length > 0 &&
                !(
                  questions[currentQuestionIndex]!.content.value.trim() ||
                  questions[currentQuestionIndex]!.content.files.length > 0
                ) &&
                "mx-auto max-w-4xl",
            )}
          >
            {!submitted && !calculatorAllowed && (
              <div
                role="status"
                aria-label="No calculator allowed"
                className="flex min-h-10 items-center justify-center gap-2 bg-[#e7b0d1] px-4 py-2 text-center text-sm font-bold uppercase tracking-wide text-gray-900"
              >
                <Calculator size={17} strokeWidth={2.5} aria-hidden="true" />
                <span>No calculator allowed</span>
              </div>
            )}
            <div className="flex h-9 items-center gap-2 bg-gray-200">
              <p className="flex h-full items-center bg-black px-3.5 text-lg font-bold tabular-nums text-white">
                {currentQuestionIndex + 1}
              </p>

              {!submitted ? (
                <button className="flex" onClick={toggleBookmark}>
                  {questions.length > 0 &&
                  questions[currentQuestionIndex]!.bookmarked ? (
                    <>
                      <Bookmark className="mr-1 fill-black" /> Bookmarked
                    </>
                  ) : (
                    <>
                      <Bookmark className="mr-1 fill-white" /> Mark for Review
                    </>
                  )}
                </button>
              ) : isQuestionCorrect(
                  questions[currentQuestionIndex]!,
                  selectedAnswers[currentQuestionIndex] ?? [],
                ) ? (
                <Check className="stroke-green-500 stroke-[3px]" />
              ) : (
                <X className="stroke-red-500 stroke-[3px]" />
              )}

              {testId && !adminMode && questions.length > 0 && (
                <SaveButton
                  key={currentQuestionIndex}
                  id={`test_${testId}_${currentQuestionIndex}`}
                  kind="question"
                  questionIndex={currentQuestionIndex}
                  title={`${testName} – Question ${currentQuestionIndex + 1}`}
                  className="py-0.5"
                />
              )}

              {submitted && questions[currentQuestionIndex]!.topic && (
                <span className="ml-auto pr-2">
                  Topic: {questions[currentQuestionIndex]!.topic}
                </span>
              )}

              {!submitted && (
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
                  className={cn(
                    "ml-auto flex items-center gap-1 p-1",
                    !calculatorAllowed && "cursor-not-allowed text-gray-400",
                  )}
                  title={
                    calculatorAllowed
                      ? "Open calculator"
                      : "Calculator not permitted for this question"
                  }
                >
                  <Calculator size={22} />
                </button>
              )}

              {!submitted && (
                <button
                  onClick={() => setShowEliminationTools(!showEliminationTools)}
                  className="p-1"
                  title="Eliminate options"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="25"
                    height="25"
                    viewBox="0 0 20 20"
                    fill="none"
                  >
                    <rect
                      className={clsx(showEliminationTools && "fill-white")}
                      x="1"
                      y="1"
                      width="18"
                      height="18"
                      rx="2"
                      ry="2"
                      stroke="#000"
                      strokeWidth="1"
                    />
                    <text
                      x="2"
                      y="13"
                      fontFamily="Arial, sans-serif"
                      fontSize="7"
                      fontWeight="bold"
                      fill="#000"
                    >
                      ABC
                    </text>
                    <line
                      x1="3"
                      y1="3"
                      x2="17"
                      y2="17"
                      stroke="#000"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              )}
            </div>
            <QuestionPanel
              showEliminationTools={showEliminationTools}
              questionInstance={questions[currentQuestionIndex]}
              selectedAnswers={selectedAnswers[currentQuestionIndex] ?? []}
              onSelectAnswer={handleSelectAnswer}
              currentQuestionIndex={currentQuestionIndex}
              questionsLength={questions.length}
              submitted={submitted || currentChecked}
            />
            {allowCheckAnswer &&
              !submitted &&
              currentQuestion?.type !== "frq" &&
              (currentChecked ? (
                <p
                  role="status"
                  className={cn(
                    "mt-4 font-semibold",
                    checkedCorrect ? "text-green-700" : "text-red-700",
                  )}
                >
                  {checkedCorrect
                    ? "Correct!"
                    : "Not quite. The right answer has a check mark."}
                </p>
              ) : (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setChecked((prev) => ({
                        ...prev,
                        [currentQuestionIndex]: true,
                      }))
                    }
                    disabled={!selectedAnswers[currentQuestionIndex]?.length}
                    className="rounded-full border-2 border-black px-4 py-1 font-semibold transition-colors hover:bg-gray-200 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                  >
                    Check answer
                  </button>
                  <span className="text-sm text-gray-600">
                    This locks in your answer.
                  </span>
                </div>
              ))}
          </div>
        </div>
      )}
      <Footer
        goToQuestion={setCurrentQuestionIndex}
        currentQuestionIndex={currentQuestionIndex}
        setCurrentQuestionIndex={setCurrentQuestionIndex}
        questions={questions}
        selectedAnswers={selectedAnswers}
        setShowReviewPage={setShowReviewPage}
        showReviewPage={showReviewPage}
        setSubmitted={handleSetSubmitted}
        submitted={submitted}
        adminMode={adminMode}
        testName={testName}
      />
      <CalculatorPanel
        open={showCalculator && calculatorAllowed}
        onOpenChange={setShowCalculator}
        calculatorType={calculatorType}
        triggerRef={calculatorButtonRef}
      />
    </div>
  );
}
