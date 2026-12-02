import { auth, db } from "@/lib/firebase";
import type { User as FirebaseUser } from "firebase/auth";
import type { User } from "@/types/user";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
} from "firebase/firestore";

let cachedUser: User | null = null;
let cacheTimestamp: number | null = null;

// Expiration time in milliseconds (1 week)
const CACHE_EXPIRATION_TIME = 7 * 24 * 60 * 60 * 1000;

// Check if cache is still valid
const isCacheValid = (): boolean => {
  if (!cacheTimestamp) return false;
  const now = Date.now();
  return now - cacheTimestamp < CACHE_EXPIRATION_TIME;
};

// Checks if there is a cached user and if it's still valid
const loadFromLocalStorage = () => {
  if (typeof window === "undefined") return;
  try {
    const storedUser = localStorage.getItem("cachedUser");
    const storedTimestamp = localStorage.getItem("cacheUserTimestamp");
    if (storedUser && storedTimestamp) {
      const parsedUser = JSON.parse(storedUser) as User | null;
      const timestamp = Number(storedTimestamp);
      if (
        parsedUser?.uid === auth.currentUser?.uid &&
        Number.isFinite(timestamp) &&
        Date.now() - timestamp < CACHE_EXPIRATION_TIME
      ) {
        cachedUser = parsedUser;
        cacheTimestamp = timestamp;
        return;
      }
    }
  } catch {
    // An unavailable or corrupt browser cache must not prevent sign-in.
  }
  clearUserCache();
};

// Kills cache
export const clearUserCache = (): void => {
  // In-memory cache cleanup
  cachedUser = null;
  cacheTimestamp = null;

  // Local storage cleanup
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem("cachedUser");
      localStorage.removeItem("cacheUserTimestamp");
    } catch {
      /* The in-memory cache is already cleared. */
    }
  }
};

// Save user to localStorage
const saveToLocalStorage = (user: User) => {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem("cachedUser", JSON.stringify(user));
    localStorage.setItem("cacheUserTimestamp", Date.now().toString());
  } catch {
    /* The current session can still use the in-memory profile. */
  }
};

// Fetch only user access from Firestore
export const getUserAccess = async (): Promise<string | null> => {
  return (await getUser())?.access ?? null;
};

const getUserAuthProvider = (user: FirebaseUser) => {
  let provider = "";
  if (user) {
    user.providerData.forEach((info) => {
      if (info.providerId === "password" && provider !== "google") {
        provider = "email";
      } else if (info.providerId === "google.com") {
        provider = "google";
      }
    });
  }
  return provider;
};
export const getUser = async (): Promise<User | null> => {
  // A cached profile describes a session; it must never establish one.
  await auth.authStateReady();
  const firebaseUser = auth.currentUser;
  if (!firebaseUser) {
    clearUserCache();
    return null;
  }
  if (cachedUser && cachedUser.uid !== firebaseUser.uid) clearUserCache();
  if (!cachedUser) {
    loadFromLocalStorage();
  }

  // If we have a cached user and it's still valid, return it
  if (cachedUser && isCacheValid()) {
    return cachedUser;
  }

  const userDoc = await getDoc(doc(db, "users", firebaseUser.uid));
  // The account may have changed while Firestore was responding.
  if (auth.currentUser?.uid !== firebaseUser.uid) return null;
  if (!userDoc.exists()) {
    clearUserCache();
    return null;
  }
  const userData = userDoc.data() as User;
  const mappedUser: User = {
    uid: firebaseUser.uid,
    displayName: userData.displayName ?? firebaseUser.displayName ?? "",
    email: userData.email ?? firebaseUser.email ?? "",
    photoURL: userData.photoURL ?? firebaseUser.photoURL ?? undefined,
    access: userData.access ?? "user",
    createdWith: userData.createdWith ?? getUserAuthProvider(firebaseUser),
    createdAt: userData.createdAt ?? new Date(0),
    lastFrqResponseAt: userData.lastFrqResponseAt,
  };
  cachedUser = mappedUser;
  cacheTimestamp = Date.now();
  saveToLocalStorage(mappedUser);
  return mappedUser;
};

// Fetch all users from Firestore. Not cached: an admin coming back to the
// admin page needs to see the roles and subjects they just changed.
export const getAllUsers = async (): Promise<User[]> => {
  try {
    const usersCollection = collection(db, "users");
    const usersSnapshot = await getDocs(usersCollection);
    const usersList: User[] = usersSnapshot.docs.map((doc) => ({
      uid: doc.id,
      ...(doc.data() as Omit<User, "uid">),
    }));
    return usersList;
  } catch (error) {
    console.error("Error fetching users:", error);
    throw error;
  }
};

// Update user role in Firestore
export const updateUserRole = async (
  authUser: User | null,
  uid: string,
  newRole: "member" | "grader" | "user" | "banned",
): Promise<void> => {
  if (!authUser || authUser.access !== "admin") {
    console.error("Unauthorized role change attempted.");
    return;
  }

  try {
    const userDocRef = doc(db, "users", uid);
    await updateDoc(userDocRef, { access: newRole });
  } catch (error) {
    console.error("Error updating user role:", error);
    throw error;
  }
};
