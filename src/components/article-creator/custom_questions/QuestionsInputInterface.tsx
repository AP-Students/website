"use client";

import React, { useEffect, useState } from "react";
import type { QuestionFormat } from "@/types/questions";
import { withQuestionIds } from "@/lib/analytics/model";
import {
  Trash,
  CirclePlus,
  ChevronDown,
  ChevronUp,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import AdvancedTextbox from "./AdvancedTextbox";
import { Input } from "@/components/ui/input";
import { richTextToPlainText } from "./richText";
import {
  answersAfterOptionRemoved,
  missingOptionPositions,
} from "@/lib/questionAnswers";

interface Props {
  questions: QuestionFormat[];
  setQuestions: (questions: QuestionFormat[]) => void;
  testRenderer?: boolean;
  setUnsavedChanges?: (unsavedChanges: boolean) => void;
}

const QuestionsInputInterface: React.FC<Props> = ({
  questions,
  setQuestions,
  testRenderer = false,
  setUnsavedChanges,
}) => {
  const [error, setError] = useState<string>("");
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [collapsed, setCollapsed] = useState<boolean[]>([]);
  useEffect(() => {
    if (
      questions.some((q) => !q.analyticsId) ||
      new Set(questions.map((q) => q.analyticsId)).size !== questions.length
    )
      setQuestions(withQuestionIds(questions));
  }, [questions, setQuestions]);

  useEffect(() => {
    if (collapsed.length === 0 && questions.length > 0) {
      setCollapsed(Array(questions.length).fill(true));
    }
  }, [collapsed.length, questions]);

  const toggleCollapse = (index: number) => {
    setCollapsed((prev) => {
      const newCollapsed = [...prev];
      if (newCollapsed[index]) {
        newCollapsed.fill(true);
      }
      newCollapsed[index] = !newCollapsed[index];
      return newCollapsed;
    });
  };

  const addQuestion = () => {
    setQuestions([
      ...questions,
      {
        analyticsId: crypto.randomUUID(),
        question: {
          value: "",
          files: [],
        },
        type: "mcq",
        options: [
          {
            value: {
              value: "",
              files: [],
            },
            id: "1",
          },
          { value: { value: "", files: [] }, id: "2" },
          { value: { value: "", files: [] }, id: "3" },
          { value: { value: "", files: [] }, id: "4" },
        ],
        answers: [""],
        explanation: {
          value: "",
          files: [],
        },
        content: {
          value: "",
          files: [],
        },
        bookmarked: false,
        topic: "",
      },
    ]);

    // Ensure new question starts as expanded and collapse all other questions
    setCollapsed((prev) => [...prev].fill(true).concat(false));
    setUnsavedChanges?.(true);
  };

  const removeQuestion = (index: number) => {
    const newQuestions = questions.filter((_, i) => i !== index);
    setQuestions(newQuestions);
    setError("");
    setCollapsed((prev) => prev.filter((_, i) => i !== index));
    setCurrentQuestionIndex(Math.max(0, currentQuestionIndex - 1));
    setUnsavedChanges?.(true);
  };

  const updateQuestion = (index: number, updatedQuestion: QuestionFormat) => {
    const newQuestions = [...questions];
    newQuestions[index] = updatedQuestion;
    setQuestions(newQuestions);
    setUnsavedChanges?.(true);
  };

  const moveQuestionUp = (index: number) => {
    if (index === 0) return;
    const newQuestions = [...questions];
    const temp = newQuestions[index];
    newQuestions[index] = newQuestions[index - 1]!;
    newQuestions[index - 1] = temp!;
    setQuestions(newQuestions);
    setCollapsed((prev) => {
      const newCollapsed = [...prev];
      const i = newCollapsed.indexOf(false);

      if (i === index - 1 && -1 < i && i < newCollapsed.length - 1) {
        [newCollapsed[i], newCollapsed[i + 1]] = [
          newCollapsed[i + 1]!,
          newCollapsed[i]!,
        ];
      } else if (i === index && 0 < i && i < newCollapsed.length) {
        [newCollapsed[i], newCollapsed[i - 1]] = [
          newCollapsed[i - 1]!,
          newCollapsed[i]!,
        ];
      }
      return newCollapsed;
    });
    setUnsavedChanges?.(true);
  };

  const moveQuestionDown = (index: number) => {
    if (index === questions.length - 1) return;
    const newQuestions = [...questions];
    const temp = newQuestions[index];
    newQuestions[index] = newQuestions[index + 1]!;
    newQuestions[index + 1] = temp!;
    setQuestions(newQuestions);
    setCollapsed((prev) => {
      const newCollapsed = [...prev];
      const i = newCollapsed.indexOf(false);

      if (i === index + 1 && 0 < i && i < newCollapsed.length) {
        [newCollapsed[i], newCollapsed[i - 1]] = [
          newCollapsed[i - 1]!,
          newCollapsed[i]!,
        ];
      } else if (i === index && -1 < i && i < newCollapsed.length - 1) {
        [newCollapsed[i], newCollapsed[i + 1]] = [
          newCollapsed[i + 1]!,
          newCollapsed[i]!,
        ];
      }
      return newCollapsed;
    });
    setUnsavedChanges?.(true);
  };

  const addOption = (qIndex: number) => {
    const newQuestions = [...questions];
    const newOptions = [
      ...newQuestions[qIndex]!.options,
      {
        value: {
          value: "",
          files: [],
        },
        id: Date.now().toString(),
      },
    ];
    newQuestions[qIndex]!.options = newOptions;
    setQuestions(newQuestions);
    setUnsavedChanges?.(true);
  };

  const deleteOption = (qIndex: number, oIndex: number) => {
    const newQuestions = [...questions];
    const question = newQuestions[qIndex]!;
    newQuestions[qIndex] = {
      ...question,
      options: question.options.filter((_, index) => index !== oIndex),
      // Answers are option positions, so shift them to stay on the same options.
      answers: answersAfterOptionRemoved(question.answers, oIndex),
    };
    setQuestions(newQuestions);
    setUnsavedChanges?.(true);
  };

  // Checked on every render, not only on typing, so adding or deleting an
  // option updates it straight away.
  const missingOptionMessage = (question: QuestionFormat) => {
    const optionCount = question.options.length;
    const missing = missingOptionPositions(question.answers, optionCount);
    if (missing.length === 0) return null;
    return `There is no Option ${missing.join(" or ")}. This question has ${optionCount} option${optionCount === 1 ? "" : "s"}.`;
  };

  const validateCorrectAnswer = (
    value: string,
    type: QuestionFormat["type"],
  ) => {
    let errorMessage = "";
    if (type === "frq") {
      setError("");
      return true;
    }
    if (type === "mcq") {
      if (!/^\d$/.test(value)) {
        errorMessage = "Only a single number is allowed for MCQ. (e.g. 1)";
      }
    } else {
      if (!/^\d(,\d){0,7}$/.test(value) || value.length > 8) {
        errorMessage =
          "Only numbers separated by commas are allowed, max correct questions is 4. (e.g. 1,2,4)";
      }
    }
    setError(errorMessage);
    return errorMessage === "";
  };

  return (
    <div className="grid gap-3">
      {questions.map((questionInstance, qIndex) => (
        <div
          key={qIndex}
          className="overflow-hidden rounded border border-black p-2 shadow"
        >
          <div className="flex">
            <button
              onClick={() => moveQuestionUp(qIndex)}
              title="Move question up"
            >
              <ArrowUp className="shrink-0 hover:bg-gray-200" />
            </button>
            <button
              onClick={() => moveQuestionDown(qIndex)}
              title="Move question down"
            >
              <ArrowDown className="shrink-0 hover:bg-gray-200" />
            </button>
            <button
              onClick={() => toggleCollapse(qIndex)}
              className="ml-2 flex grow justify-between gap-3 overflow-hidden hover:underline"
            >
              <span className="shrink-0 font-bold">Question {qIndex + 1}</span>
              <span className="overflow-hidden text-ellipsis text-nowrap opacity-75">
                {richTextToPlainText(questionInstance.question.value)}
              </span>
              <span className="shrink-0">
                {collapsed[qIndex] ? <ChevronDown /> : <ChevronUp />}
              </span>
            </button>
          </div>
          {!collapsed[qIndex] && (
            <div>
              {testRenderer && (
                <div className="my-4">
                  <label>Content:</label>
                  <AdvancedTextbox
                    questions={questions}
                    setQuestions={setQuestions}
                    setUnsavedChanges={setUnsavedChanges}
                    origin={"content"}
                    qIndex={qIndex}
                  />
                </div>
              )}

              <div>
                <label>Question:</label>
                <AdvancedTextbox
                  questions={questions}
                  setQuestions={setQuestions}
                  setUnsavedChanges={setUnsavedChanges}
                  origin={"question"}
                  qIndex={qIndex}
                />
              </div>

              {questionInstance.type !== "frq" && (
                <div className="my-4">
                  <span className="text-lg font-bold">Options</span>
                  {questionInstance.options.map((option, oIndex) => (
                    <div key={oIndex} className="mb-2 min-w-full">
                      <div className="flex justify-between">
                        Option {oIndex + 1}
                        <button
                          type="button"
                          onClick={() => deleteOption(qIndex, oIndex)}
                          className="text-red-500 hover:text-red-600"
                        >
                          <Trash size={20} />
                        </button>
                      </div>
                      <AdvancedTextbox
                        questions={questions}
                        setQuestions={setQuestions}
                        setUnsavedChanges={setUnsavedChanges}
                        origin={"option"}
                        qIndex={qIndex}
                        oIndex={oIndex}
                        placeholder="Enter option here..."
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => addOption(qIndex)}
                    className="flex items-center text-green-500 hover:text-green-600"
                  >
                    Add option <CirclePlus className="ml-1 size-5" />
                  </button>
                </div>
              )}

              <div className="my-4 flex justify-between gap-2">
                {questionInstance.type !== "frq" && (
                  <div className="max-w-48">
                    <label htmlFor="correctAnswer">Correct answer(s)</label>
                    <Input
                      id="correctAnswer"
                      type="text"
                      value={questionInstance.answers.join(",")}
                      placeholder={
                        questionInstance.type === "mcq"
                          ? "Example: 1"
                          : "Example: 1,3"
                      }
                      onChange={(e) => {
                        const inputValue = e.target.value;
                        const correctAnswers = inputValue
                          .split(",")
                          .map((answer) => answer.trim());
                        updateQuestion(qIndex, {
                          ...questionInstance,
                          answers: correctAnswers,
                        });
                        validateCorrectAnswer(
                          inputValue,
                          questionInstance.type,
                        );
                      }}
                    />
                    {error && <div className="text-red-500">{error}</div>}
                    {missingOptionMessage(questionInstance) && (
                      <div className="text-red-500">
                        {missingOptionMessage(questionInstance)}
                      </div>
                    )}
                  </div>
                )}
                <div>
                  <label htmlFor="topic">Topic</label>
                  <Input
                    id="topic"
                    type="text"
                    value={questionInstance.topic ?? ""}
                    placeholder="1.1"
                    onChange={(e) => {
                      updateQuestion(qIndex, {
                        ...questionInstance,
                        topic: e.target.value,
                      });
                    }}
                    className="w-fit grow"
                  />
                </div>
                <div>
                  <label htmlFor={`calculator-override-${qIndex}`}>
                    Calculator
                  </label>
                  <select
                    id={`calculator-override-${qIndex}`}
                    className="w-fit rounded border p-1.5 text-sm"
                    value={questionInstance.calculatorOverride ?? "inherit"}
                    onChange={(e) => {
                      updateQuestion(qIndex, {
                        ...questionInstance,
                        calculatorOverride: e.target
                          .value as QuestionFormat["calculatorOverride"],
                      });
                    }}
                  >
                    <option value="inherit">Inherit from test</option>
                    <option value="allowed">Allowed</option>
                    <option value="not-allowed">Not allowed</option>
                  </select>
                </div>
              </div>

              <div className="my-4">
                <label>
                  {questionInstance.type === "frq"
                    ? "Sample answer (shown to the learner after they submit)"
                    : "Explanation (optional)"}
                </label>
                <AdvancedTextbox
                  questions={questions}
                  setQuestions={setQuestions}
                  setUnsavedChanges={setUnsavedChanges}
                  origin={"explanation"}
                  qIndex={qIndex}
                  placeholder={
                    questionInstance.type === "frq"
                      ? "Enter the model/sample answer here..."
                      : "Explain the answer here..."
                  }
                />
              </div>

              <div className="flex items-center gap-2">
                <label>Question type:</label>
                <select
                  value={questionInstance.type}
                  onChange={(e) =>
                    updateQuestion(qIndex, {
                      ...questionInstance,
                      type: e.target.value as QuestionFormat["type"],
                    })
                  }
                  className="rounded-md border border-gray-300 bg-gray-50 p-2"
                >
                  <option value="mcq">MCQ</option>
                  <option value="multi-answer">Multi-Answer</option>
                  {/* FRQ is article-only; the digital-testing renderer can't grade/render it */}
                  {!testRenderer && <option value="frq">Free Response</option>}
                </select>

                <button
                  type="button"
                  className="ml-auto rounded border border-red-500 bg-red-500 px-2 py-1 text-white transition-colors hover:bg-white hover:text-red-500"
                  onClick={() => {
                    if (confirm("Delete this question?")) {
                      removeQuestion(qIndex);
                    }
                  }}
                >
                  Delete question
                </button>
              </div>
            </div>
          )}
        </div>
      ))}

      <button
        type="button"
        className="rounded border border-green-500 bg-green-500 px-2 py-1 text-white transition-colors hover:bg-white hover:text-green-500"
        onClick={addQuestion}
      >
        Add question
      </button>
    </div>
  );
};

export default QuestionsInputInterface;
