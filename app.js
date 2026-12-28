import {
  configured,
  seats,
  id,
  cloudStore,
  localStore,
  shortlist,
  nextKey,
} from "./store.js";
const $ = (name) => document.getElementById(name);
const status = (text) => ($("status").textContent = text);
function warn(text = "") {
  $("error").hidden = !text;
  $("error").textContent = text;
}
function fail(e) {
  console.error(e);
  warn("操作失敗，請確認網路、個人連結與資料庫規則。" + e.message);
}
const labels = { yes: "喜歡", no: "淘汰", later: "稍後再看" };
let db,
  room,
  secret,
  seat,
  access,
  state,
  names,
  keys,
  active,
  pinned,
  previous;
let demo = false,
  online = false,
  ready = false,
  busy = false,
  uploading = false;
let pool = [],
  chosen = new Set(),
  resultVersion = "";
let votes = {},
  stats = {},
  rows = {},
  selection = [],
  stops = [],
  generation = 0,
  renderId = 0,
  tallyId = 0;
const cache = new Map(),
  thumbs = new Map();
let undo = [],
  revoked = false,
  exporting = false;
function denied(e) {
  revoked = true;
  online = false;
  generation++;
  renderId++;
  tallyId++;
  $("room").hidden = true;
  $("zoom").close();
  controls();
  status("連線已停止");
  warn("席位已移轉或連結失效。請向房主確認最新連結。");
}
const base = location.href.split("#")[0];
const link = (s, token) => base + "#" + [room, s, token].join(".");
const pending = "upload4:" + location.pathname;
function button(text, fn) {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = fn;
  return b;
}
async function copy(url) {
  try {
    await navigator.clipboard.writeText(url);
    status("連結已複製");
  } catch {
    prompt("請複製個人連結", url);
  }
}
function controls() {
  for (const b of $("actions").children)
    b.disabled = busy || !online || !ready || !Object.hasOwn(stats, seat);
  for (const key of ["picker", "back", "role", "retry", "next", "pin"])
    $(key).disabled = busy;
  $("pin").disabled = busy || !ready;
  $("undo").disabled = busy || !online || !undo.length;
  $("back").disabled = busy || !previous;
  $("next").disabled = busy || !online || !selection.length;
}
function connection(value) {
  if (revoked) return;
  online = value;
  status(value ? (demo ? "單機試選" : "已連線") : "離線，請保持頁面開啟");
  controls();
  if (state) {
    tally();
    if (value && active && !ready) show(active);
    if (value) gallery();
  }
}
async function preview(file) {
  const bytes = new Uint8Array(await file.slice(0, 3).arrayBuffer());
  if (bytes.join(",") !== "255,216,255") throw Error("無效 JPG " + file.name);
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    const canvas = document.createElement("canvas");
    const encode = (side, limit) => {
      for (let q = 0.84; ; q -= 0.06) {
        const r = Math.min(
          1,
          side / Math.max(img.naturalWidth, img.naturalHeight),
        );
        canvas.width = Math.max(1, Math.round(img.naturalWidth * r));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * r));
        canvas
          .getContext("2d")
          .drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL("image/jpeg", Math.max(0.45, q));
        if (data.length <= limit && data.startsWith("data:image/jpeg;base64,"))
          return data;
        if (side < 64) throw Error("圖片無法壓縮");
        side *= 0.83;
      }
    };
    return [encode(1800, 440000), encode(160, 14000)];
  } finally {
    URL.revokeObjectURL(img.src);
  }
}
function setup() {
  $("setup").hidden = false;
  $("create").disabled = !configured;
  $("intro").textContent = configured
    ? "建立房間後，將 B、C 的個人連結分別傳給同學。"
    : "尚未設定 Firebase。可先單機試選，重新整理會清除試選資料。";
  status("選圖準備");
  if (configured && localStorage.getItem(pending))
    $("resume").textContent = "有未完成的上傳。重新選取原本整批檔案即可續傳。";
}
$("files").onchange = () => {
  $("summary").textContent = $("files").files.length + " 張圖片";
};
$("create").onclick = () => create(false);
$("demo").onclick = () => create(true);
async function create(local) {
  const files = [...$("files").files].sort((a, b) =>
    a.name.localeCompare(b.name, "zh-TW", { numeric: true }),
  );
  if (files.length > 300) return warn("每房最多 300 張。");
  if (!files.length || files.some((f) => !/[.]jpe?g$/i.test(f.name)))
    return warn("請選取 JPG 或 JPEG 圖片。");
  if (
    new Set(files.map((f) => f.name.normalize().toLowerCase())).size !==
    files.length
  )
    return warn("有重複檔名，請先改名。");
  uploading = true;
  warn();
  for (const key of ["files", "create", "demo"]) $(key).disabled = true;
  try {
    demo = local;
    const signature = JSON.stringify(
      files.map((f) => [f.name, f.size, f.lastModified]),
    );
    let job = local ? null : JSON.parse(localStorage.getItem(pending));
    if (job && job.signature !== signature) {
      if (!confirm("這批檔案與上次不同。要放棄原本的續傳紀錄並建立新房間嗎？"))
        return;
      job = null;
    }
    job ??= {
      signature,
      room: id(),
      access: { a: id(), b: id(), c: id() },
      offset: 0,
    };
    room = job.room;
    access = job.access;
    secret = access.a;
    seat = "a";
    db = local ? localStore() : await cloudStore(room, connection, denied);
    if (local) connection(true);
    else {
      localStorage.setItem(pending, JSON.stringify(job));
      if (!job.created) {
        try {
          if (!job.attempted) throw Error();
          await db.write({ ["claims/" + secret]: db.uid });
        } catch {
          const code = $("code").value.trim();
          if (!/^[a-f0-9-]{36}$/.test(code)) throw Error("請輸入建房碼");
          await db.grant(code);
          job.attempted = true;
          localStorage.setItem(pending, JSON.stringify(job));
          await db.write({ access });
        }
        job.created = true;
        localStorage.setItem(pending, JSON.stringify(job));
      }
      await db.write({ ["claims/" + secret]: db.uid });
      if (await db.read("state")) return enter();
    }
    names = Object.fromEntries(files.map((f, i) => ["p" + i, f.name]));
    $("upload").hidden = false;
    $("upload").max = files.length;
    for (let i = job.offset; i < files.length; i++) {
      status("處理 " + (i + 1) + " / " + files.length);
      const [data, thumb] = await preview(files[i]);
      await db.write({ ["images/p" + i]: data, ["thumbs/p" + i]: thumb });
      job.offset = i + 1;
      $("upload").value = job.offset;
      if (!local) localStorage.setItem(pending, JSON.stringify(job));
    }
    await db.write({
      ...(local
        ? { names }
        : Object.fromEntries(
            Object.entries(names).map(([k, v]) => ["names/" + k, v]),
          )),
      state: {
        round: 1,
        size: files.length,
        token: id(),
        pool: Object.fromEntries(Object.keys(names).map((k) => [k, true])),
      },
    });
    if (local) await openRoom();
    else enter();
  } catch (e) {
    fail(e);
  } finally {
    uploading = false;
    $("files").disabled = $("demo").disabled = false;
    $("create").disabled = !configured;
  }
}
function enter() {
  uploading = false;
  localStorage.removeItem(pending);
  history.replaceState(null, "", link("a", secret));
  location.reload();
}
window.onbeforeunload = (e) => {
  if (busy || uploading || exporting) {
    e.preventDefault();
    e.returnValue = "";
  }
};
window.onhashchange = () => location.reload();
async function join() {
  if (!location.hash) return setup();
  if (!configured) return warn("請先設定 Firebase。");
  [room, seat, secret] = location.hash.slice(1).split(".");
  if (
    !seats.includes(seat) ||
    ![room, secret].every((x) => /^[a-f0-9-]{36}$/.test(x))
  )
    return warn("請使用完整的第四版個人連結。");
  db = await cloudStore(room, connection, denied);
  await db.write({ ["claims/" + secret]: db.uid });
  db.watch("claims/" + secret, (v) => {
    if (v !== db.uid) denied();
  });
  if (seat === "a") access = await db.read("access");
  names = await db.read("names");
  await openRoom();
}
async function openRoom() {
  $("setup").hidden = true;
  $("role").value = seat;
  $("room").hidden = false;
  $("copy").hidden = demo;
  $("role").hidden = !demo;
  $("manage").hidden = demo || seat !== "a";
  if (!$("manage").hidden) {
    for (const s of ["b", "c"]) {
      const row = document.createElement("div");
      row.append(
        button("複製 " + s.toUpperCase() + " 的連結", () =>
          copy(link(s, access[s])),
        ),
        button("重發", async () => {
          if (!confirm("停用 " + s.toUpperCase() + " 的舊連結並保留選票？"))
            return;
          try {
            const fresh = id();
            await db.write({
              ["access/" + s]: fresh,
              ["claims/" + access[s]]: null,
            });
            access[s] = fresh;
            await copy(link(s, fresh));
          } catch (e) {
            fail(e);
          }
        }),
      );
      $("guests").append(row);
    }
  }
  db.watch("state", (s) => {
    if (s && s.token !== state?.token) startRound(s).catch(fail);
  });
}
$("copy").onclick = () => copy(link(seat, secret));
$("role").onchange = () => {
  seat = $("role").value;
  startRound(state).catch(fail);
};
const prefix = () => "rounds/" + state.token + "/";
async function startRound(s) {
  const session = ++generation;
  ++tallyId;
  ++renderId;
  stops.forEach((stop) => stop());
  stops = [];
  if (state?.token !== s.token) $("filter").value = "3";
  state = s;
  keys = Object.keys(s.pool).sort(
    (a, b) => Number(a.slice(1)) - Number(b.slice(1)),
  );
  undo = [];
  selection = [];
  resultVersion = "";
  $("zoom").close();
  $("backup").hidden = true;
  votes = {};
  stats = {};
  previous = pinned = active = null;
  ready = false;
  controls();
  $("reference").hidden = $("results").hidden = true;
  $("pin").textContent = "固定比較";
  $("title").textContent =
    "第 " + s.round + " 輪 · " + seat.toUpperCase() + " 席";
  $("picker").replaceChildren(
    ...keys.map((k, i) => new Option(i + 1 + " · " + names[k], k)),
  );
  $("history").hidden = !s.history;
  $("archives").replaceChildren();
  for (const item of Object.values(s.history || {})) {
    $("archives").append(
      button("第 " + item.round + " 輪票數表", () =>
        download(item.lines, "第" + item.round + "輪.txt"),
      ),
    );
  }
  const path = prefix() + "votes/" + seat;
  const saved = await db.read(path);
  if (session !== generation) return;
  votes = clean(saved);
  stops.push(
    db.watch(
      path,
      (v) => {
        if (session !== generation) return;
        if (!busy && JSON.stringify(clean(v)) !== JSON.stringify(votes))
          undo = [];
        votes = clean(v);
        gallery();
        controls();
        choice();
      },
      () => {
        /* The state and claim listeners handle round changes and revocations. */
      },
    ),
  );
  for (const person of seats) {
    stops.push(
      db.watch(prefix() + "stats/" + person, (value) => {
        if (session !== generation) return;
        stats[person] = value;
        controls();
        tally();
      }),
    );
  }
  await show(
    keys.find((k) => !votes[k]) ||
      keys.find((k) => votes[k] === "later") ||
      keys[0],
  );
}
function choice() {
  $("choice").textContent = labels[votes[active]] || "待選";
}
function image(key) {
  if (!cache.has(key)) {
    const request = db
      .read("images/" + key)
      .then((data) => {
        if (!data) throw Error("圖片遺失");
        return data;
      })
      .catch((e) => {
        cache.delete(key);
        throw e;
      });
    cache.set(key, request);
    if (cache.size > 8) cache.delete(cache.keys().next().value);
  }
  return cache.get(key);
}
async function show(key) {
  const ticket = ++renderId;
  ready = false;
  controls();
  if (active && active !== key) previous = active;
  active = key;
  $("picker").value = key;
  choice();
  $("photo").removeAttribute("src");
  caption();
  try {
    const src = await image(key);
    if (ticket !== renderId) return;
    $("photo").src = src;
    await $("photo").decode();
    if (ticket !== renderId) return;
    ready = true;
    controls();
    const next = nextKey(keys, key, votes);
    if (next !== key) image(next).catch(() => {});
  } catch (e) {
    if (ticket === renderId) warn("圖片載入失敗，請按重新載圖。");
  }
}
function caption() {
  $("caption").textContent =
    (pinned ? "固定 " + names[pinned] + " ｜ " : "") +
    "目前投票 " +
    names[active];
}
$("pin").onclick = () => {
  pinned = pinned ? null : active;
  $("reference").hidden = !pinned;
  $("reference").src = $("photo").src;
  $("pin").textContent = pinned ? "解除固定" : "固定比較";
  caption();
};
$("picker").onchange = () => show($("picker").value);
$("back").onclick = () => show(previous);
$("retry").onclick = () => {
  warn();
  cache.delete(active);
  show(active);
};
for (const img of [$("photo"), $("reference")])
  img.onclick = () => {
    if (!ready) return;
    $("large").src = img.src;
    $("zoom").showModal();
  };
$("close").onclick = () => $("zoom").close();
function clean(v) {
  return Object.fromEntries(
    Object.entries(v || {}).filter(([, x]) => x !== "unset"),
  );
}
$("undo").onclick = () => {
  const item = undo.at(-1);
  if (item) vote(item.before, item);
};
async function vote(value, item) {
  if (
    !ready ||
    busy ||
    !online ||
    !Object.hasOwn(stats, seat) ||
    (!labels[value] && !item)
  )
    return;
  busy = true;
  warn();
  controls();
  $("results").hidden = true;
  status("儲存中…");
  const session = generation;
  const key = item?.key || active;
  const before = votes[key] || "unset";
  const rev = (stats[seat]?.rev || 0) + 1;
  const row = clean({ ...votes, [key]: value });
  const n = keys.filter((k) => ["yes", "no"].includes(row[k])).length;
  const target = prefix() + "votes/" + seat;
  try {
    await db.write({
      [demo ? target : target + "/" + key]: demo ? row : value,
      [prefix() + "stats/" + seat]: { key, n, rev },
    });
    if (session !== generation) return;
    status(demo ? "單機試選" : "已儲存");
    if (item) undo.pop();
    else undo.push({ key, before });
    await show(item ? key : nextKey(keys, key, row));
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
    controls();
    tally();
  }
}
$("actions").onclick = (e) => vote(e.target.dataset.v);
document.onkeydown = (e) => {
  if (
    !state ||
    $("zoom").open ||
    e.target.matches("select,input,textarea") ||
    e.repeat ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey
  )
    return;
  if (e.key === "ArrowRight") vote("yes");
  if (e.key === "ArrowLeft") vote("no");
};
let touch;
$("photo").ontouchstart = (e) => {
  touch = e.touches.length === 1 ? e.touches[0] : null;
};
$("photo").ontouchend = (e) => {
  if (!touch) return;
  const end = e.changedTouches[0];
  const dx = end.clientX - touch.clientX;
  if (
    Math.abs(dx) > 70 &&
    Math.abs(dx) > 2 * Math.abs(end.clientY - touch.clientY)
  ) {
    e.preventDefault();
    vote(dx > 0 ? "yes" : "no");
  }
  touch = null;
};
async function tally() {
  const ticket = ++tallyId;
  $("meters").replaceChildren(
    ...seats.map((s) => {
      const block = document.createElement("div");
      const meter = document.createElement("progress");
      meter.max = keys.length;
      meter.value = stats[s]?.n || 0;
      block.append(
        s.toUpperCase() + "　" + meter.value + " / " + keys.length,
        meter,
      );
      return block;
    }),
  );
  $("results").hidden = true;
  $("backup").hidden = true;
  if (busy || !online || !seats.every((s) => stats[s]?.n === keys.length))
    return;
  try {
    const path = prefix();
    const entries = await Promise.all(
      seats.map(async (s) => [s, await db.read(path + "votes/" + s)]),
    );
    const check = await Promise.all(
      seats.map((s) => db.read(path + "stats/" + s)),
    );
    if (check.some((v, i) => v?.rev !== stats[seats[i]]?.rev)) return;
    if (ticket !== tallyId || busy) return;
    if (
      entries.some(([, row]) =>
        keys.some((k) => !["yes", "no"].includes(row?.[k])),
      )
    )
      return;
    rows = Object.fromEntries(entries);
    const fingerprint = [
      state.token,
      ...seats.map((s) => stats[s].rev),
      $("filter").value,
    ].join("/");
    if (fingerprint !== resultVersion) render();
    resultVersion = fingerprint;
    $("results").hidden = false;
    $("backup").hidden = seat !== "a";
  } catch (e) {
    if (ticket === tallyId) fail(e);
  }
}
function syncSelection() {
  selection = pool.filter((item) => chosen.has(item.key));
  $("all").checked = selection.length > 0 && selection.length === pool.length;
  $("all").indeterminate =
    selection.length > 0 && selection.length < pool.length;
  $("total").textContent =
    "已選 " + selection.length + " / " + pool.length + " 張";
  $("csv").disabled =
    $("zip").disabled =
    $("save").disabled =
      !selection.length;
  $("next").hidden = seat !== "a";
  controls();
}
function render() {
  pool = shortlist(keys, rows, $("filter").value);
  chosen = new Set(pool.map((item) => item.key));
  $("matches").replaceChildren(
    ...pool.map(({ key, score }) => {
      const row = document.createElement("div");
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = true;
      check.setAttribute("aria-label", "勾選 " + names[key]);
      check.onchange = () => {
        if (check.checked) chosen.add(key);
        else chosen.delete(key);
        syncSelection();
      };
      row.append(
        check,
        button(score + " 票 · " + names[key], () => {
          if (!busy) show(key);
        }),
      );
      return row;
    }),
  );
  syncSelection();
}
$("all").onchange = () => {
  const enabled = $("all").checked;
  for (const check of $("matches").querySelectorAll("input"))
    check.checked = enabled;
  chosen = new Set(enabled ? pool.map((item) => item.key) : []);
  syncSelection();
};
$("filter").onchange = () => {
  resultVersion = "";
  render();
};
function download(lines, name) {
  const url = URL.createObjectURL(
    new Blob(["\uFEFF" + lines.join("\r\n")], {
      type: "text/plain;charset=utf-8",
    }),
  );
  Object.assign(document.createElement("a"), {
    href: url,
    download: name,
  }).click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
$("save").onclick = () =>
  download(
    selection.map((item) => names[item.key]),
    "第" + state.round + "輪入選.txt",
  );
$("next").onclick = async () => {
  if (
    !online ||
    !selection.length ||
    busy ||
    seat !== "a" ||
    $("results").hidden
  )
    return;
  if (
    !confirm(
      "以目前篩選的 " +
        selection.length +
        " 張開新一輪？本輪會封存，無法再改票。",
    )
  )
    return;
  busy = true;
  controls();
  const lines = shortlist(keys, rows, "0").map(
    ({ key, score }) => score + " 票　" + names[key],
  );
  const history = {
    ...state.history,
    ["r" + state.round]: { round: state.round, lines },
  };
  const guard = Object.fromEntries(seats.map((s) => [s, stats[s].rev]));
  try {
    await db.write({
      state: {
        round: state.round + 1,
        size: selection.length,
        token: id(),
        previous: state.token,
        guard,
        history,
        pool: Object.fromEntries(selection.map(({ key }) => [key, true])),
      },
    });
  } catch (e) {
    warn("本輪已變動，請重新確認票數後再試。");
  } finally {
    busy = false;
    controls();
    tally();
  }
};
join().catch(fail);
$("theme").onclick = () => {
  const dark =
    getComputedStyle(document.documentElement).colorScheme === "dark";
  document.documentElement.dataset.theme = localStorage.pickerTheme = dark
    ? "light"
    : "dark";
};
if (localStorage.pickerTheme)
  document.documentElement.dataset.theme = localStorage.pickerTheme;
$("gate").hidden = !configured;
$("scale").onclick = () => {
  const big = $("large").classList.toggle("big");
  $("scale").textContent = big ? "縮回" : "放大 2×";
};
$("zoom").onclose = () => {
  $("large").className = "";
  $("scale").textContent = "放大 2×";
};
$("photo").ontouchcancel = () => (touch = null);
const observer = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      observer.unobserve(target);
      const k = target.dataset.key;
      if (!thumbs.has(k)) thumbs.set(k, db.read("thumbs/" + k));
      thumbs
        .get(k)
        .then((data) => {
          if (data) target.src = data;
        })
        .catch(() => thumbs.delete(k));
    }
  },
  { root: $("grid"), rootMargin: "80px" },
);
function gallery() {
  observer.disconnect();
  if (!$("gallery").open || !keys) return;
  const q = $("search").value.toLowerCase(),
    type = $("scope").value;
  const list = keys.filter(
    (k) =>
      names[k].toLowerCase().includes(q) &&
      (!type || (votes[k] || "unset") === type),
  );
  $("grid").replaceChildren(
    ...list.map((k) => {
      const b = button(names[k] + " · " + (labels[votes[k]] || "待選"), () => {
        if (!busy) {
          $("gallery").open = false;
          show(k);
        }
      });
      const img = document.createElement("img");
      img.dataset.key = k;
      img.alt = "";
      b.prepend(img);
      observer.observe(img);
      return b;
    }),
  );
  if (!list.length) $("grid").textContent = "找不到符合的圖片";
}
$("gallery").ontoggle = $("search").oninput = $("scope").onchange = gallery;
$("csv").onclick = () =>
  download(
    [
      "檔名,票數",
      ...selection.map(({ key, score }) => {
        let n = names[key].replaceAll('"', '""');
        if (/^[\s=+@-]/.test(n)) n = "'" + n;
        return '"' + n + '",' + score;
      }),
    ],
    "第" + state.round + "輪.csv",
  );
async function bundle(backup) {
  if (exporting || !online || $("results").hidden) return;
  exporting = true;
  warn();
  const session = generation,
    version = resultVersion,
    round = state.round;
  const chosenKeys = backup ? keys : selection.map((x) => x.key);
  const zip = new JSZip();
  if (backup)
    zip.file(
      "snapshot.json",
      JSON.stringify({ format: 4, state, rows, names }),
    );
  try {
    for (const [i, k] of chosenKeys.entries()) {
      status("打包 " + (i + 1) + " / " + chosenKeys.length);
      const data = await image(k);
      if (
        session !== generation ||
        version !== resultVersion ||
        $("results").hidden ||
        revoked
      )
        throw Error("本輪已變動，請重試");
      zip.file(backup ? k + ".jpg" : names[k], data.split(",")[1], {
        base64: true,
      });
    }
    const url = URL.createObjectURL(await zip.generateAsync({ type: "blob" }));
    Object.assign(document.createElement("a"), {
      href: url,
      download: "拾頁-" + round + (backup ? "-備份" : "-預覽") + ".zip",
    }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    status("打包完成");
  } catch (e) {
    warn(e.message);
  } finally {
    exporting = false;
  }
}
$("backup").onclick = () => bundle(true);
$("zip").onclick = () => bundle(false);
$("restore").onchange = async () => {
  const file = $("restore").files[0];
  if (!file || uploading) return;
  uploading = true;
  for (const key of ["files", "create", "demo", "restore"])
    $(key).disabled = true;
  try {
    if (file.size > 120000000) throw Error();
    const zip = await JSZip.loadAsync(file);
    async function read(path, limit, mode) {
      const entry = zip.file(path);
      if (
        !entry ||
        entry._data.uncompressedSize > limit ||
        entry._data.compressedSize !== entry._data.uncompressedSize
      )
        throw Error();
      return entry.async(mode);
    }
    const snap = JSON.parse(await read("snapshot.json", 3000000, "string"));
    const s = snap.state,
      ids = Object.keys(s.pool);
    if (
      snap.format !== 4 ||
      ids.length !== s.size ||
      !ids.length ||
      ids.length > 300 ||
      !Number.isSafeInteger(s.round) ||
      !ids.every(
        (k) =>
          /^p\d{1,3}$/.test(k) &&
          typeof snap.names[k] === "string" &&
          /^[^/\\\r\n]{1,250}\.jpe?g$/i.test(snap.names[k]) &&
          seats.every((a) => ["yes", "no"].includes(snap.rows[a][k])),
      )
    )
      throw Error();
    for (const h of Object.values(s.history || {}))
      if (
        !Array.isArray(h.lines) ||
        !h.lines.every((x) => typeof x === "string")
      )
        throw Error();
    const local = localStore();
    s.token = id();
    for (const k of ids) {
      const src =
        "data:image/jpeg;base64," + (await read(k + ".jpg", 330000, "base64"));
      await local.write({ ["images/" + k]: src, ["thumbs/" + k]: src });
    }
    for (const a of seats) {
      const path = "rounds/" + s.token + "/";
      await local.write({
        [path + "votes/" + a]: snap.rows[a],
        [path + "stats/" + a]: { n: s.size, rev: 1, key: ids[0] },
      });
    }
    await local.write({ state: s });
    names = snap.names;
    demo = true;
    seat = "a";
    db = local;
    connection(true);
    warn();
    await openRoom();
  } catch {
    warn("備份無效，請使用拾頁匯出的完整備份。");
  } finally {
    uploading = false;
    for (const k of ["files", "demo", "restore"]) $(k).disabled = false;
    $("create").disabled = !configured;
  }
};
