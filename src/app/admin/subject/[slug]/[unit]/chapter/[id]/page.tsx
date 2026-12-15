"use client";
import dynamic from "next/dynamic";
import { useUser } from "@/components/hooks/UserContext";
import { buttonVariants } from "@/components/ui/button";
import { ArrowLeft, ExternalLink, UserRoundCog } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { Link } from "@/app/admin/subject/link";
import { cn } from "@/lib/utils";

// EditorJS initializes browser DOM classes at import time.
const ArticleCreator = dynamic(() => import("@/components/article-creator/ArticleCreator"), { ssr: false });

const Page = () => {
  const { user, loading } = useUser();

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = searchParams ?? new URLSearchParams();

  const pathParts = (pathname ?? "").split("/").slice(-4);

  useEffect(() => {
    if ((!user || user?.access === "user") && !loading) {
      router.push("/");
    }
  }, [user, loading, router]);

  return (
      <div className="flex grow flex-col px-10 pt-10 xl:px-20">
      <div className="mb-4 flex items-center justify-between gap-2">
        <Link
          className={cn(buttonVariants({ variant: "outline" }), "w-min")}
          href={`/admin/subject/${pathParts[0]}`}
        >
          <ArrowLeft className="mr-2" />
          Return to Subject
        </Link>
        <h1 className="hidden text-center md:block">
          <Link
            href={`/subject/${pathParts[0]}`}
            className="flex justify-center gap-1"
          >
            <b>{decodeURIComponent(query.get("subject") ?? "")}</b> Unit{" "}
            {decodeURIComponent(query.get("unitIndex") ?? "")}
            <ExternalLink />
          </Link>
          <Link
            href={`/subject/${pathParts[0]}/unit-${decodeURIComponent(query.get("unitIndex") ?? "")}-${pathParts[1]}/chapter/${pathParts[3]}/view`}
            className="flex justify-center gap-1"
          >
            {decodeURIComponent(query.get("chapter") ?? "")}
            <ExternalLink />
          </Link>
        </h1>
        <Link
          className={cn(buttonVariants({ variant: "outline" }), "w-min")}
          href={`/admin`}
        >
          <UserRoundCog className="mr-2" />
          Return to Admin Dashboard
        </Link>
      </div>
      <ArticleCreator className="mt-4 grow" />
    </div>
  );
};

export default Page;
