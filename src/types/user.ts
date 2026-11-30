import type { Timestamp } from "firebase/firestore";

export interface User {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  /** Unique, lowercase. Set only by the server (PUT /api/username). */
  username?: string;
  access: "admin" | "member" | "grader" | "user" | "banned";
  graderSubjectAccess?: string[];
  createdWith: "email" | "google";
  createdAt: Date;
  lastFrqResponseAt: Timestamp;
  mySubjects?: string[];
  dismissedAnnouncements?: string[];
}

export interface UserChapterData {
  progress:
    | "Not Started"
    | "Reading"
    | "Practicing"
    | "Complete"
    | "Need Review"
    | "Skipped";
  /** Set by the server once the chapter's reading XP has been awarded. */
  readingXpAwarded?: boolean;
  /**
   * Saved with each progress change so the dashboard can list and link to
   * chapters still in progress. Missing on chapters last marked before these
   * were recorded.
   */
  subject?: string;
  unitId?: string; // "unit-3", as in the chapter's URL
  label?: string;
  href?: string;
  updatedAt?: Timestamp;
}
