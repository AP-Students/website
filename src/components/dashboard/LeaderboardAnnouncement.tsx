"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { arrayUnion, doc, getDoc, updateDoc } from "firebase/firestore";
import { X } from "lucide-react";
import { toast } from "sonner";
import { db } from "@/lib/firebase";
import { LEADERBOARD_ANNOUNCEMENT_ID } from "@/lib/dashboard/announcements";

export default function LeaderboardAnnouncement({
  uid,
  dismissedAnnouncements,
}: {
  uid: string;
  dismissedAnnouncements: string[];
}) {
  const [isPublic, setIsPublic] = useState<boolean>();
  const [dismissed, setDismissed] = useState(() =>
    dismissedAnnouncements.includes(LEADERBOARD_ANNOUNCEMENT_ID),
  );

  useEffect(() => {
    let cancelled = false;
    getDoc(doc(db, "profiles", uid))
      .then((snapshot) => {
        if (!cancelled) setIsPublic(snapshot.data()?.isPublic === true);
      })
      .catch((error) => {
        console.error("Unable to load profile visibility", error);
      });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  if (dismissed || isPublic !== false) return null;

  const dismiss = async () => {
    setDismissed(true);
    try {
      await updateDoc(doc(db, "users", uid), {
        dismissedAnnouncements: arrayUnion(LEADERBOARD_ANNOUNCEMENT_ID),
      });
    } catch (error) {
      console.error("Unable to dismiss leaderboard announcement", error);
      setDismissed(false);
      toast.error("Couldn't dismiss the announcement. Please try again.");
    }
  };

  return (
    <aside
      aria-labelledby="leaderboard-announcement-title"
      className="mb-6 flex items-start justify-between gap-4 rounded-lg border border-orange-200 bg-orange-50 p-4"
    >
      <div>
        <h2 id="leaderboard-announcement-title" className="font-semibold">
          The FiveHive leaderboard is here
        </h2>
        <p className="mt-1 text-sm text-gray-700">
          See how your XP compares with other students. Joining requires a
          public profile, which shares your name, photo, and profile stats.
          Your email, study activity, and calendar stay private. You can change
          your visibility choice at any time.
        </p>
        <Link
          href="/dashboard#leaderboard"
          onClick={() => void dismiss()}
          className="mt-2 inline-block font-semibold text-primary underline underline-offset-2"
        >
          View the leaderboard
        </Link>
      </div>
      <button
        type="button"
        aria-label="Dismiss leaderboard announcement"
        onClick={() => void dismiss()}
        className="shrink-0 rounded-md p-1 text-gray-500 hover:bg-orange-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </aside>
  );
}
