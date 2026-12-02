import React, {
  createContext,
  useState,
  useEffect,
  useContext,
  useRef,
  useCallback,
} from "react";
import { clearUserCache, getUser } from "./users";
import type { User } from "@/types/user";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";

interface UserContextType {
  user: User | null;
  loading: boolean;
  error: string | null;
  setError: (error: string | null) => void;
  setLoading: (loading: boolean) => void;
  updateUser: () => Promise<void>; // New method to force a user state update
}

const UserContext = createContext<UserContextType | undefined>(undefined);

// We need to cache this...
export const UserProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const latestRequest = useRef(0);
  const invalidateRequests = useCallback(() => {
    ++latestRequest.current;
  }, []);
  const fetchUser = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      setLoading(true);
      setError(null);
      const fetchedUser = await getUser();
      if (request !== latestRequest.current) return;
      setUser(fetchedUser);
    } catch {
      if (request === latestRequest.current) setUser(null);
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (!firebaseUser) {
        invalidateRequests();
        clearUserCache();
        setUser(null);
        setError(null);
        setLoading(false);
        return;
      }
      setUser(null);
      void fetchUser();
    });

    return () => {
      invalidateRequests();
      unsubscribe();
    };
  }, [fetchUser, invalidateRequests]);

  const updateUser = async () => {
    await fetchUser();
  };

  // Always render children: this provider wraps the whole app, so gating on the
  // client-only `loading`/`error` state (which is `loading === true` during SSR)
  // strips every page's content and JSON-LD out of the static HTML. Consumers
  // read `loading`/`user` from context and handle their own pending/auth state.
  return (
    <UserContext.Provider
      value={{ user, loading, error, setError, setLoading, updateUser }}
    >
      {children}
    </UserContext.Provider>
  );
};

export const useUser = (): UserContextType => {
  const context = useContext(UserContext);

  if (context === undefined) {
    throw new Error("useUser must be used within a UserProvider");
  }
  return context;
};
