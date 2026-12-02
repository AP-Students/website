"use client";
/* eslint-disable @typescript-eslint/no-unused-vars */

import Navbar from "@/components/global/navbar";
import Footer from "@/components/global/footer";
import type { User } from "@/types/user";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useUserManagement } from "./useUserManagement";
import { getUngradedFrqsCollectionRef } from "@/lib/firestore/frqRefs";
import apClassesData from "@/components/apClasses.json";
import { useUser } from "../../components/hooks/UserContext";
import Link from "next/link";
import { cn, formatSlug } from "@/lib/utils";
import { Ban, ClipboardPen, PencilRuler, ShieldUser, X } from "lucide-react";
import { getDocs } from "firebase/firestore";
import { Button } from "@/components/ui/button";
import { SubjectChecklist, TeamQualifications } from "./TeamQualifications";
import { authenticatedFetch } from "@/lib/analytics/client";

const apClasses = [...apClassesData.apClasses, "AP Porting"];

const Page = () => {
  const { user } = useUser();
  const router = useRouter();

  const [ungradedFrqCount, setUngradedFrqCount] = useState<number | null>(null);

  // Every FiveHive staff role grades FRQs, not just admins. Gating this on
  // "admin" alone is why a member who was told to grade saw no queue, no count,
  // and no link to either.
  const canGradeFrqs =
    user?.access === "admin" ||
    user?.access === "member" ||
    user?.access === "grader";

  useEffect(() => {
    if (!canGradeFrqs) return;

    const fetchUngradedFrqCount = async () => {
      try {
        const collectionRef = getUngradedFrqsCollectionRef();
        const snapshot = await getDocs(collectionRef);

        setUngradedFrqCount(snapshot.size);
      } catch (error) {
        console.error("Failed to fetch ungraded FRQ count:", error);
        setUngradedFrqCount(null);
      }
    };

    void fetchUngradedFrqCount();
  }, [canGradeFrqs]);

  if (!user) {
    return (
      <div className="flex h-screen items-center justify-center text-3xl">
        Authenticating user...
      </div>
    );
  }

  if (user.access === "user") {
    router.push("/");
    return null;
  }

  return (
    <div>
      <Navbar />

      <div className="mx-auto flex max-w-3xl flex-col p-8">
        <h1 className="text-5xl font-extrabold lg:text-6xl">Admin Dashboard</h1>

        {/* User management is genuinely admin-only; the grading queue is not. */}
        {user.access === "admin" && <AdminPanel user={user} />}
        {user.access === "admin" && (
          <Link
            href="/admin/visitors"
            className="mb-4 flex flex-col gap-2 rounded-lg border-4 p-4 shadow-sm hover:border-primary"
          >
            <span className="text-xl font-bold">Visitor Analytics</span>
            <span className="text-sm text-muted-foreground">
              See anonymous visitor estimates and visit trends by hour, day, and
              month.
            </span>
          </Link>
        )}
        {canGradeFrqs && (
          <Link
            href="/admin/analytics"
            className="mb-4 flex flex-col gap-2 rounded-lg border-4 p-4 shadow-sm hover:border-primary"
          >
            <span className="text-xl font-bold">Question Analytics</span>
            <span className="text-sm text-muted-foreground">
              Explore accuracy, answer distributions, FRQ scores, and time
              spent.
            </span>
          </Link>
        )}

        {canGradeFrqs && (
          <div className="mb-4 flex flex-col gap-4 rounded-lg border-4 p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-wide opacity-70">
                Ungraded FRQs
              </p>

              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold">
                  {ungradedFrqCount ?? "—"}
                </span>

                <span className="text-sm opacity-70">currently ungraded</span>
              </div>
            </div>

            <Link href="/frq-grading">
              <Button className="w-full sm:w-auto">
                Open FRQ Grading List
              </Button>
            </Link>
          </div>
        )}

        {user.access === "admin" && (
          <Link href="/admin/xp" className="mb-4">
            <Button className="w-full">XP Settings</Button>
          </Link>
        )}

        <Link href="/admin/feedback" className="hover:text-yellow-600">
          <Button className="w-full">Check Feedback & Bug Reports</Button>
        </Link>
        <br></br>
        <SelectCourse />
      </div>

      <Footer />
    </div>
  );
};

function SelectCourse() {
  const [searchTermAPClasses, setSearchTermAPClasses] = useState<string>("");

  const filteredClasses = apClasses.filter((apClass) =>
    apClass.toLowerCase().includes(searchTermAPClasses.toLowerCase().trim()),
  );

  return (
    <>
      <p className="w-full text-pretty text-lg opacity-70 sm:text-lg lg:text-xl">
        Select AP Course
      </p>
      <div className="rounded-lg border p-4 shadow-sm">
        <input
          type="text"
          className="mb-3 w-full rounded-md border p-2"
          placeholder="Search for a class..."
          value={searchTermAPClasses}
          onChange={(e) => setSearchTermAPClasses(e.target.value)}
        />
        <ul className="class-list max-h-60 divide-y overflow-y-auto rounded-md border border-sky-300">
          {filteredClasses.map((apClass: string) => (
            <li key={apClass}>
              <Link
                className="block p-2 hover:bg-sky-100"
                href={`/admin/subject/${formatSlug(apClass.replace(/AP /g, ""))}`}
              >
                {apClass}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

function AdminPanel({ user }: { user: User }) {
  // Users here is refering to the FiveHive users propagated in the changeUserRole (only seen by admins)
  const {
    users: initialUsers,
    error,
    handleRoleChange,
  } = useUserManagement(user);
  const [users, setUsers] = useState<User[]>(initialUsers);
  const [searchTermUsers, setSearchTermUsers] = useState<string>("");
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [uniqueVisitorsLifetime, setUniqueVisitorsLifetime] = useState<
    number | null
  >(null);

  useEffect(() => {
    let active = true;
    void authenticatedFetch("/api/admin/visitors")
      .then((body) => {
        const totals = (body as { totals?: { visitorsLifetime?: unknown } })
          .totals;
        if (active && typeof totals?.visitorsLifetime === "number") {
          setUniqueVisitorsLifetime(totals.visitorsLifetime);
        }
      })
      .catch((cause) => {
        console.error("Failed to fetch unique visitor count:", cause);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setUsers(initialUsers);
  }, [initialUsers]);

  const dialogRef = useRef<HTMLDialogElement>(null);

  const openDialog = () => {
    if (dialogRef.current) dialogRef.current.showModal();
  };

  const closeDialog = () => {
    if (dialogRef.current) dialogRef.current.close();
  };

  const filteredUsers = users.filter(
    (user) =>
      user.displayName
        ?.toLowerCase()
        .includes(searchTermUsers.toLowerCase().trim()) ||
      user.email
        ?.toLowerCase()
        .includes(searchTermUsers.toLowerCase().trim()) ||
      user.access?.toLowerCase().includes(searchTermUsers.toLowerCase().trim()),
  );

  return (
    <>
      <p className="w-full text-pretty text-lg opacity-70 sm:text-lg lg:text-xl">
        Change User Role
      </p>
      <div className="mb-4 rounded-lg border p-4 shadow-sm">
        <input
          type="text"
          className="mb-2 w-full rounded-md border p-2"
          placeholder="Find users by name, email, or role..."
          value={searchTermUsers}
          onChange={(e) => setSearchTermUsers(e.target.value)}
        />
        <div className="mb-2 flex flex-wrap gap-x-1 tabular-nums">
          <p>{filteredUsers.length} result(s):</p>
          <p>
            {filteredUsers.filter((u) => u.access === "admin").length} admin,{" "}
            {filteredUsers.filter((u) => u.access === "member").length} member,{" "}
            {filteredUsers.filter((u) => u.access === "user").length} user
          </p>
          {uniqueVisitorsLifetime !== null && (
            <p>
              ·{" "}
              <Link
                href="/admin/visitors"
                className="underline underline-offset-2"
              >
                {new Intl.NumberFormat().format(uniqueVisitorsLifetime)} unique
                visitors (lifetime)
              </Link>
            </p>
          )}
        </div>
        <ul className="class-list grid max-h-60 divide-y overflow-y-auto rounded-md border border-lime-300">
          {!error &&
            filteredUsers.map(
              // If error, it will show error message. Otherwise, it will show users
              (u) => (
                <li
                  key={u.uid}
                  className="grid cursor-pointer grid-cols-1 gap-x-4 p-2 text-center hover:bg-lime-100 md:grid-cols-3"
                  onClick={() => {
                    setSelectedUser(u);
                    openDialog();
                  }}
                >
                  <p className="text-left font-bold">{u.displayName}</p>
                  <p>{u.email}</p>
                  <p className="font-bold">
                    {u.access}
                    {u.access === "admin" && (
                      <ShieldUser className="ml-1 inline stroke-amber-500" />
                    )}
                    {u.access === "member" && (
                      <PencilRuler className="ml-1 inline stroke-blue-500" />
                    )}
                    {u.access === "grader" && (
                      <ClipboardPen className="ml-1 inline stroke-green-500" />
                    )}
                    {u.access === "banned" && (
                      <Ban className="ml-1 inline stroke-red-600" />
                    )}
                  </p>
                </li>
              ),
            )}
        </ul>
      </div>

      <TeamQualifications
        users={users}
        onSelect={(u) => {
          setSelectedUser(u);
          openDialog();
        }}
      />

      <dialog
        id="dialog"
        ref={dialogRef}
        className="rounded-lg border border-gray-400 p-4 pt-8 shadow-lg"
      >
        {selectedUser?.access === "admin" && <ShieldUser />}
        <button className="absolute right-1 top-1" onClick={closeDialog}>
          <X />
        </button>
        {selectedUser && (
          <>
            <h3 className="mb-4">
              {selectedUser.displayName} ({selectedUser.access})
              <br />
              <small className="text-gray-500">UID: {selectedUser.uid}</small>
              <br />
              <small className="text-gray-500">
                Email: {selectedUser.email}
              </small>
              <br />
              <small className="text-gray-500">
                Created with: {selectedUser.createdWith}
              </small>
              <br />
              <small className="text-gray-500">
                Last FRQ response:{" "}
                {selectedUser.lastFrqResponseAt?.toDate()?.toLocaleString() ??
                  "Never"}
              </small>
            </h3>
            <SubjectChecklist
              key={selectedUser.uid}
              member={selectedUser}
              onSaved={(subjects) => {
                const update = (u: User) =>
                  u.uid === selectedUser.uid
                    ? { ...u, graderSubjectAccess: subjects }
                    : u;
                setUsers((prev) => prev.map(update));
                setSelectedUser((u) => u && update(u));
              }}
            />
            {selectedUser.access === "admin" && (
              <p className="mt-4 text-sm text-gray-500">
                Admins cannot demote other admins.
              </p>
            )}
            <div
              className={cn(
                "mt-4 flex justify-between gap-4",
                selectedUser.access === "admin" && "hidden",
              )}
            >
              <button
                className={cn(
                  "rounded-md bg-blue-600 px-4 py-2 text-white",
                  selectedUser.access === "member" && "hidden",
                )}
                onClick={async () => {
                  try {
                    if (!(await handleRoleChange(selectedUser, "member")))
                      return;
                    setUsers((prev) =>
                      prev.map((user) =>
                        user.uid === selectedUser.uid
                          ? { ...user, access: "member" }
                          : user,
                      ),
                    );
                    closeDialog();
                  } catch (error) {
                    alert(
                      error instanceof Error
                        ? error.message
                        : "An unexpected error occurred.",
                    );
                  }
                }}
                disabled={selectedUser.access === "member"}
              >
                Set to Member
              </button>
              <button
                className={cn(
                  "rounded-md bg-green-600 px-4 py-2 text-white",
                  selectedUser.access === "grader" && "hidden",
                )}
                onClick={async () => {
                  try {
                    if (!(await handleRoleChange(selectedUser, "grader")))
                      return;
                    setUsers((prev) =>
                      prev.map((user) =>
                        user.uid === selectedUser.uid
                          ? { ...user, access: "grader" }
                          : user,
                      ),
                    );
                    closeDialog();
                  } catch (error) {
                    alert(
                      error instanceof Error
                        ? error.message
                        : "An unexpected error occurred.",
                    );
                  }
                }}
                disabled={selectedUser.access === "grader"}
              >
                Set to Grader
              </button>
              <button
                className={cn(
                  "rounded-md bg-stone-600 px-4 py-2 text-white",
                  selectedUser.access === "user" && "hidden",
                )}
                onClick={async () => {
                  try {
                    if (!(await handleRoleChange(selectedUser, "user"))) return;
                    setUsers((prev) =>
                      prev.map((user) =>
                        user.uid === selectedUser.uid
                          ? { ...user, access: "user" }
                          : user,
                      ),
                    );
                    closeDialog();
                  } catch (error) {
                    alert(
                      error instanceof Error
                        ? error.message
                        : "An unexpected error occurred.",
                    );
                  }
                }}
                disabled={selectedUser.access === "user"}
              >
                Set to User
              </button>
              <button
                className={cn(
                  "rounded-md bg-red-600 px-4 py-2 text-white",
                  selectedUser.access === "banned" && "hidden",
                )}
                onClick={async () => {
                  try {
                    if (!(await handleRoleChange(selectedUser, "banned")))
                      return;
                    setUsers((prev) =>
                      prev.map((user) =>
                        user.uid === selectedUser.uid
                          ? { ...user, access: "banned" }
                          : user,
                      ),
                    );
                    closeDialog();
                  } catch (error) {
                    alert(
                      error instanceof Error
                        ? error.message
                        : "An unexpected error occurred.",
                    );
                  }
                }}
                disabled={selectedUser.access === "banned"}
              >
                Ban
              </button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

export default Page;
