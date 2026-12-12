import type { Block } from "editorjs-parser";
import type { QuestionFormat, QuestionInput } from "./questions";
import type { CalculatorPermission, CalculatorType } from "@/lib/calculator";

export type Subject = {
  title: string;
  /** Explicit local publication of the otherwise staff-only porting subject. */
  isPublic?: boolean;
  units: Unit[];
  /** Course-wide calculator default; individual sets and questions may override it. */
  calculatorDefault?: CalculatorPermission;
  hasUnit0?: boolean;
  referenceSheets?: ReferenceSheet[];
};

/** A course-scoped, natively-authored sheet of formulas/constants/etc. students can open while testing. */
export type ReferenceSheet = {
  id: string;
  title: string;
  content: QuestionInput;
};

export type Unit = {
  id: string;
  title: string;
  chapters: Chapter[];
  tests?: UnitTest[];
  // Use UnitTest.id as testId
  test?: boolean;
  testId?: string;
  frqs?: UnitFRQ[];
};

export type UnitTest = {
  revisionManaged?: boolean;
  mcpImportId?: string;
  currentRevisionId?: string;
  id: string;
  name?: string;
  questions: QuestionFormat[];
  time: number;
  directions: string;
  isPublic?: boolean;
  /** Set-level calculator setting; "inherit" defers to the course default. */
  calculatorDefault?: CalculatorPermission;
  /** Which Desmos calculator to offer when the calculator is allowed. */
  calculatorType?: CalculatorType;
  referenceSheetEnabled?: boolean;
  referenceSheetId?: string;
  /** Students can check each answer as they go, instead of only at the end. */
  allowCheckAnswer?: boolean;
};

export type UnitFRQ = {
  id: string;
  title?: string;
  isPublic?: boolean;
};

export type Chapter = {
  revisionManaged?: boolean;
  mcpImportId?: string;
  currentRevisionId?: string;
  id: string;
  title: string;
  content?: Block;
  isPublic?: boolean;
};
