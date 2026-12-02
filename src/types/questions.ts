import type { CalculatorPermission } from "@/lib/calculator";

export interface QuestionFile {
  key: string;
  url?: string;
  name: string;
  id?: string;
  alt?: string;
  order?: number;
}

export interface QuestionInput {
  value: string;
  files: QuestionFile[];
}

export interface Option {
  value: QuestionInput;
  id: string;
}

export interface QuestionFormat {
  /** Stable identity within its source; versioned separately for analytics. */
  analyticsId?: string;
  /** Optional author-supplied skill tag shown in analytics question details. */
  skill?: string;
  question: QuestionInput; // What the question is
  type: "mcq" | "multi-answer" | "frq"; // Type of question - mcq (1 choice), multi-answer (multiple choices), or frq (free response)
  options: Option[]; // Answer options (used for mcq/multi-answer; ignored for frq)
  answers: string[]; // 1-based positions of the correct options, as typed in the editor ("5" = Option 5), not option ids; map them with correctOptionIds in @/lib/questionAnswers (used for mcq/multi-answer; ignored for frq - the explanation holds the sample answer)
  explanation: QuestionInput; // Explanation of the question
  content: QuestionInput; // Leftside content to be shown for test renderer
  bookmarked?: boolean; // for test renderer
  topic: string;
  /** Per-question calculator override; "inherit" or absent defers to the set/course default. */
  calculatorOverride?: CalculatorPermission;
}

export interface Props {
  questions: QuestionFormat[];
  setQuestions: (questions: QuestionFormat[]) => void;
}
