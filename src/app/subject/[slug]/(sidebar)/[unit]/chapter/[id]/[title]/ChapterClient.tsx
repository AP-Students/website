"use client";
import Renderer from "@/components/article-creator/Renderer";
import { useFetchAndCache } from "./useFetchAndCache";
import ChapterScaffold from "./ChapterScaffold";
import "katex/dist/katex.min.css";
import { useUser } from "@/components/hooks/UserContext";
import Link from "next/link";
import { useEffect } from "react";

/**
 * Client-side chapter renderer for gated (non-public) chapters: it fetches the
 * content through Firestore with the signed-in user's auth, so members/admins can
 * preview WIP chapters. Public chapters are server-rendered by `page.tsx` and
 * never reach this component.
 */
const ChapterClient = ({
  params,
}: {
  params: { slug: string; unit: string; id: string };
}) => {
  const { user } = useUser();
  const { subject, content, loading, error } = useFetchAndCache(
    params,
    user?.access === "admin" || user?.access === "member",
  );

  useEffect(() => {
    if (subject && content) {
      const unitNum = Number(params.unit.split("-")[1]);
      const unitIndex = subject.hasUnit0 ? unitNum : unitNum - 1;
      const chapterIndex = subject.units[unitIndex]!.chapters.findIndex(
        (ch) => ch.id === params.id,
      );
      const chapter = subject.units[unitIndex]!.chapters[chapterIndex];
      const displayUnit = subject.hasUnit0 ? unitIndex : unitIndex + 1;

      document.title = `FiveHive - ${subject.title} ${displayUnit}.${chapterIndex + 1} - ${chapter?.title}`;
    }
  }, [subject, content, params.unit, params.id]);

  if (loading) {
    return (
      <div className="flex min-h-screen grow items-center justify-center text-2xl">
        Loading...
      </div>
    );
  }

  if (error) {
    return (
      <div className="grid min-h-screen grow place-content-center px-6 text-center">
        <div className="max-w-lg rounded-2xl border border-amber-200 bg-amber-50 p-8 shadow-sm dark:border-amber-900 dark:bg-amber-950/30">
          <p className="text-2xl font-semibold">
            We&apos;re still working on this topic.
          </p>
          <p className="mt-2 text-muted-foreground">
            Please check again later.
          </p>
          <Link
            href={`/subject/${params.slug}`}
            className="mt-5 inline-block text-blue-600 hover:underline"
          >
            Return to subject homepage
          </Link>
        </div>
      </div>
    );
  }

  if (subject && content) {
    const unitNum = Number(params.unit.split("-")[1]);
    const unitIndex = subject.hasUnit0 ? unitNum : unitNum - 1;
    const chapterIndex = subject.units[unitIndex]!.chapters.findIndex(
      (ch) => ch.id === params.id,
    );
    const chapter = subject.units[unitIndex]!.chapters[chapterIndex];
    const unitTitle = subject.units[unitIndex]?.title;

    if (!unitTitle || !chapter) {
      return <div>Error: Unit or chapter not found.</div>;
    }

    return (
      <ChapterScaffold
        subjectTitle={subject.title}
        subjectSlug={params.slug}
        units={subject.units}
        unitIndex={unitIndex}
        chapterIndex={chapterIndex}
        unitTitle={unitTitle}
        chapterTitle={chapter.title}
        chapterId={params.id}
        author={content.author}
        hasUnit0={subject.hasUnit0}
      >
        <Renderer
          content={content.data}
          analyticsSource={
            chapter.isPublic === true
              ? {
                  kind: "article",
                  subject: params.slug,
                  unitId: subject.units[unitIndex]!.id,
                  id: params.id,
                }
              : undefined
          }
          activityContext={{
            subject: params.slug,
            unitId: subject.units[unitIndex]!.id,
            chapterId: params.id,
          }}
        />
      </ChapterScaffold>
    );
  }

  return null;
};

export default ChapterClient;
