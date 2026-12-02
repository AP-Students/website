import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import ts from "typescript";

type Profile = { uid: string; access: string };
type AuthAccount = { uid: string; providerData: { providerId: string }[] };
const account = (uid: string): AuthAccount => ({
  uid,
  providerData: [{ providerId: "password" }],
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function moduleAt<T>(
  path: string,
  dependencies: Record<string, unknown>,
  globals: Record<string, unknown> = {},
): T {
  const exports = {};
  const output = ts.transpileModule(
    readFileSync(new URL(path, import.meta.url), "utf8"),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    },
  ).outputText;
  runInNewContext(output, {
    exports,
    console,
    Date,
    queueMicrotask,
    require: (name: string) => {
      assert.ok(name in dependencies, name);
      return dependencies[name];
    },
    ...globals,
  });
  return exports as T;
}
function userModule(options: {
  current: AuthAccount | null;
  cached?: Profile;
  ready?: Promise<void>;
  document?: (uid: string) => Promise<unknown>;
  brokenStorage?: boolean;
}) {
  const stored = new Map<string, string>();
  if (options.cached) {
    stored.set("cachedUser", JSON.stringify(options.cached));
    stored.set("cacheUserTimestamp", String(Date.now()));
  }
  const auth = {
    currentUser: options.current,
    authStateReady: () => options.ready ?? Promise.resolve(),
    onAuthStateChanged: (listener: (user: AuthAccount | null) => void) => {
      queueMicrotask(() => listener(auth.currentUser));
      return () => {};
    },
  };
  const reads: string[] = [];
  const localStorage = {
    getItem: (key: string) => {
      if (options.brokenStorage) throw new Error("Storage unavailable");
      return stored.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (options.brokenStorage) throw new Error("Storage unavailable");
      stored.set(key, value);
    },
    removeItem: (key: string) => {
      if (options.brokenStorage) throw new Error("Storage unavailable");
      stored.delete(key);
    },
  };
  const users = moduleAt<{
    getUser: () => Promise<Profile | null>;
    getUserAccess: () => Promise<string | null>;
  }>(
    "../src/components/hooks/users.ts",
    {
      "@/lib/firebase": { auth, db: {} },
      "firebase/firestore": {
        doc: (_db: unknown, _collection: string, uid: string) => uid,
        getDoc: async (uid: string) => {
          reads.push(uid);
          const profile = options.document
            ? await options.document(uid)
            : { uid, access: "user" };
          return {
            exists: () => !!profile,
            data: () => profile,
            get: (key: string) => (profile as Record<string, unknown>)[key],
          };
        },
      },
    },
    { window: {}, localStorage },
  );
  return { users, auth, stored, reads };
}
void test("a signed-out session cannot use a cached admin profile or access level", async () => {
  const h = userModule({
    current: null,
    cached: { uid: "old-account", access: "admin" },
  });
  assert.equal(await h.users.getUser(), null);
  assert.equal(await h.users.getUserAccess(), null);
  assert.equal(h.stored.has("cachedUser"), false);
  assert.equal(h.reads.length, 0);
});
void test("profile cache is scoped to the current Firebase account", async () => {
  const h = userModule({
    current: account("new-account"),
    cached: { uid: "old-account", access: "admin" },
  });
  const user = await h.users.getUser();
  assert.equal(user?.uid, "new-account");
  assert.equal(user?.access, "user");
  assert.equal(await h.users.getUserAccess(), "user");
  assert.deepEqual(h.reads, ["new-account"]);
});
void test("cached profiles wait for Firebase session restoration", async () => {
  const ready = deferred<void>();
  const h = userModule({
    current: null,
    cached: { uid: "restored", access: "admin" },
    ready: ready.promise,
  });
  let finished = false;
  const profile = h.users.getUser().then((user) => {
    finished = true;
    return user;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(finished, false);
  h.auth.currentUser = account("restored");
  ready.resolve();
  assert.equal((await profile)?.uid, "restored");
});
void test("a profile fetch finishing after sign-out cannot restore the old cache", async () => {
  const document = deferred<unknown>();
  const h = userModule({
    current: account("old-account"),
    document: () => document.promise,
  });
  const loading = h.users.getUser();
  await new Promise<void>((resolve) => setImmediate(resolve));
  h.auth.currentUser = null;
  document.resolve({ uid: "old-account", access: "admin" });
  assert.equal(await loading, null);
  assert.equal(h.stored.has("cachedUser"), false);
});
void test("corrupt or unavailable browser storage does not prevent a valid sign-in", async () => {
  for (const brokenStorage of [false, true]) {
    const h = userModule({
      current: account("current-account"),
      brokenStorage,
    });
    if (!brokenStorage) {
      h.stored.set("cachedUser", "malformed JSON");
      h.stored.set("cacheUserTimestamp", String(Date.now()));
    }
    assert.equal((await h.users.getUser())?.uid, "current-account");
  }
});

void test("UserProvider ignores a profile response after Firebase signs out", async () => {
  const pending: ReturnType<typeof deferred<Profile | null>>[] = [];
  const state: unknown[] = [];
  let listener!: (user: AuthAccount | null) => void;
  let effect!: () => void;
  const react = {
    createContext: () => ({ Provider: {} }),
    useState: (initial: unknown) => {
      const index = state.length;
      state.push(initial);
      return [
        initial,
        (value: unknown) => {
          state[index] = value;
        },
      ];
    },
    useRef: (current: unknown) => ({ current }),
    useCallback: (callback: unknown) => callback,
    useEffect: (callback: () => void) => {
      effect = callback;
    },
  };
  const provider = moduleAt<{ UserProvider: (props: unknown) => unknown }>(
    "../src/components/hooks/UserContext.tsx",
    {
      react,
      "react/jsx-runtime": { jsx: () => null },
      "./users": {
        getUser: () => {
          const request = deferred<Profile | null>();
          pending.push(request);
          return request.promise;
        },
        clearUserCache() {},
      },
      "@/lib/firebase": { auth: {} },
      "firebase/auth": {
        onAuthStateChanged: (_auth: unknown, callback: typeof listener) => {
          listener = callback;
          return () => {};
        },
      },
    },
  );
  provider.UserProvider({ children: null });
  effect();
  listener(account("old-account"));
  const oldProfile = pending.at(-1)!;
  listener(null);
  oldProfile.resolve({ uid: "old-account", access: "admin" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(state[0], null);
  assert.equal(state[1], false);
});
