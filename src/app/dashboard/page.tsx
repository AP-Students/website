"use client";
import Navbar from "@/components/global/navbar";
import Footer from "@/components/global/footer";
import { useUser } from "@/components/hooks/UserContext";
import Link from "next/link";
import { getAuthHref } from "@/lib/redirect";
import ExperienceCard from "@/components/dashboard/ExperienceCard";
import DashboardHeader from "@/components/dashboard/DashboardHeader";
import DashboardTabs from "@/components/dashboard/DashboardTabs";
import MyClasses from "@/components/dashboard/MyClasses";
import GlobalStats from "@/components/dashboard/GlobalStats";
import StreakBar from "@/components/dashboard/StreakBar";
import ActivityCalendar from "@/components/dashboard/ActivityCalendar";
import AchievementsCard from "@/components/dashboard/AchievementsCard";
import FriendsPanel from "@/components/dashboard/FriendsPanel";
import { useAchievements } from "@/components/hooks/useAchievements";
import RecentActivity from "@/components/dashboard/RecentActivity";
import SubmissionHistory from "@/components/dashboard/SubmissionHistory";
import SavedAndInProgress, {
  InProgressList,
  SavedList,
} from "@/components/dashboard/SavedAndInProgress";
import { listSavedItems, unsaveItem } from "@/lib/savedItems";
import { toast } from "sonner";
import { useEffect, useState } from "react";
import { doc, onSnapshot, Timestamp } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import type { User } from "@/types/user";
import type { SavedItem } from "@/types/dashboard";
import { useStudyStreak } from "@/components/hooks/useStudyStreak";
import { useLiveStats } from "@/components/hooks/useLiveStats";
import { useXpProgress } from "@/components/hooks/useXpProgress";
import { useInProgress } from "@/components/hooks/useInProgress";
import { useNotifications } from "@/components/hooks/useNotifications";
import NotificationFeed from "@/components/dashboard/NotificationFeed";
import ProfileView from "@/components/dashboard/ProfileView";
import { streakAsOf } from "@/lib/gamification/streak";
import { toDayKey } from "@/lib/gamification/calendarDay";
import ProfileVisibility from "@/components/dashboard/ProfileVisibility";
import Leaderboard from "@/components/dashboard/Leaderboard";
import LeaderboardAnnouncement from "@/components/dashboard/LeaderboardAnnouncement";

function LoadError({ children }: { children: string }) {
  return (
    <p role="alert" className="rounded-md bg-red-100 p-4 text-red-700">
      {children}
    </p>
  );
}

export default function Dashboard() {
  const { user, loading } = useUser();

  const [userDoc, setUserDoc] = useState<User | null | undefined>(undefined);
  const uid = user?.uid;
  const { studyStreak, error: streakError } = useStudyStreak(uid);
  const { progress: xpProgress, error: xpError } = useXpProgress(uid);
  // Undefined until the server has answered, so the card shows a dash and not
  // a made-up 0.
  const { stats: liveStats } = useLiveStats(uid);
  const inProgress = useInProgress(uid);
  const {
    stats: achievementStats,
    earnedIds,
    error: achievementError,
  } = useAchievements(uid);
  const {
    notifications,
    error: notificationError,
    markRead,
  } = useNotifications(uid);

  const tomorrowStart = new Date();
  tomorrowStart.setHours(24, 0, 0, 0);
  const accountCreatedAt = userDoc?.createdAt as Date | Timestamp | undefined;
  const accountCreatedAtMs = accountCreatedAt
    ? accountCreatedAt instanceof Date
      ? accountCreatedAt.getTime()
      : accountCreatedAt.toMillis()
    : auth.currentUser?.metadata.creationTime
      ? Date.parse(auth.currentUser.metadata.creationTime)
      : undefined;
  const showLeaderboardAnnouncement =
    accountCreatedAtMs !== undefined &&
    Number.isFinite(accountCreatedAtMs) &&
    accountCreatedAtMs < tomorrowStart.getTime();

  useEffect(() => {
    if (!uid) return;
    setUserDoc(undefined);
    return onSnapshot(
      doc(db, "users", uid),
      (snapshot) => {
        setUserDoc(
          snapshot.exists()
            ? { ...(snapshot.data() as Omit<User, "uid">), uid: snapshot.id }
            : null,
        );
      },
      (error) => {
        console.error("Error loading user:", error);
        setUserDoc(null);
      },
    );
  }, [uid]);

  // The user's actual saved readings/problems — reuse the dashboard SavedItem
  // contract instead of a separate model or a fixture.
  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    listSavedItems(uid)
      .then((items) => {
        if (!cancelled) setSavedItems(items);
      })
      .catch((error) => {
        console.error("Error loading saved items:", error);
        if (!cancelled) setSavedItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  // Waits for the delete before dropping the row, so a failed delete never
  // leaves an item that looks removed but comes back on the next load.
  const removeSaved = async (id: string) => {
    if (!uid) return;
    try {
      await unsaveItem(uid, id);
      setSavedItems((items) => items.filter((item) => item.id !== id));
    } catch (error) {
      console.error("Error removing saved item:", error);
      toast.error("Couldn't remove this item. Please try again.");
    }
  };

  if (loading) {
    return (
      <div>
        <Navbar />
        <div
          role="status"
          className="flex min-h-[60vh] items-center justify-center text-gray-500"
        >
          Loading your dashboard…
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen flex-col">
        <Navbar />
        <main className="flex flex-1 items-center justify-center bg-primary-foreground px-4 py-12">
          <section className="w-full max-w-lg rounded-xl border border-gray-200 bg-white p-8 text-center shadow-sm">
            <h1 className="text-3xl font-bold">
              Log in or sign up to view your dashboard
            </h1>
            <p className="mt-3 text-gray-600">
              Your dashboard keeps track of your progress, achievements, and
              activity. Log in or create an account to see it.
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <Link
                href={getAuthHref("/login", "/dashboard")}
                className="rounded-md border border-gray-300 px-6 py-3 font-semibold text-gray-800 hover:bg-gray-50"
              >
                Log in
              </Link>
              <Link
                href={getAuthHref("/signup", "/dashboard")}
                className="rounded-md bg-primary px-6 py-3 font-semibold text-white hover:opacity-90"
              >
                Sign up
              </Link>
            </div>
          </section>
        </main>
        <Footer />
      </div>
    );
  }

  const achievements = achievementError ? (
    <LoadError>
      Couldn&apos;t load your achievements. Refresh to try again.
    </LoadError>
  ) : achievementStats && earnedIds ? (
    <AchievementsCard stats={achievementStats} earnedIds={earnedIds} />
  ) : (
    <p className="text-gray-500">Loading your achievements…</p>
  );

  const overview = (
    <div className="grid grid-cols-1 gap-10 md:grid-cols-2">
      {/* Left column */}
      <div className="flex flex-col gap-8">
        {xpProgress ? (
          <ExperienceCard
            level={xpProgress.level}
            xpIntoLevel={xpProgress.xpIntoLevel}
            xpForNextLevel={xpProgress.xpForNextLevel}
          />
        ) : xpError ? (
          <LoadError>
            Couldn&apos;t load your XP. Refresh to try again.
          </LoadError>
        ) : (
          <p className="text-gray-500">Loading your XP…</p>
        )}
        {studyStreak ? (
          <StreakBar
            streak={studyStreak.streak}
            timeZone={studyStreak.timeZone}
            calendarDays={studyStreak.calendarDays}
          />
        ) : streakError ? (
          <LoadError>
            Couldn&apos;t load your streak. Refresh to try again.
          </LoadError>
        ) : (
          <p className="text-gray-500">Loading your streak…</p>
        )}
        <GlobalStats
          problemsSolved={liveStats?.problemsSolved ?? null}
          subjectsCompleted={liveStats?.subjectsCompleted ?? null}
          totalXp={xpProgress?.xp ?? null}
        />
        <RecentActivity uid={user.uid} />
      </div>

      {/* Right column */}
      <div className="flex flex-col gap-8">
        {achievements}
        {userDoc === undefined ? (
          <p className="text-gray-500">Loading your classes…</p>
        ) : (
          <MyClasses uid={user.uid} subjectSlugs={userDoc?.mySubjects ?? []} />
        )}
        <SavedAndInProgress
          saved={savedItems}
          inProgress={inProgress}
          onRemoveSaved={(id) => void removeSaved(id)}
        />
      </div>
    </div>
  );

  const profile =
    xpProgress && studyStreak && liveStats && earnedIds ? (
      <ProfileView
        displayName={(userDoc ?? user).displayName}
        photoURL={(userDoc ?? user).photoURL}
        xp={xpProgress.xp}
        streak={streakAsOf(
          studyStreak.streak,
          toDayKey(new Date(), studyStreak.timeZone),
        )}
        problemsSolved={liveStats.problemsSolved}
        subjectsCompleted={liveStats.subjectsCompleted}
        earnedIds={earnedIds}
      />
    ) : (xpError ?? streakError ?? achievementError) ? (
      <LoadError>
        Couldn&apos;t load your profile. Refresh to try again.
      </LoadError>
    ) : (
      <p className="text-gray-500">Loading your profile…</p>
    );

  return (
    <div>
      <Navbar />
      <DashboardHeader
        user={userDoc ?? user}
        level={xpProgress?.level}
        classCount={userDoc?.mySubjects?.length}
        notifications={notifications}
        markRead={markRead}
      />

      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-8">
        {showLeaderboardAnnouncement && userDoc && (
          <LeaderboardAnnouncement
            key={user.uid}
            uid={user.uid}
            dismissedAnnouncements={userDoc.dismissedAnnouncements ?? []}
          />
        )}
        {notificationError && (
          <LoadError>
            Couldn&apos;t load your notifications. Refresh to try again.
          </LoadError>
        )}
        <NotificationFeed notifications={notifications} markRead={markRead} />
        <DashboardTabs
          panels={{
            overview,
            history: <SubmissionHistory uid={user.uid} />,
            calendar: studyStreak ? (
              <ActivityCalendar
                calendarDays={studyStreak.calendarDays}
                timeZone={studyStreak.timeZone}
              />
            ) : streakError ? (
              <LoadError>
                Couldn&apos;t load your activity. Refresh to try again.
              </LoadError>
            ) : (
              <p className="text-gray-500">Loading your activity…</p>
            ),
            saved: (
              <SavedList
                saved={savedItems}
                onRemove={(id) => void removeSaved(id)}
                limit={Infinity}
              />
            ),
            "in-progress": (
              <InProgressList inProgress={inProgress} limit={Infinity} />
            ),
            achievements,
            leaderboard: (
              <Leaderboard
                uid={user.uid}
                xp={xpProgress?.xp}
                xpFailed={Boolean(xpError)}
                displayName={(userDoc ?? user).displayName}
                photoURL={(userDoc ?? user).photoURL}
              />
            ),
            profile: (
              <>
                {profile}
                <ProfileVisibility uid={user.uid} />
                <div className="mt-12">
                  <FriendsPanel uid={user.uid} username={userDoc?.username} />
                </div>
              </>
            ),
          }}
        />
      </div>

      <Footer />
    </div>
  );
}
