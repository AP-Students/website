import { useState, useEffect } from "react";
import { type QuestionFormat } from "@/types/questions";
import CheckForUnderstanding from "@/components/questions/checkForUnderstanding";
import QuizRenderer from "@/components/questions/quizRenderer";
import QuestionsInputInterface from "./QuestionsInputInterface";
import { auth } from "@/lib/firebase";
import { toast } from "sonner";

export interface ArticleQuestionContext {
  subject: string;
  unitId: string;
  chapterId: string;
}

type SubmittedAnswers = Record<number, string[]>;

async function recordArticleAnswers(
  context: ArticleQuestionContext | undefined,
  instanceId: string | undefined,
  answers: SubmittedAnswers,
) {
  const user = auth.currentUser;
  if (!context || !instanceId || !user) return;
  try {
    const token = await user.getIdToken();
    const response = await fetch("/api/activity/article-question", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ ...context, instanceId, answers }),
    });
    if (!response.ok) throw new Error("Unable to record article answers");
  } catch (error) {
    console.error("Unable to record article question answers", error);
    toast.error("Couldn't update your problems solved total. Please try again.");
  }
}

// This isn't a hook and I dont want it to be a hook; it works well anyways.
/* eslint-disable react-hooks/rules-of-hooks */
export const syncedQuestions = (instanceId: string) => {
  const storageKey = `questions_${instanceId}`;
  const [questions, setQuestions] = useState<QuestionFormat[]>(() => {
    const savedQuestions = localStorage.getItem(storageKey);
    return savedQuestions
      ? (JSON.parse(savedQuestions) as QuestionFormat[])
      : ([] as QuestionFormat[]);
  });

  // Effect to update questions when localStorage is modified via the custom event
  useEffect(() => {
    const handleStorageUpdate = () => {
      const updatedQuestions = localStorage.getItem(storageKey);
      if (updatedQuestions) {
        setQuestions(JSON.parse(updatedQuestions) as QuestionFormat[]);
      }
    };

    // Listen for custom event triggered by QuestionsAddCard
    window.addEventListener("questionsUpdated", handleStorageUpdate);

    // Clean up event listener on component unmount
    return () => {
      window.removeEventListener("questionsUpdated", handleStorageUpdate);
    };
  }, [storageKey]);

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(questions));
  }, [questions, storageKey]);

  // Clean up local storage on component unmount or page unload
  useEffect(() => {
    const handleUnload = () => {
      localStorage.removeItem(storageKey);
    };

    window.addEventListener("beforeunload", handleUnload);

    return () => {
      window.removeEventListener("beforeunload", handleUnload);
    };
  }, [storageKey]);

  return { questions, setQuestions };
};
/* eslint-enable react-hooks/rules-of-hooks */

export const QuestionsInput: React.FC<{ instanceId: string }> = ({
  instanceId,
}) => {
  const { questions, setQuestions } = syncedQuestions(instanceId);

  return (
    <div className="my-4 rounded border p-2">
      <QuestionsInputInterface
        questions={questions}
        setQuestions={setQuestions}
      />
    </div>
  );
};

export const QuestionsOutput: React.FC<{
  instanceId: string;
  activityContext?: ArticleQuestionContext;
}> = ({ instanceId, activityContext }) => {
  const { questions } = syncedQuestions(instanceId);

  return (
    <QuestionsView
      questions={questions}
      instanceId={instanceId}
      activityContext={activityContext}
    />
  );
};

/**
 * A question block as a learner sees it. The editor's preview hands it the
 * questions straight from the editor's latest output, so an edit shows up
 * without going through `localStorage`. `instanceId` names the block, which
 * is what a question's Save button stores it under.
 */
export const QuestionsView: React.FC<{
  questions: QuestionFormat[];
  instanceId?: string;
  activityContext?: ArticleQuestionContext;
}> = ({ questions, instanceId, activityContext }) => {
  const onSubmit = (answers: SubmittedAnswers) => {
    const gradedAnswers = Object.fromEntries(
      Object.entries(answers).filter(([rawIndex, selected]) => {
        const question = questions[Number(rawIndex)];
        return (
          question?.type !== "frq" &&
          selected.length > 0 &&
          selected.every((id) => id.length > 0)
        );
      }),
    );
    if (Object.keys(gradedAnswers).length > 0) {
      void recordArticleAnswers(activityContext, instanceId, gradedAnswers);
    }
  };

  return (
    <div className="mt-8">
      {questions.length === 1 ? (
        <CheckForUnderstanding
          questionInstance={questions[0]!}
          instanceId={instanceId}
          onSubmitAnswers={(answers) => onSubmit({ 0: answers })}
        />
      ) : questions.length > 1 ? (
        <QuizRenderer
          questions={questions}
          instanceId={instanceId}
          onSubmitAnswers={onSubmit}
        />
      ) : null}
    </div>
  );
};
