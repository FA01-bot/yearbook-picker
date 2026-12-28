import { firebaseConfig } from "./config.js";
export const configured = Boolean(
  firebaseConfig.databaseURL && firebaseConfig.apiKey,
);
export const seats = ["a", "b", "c"];
export const id = () => crypto.randomUUID();

export function shortlist(keys, rows, filter) {
  return keys
    .map((key) => ({
      key,
      score: seats.filter((s) => rows[s]?.[key] === "yes").length,
    }))
    .filter((item) =>
      filter === "exact" ? item.score === 2 : item.score >= Number(filter),
    )
    .sort((a, b) => b.score - a.score);
}

export function nextKey(keys, current, votes) {
  const start = keys.indexOf(current) + 1;
  const order = keys.slice(start).concat(keys.slice(0, start));
  return (
    order.find((k) => !votes[k]) ??
    order.find((k) => votes[k] === "later") ??
    current
  );
}

export function localStore() {
  const values = new Map();
  const listeners = new Map();
  return {
    uid: "local",
    async read(key) {
      return values.get(key) ?? null;
    },
    async write(changes) {
      for (const [key, value] of Object.entries(changes))
        values.set(key, value);
      for (const key in changes) listeners.get(key)?.(values.get(key));
    },
    watch(key, fn) {
      listeners.set(key, fn);
      fn(values.get(key));
      return () => listeners.delete(key);
    },
  };
}

export async function cloudStore(room, connection, fail) {
  const cdn = "https://www.gstatic.com/firebasejs/10.14.1/firebase-";
  const [app, auth, rt] = await Promise.all(
    ["app", "auth", "database"].map((name) => import(cdn + name + ".js")),
  );
  const instance = app.getApps()[0] || app.initializeApp(firebaseConfig);
  const login = auth.getAuth(instance);
  await login.authStateReady();
  const user = login.currentUser || (await auth.signInAnonymously(login)).user;
  const db = rt.getDatabase(instance);
  const path = (key) => rt.ref(db, "v4/" + room + "/" + key);
  rt.onValue(rt.ref(db, ".info/connected"), (snap) =>
    connection(snap.val() === true),
  );
  return {
    uid: user.uid,
    grant: (code) => rt.set(rt.ref(db, "grant/" + code), user.uid),
    disconnect: () => rt.goOffline(db),
    async read(key) {
      return (await rt.get(path(key))).val();
    },
    write: (changes) => rt.update(path(""), changes),
    watch: (key, fn, cancel = fail) =>
      rt.onValue(path(key), (snap) => fn(snap.val()), cancel),
  };
}
