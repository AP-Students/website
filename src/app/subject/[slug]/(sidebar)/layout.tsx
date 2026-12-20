"use client";

import { useParams } from "next/navigation";
import SubjectSidebar from "@/components/subject/subject-sidebar";
import "katex/dist/katex.min.css";
import { useEffect, useState } from "react";

import { type Subject } from "@/types/firestore";

import { db } from "@/lib/firebase";
import { loadUnitFrqs } from "@/lib/firestore/frqListing";
import { collection, doc, getDoc, onSnapshot } from "firebase/firestore";
import { useUser } from "@/components/hooks/UserContext";
import { localFirebase } from "@/lib/firebase-routing";
import { canViewPorting } from "@/lib/portingVisibility";

export default function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const params = useParams<{ slug: string }>();
  const { user, loading: userLoading } = useUser();

  const [subject, setSubject] = useState<Subject | null>(null);
  const [completedChapterIds, setCompletedChapterIds] = useState<Set<string>>(
    new Set(),
  );

  useEffect(() => {
    if (userLoading) return;
    let active = true;

    const fetchSubject = async () => {
      setSubject(null);
      try {
        const docRef = doc(db, "subjects", params.slug);
        const docSnap = await getDoc(docRef);
        if (!active) return;
        if (docSnap.exists()) {
          const subjectData = docSnap.data() as Subject;
          if (params.slug === "porting" && !canViewPorting(user?.access, subjectData.isPublic, localFirebase)) {
            return;
          }

          const canPreview =
            user?.access === "admin" || user?.access === "member";

          // The sidebar is the only navigation on chapter and test pages, so it
          // needs the unit's FRQs too — otherwise an FRQ is reachable only from
          // the subject landing page.
          const unitsWithFrqs = await Promise.all(
            subjectData.units.map(async (unit) => ({
              ...unit,
              frqs: await loadUnitFrqs(params.slug, unit, canPreview),
            })),
          );

          if (!active) return;
          setSubject({ ...subjectData, units: unitsWithFrqs });
        }
      } catch (error) {
        if (!active) return;
        console.error("Error fetching subject data:", error);
      }
    };

    fetchSubject().catch((error) => {
      console.error(error);
    });
    return () => { active = false; };
  }, [params.slug, user, userLoading]);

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

  // `{children}` must always render: this layout wraps server-rendered chapter
  // pages, and short-circuiting on the client `loading`/`error` state (which is
  // `loading === true` during SSR) would strip the chapter content and its
  // page-level JSON-LD out of the static HTML. The sidebar's own subject fetch is
  // independent of the page, so a sidebar load failure just omits the rail — the
  // page renders (and surfaces any content errors) regardless.
  return (
    <div className="relative flex min-h-screen">
      {subject ? (
        <SubjectSidebar
          subject={subject}
          preview={user?.access === "member" || user?.access === "admin"}
          completedChapterIds={completedChapterIds}
        />
      ) : null}
      {children}
    </div>
  );
}
