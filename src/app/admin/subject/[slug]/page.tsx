"use client";

import { useParams } from "next/navigation";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { Link } from "@/app/admin/subject/link";
import { ArrowLeft, Save, Plus } from "lucide-react";
import { useUser } from "@/components/hooks/UserContext";
import { db } from "@/lib/firebase";
import type { FRQTemplate } from "@/types/frq";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  writeBatch,
  runTransaction,
  type Transaction,
} from "firebase/firestore";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Blocker } from "@/app/admin/subject/navigation-block";
import { AutosaveStatus } from "@/app/admin/subject/autosave-status";
import { useAutosave } from "@/components/hooks/useAutosave";
import apClassesData from "@/components/apClasses.json";
import { cn, formatSlug } from "@/lib/utils";
import { constants, createTranslator } from "short-uuid";
import type { ReferenceSheet, Subject, Unit } from "@/types/firestore";
import type { CalculatorPermission } from "@/lib/calculator";
import UnitComponent from "./_components/unit";
import ReferenceSheets from "./_components/referenceSheets";
import { DEFAULT_PORTING_SUBJECT } from "@/lib/apPortingDefaults";
import {
  getFrqTemplateDocRef,
  getFrqTemplatesCollectionRef,
} from "@/lib/firestore/frqRefs";
import { writeFrqWithListing } from "@/lib/firestore/frqListing";
import { rebuildUnitFrqListing, toFrqListingEntry } from "@/lib/frq/listing";

// FRQs have their own listing transaction. Track the fields that the
// subject editor itself replaces, including publications in another tab.
function listingVersion(units: Unit[], subject?: Partial<Subject>) {
  return JSON.stringify([subject?.title, subject?.hasUnit0, subject?.calculatorDefault, subject?.referenceSheets, units.map(unit => [
    unit.id, unit.title,
    unit.chapters?.map(item => [item.id, item.title, item.isPublic]),
    unit.tests?.map(item => [item.id, item.name, item.isPublic]),
  ])]);
}

const translator = createTranslator(constants.flickrBase58);

function generateShortId() {
  const timestamp = Date.now().toString(36).slice(-4);
  const randomPart = translator.generate().slice(0, 4);
  return timestamp + randomPart;
}

const apClasses = [...apClassesData.apClasses, "AP Porting"];

// Default empty subject structure
const emptyData: Subject = {
  title: "",
  units: [
    {
      id: generateShortId(),
      title: "Enter unit title...",
      chapters: [
        {
          id: generateShortId(),
          title: "Enter chapter title... (double click)",
        },
      ],
      tests: [],
    },
    {
      id: generateShortId(),
      title: "Subject Test",
      chapters: [],
      tests: [
        {
          id: generateShortId(),
          name: "Subject Test",
          questions: [],
          time: 0,
          directions:
            "Read each passage and question carefully, and then choose the best answer to the question based on the passage(s).  All questions in this section are multiple-choice with four answer choices. Each question has a single best answer.",
        },
      ],
    },
  ],
};

export default function Page() {
  const params = useParams<{ slug: string }>();
  const { user, error, setError, setLoading } = useUser();
  const [subjectTitle, setSubjectTitle] = useState<string>("");
  const savedListing = useRef(listingVersion([]));
  const [units, setUnits] = useState<Unit[]>([]);
  const [referenceSheets, setReferenceSheets] = useState<ReferenceSheet[]>([]);
  const [frqTemplates, setFrqTemplates] = useState<FRQTemplate[]>([]);
  const [hasUnit0, setHasUnit0] = useState<boolean>(false);
  const [calculatorDefault, setCalculatorDefault] =
    useState<CalculatorPermission>("not-allowed");
  const [resetting, setResetting] = useState<boolean>(false);

  const [subjectLoading, setSubjectLoading] = useState<boolean>(true);

  // For adding a new unit
  const [newUnitTitle, setNewUnitTitle] = useState<string>("");

  useEffect(() => {
    const fetchSubject = async () => {
      try {
        if (!user || (user.access !== "admin" && user.access !== "member")) {
          return;
        }

        const subjectRef = doc(db, "subjects", params.slug);
        const subjectSnapshot = await getDoc(subjectRef);

        if (subjectSnapshot.exists()) {
          const fetchedSubject = subjectSnapshot.data() as Subject;
          savedListing.current = listingVersion(fetchedSubject.units ?? [], fetchedSubject);
          const fetchedUnits = await Promise.all((fetchedSubject.units ?? []).map(async unit => {
            if (Array.isArray(unit.chapters)) return unit;
            // Missing listings are not proof of deletion. Recover the chapters
            // before autosave compares the listing to the stored documents.
            const unitRef = doc(subjectRef, "units", unit.id);
            const [stored, chapters] = await Promise.all([
              getDoc(unitRef), getDocs(collection(unitRef, "chapters")),
            ]);
            const details = stored.data() as Partial<Unit> | undefined;
            return {
              ...unit,
              title: unit.title ?? details?.title ?? unit.id,
              chapters: [...chapters.docs].sort((a, b) => {
                const order = details?.chapters?.map(item => item.id) ?? [];
                const rank = (id: string) => order.includes(id) ? order.indexOf(id) : order.length;
                return rank(a.id) - rank(b.id);
              }).map(chapter => {
                const data = chapter.data() as Unit["chapters"][number];
                const listing = details?.chapters?.find(item => item.id === chapter.id);
                return {
                  id: chapter.id, title: listing?.title ?? data.title ?? chapter.id,
                  isPublic: data.isPublic === true,
                };
              }),
            };
          }));

          setSubjectTitle(fetchedSubject.title);
          setUnits(fetchedUnits);
          setHasUnit0(fetchedSubject.hasUnit0 ?? false);
          setCalculatorDefault(
            fetchedSubject.calculatorDefault ?? "not-allowed",
          );
          setReferenceSheets(fetchedSubject.referenceSheets ?? []);

          const frqSnapshots = await Promise.all(
            fetchedUnits.map(async (unit) => {
              // One unreadable FRQ subcollection must not blank the whole
              // subject editor; the units and chapters loaded fine.
              try {
                const snapshot = await getDocs(
                  getFrqTemplatesCollectionRef(params.slug, unit.id),
                );

                return snapshot.docs.map(
                  (frqDoc): FRQTemplate => ({
                    id: frqDoc.id,
                    ...(frqDoc.data() as Omit<FRQTemplate, "id">),
                    subject: params.slug,
                    unitId: unit.id,
                  }),
                );
              } catch (frqError) {
                console.error(
                  `Unable to load FRQs for unit ${unit.id}:`,
                  frqError,
                );

                return [];
              }
            }),
          );

          setFrqTemplates(frqSnapshots.flat());
        } else {
          const foundTitle =
            apClasses.find(
              (apClass) =>
                formatSlug(apClass.replace(/AP /g, "")) === params.slug,
            ) ?? "";

          const newSubject = structuredClone(emptyData);
          newSubject.title = foundTitle;

          setSubjectTitle(newSubject.title);
          setUnits(newSubject.units);
          setReferenceSheets([]);
          setFrqTemplates([]);
        }

        setSubjectLoading(false);
      } catch (error) {
        console.error(error);
        setError("Failed to fetch subject data.");
      } finally {
        setLoading(false);
      }
    };

    void fetchSubject();
  }, [user, params.slug, setError, setLoading]);

  /****************************************************
   *                   UNIT ACTIONS
   ****************************************************/

  const handleAddUnit = () => {
    if (!newUnitTitle.trim()) return;
    const newUnit: Unit = {
      id: generateShortId(),
      title: newUnitTitle,
      chapters: [
        {
          id: generateShortId(),
          title: "Enter a chapter title...",
        },
      ],
      tests: [],
    };
    setUnits((prev) => [...prev, newUnit]);
    setNewUnitTitle("");
  };

  const handleDeleteUnit = (unitId: string) => {
    if (!confirm("Delete this unit?")) return;
    setUnits((prev) => prev.filter((u) => u.id !== unitId));
  };

  const handleMoveUnitUp = (index: number) => {
    if (index === 0) return;
    const updatedUnits = [...units];
    const temp = updatedUnits[index];
    updatedUnits[index] = updatedUnits[index - 1]!;
    updatedUnits[index - 1] = temp!;
    setUnits(updatedUnits);
  };

  const handleMoveUnitDown = (index: number) => {
    if (index === units.length - 1) return;
    const updatedUnits = [...units];
    const temp = updatedUnits[index];
    updatedUnits[index] = updatedUnits[index + 1]!;
    updatedUnits[index + 1] = temp!;
    setUnits(updatedUnits);
  };

  // Called by each <UnitComponent> whenever that unit updates
  const handleUnitChange = (unitId: string, updatedUnit: Unit) => {
    setUnits((prev) => prev.map((u) => (u.id === unitId ? updatedUnit : u)));
  };

  /****************************************************
   *              REFERENCE SHEET ACTIONS
   ****************************************************/

  const handleAddReferenceSheet = (title: string) => {
    const newSheet: ReferenceSheet = {
      id: generateShortId(),
      title,
      content: { value: "", files: [] },
    };
    setReferenceSheets((prev) => [...prev, newSheet]);
  };

  const handleDeleteReferenceSheet = (sheetId: string) => {
    if (!confirm("Delete this reference sheet?")) return;
    setReferenceSheets((prev) => prev.filter((sheet) => sheet.id !== sheetId));
  };

  const handleReferenceSheetChange = (
    sheetId: string,
    updated: ReferenceSheet,
  ) => {
    setReferenceSheets((prev) =>
      prev.map((sheet) => (sheet.id === sheetId ? updated : sheet)),
    );
  };

  const handleMoveReferenceSheetUp = (index: number) => {
    if (index === 0) return;
    const updatedSheets = [...referenceSheets];
    const temp = updatedSheets[index];
    updatedSheets[index] = updatedSheets[index - 1]!;
    updatedSheets[index - 1] = temp!;
    setReferenceSheets(updatedSheets);
  };

  const handleMoveReferenceSheetDown = (index: number) => {
    if (index === referenceSheets.length - 1) return;
    const updatedSheets = [...referenceSheets];
    const temp = updatedSheets[index];
    updatedSheets[index] = updatedSheets[index + 1]!;
    updatedSheets[index + 1] = temp!;
    setReferenceSheets(updatedSheets);
  };

  /****************************************************
   *                   FRQ ACTIONS
   ****************************************************/

  const handleAddFrq = async (unitId: string, title: string): Promise<void> => {
    const trimmedTitle = title.trim();

    if (!trimmedTitle) {
      return;
    }

    const frqId = generateShortId();

    const newFrq: FRQTemplate = {
      id: frqId,
      subject: params.slug,
      unitId,
      title: trimmedTitle,
      directions: "",
      questions: [],
      isPublic: false,
    };

    try {
      await writeFrqWithListing(
        params.slug,
        unitId,
        frqId,
        toFrqListingEntry({ ...newFrq, id: frqId }),
        (transaction) => {
          transaction.set(getFrqTemplateDocRef(params.slug, unitId, frqId), {
            subject: newFrq.subject,
            unitId: newFrq.unitId,
            title: newFrq.title,
            directions: newFrq.directions,
            questions: newFrq.questions,
            isPublic: newFrq.isPublic,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        },
      );

      setFrqTemplates((currentFrqs) => [...currentFrqs, newFrq]);
    } catch (error) {
      // Discarding this error is what made a permission-denied rule look
      // identical to a network blip, so the real cause never reached anyone.
      console.error("Error adding FRQ:", error);

      alert(
        error instanceof Error
          ? `Unable to add the FRQ: ${error.message}`
          : "Unable to add the FRQ. Please try again.",
      );
    }
  };

  const handleRenameFrq = async (
    frqId: string,
    title: string,
  ): Promise<void> => {
    const trimmedTitle = title.trim();

    if (!trimmedTitle) {
      return;
    }

    const frq = frqTemplates.find((item) => item.id === frqId);

    if (!frq) {
      alert("Unable to find the FRQ.");
      return;
    }

    try {
      await writeFrqWithListing(
        params.slug,
        frq.unitId,
        frqId,
        toFrqListingEntry({ ...frq, id: frqId, title: trimmedTitle }),
        (transaction) => {
          transaction.update(
            getFrqTemplateDocRef(params.slug, frq.unitId, frqId),
            { title: trimmedTitle, updatedAt: serverTimestamp() },
          );
        },
      );

      setFrqTemplates((currentFrqs) =>
        currentFrqs.map((item) =>
          item.id === frqId ? { ...item, title: trimmedTitle } : item,
        ),
      );
    } catch (error) {
      console.error("Error renaming FRQ:", error);

      alert(
        error instanceof Error
          ? `Unable to rename the FRQ: ${error.message}`
          : "Unable to rename the FRQ. Please try again.",
      );
    }
  };

  /**
   * Deletes immediately rather than deferring to Save. Each FRQ is its own
   * document under the unit, not an array inside the unit document the way tests
   * are, so there is no unit write for a deferred delete to ride along on — and
   * `handleAddFrq` and `handleRenameFrq` already write straight through for the
   * same reason.
   */
  const handleDeleteFrq = async (frqId: string): Promise<void> => {
    const frq = frqTemplates.find((item) => item.id === frqId);

    if (!frq) {
      alert("Unable to find the FRQ.");
      return;
    }

    if (
      !confirm(
        `Delete "${frq.title || "Untitled FRQ"}"? This takes permanent effect immediately and cannot be undone.`,
      )
    ) {
      return;
    }

    try {
      await writeFrqWithListing(
        params.slug,
        frq.unitId,
        frqId,
        null,
        (transaction) => {
          transaction.delete(
            getFrqTemplateDocRef(params.slug, frq.unitId, frqId),
          );
        },
      );

      setFrqTemplates((currentFrqs) =>
        currentFrqs.filter((item) => item.id !== frqId),
      );
    } catch (error) {
      console.error("Error deleting FRQ:", error);

      alert(
        error instanceof Error
          ? `Unable to delete the FRQ: ${error.message}`
          : "Unable to delete the FRQ. Please try again.",
      );
    }
  };

  const handleFrqVisibilityChange = async (
    frqId: string,
    isPublic: boolean,
  ): Promise<void> => {
    const frq = frqTemplates.find((item) => item.id === frqId);

    if (!frq) {
      alert("Unable to find the FRQ.");
      return;
    }

    try {
      await writeFrqWithListing(
        params.slug,
        frq.unitId,
        frqId,
        toFrqListingEntry({ ...frq, id: frqId, isPublic }),
        (transaction) => {
          transaction.update(
            getFrqTemplateDocRef(params.slug, frq.unitId, frqId),
            { isPublic, updatedAt: serverTimestamp() },
          );
        },
      );

      setFrqTemplates((currentFrqs) =>
        currentFrqs.map((item) =>
          item.id === frqId ? { ...item, isPublic } : item,
        ),
      );
    } catch (error) {
      console.error("Error updating FRQ visibility:", error);

      alert(
        error instanceof Error
          ? `Unable to update the FRQ visibility: ${error.message}`
          : "Unable to update the FRQ visibility. Please try again.",
      );
    }
  };
  /****************************************************
   *                   SAVE ACTION
   * This function will force delete anything in the db that isnt in the local to keep db clean
   * If you dont want this, use the commented out handleSave.
   ****************************************************/

  const handleReset = async () => {
    if (
      !confirm(
        "Are you sure you want to reset the AP Porting course? This will restore all articles, MCQs, and structure to their default values and delete any custom changes you made.",
      )
    ) {
      return;
    }
    setResetting(true);
    try {
      // An autosave landing after the reset would put the old course back.
      await autosave.flush();

      // 1. Fetch and delete existing structure/articles/tests under /subjects/porting
      const unitsCollectionRef = collection(db, "subjects", "porting", "units");
      const unitsSnap = await getDocs(unitsCollectionRef);

      const batch = writeBatch(db);

      for (const unitDoc of unitsSnap.docs) {
        const chaptersCollectionRef = collection(
          db,
          "subjects",
          "porting",
          "units",
          unitDoc.id,
          "chapters",
        );
        const chaptersSnap = await getDocs(chaptersCollectionRef);
        chaptersSnap.forEach((chapterDoc) => {
          batch.delete(chapterDoc.ref);
        });

        const testsCollectionRef = collection(
          db,
          "subjects",
          "porting",
          "units",
          unitDoc.id,
          "tests",
        );
        const testsSnap = await getDocs(testsCollectionRef);
        testsSnap.forEach((testDoc) => {
          batch.delete(testDoc.ref);
        });

        batch.delete(unitDoc.ref);
      }

      batch.delete(doc(db, "subjects", "porting"));
      await batch.commit();

      // 2. Write defaults
      const writeBatchObj = writeBatch(db);
      writeBatchObj.set(doc(db, "subjects", "porting"), {
        title: DEFAULT_PORTING_SUBJECT.title,
        units: DEFAULT_PORTING_SUBJECT.units,
      });

      for (const unit of DEFAULT_PORTING_SUBJECT.units) {
        const unitRef = doc(db, "subjects", "porting", "units", unit.id);
        writeBatchObj.set(unitRef, unit);

        for (const chapter of unit.chapters) {
          const chapterRef = doc(
            db,
            "subjects",
            "porting",
            "units",
            unit.id,
            "chapters",
            chapter.id,
          );
          writeBatchObj.set(chapterRef, {
            id: chapter.id,
            createdAt: new Date(),
            author: "System Default",
            title: `${unit.id}/chapter/${chapter.id}`,
            isPublic: chapter.isPublic ?? true,
          });
        }

        if (unit.tests) {
          for (const test of unit.tests) {
            const testRef = doc(
              db,
              "subjects",
              "porting",
              "units",
              unit.id,
              "tests",
              test.id,
            );
            writeBatchObj.set(testRef, {
              ...test,
              instanceId: `porting_${unit.id}_test_${test.id}`,
            });
          }
        }
      }

      await writeBatchObj.commit();

      setSubjectTitle(DEFAULT_PORTING_SUBJECT.title);
      savedListing.current = listingVersion(DEFAULT_PORTING_SUBJECT.units, DEFAULT_PORTING_SUBJECT);
      setUnits(DEFAULT_PORTING_SUBJECT.units);
      autosave.reset({
        ...draft,
        title: DEFAULT_PORTING_SUBJECT.title,
        units: DEFAULT_PORTING_SUBJECT.units,
      });

      alert("AP Porting course reset successfully.");
    } catch (error) {
      console.error("Error resetting subject:", error);
      alert("Error resetting subject. Check console for details.");
    } finally {
      setResetting(false);
    }
  };

  // The units with their FRQ listings rebuilt from Firestore as it is now.
  // Neither the listing in `units` nor `frqTemplates` will do: both were loaded
  // with the page, so an FRQ renamed or published since — in another tab, or in
  // the FRQ editor — would have that change rolled back by this save.
  const withLatestFrqListings = async (unitsToSave: Unit[], storedUnits: Unit[]) => {
    return Promise.all(
      unitsToSave.map(async (unit) => {
        try {
          const snapshot = await getDocs(
            getFrqTemplatesCollectionRef(params.slug, unit.id),
          );

          return rebuildUnitFrqListing(
            unit,
            snapshot.docs.map((frqDoc) => ({
              ...frqDoc.data(),
              id: frqDoc.id,
            })),
            storedUnits,
          );
        } catch (frqError) {
          // One unreadable FRQ collection must not stop the subject saving.
          console.error(`Unable to load FRQs for unit ${unit.id}:`, frqError);

          return rebuildUnitFrqListing(unit, null, storedUnits);
        }
      }),
    );
  };

  // Replaces save. Writes the draft it is handed rather than reading state, so
  // an autosave stores exactly the snapshot it marks as saved. Throws on
  // failure: the autosave status reports it, where an alert every few seconds
  // would not be usable.
  const saveSubject = async (subjectDraft: Subject) => {
    try {
      const subjectRef = doc(db, "subjects", params.slug);
      const expected = savedListing.current;
      await runTransaction(db, async transaction => {
        const stored = await transaction.get(subjectRef);
        const storedUnits = (stored.data() as Subject | undefined)?.units ?? [];
        if (listingVersion(storedUnits, stored.data() as Subject | undefined) !== expected) {
          throw new Error("The course changed in another tab. Reload before saving to preserve newer content.");
        }
        await writeSubject(transaction, {
          ...subjectDraft,
          units: await withLatestFrqListings(subjectDraft.units, storedUnits),
        });
      });
      savedListing.current = listingVersion(subjectDraft.units, subjectDraft);
    } catch (error) {
      console.error("Error saving:", error);
      throw error;
    }
  };

  const writeSubject = async (batch: Transaction, subjectToSave: Subject) => {
    // 1. Save the main subject doc
    batch.set(doc(db, "subjects", params.slug), subjectToSave);

    // 1b. Remove units that were deleted locally. The loop below only visits
    // units that still exist, so a deleted unit previously kept its document
    // and every chapter, test, and FRQ underneath it. The orphaned FRQs are
    // the visible symptom: they stay readable at their old URL and keep
    // appearing in the grading queue's template lookups.
    const unitsCollectionRef = collection(
      db,
      "subjects",
      params.slug,
      "units",
    );
    const existingUnitsSnap = await getDocs(unitsCollectionRef);
    const localUnitIds = new Set(subjectToSave.units.map((u) => u.id));

    for (const unitDoc of existingUnitsSnap.docs) {
      if (localUnitIds.has(unitDoc.id)) {
        continue;
      }

      for (const subcollection of ["chapters", "tests", "frqs"]) {
        const staleDocs = await getDocs(
          collection(unitDoc.ref, subcollection),
        );

        staleDocs.forEach((staleDoc) => {
          batch.delete(staleDoc.ref);
        });
      }

      batch.delete(unitDoc.ref);
    }

    // 2. For each Unit, update or create the unit doc, then manage sub-collections
    for (const unit of subjectToSave.units) {
      // Set (upsert) the Unit itself
      batch.set(doc(db, "subjects", params.slug, "units", unit.id), unit);

      // ----- Chapters -----
      const chapterCollectionRef = collection(
        db,
        "subjects",
        params.slug,
        "units",
        unit.id,
        "chapters",
      );

      // a) Fetch all existing chapters in Firestore
      const existingChaptersSnap = await getDocs(chapterCollectionRef);

      // b) Build a set of local chapter IDs so we know what should exist
      const localChapterIds = new Set(unit.chapters.map((c) => c.id));

      // c) For each chapter in Firestore, if it's NOT in our local data, delete it
      existingChaptersSnap.forEach((chapterDoc) => {
        if (!localChapterIds.has(chapterDoc.id)) {
          batch.delete(chapterDoc.ref);
        }
      });

      // d) Now, upsert all chapters from our local data
      for (const chapter of unit.chapters) {
        const chapterDocRef = doc(chapterCollectionRef, chapter.id);
        batch.set(chapterDocRef, chapter, { merge: true });
      }

      // ----- Tests -----
      if (unit.tests) {
        const testsCollectionRef = collection(
          db,
          "subjects",
          params.slug,
          "units",
          unit.id,
          "tests",
        );

        // a) Fetch all existing tests in Firestore
        const existingTestsSnap = await getDocs(testsCollectionRef);

        // b) Build a set of local test IDs
        const localTestIds = new Set(unit.tests.map((t) => t.id));

        // c) Delete any Firestore test that is no longer in our local data
        existingTestsSnap.forEach((testDoc) => {
          if (!localTestIds.has(testDoc.id)) {
            batch.delete(testDoc.ref);
          }
        });

        // d) Upsert all tests from our local data
        for (const test of unit.tests) {
          const testDocRef = doc(testsCollectionRef, test.id);
          batch.set(
            testDocRef,
            { name: test.name, isPublic: test.isPublic ?? false },
            { merge: true },
          );
        }
      }

      // If you still have single-test logic (unit.test / unit.testId),
      // you'd have to decide how to handle that (like the multi-test approach).
    }
  };

  const draft = useMemo<Subject>(
    () => ({
      title: subjectTitle,
      units,
      hasUnit0,
      calculatorDefault,
      referenceSheets,
    }),
    [subjectTitle, units, hasUnit0, calculatorDefault, referenceSheets],
  );

  const autosave = useAutosave({
    value: draft,
    save: saveSubject,
    // Never before the subject has loaded, or the empty template shown while
    // loading (or after a failed load) could be written over the real course.
    enabled: !subjectLoading,
  });

  // Adds save
  // const handleSave = async () => {
  //   // Rebuild the Subject object from current state
  //   const subjectToSave: Subject = {
  //     title: subjectTitle,
  //     units: units,
  //   };

  //   try {
  //     const batch = writeBatch(db);

  //     // Save the main subject doc
  //     batch.set(doc(db, "subjects", params.slug), subjectToSave);

  //     // Save each unit, chapter, test as subcollections
  //     subjectToSave.units.forEach((unit) => {
  //       batch.set(doc(db, "subjects", params.slug, "units", unit.id), unit);

  //       // chapters
  //       unit.chapters.forEach((chapter) => {
  //         const chapterDocRef = doc(
  //           db,
  //           "subjects",
  //           params.slug,
  //           "units",
  //           unit.id,
  //           "chapters",
  //           chapter.id
  //         );
  //         batch.set(chapterDocRef, chapter, { merge: true });
  //       });

  //       // tests
  //       unit.tests?.forEach((test) => {
  //         const testDocRef = doc(
  //           db,
  //           "subjects",
  //           params.slug,
  //           "units",
  //           unit.id,
  //           "tests",
  //           test.id
  //         );
  //         batch.set(testDocRef, test, { merge: true });
  //       });
  //     });

  //     await batch.commit();
  //     alert("Subject content saved successfully.");
  //     setUnsavedChanges(false);
  //   } catch (error) {
  //     console.error("Error saving:", error);
  //     alert("Error saving subject. Check console for details.");
  //   }
  // };

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center text-3xl">
        {error ?? "Loading..."}
      </div>
    );
  }

  return (
    <>
      {/* If unsaved changes exist, use the <Blocker /> to save them, or warn
          if that fails, before navigating */}
      {autosave.hasUnsavedChanges && <Blocker onLeave={autosave.flush} />}

      <div className="relative min-h-screen">
        <main
          className={cn(
            "container max-w-3xl flex-grow px-4 pb-8 pt-10 md:px-10 lg:px-14 2xl:px-20",
            // Only a failure is alarming now: ordinary unsaved edits save
            // themselves within seconds.
            autosave.status === "error" && "ring-8 ring-red-500",
          )}
        >
          {/* Wraps so the save controls drop below the back link on a phone
              instead of pushing the page sideways. */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              className={buttonVariants({ variant: "outline" })}
              href="/admin"
            >
              <ArrowLeft className="mr-2" />
              Return to Admin Dashboard
            </Link>
            <div className="ml-auto flex items-center gap-2">
              <AutosaveStatus
                status={autosave.status}
                error={autosave.error}
                onRetry={() => void autosave.saveNow()}
              />
              {params.slug === "porting" && (
                <Button
                  className="bg-red-500 text-white hover:bg-red-600"
                  onClick={handleReset}
                  disabled={resetting}
                >
                  {resetting ? "Resetting..." : "Reset Course"}
                </Button>
              )}
              {!subjectLoading && (
                <Button
                  className="bg-blue-500 hover:bg-blue-600"
                  onClick={() => void autosave.saveNow()}
                  disabled={autosave.status === "saving"}
                >
                  <Save className="mr-2" /> Save Changes
                </Button>
              )}
            </div>
          </div>

          {/* Subject Title */}
          <h1 className="mt-8 text-4xl font-bold">
            {subjectTitle || "Untitled Subject"}
          </h1>

          {/* hasUnit0 Toggle */}
          <label className="mb-4 flex items-center gap-2 text-sm font-medium">
            <input
              id="has-unit0"
              type="checkbox"
              checked={hasUnit0}
              onChange={(e) => setHasUnit0(e.target.checked)}
              className="h-4 w-4"
            />
            This subject has a Unit 0 (foundational unit numbered starting from
            0)
          </label>

          {/* Reference Sheets */}
          <div className="mt-6 grid w-fit gap-1.5">
            <label
              htmlFor="course-calculator-default"
              className="text-sm font-medium"
            >
              Course Calculator Default
            </label>
            <select
              id="course-calculator-default"
              className="rounded border p-1.5 text-sm"
              value={calculatorDefault}
              onChange={(e) =>
                setCalculatorDefault(e.target.value as CalculatorPermission)
              }
            >
              <option value="not-allowed">Not allowed</option>
              <option value="allowed">Allowed</option>
            </select>
            <p className="text-sm text-gray-600">
              Sets and individual questions can override this setting.
            </p>
          </div>

          <h2 className="mt-6 text-2xl font-bold">Reference Sheets</h2>
          <p className="mb-2 text-sm text-gray-600">
            Reusable reference material (formulas, constants, unit conversions,
            definitions) that tests and FRQs in this subject can offer to
            students while testing.
          </p>
          <ReferenceSheets
            sheets={referenceSheets}
            onAdd={handleAddReferenceSheet}
            onDelete={handleDeleteReferenceSheet}
            onChange={handleReferenceSheetChange}
            onMoveUp={handleMoveReferenceSheetUp}
            onMoveDown={handleMoveReferenceSheetDown}
          />

          {/* Render each Unit */}
          <div className="my-4 space-y-4">
            {units.map((unit, index) => (
              <UnitComponent
                key={unit.id}
                unit={unit}
                index={index}
                subjectTitle={subjectTitle}
                onChange={handleUnitChange}
                onDelete={handleDeleteUnit}
                onMoveUp={handleMoveUnitUp}
                onMoveDown={handleMoveUnitDown}
                subjectSlug={params.slug}
                hasUnit0={hasUnit0}
                frqTemplates={frqTemplates.filter(
                  (frq) => frq.unitId === unit.id,
                )}
                onFrqAdd={handleAddFrq}
                onFrqRename={handleRenameFrq}
                onFrqDelete={handleDeleteFrq}
                onFrqVisibilityChange={handleFrqVisibilityChange}
              />
            ))}
          </div>

          {/* Add new Unit */}
          <div className="mb-4 flex items-center">
            <Input
              className="mr-2 rounded"
              value={newUnitTitle}
              onChange={(e) => setNewUnitTitle(e.target.value)}
              placeholder="New unit title"
            />
            <Button
              onClick={handleAddUnit}
              className="bg-green-500 hover:bg-green-600"
              disabled={!newUnitTitle.trim()}
            >
              <Plus className="-ml-1 mr-2" /> Add Unit
            </Button>
          </div>
        </main>
      </div>
    </>
  );
}
