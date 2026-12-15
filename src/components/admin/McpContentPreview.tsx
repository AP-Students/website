"use client";
import { Component, useState, type ReactNode } from "react";
import type { OutputData } from "@editorjs/editorjs";
import type { QuestionFormat, QuestionInput } from "@/types/questions";
import type { FRQTemplate } from "@/types/frq";
import Renderer from "@/components/article-creator/Renderer";
import { RenderContent } from "@/components/article-creator/custom_questions/RenderAdvancedTextbox";
import TestRenderer from "@/components/questions/testRenderer";
import type { CalculatorPermission, CalculatorType } from "@/lib/calculator";
import { correctOptionIds } from "@/lib/questionAnswers";

export class McpPreviewBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p data-mcp-render-failed>
        Part of this revision could not render. Review its saved structure;
        publication remains your choice.
      </p>
    ) : (
      this.props.children
    );
  }
}

function Field({
  value,
  pointer,
}: {
  value?: QuestionInput | string;
  pointer: string;
}) {
  const content = typeof value === "string" ? { value, files: [] } : value;
  return (
    <div className="min-w-0 max-w-full flex-1" data-mcp-field={pointer} data-mcp-expected={content?.value ?? ""}>
      {content && <RenderContent content={content} />}
    </div>
  );
}
function Question({
  question,
  index,
  pointer = `/questions/${index}`,
}: {
  question: QuestionFormat;
  index: number;
  pointer?: string;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const correct = correctOptionIds(
    question.options ?? [],
    question.answers ?? [],
  );
  return (
    <section
      className="space-y-3 rounded-xl border p-5"
      data-mcp-question={index}
    >
      <h3 className="font-semibold">Question {index + 1}</h3>
      <Field value={question.content} pointer={`${pointer}/content/value`} />
      <Field value={question.question} pointer={`${pointer}/question/value`} />
      {question.options?.map((option, i) => (
        <button
          type="button"
          key={option.id}
          aria-pressed={chosen === option.id}
          onClick={() => setChosen(option.id)}
          className={`flex w-full items-start gap-3 rounded border p-3 text-left ${chosen === option.id ? "border-orange-500 bg-orange-50" : ""}`}
        >
          <span>{String.fromCharCode(65 + i)}.</span>
          {correct.includes(option.id) && (
            <span aria-label="Correct answer">✓</span>
          )}
          <Field
            value={option.value}
            pointer={`${pointer}/options/${i}/value/value`}
          />
        </button>
      ))}
      <div className="border-t pt-3">
        <h4 className="font-medium">Explanation</h4>
        <Field
          value={question.explanation}
          pointer={`${pointer}/explanation/value`}
        />
      </div>
    </section>
  );
}
export function McpContentPreview({
  contentType,
  content,
}: {
  contentType: string;
  content: unknown;
}) {
  if (contentType === "chapter")
    return <Renderer content={content as OutputData} diagnostics />;
  if (contentType === "test") {
    const test = content as {
      directions: string;
      questions: QuestionFormat[];
      time: number;
      name?: string;
      calculatorDefault?: CalculatorPermission;
      calculatorType?: CalculatorType;
    };
    return (
      <div className="space-y-5">
        <p>
          Time limit: {test.time} seconds · Calculator:{" "}
          {test.calculatorDefault ?? "inherit"}
        </p>
        <details>
          <summary>Assessment preview</summary>
          <TestRenderer
            inputQuestions={test.questions}
            time={test.time / 60}
            testName={test.name ?? "Assessment preview"}
            directions={test.directions}
            adminMode
            calculatorDefault={test.calculatorDefault}
            calculatorType={test.calculatorType}
          />
        </details>
        <Field value={test.directions} pointer="/directions" />
        {test.questions.map((question, index) => (
          <Question key={index} question={question} index={index} />
        ))}
      </div>
    );
  }
  const frq = content as FRQTemplate;
  return (
    <div className="space-y-5">
      <Field
        value={{ value: frq.directions, files: frq.directionsFiles ?? [] }}
        pointer="/directions"
      />
      {frq.questions.map((question, i) => (
        <section
          key={question.id}
          data-mcp-question={i}
          className="space-y-4 rounded-xl border p-5"
        >
          <h3 className="font-semibold">Question {i + 1}</h3>
          <Field
            value={{
              value: question.stimulus ?? "",
              files: question.stimulusFiles ?? [],
            }}
            pointer={`/questions/${i}/stimulus`}
          />
          {question.parts.map((part, j) => (
            <div key={part.id}>
              <h4 className="font-medium">{part.title}</h4>
              <Field
                value={{
                  value: part.prompt ?? "",
                  files: part.promptFiles ?? [],
                }}
                pointer={`/questions/${i}/parts/${j}/prompt`}
              />
              {part.criteria?.map((criterion, k) => (
                <div key={criterion.id}>
                  <span>{criterion.points} points</span>
                  <Field
                    value={{
                      value: criterion.description,
                      files: criterion.descriptionFiles ?? [],
                    }}
                    pointer={`/questions/${i}/parts/${j}/criteria/${k}/description`}
                  />
                </div>
              ))}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export function ArticleQuestionReview({ content }: { content: unknown }) {
  const article = content as OutputData;
  const questions = article.blocks.flatMap((block, blockIndex) =>
    block.type === "questionsAddCard"
      ? (block.data as { questions: QuestionFormat[] }).questions.map(
          (question, questionIndex) => ({
            question,
            pointer: `/blocks/${blockIndex}/data/questions/${questionIndex}`,
          }),
        )
      : [],
  );
  return questions.length ? (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">All practice questions</h2>
      {questions.map(({ question, pointer }, index) => (
        <Question
          key={pointer}
          question={question}
          index={index}
          pointer={pointer}
        />
      ))}
    </section>
  ) : null;
}
