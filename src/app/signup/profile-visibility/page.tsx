"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged } from "firebase/auth";
import { arrayUnion, doc, updateDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { getSafeRedirectPath } from "@/lib/redirect";
import { Button } from "@/components/ui/button";
import { LEADERBOARD_ANNOUNCEMENT_ID } from "@/lib/dashboard/announcements";

export default function SignupProfileVisibility() {
  const router = useRouter();
  const [authReady, setAuthReady] = useState(false);
  const [choice, setChoice] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setAuthReady(true);
      if (!user) router.replace("/signup");
    });
  }, [router]);

  const finish = async () => {
    if (choice === null || !auth.currentUser) return;
    setSaving(true);
    setError("");

    try {
      const response = await fetch("/api/profile/visibility", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await auth.currentUser.getIdToken()}`,
        },
        body: JSON.stringify({ isPublic: choice }),
      });
      if (!response.ok) throw new Error("Unable to save your profile setting");

      await updateDoc(doc(db, "users", auth.currentUser.uid), {
        dismissedAnnouncements: arrayUnion(LEADERBOARD_ANNOUNCEMENT_ID),
      });

      const redirectPath = getSafeRedirectPath(
        new URLSearchParams(window.location.search).get("redirect"),
      );
      router.replace(redirectPath ?? "/");
    } catch (cause) {
      console.error("Unable to save new account visibility", cause);
      setError("We couldn’t save your choice. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-primary-foreground px-4 py-8">
      <section className="w-full max-w-xl rounded-xl border border-gray-200 bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-3xl font-bold">Who can see your profile?</h1>
        <p className="mt-4 text-gray-700">
          Anyone with the link can view your profile, even if they aren&apos;t
          logged in. Here&apos;s exactly what making your profile public shows:
        </p>

        <div className="mt-5 rounded-lg bg-gray-50 p-4">
          <h2 className="font-semibold">If you make your profile public, people can see:</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-700">
            <li>Your first name and photo</li>
            <li>Your level and XP</li>
            <li>Your current streak</li>
            <li>Problems solved and subjects completed</li>
            <li>The achievements you&apos;ve earned</li>
          </ul>
          <p className="mt-3 text-sm text-gray-600">
            Your email, activity, and calendar always stay private. You can
            switch back to private at any time.
          </p>
        </div>

        <fieldset className="mt-6 space-y-3" disabled={!authReady || saving}>
          <legend className="mb-3 font-semibold">Choose your profile visibility</legend>
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-4 hover:bg-gray-50">
            <input
              type="radio"
              name="profile-visibility"
              checked={choice === false}
              onChange={() => setChoice(false)}
              className="mt-1"
            />
            <span>
              <span className="block font-semibold">Keep my account private</span>
              <span className="mt-1 block text-sm text-gray-600">
                Only you and your friends can see your profile.
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-4 hover:bg-gray-50">
            <input
              type="radio"
              name="profile-visibility"
              checked={choice === true}
              onChange={() => setChoice(true)}
              className="mt-1"
            />
            <span>
              <span className="block font-semibold">Make my account public</span>
              <span className="mt-1 block text-sm text-gray-600">
                Let anyone view the profile details listed above.
              </span>
            </span>
          </label>
        </fieldset>

        {error && (
          <p role="alert" className="mt-4 text-sm text-red-600">
            {error}
          </p>
        )}

        <Button
          type="button"
          className="mt-6 w-full"
          disabled={!authReady || choice === null || saving}
          onClick={() => void finish()}
        >
          {saving ? "Saving…" : "Continue"}
        </Button>
      </section>
    </main>
  );
}
