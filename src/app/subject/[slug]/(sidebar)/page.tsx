"use client";
import { Accordion } from "@/components/ui/accordion";
import Footer from "@/components/global/footer";
import Navbar from "@/components/global/navbar";
import { db } from "@/lib/firebase";
import { type Subject } from "@/types/firestore";
import SubjectBreadcrumb from "@/components/subject/subject-breadcrumb";
import TableOfContents from "@/components/subject/table-of-contents";
import UnitAccordion from "@/components/subject/unit-accordion";
import { useEffect, useState } from "react";
import { notFound, useParams } from "next/navigation";
import usePathname from "@/components/client/pathname";
import { useUser } from "@/components/hooks/UserContext";
import { loadUnitFrqs } from "@/lib/firestore/frqListing";
import { collection, doc, getDoc, onSnapshot } from "firebase/firestore";
import SubjectBookmark from "@/components/subject/subject-bookmark";
import { localFirebase } from "@/lib/firebase-routing";
import { canViewPorting } from "@/lib/portingVisibility";

const Page = () => {
  const params = useParams<{ slug: string }>();
  const pathname = usePathname();

  const [subject, setSubject] = useState<Subject | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [isComingSoon, setIsComingSoon] = useState(false);
  const [isSubjectMissing, setIsSubjectMissing] = useState(false);
  const [completedChapterIds, setCompletedChapterIds] = useState<Set<string>>(
    new Set(),
  );
  const { user, loading: userLoading } = useUser();

  useEffect(() => {
    if (userLoading) return;
    let active = true;
    const fetchSubject = async () => {
      setLoading(true);
      setSubject(null);
      setError(null);
      setIsSubjectMissing(false);
      setIsComingSoon(false);
      try {
        const docRef = doc(db, "subjects", params.slug);
        const docSnap = await getDoc(docRef);
        if (!active) return;
        if (docSnap.exists()) {
          const subjectData = docSnap.data() as Subject;
          if (params.slug === "porting" && !canViewPorting(user?.access, subjectData.isPublic, localFirebase)) {
            setError("Subject not found. That's probably us, not you.");
            return;
          }
          const units = Array.isArray(subjectData.units)
            ? subjectData.units
            : [];

          if (units.length === 0) {
            setIsComingSoon(true);
            return;
          }

          const canPreview =
            user?.access === "admin" || user?.access === "member";

          const unitsWithFrqs = await Promise.all(
            units.map(async (unit) => ({
              ...unit,
              frqs: await loadUnitFrqs(params.slug, unit, canPreview),
            })),
          );

          if (!active) return;
          setSubject({
            ...subjectData,
            units: unitsWithFrqs,
          });
        } else {
          setIsSubjectMissing(true);
        }
      } catch (error) {
        if (!active) return;
        console.error("Error fetching subject data:", error);
        setError("Failed to fetch subject data.");
      } finally {
        if (active) setLoading(false);
      }
    };

    if (user !== undefined) {
      fetchSubject().catch((error) => {
        console.error("Error fetching user:", error);
      });
    }
    return () => { active = false; };
  }, [user, params.slug, userLoading]);

  useEffect(() => {
    if (!user) {
      setCompletedChapterIds(new Set());
      return;
    }

    return onSnapshot(
      collection(db, "users", user.uid, "chapterData"),
      (chapterData) => {
        setCompletedChapterIds(
          new Set(
            chapterData.docs
              .filter((chapter) => chapter.data().progress === "Complete")
              .map((chapter) => chapter.id),
          ),
        );
      },
      (error) => console.error("Unable to load completed chapters:", error),
    );
  }, [user]);

  if (loading) {
    return (
      <div className="flex min-h-screen grow items-center justify-center text-2xl">
        Loading...
      </div>
    );
  }
  if (error ?? !subject) {
    if (isSubjectMissing) {
      notFound();
    }

    if (isComingSoon) {
      return (
        <div className="flex min-h-screen w-full grow flex-col items-center justify-center gap-5 px-6 text-center">
          <div className="max-w-lg rounded-2xl border border-amber-200 bg-amber-50 p-8 shadow-sm dark:border-amber-900 dark:bg-amber-950/30">
            <p className="text-2xl font-semibold">
              We&apos;re still working on this topic.
            </p>
            <p className="mt-2 text-muted-foreground">
              Please check again later.
            </p>
          </div>
          <a href="/" className="text-blue-500 hover:underline">
            Return to homepage.
          </a>
        </div>
      );
    }

    return (
      <div className="flex min-h-screen flex-col items-center justify-center text-3xl">
        <p>{error}</p>
        <a href="/" className="text-blue-500 hover:underline">
          Return to homepage.
        </a>
      </div>
    );
  }

  return (
    <div className="relative flex grow flex-col">
      <Navbar hideLinks />

      <div className="relative mt-8 flex justify-between gap-x-12 px-6 sm:px-10 lg:mt-16 xl:px-20">
        <div className="grow">
          <SubjectBreadcrumb locations={[subject.title]} />

          <div className="flex items-start justify-between gap-4">
            <h1 className="mb-4 mt-1 text-balance text-left text-5xl font-extrabold sm:text-6xl">
              {subject.title}
            </h1>
            <SubjectBookmark slug={params.slug} />
          </div>

          <Accordion
            className="w-full"
            type="multiple"
            defaultValue={subject.units.map((unit) => unit.title)}
          >
            {subject.units.map((unit, unitIndex) => (
              <UnitAccordion
                unit={unit}
                unitIndex={unitIndex}
                key={unitIndex}
                pathname={pathname ?? ""}
                preview={user?.access === "member" || user?.access === "admin"}
                hasUnit0={subject.hasUnit0}
                completedChapterIds={completedChapterIds}
              />
            ))}
          </Accordion>
        </div>

        <TableOfContents title="UNITS" subject={subject} />
      </div>

      <Footer className="mx-0 mt-auto w-full max-w-none px-10 xl:px-20" />
    </div>
  );
};
export default Page;
