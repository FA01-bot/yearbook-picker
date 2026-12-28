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

// The public build never contains an access key or any album data.
const repo = "https://api.github.com/repos/FA01-bot/yearbook-data/contents/";
const contained =
  typeof document !== "undefined" && !!document.getElementById("edition");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function albumDb() {
  return new Promise((resolve, reject) => {
    const op = indexedDB.open("picker-layouts-1", 1);
    op.onupgradeneeded = () => op.result.createObjectStore("files");
    op.onsuccess = () => resolve(op.result);
    op.onerror = () => reject(op.error);
  });
}
export async function installAlbum(file) {
  if (!file || file.size > 125000000) throw Error("請選取原始版型包");
  const zip = await JSZip.loadAsync(file);
  const files = [
    "progress.json",
    "thumbs.zip",
    ...Array.from({ length: 22 }, (_, i) => "pack" + i + ".zip"),
  ];
  const entries = [];
  for (const name of files) {
    const item = zip.file(name);
    if (
      !item ||
      item._data.uncompressedSize > 6000000 ||
      item._data.uncompressedSize !== item._data.compressedSize
    )
      throw Error("版型包格式不符");
    entries.push([name, await item.async("arraybuffer")]);
  }
  const first = JSON.parse(new TextDecoder().decode(entries[0][1]));
  if (
    first.state.size !== 215 ||
    first.state.token !== "edition-1" ||
    first.users.length !== 3 ||
    Object.keys(first.names).length !== 215
  )
    throw Error("不是本屆的版型包");
  for (let j = 1; j < entries.length; j++) {
    const z = await JSZip.loadAsync(entries[j][1]);
    for (let i = 0; i < 215; i++) {
      if (j !== 1 && Math.floor(i / 10) !== j - 2) continue;
      const pic = z.file("p" + i + ".jpg");
      if (
        !pic ||
        pic._data.uncompressedSize > 330000 ||
        pic._data.compressedSize !== pic._data.uncompressedSize
      )
        throw Error("版型包缺少圖片");
    }
  }
  const db = await albumDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("files", "readwrite");
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      for (const [k, v] of entries) tx.objectStore("files").put(v, k);
    });
    localStorage.setItem(slot + "installed", "1");
  } finally {
    db.close();
  }
}
async function storedFile(name) {
  const db = await albumDb();
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction("files").objectStore("files").get(name);
      req.onsuccess = () =>
        req.result ? resolve(req.result) : reject(Error("請重新載入版型包"));
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

const slot = "yearbook:v5:";
function encode(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let data = "";
  for (let i = 0; i < bytes.length; i += 4096)
    data += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(data);
}
export async function cloudStore(user, token, connection, notify, problem) {
  const offline = !token;
  const pendingKey = slot + (offline ? "local:" : "online:") + user;
  const albumKey = slot + "edition-1";
  const listeners = new Map(),
    packs = new Map();
  let book,
    seat,
    timer,
    flushing,
    online = true,
    writing = false;
  let pending = JSON.parse(localStorage.getItem(pendingKey) || "null");
  function net(value) {
    if (online !== value) {
      online = value;
      connection(value);
    }
  }
  async function request(path, body, raw = false) {
    const response = await fetch(repo + path, {
      method: body ? "PUT" : "GET",
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
      headers: {
        Authorization: "Bearer " + token,
        Accept: raw
          ? "application/vnd.github.raw+json"
          : "application/vnd.github+json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(35000),
    });
    if (!response.ok) {
      const error = Error(
        [401, 403, 404].includes(response.status)
          ? "私人資料存取失敗，請確認裝置授權及 GitHub 用量。"
          : "同步未完成，請稍後重試。",
      );
      error.status = response.status;
      throw error;
    }
    return raw ? response.arrayBuffer() : response.json();
  }
  async function load() {
    if (offline)
      return JSON.parse(
        localStorage.getItem(albumKey) ||
          (contained
            ? document.getElementById("edition").textContent
            : new TextDecoder().decode(await storedFile("progress.json"))),
      );
    const file = await request("progress.json");
    const data = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(file.content), (x) => x.charCodeAt(0)),
      ),
    );
    Object.defineProperty(data, "fileSha", { value: file.sha });
    return data;
  }
  async function save(next) {
    next.version++;
    if (offline) localStorage.setItem(albumKey, JSON.stringify(next));
    else {
      const result = await request("progress.json", {
        message: "Update selection progress",
        sha: next.fileSha,
        content: encode(next),
      });
      if (!result.content?.sha) throw Error("無法確認同步");
    }
  }
  function read(path) {
    if (path === "state") return book.state;
    const [, round, kind, s] = path.split("/");
    if (round !== book.state.token) return null;
    return (kind === "stats" ? book.stats : book.rows)[s];
  }
  function receive(b) {
    if (book && b.version < book.version) return;
    book = b;
    for (const [path, fn] of [...listeners])
      if (listeners.get(path) === fn) fn(read(path));
  }
  function attach(b) {
    if (!pending) return b;
    const row = b.rows[seat],
      st = b.stats[seat];
    if (b.state.token !== pending.token || st.rev !== pending.base) {
      if (b.state.token !== pending.token || st.commit !== pending.commit)
        problem("另一台裝置已變更這份進度，已載入雲端版本。請核對最後幾票。");
      pending = null;
      localStorage.removeItem(pendingKey);
      return b;
    }
    b.rows[seat] = { ...pending.row };
    b.stats[seat] = { ...pending.stats, commit: pending.commit };
    return b;
  }
  async function image(path) {
    const [kind, k] = path.split("/");
    const pack =
      kind === "thumbs"
        ? "thumbs"
        : "pack" + Math.floor(Number(k.slice(1)) / 10);
    if (!packs.has(pack)) {
      const promise = (async () => {
        const zip =
          offline && !contained
            ? await JSZip.loadAsync(await storedFile(pack + ".zip"))
            : offline
              ? await JSZip.loadAsync(
                  document.getElementById(pack).textContent,
                  {
                    base64: true,
                  },
                )
              : await JSZip.loadAsync(await request(pack + ".zip", null, true));
        return zip;
      })().catch((e) => {
        packs.delete(pack);
        throw e;
      });
      packs.set(pack, promise);
      if (packs.size > 4)
        packs.delete([...packs.keys()].find((k) => k !== "thumbs"));
    }
    const zip = await packs.get(pack);
    return (
      "data:image/jpeg;base64," + (await zip.file(k + ".jpg").async("base64"))
    );
  }
  function schedule() {
    if (!timer)
      timer = setTimeout(() => {
        timer = null;
        flush().catch(problem);
      }, 12000);
  }
  async function exclusive(fn) {
    if (offline && navigator.locks)
      return navigator.locks.request(albumKey, fn);
    return fn();
  }
  async function commit(nextState) {
    for (let retry = 0; retry < 5; retry++) {
      const current = await load();
      if (nextState) {
        if (
          current.state.token !== nextState.previous ||
          seats.some(
            (s) =>
              current.stats[s].rev !== nextState.guard[s] ||
              current.stats[s].n !== current.state.size,
          )
        ) {
          receive(current);
          throw Error("本輪票數已變動，請重新確認。");
        }
        current.state = nextState;
        current.stats = Object.fromEntries(
          seats.map((s) => [s, { rev: 0, n: 0 }]),
        );
        current.rows = { a: {}, b: {}, c: {} };
      } else {
        attach(current);
        if (!pending) {
          receive(current);
          return;
        }
      }
      const copy = pending;
      try {
        await save(current);
      } catch (e) {
        if ([409, 422].includes(e.status)) {
          await pause(300 + Math.random() * 1200);
          continue;
        }
        throw e;
      }
      if (copy && pending === copy) {
        pending = null;
        localStorage.removeItem(pendingKey);
      }
      receive(current);
      return;
    }
    throw Error("多人正在同步，會再重試。");
  }
  async function flush() {
    if (flushing) return flushing;
    if (!pending) return;
    clearTimeout(timer);
    timer = null;
    flushing = exclusive(() => commit())
      .then(() => {
        net(true);
        notify(offline ? "已存本機" : "已同步");
      })
      .catch((e) => {
        schedule();
        net(false);
        throw e;
      })
      .finally(() => (flushing = null));
    return flushing;
  }
  async function poll() {
    if (writing || flushing || document.hidden) return;
    if (pending) {
      if (!online || !timer) await flush().catch(problem);
      return;
    }
    try {
      const b = await load();
      if (!writing && !flushing && !pending && b.version > book.version)
        receive(b);
      net(true);
    } catch (e) {
      net(false);
      problem(e);
    }
  }
  const first = await load();
  seat = seats[first.users.indexOf(user)];
  if (!seat) throw Error("找不到這個名稱，請確認後再試。");
  receive(attach(first));
  if (pending) schedule();
  return {
    async merge(data) {
      if (!offline) throw Error();
      await exclusive(async () => {
        const b = await load();
        if (b.state.token !== data.round) throw Error();
        b.rows[data.seat] = data.row;
        b.stats[data.seat] = {
          rev: b.stats[data.seat].rev + 1,
          n: Object.values(data.row).filter((v) => v !== "later").length,
        };
        await save(b);
        receive(b);
      });
    },
    seat,
    names: book.names,
    user,
    flush,
    get dirty() {
      return !!pending;
    },
    start() {
      if (!offline) setInterval(poll, 15000);
      window.addEventListener("online", poll);
      window.addEventListener("storage", (e) => {
        if (e.key === albumKey) poll();
      });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) flush().catch(problem);
        else poll();
      });
    },
    async read(path) {
      return /^(images|thumbs)\//.test(path) ? image(path) : read(path);
    },
    watch(path, fn) {
      let last;
      const cb = (value) => {
        const s = JSON.stringify(value);
        if (s !== last) {
          last = s;
          fn(value);
        }
      };
      listeners.set(path, cb);
      cb(read(path));
      return () => listeners.delete(path);
    },
    async write(changes) {
      writing = true;
      try {
        if (flushing) await flushing;
        const [path, value] = Object.entries(changes)[0];
        if (path === "state") {
          await flush();
          await exclusive(() => commit(value));
          return;
        }
        const [, round, , who, k] = path.split("/"),
          stats = changes["rounds/" + round + "/stats/" + who];
        if (
          round !== book.state.token ||
          who !== seat ||
          stats.rev !== book.stats[seat].rev + 1
        )
          throw Error("進度已變動，請重試。");
        const row = { ...book.rows[seat], [k]: value };
        if (value === "unset") delete row[k];
        const patch = {
          row,
          stats,
          base: pending?.base ?? book.stats[seat].rev,
          token: round,
          commit: id(),
        };
        localStorage.setItem(pendingKey, JSON.stringify(patch));
        pending = patch;
        const updated = structuredClone(book);
        updated.rows[seat] = row;
        updated.stats[seat] = stats;
        receive(updated);
        if (
          offline ||
          stats.n === book.state.size ||
          (stats.n === book.state.size - 1 && value === "later")
        )
          await flush();
        else schedule();
      } finally {
        writing = false;
      }
    },
  };
}
