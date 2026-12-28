import {
  seats,
  id,
  cloudStore,
  finalBoard,
  decide,
  localStore,
  shortlist,
  nextKey,
} from "./store.js?v=61";
const $ = (name) => document.getElementById(name);
function status(text) {
  $("status").textContent = text === "已存本機" ? "" : text;
}
function showTools() {
  $("setupTools").hidden = $("setup").hidden;
  $("roomTools").hidden = $("room").hidden;
  $("tools").showModal();
}
$("more").onclick = showTools;
$("done").onclick = () => $("tools").close();
$("tools").addEventListener("close", () => {
  $("gallery").open = false;
});
for (const key of ["restore", "take"]) {
  $(key).addEventListener("change", () => {
    if ($(key).files.length) $("tools").close();
  });
}

function warn(text = "") {
  $("error").hidden = !text;
  $("error").textContent = text;
}
function fail(e) {
  warn("操作失敗。" + e.message);
}
const labels = { yes: "喜歡", no: "淘汰", later: "稍後再看" };
let db, seat, state, names, keys, active, pinned, previous;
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
  exporting = false;
function button(text, fn) {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = fn;
  return b;
}
function controls() {
  for (const b of $("actions").children)
    b.disabled = busy || !online || !ready || !Object.hasOwn(stats, seat);
  for (const key of ["picker", "back", "role", "retry", "next", "pin"])
    $(key).disabled = busy;
  $("pin").disabled = busy || !ready;
  $("undo").disabled = busy || !online || !undo.length;
  $("back").disabled = busy || !ready || !online || !trail().length;
  $("next").disabled = busy || !online || !selection.length;
}
function connection(value) {
  online = value;
  status(value ? (demo ? "單機試選" : "已連線") : "離線，請保持頁面開啟");
  controls();
  if (state) {
    tally();
    if (value && active && !ready) show(active);
    if (value) gallery();
  }
}
const embedded = !!$("edition");
let deviceLocal =
  embedded || localStorage.getItem("yearbook:v5:installed") === "1";
const report = (e) => warn(e.message || String(e));
const savedText = () =>
  demo
    ? "單機試選"
    : db.dirty
      ? "已存本機，等待同步"
      : deviceLocal
        ? "已存本機"
        : "已同步";
$("give").onclick = () => {
  const blob = new Blob(
    [JSON.stringify({ round: state.token, seat, row: votes })],
    { type: "application/json" },
  );
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), {
    href: url,
    download: "拾頁-" + db.user + "-第" + state.round + "輪.json",
  }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
$("take").onchange = async () => {
  const f = $("take").files[0];
  $("take").value = "";
  if (!f || busy || !deviceLocal || demo) return;
  try {
    if (f.size > 50000) throw Error();
    const data = JSON.parse(await f.text());
    if (
      data.round !== state.token ||
      !seats.includes(data.seat) ||
      !data.row ||
      !Object.entries(data.row).every(
        ([k, v]) => keys.includes(k) && Object.hasOwn(labels, v),
      )
    )
      throw Error();
    if (
      !confirm(
        "以檔案中的 " +
          Object.keys(data.row).length +
          " 筆選擇取代本機 " +
          numberOf[data.seat] +
          " 席本輪進度？",
      )
    )
      return;
    await db.merge(data);
    warn();
    status("已匯入本機");
  } catch {
    warn("無法匯入，請確認是同一輪的個人選票。");
  }
};
function setup() {
  $("setup").hidden = false;
  $("device").hidden = embedded;
  status("");
}
$("login").onsubmit = async (e) => {
  e.preventDefault();
  if (!e.submitter || $("begin").disabled) return;
  warn();
  const user = e.submitter.value;
  const token = embedded
    ? ""
    : $("permit").value.trim() || sessionStorage.getItem("picker:v5:access");
  if (!deviceLocal && !token) {
    $("device").open = true;
    showTools();
    return;
  }
  $("begin").disabled = true;
  status("讀取進度…");
  try {
    db = await cloudStore(user, token, connection, status, report);
    deviceLocal = !token;
    if (token) sessionStorage.setItem("picker:v5:access", token);
    $("permit").value = "";
    seat = db.seat;
    names = db.names;
    demo = false;
    db.start();
    connection(true);
    await openRoom();
    status(savedText());
  } catch (e) {
    report(e);
    status("請確認名稱與授權");
  } finally {
    $("begin").disabled = false;
  }
};
$("leave").onclick = async () => {
  if (busy || exporting) return;
  $("tools").close();
  try {
    await db.flush?.();
    location.reload();
  } catch (e) {
    report(e);
  }
};
$("sync").onclick = async () => {
  try {
    await db.flush();
    status(savedText());
    warn();
  } catch (e) {
    report(e);
  }
};
$("forget").onclick = () => {
  sessionStorage.removeItem("picker:v5:access");
  $("permit").value = "";
  status("已清除授權");
};
window.onbeforeunload = (e) => {
  if (busy || uploading || exporting || db?.dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
};
async function openRoom() {
  $("setup").hidden = true;
  $("role").value = seat;
  $("room").hidden = false;
  $("transfer").hidden = demo || !deviceLocal;
  $("sync").hidden = demo || deviceLocal;
  $("role").hidden = !demo;
  db.watch("state", (s) => {
    if (s && s.token !== state?.token) startRound(s).catch(fail);
  });
}
$("role").onchange = () => {
  seat = $("role").value;
  startRound(state).catch(fail);
};
const prefix = () => "rounds/" + state.token + "/";
async function startRound(s) {
  const session = ++generation;
  $("gallery").open = false;
  $("search").value = "";
  $("scope").value = "";
  ++tallyId;
  ++renderId;
  stops.forEach((stop) => stop());
  stops = [];
  if (state?.token !== s.token) $("filter").value = "3";
  state = s;
  reviewing = editing = false;
  final = {};
  draftId = "";
  finalMode(false);
  $("resumeFinal").hidden = true;
  stops.push(
    db.watch("final/" + s.token, (v) => {
      final = v || {};
      if (Object.keys(stats).length === 3 && state === s) tally();
    }),
  );
  keys = Object.keys(s.pool).sort(
    (a, b) => Number(a.slice(1)) - Number(b.slice(1)),
  );
  undo = [];
  selection = [];
  resultVersion = "";
  $("zoom").close();
  $("tools").close();
  $("backup").hidden = true;
  votes = {};
  stats = {};
  previous = pinned = active = null;
  ready = false;
  controls();
  $("reference").hidden = $("results").hidden = true;
  $("pin").textContent = "固定比較";
  $("pin").setAttribute("aria-pressed", "false");
  $("title").textContent =
    "第 " + s.round + " 輪 · " + (demo ? numberOf[seat] : db.user);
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
      () => {},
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
    stats[seat]?.resume || (stats[seat]?.key && nextKey(keys, stats[seat].key, votes)) ||
      keys.find((k) => !votes[k]) ||
      keys.find((k) => votes[k] === "later") ||
      keys[0],
  );
}
function choice() {
  $("choice").textContent = labels[votes[active]] || "待選";
  $("totals").textContent = Object.entries(labels)
    .map(
      ([v, label]) =>
        label + " " + Object.values(votes).filter((x) => x === v).length,
    )
    .join("　");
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
  const comparing = pinned && pinned !== active;
  $("reference").hidden = !comparing;
  $("caption").textContent =
    (comparing ? "參考圖 " + names[pinned] + " ｜ " : "") +
    "目前投票 " +
    names[active];
  $("hint").textContent = !pinned
    ? "固定這張作為參考，換圖後就能一起看。"
    : comparing
      ? "只對標示「目前投票」的圖片投票。"
      : "已固定。投票後自動換圖，也可從「•••」挑另一張。";
}
$("pin").onclick = () => {
  pinned = pinned ? null : active;
  if (pinned) $("reference").src = $("photo").src;
  else $("reference").removeAttribute("src");
  $("pin").textContent = pinned ? "解除固定" : "固定比較";
  $("pin").setAttribute("aria-pressed", String(!!pinned));
  caption();
};
$("picker").onchange = () => {
  $("tools").close();
  show($("picker").value);
};
function trail(){const s=stats[seat];if(!keys)return [];return (s?.trail??[...keys.filter(k=>k!==s?.key),s?.key]).filter(k=>votes[k])}
$("back").onclick = () => {const key=trail().at(-1);if(key)vote("unset",{key,back:true})};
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
  $("tools").close();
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
  if (final.ballots && !confirm("修改初選將清除本輪決選票，確定修改？")) return;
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
  const historyKeys=trail().filter(k=>k!==key);if(value!=="unset")historyKeys.push(key);
  const target = prefix() + "votes/" + seat;
  try {
    await db.write({
      [demo ? target : target + "/" + key]: demo ? row : value,
      [prefix() + "stats/" + seat]: { key, n, rev, trail:historyKeys, resume:item?key:null },
    });
    if (session !== generation) return;
    status(savedText());
    if(item?.back)undo=undo.filter(x=>x.key!==key);else if (item) undo.pop();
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
    !$("finalPanel").hidden ||
    $("tools").open ||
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
    ...displayOrder.map((s) => {
      const block = document.createElement("div");
      const meter = document.createElement("progress");
      meter.max = keys.length;
      meter.value = stats[s]?.n || 0;
      block.append(
        numberOf[s] + "　" + meter.value + " / " + keys.length,
        meter,
      );
      return block;
    }),
  );
  $("results").hidden = true;
  $("backup").hidden = true;
  if (busy || !online || !seats.every((s) => stats[s]?.n === keys.length)) {
    $("finalPanel").hidden = true;
    $("resumeFinal").hidden = true;
    $("viewer").hidden = false;
    return;
  }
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
    if (!reviewing) renderFinal();
    else finalMode(false);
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
setup();
$("theme").onclick = () => {
  const dark =
    getComputedStyle(document.documentElement).colorScheme === "dark";
  document.documentElement.dataset.theme = localStorage.pickerTheme = dark
    ? "light"
    : "dark";
};
if (localStorage.pickerTheme)
  document.documentElement.dataset.theme = localStorage.pickerTheme;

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
          $("tools").close();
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
async function bundle(backup, winners) {
  if (exporting || !online || (!winners && $("results").hidden)) return;
  exporting = true;
  warn();
  const session = generation,
    version = resultVersion,
    round = state.round;
  const chosenKeys = winners || (backup ? keys : selection.map((x) => x.key));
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
        (!winners && $("results").hidden)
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
  for (const key of ["begin", "restore"]) $(key).disabled = true;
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
    for (const k of ["begin", "restore"]) $(k).disabled = false;
  }
};

const numberOf = { a: "19", b: "2", c: "18" };
const displayOrder = ["a", "c", "b"];
let final = {},
  reviewing = false,
  editing = false,
  finalBusy = false,
  choosing = [],
  draftId = "",
  finalTicket = 0;
function finalMode(on) {
  $("finalPanel").hidden = !on;
  $("viewer").hidden = on;
  $("results").hidden = on;
  $("resumeFinal").hidden = on;
  $("gallery").hidden = on;
  $("picker").parentElement.hidden = on;
  $("undo").hidden = on;
}
function board() {
  return finalBoard(keys, rows, final);
}
function setReview(value) {
  reviewing = value;
  if (value) finalMode(false);
  else renderFinal();
  (value ? $("results") : $("finalPanel")).scrollIntoView({ block: "start" });
}
$("review").onclick = () => setReview(true);
$("resumeFinal").onclick = () => setReview(false);
$("editFinal").onclick = () => {
  editing = true;
  draftId = "";
  renderFinal();
};
function finalPicture(item, badge) {
  const pic = document.createElement("img");
  pic.alt = names[item.key];
  const open = button("", async () => {
    try {
      const ticket = finalTicket;
      const src = await image(item.key);
      if (ticket !== finalTicket || $("finalPanel").hidden) return;
      $("large").src = src;
      $("zoom").showModal();
    } catch {
      warn("預覽載入失敗，請再點一次。");
    }
  });
  open.className = "enlarge";
  open.title = "點圖放大";
  open.append(pic);
  const tag = document.createElement("span");
  tag.textContent = badge;
  open.append(tag);
  db.read("thumbs/" + item.key)
    .then((src) => (pic.src = src))
    .catch(() => (pic.alt = "點圖重試"));
  return open;
}
function renderFinal() {
  if (
    !state ||
    reviewing ||
    !seats.every((s) => stats[s]?.n === keys.length) ||
    !rows?.a ||
    !online
  )
    return;
  ++finalTicket;
  finalMode(true);
  const b = board(),
    mine = b.ballots[seat],
    tie = b.tied.length > 0 && b.winners.length < 3;
  const done = b.winners.length === 3 && !editing;
  const resolving = tie && seat === "a" && !editing;
  const choosingNow =
    !done && !resolving && b.candidates.length > 3 && (!mine || editing);
  const tooFew = b.candidates.length < 3;
  const canExpand = tooFew && keys.length >= 3 && seat === "a";
  const need = resolving ? 3 - b.winners.length : 3;
  const items = done
    ? b.winners
    : resolving
      ? b.tied
      : choosingNow
        ? b.candidates
        : tie
          ? b.ranked
          : b.candidates.filter((x) => mine?.includes(x.key));
  const kind = canExpand ? "expand" : resolving ? "tie" : "ballot";
  const guard = JSON.stringify(resolving ? b.ballots : mine || []);
  const identity = [state.token, b.signature, seat, kind, guard, editing].join(
    "/",
  );
  if (identity !== draftId) {
    draftId = identity;
    choosing = choosingNow && mine ? [...mine] : [];
  }
  const counts = b.common.filter((x) => x.score === 3).length;
  const summary =
    "三人都喜歡 " +
    counts +
    " 張，兩人喜歡 " +
    (b.common.length - counts) +
    " 張。";
  $("finalTitle").textContent = done
    ? "最喜歡的 3 張"
    : tooFew
      ? "共同入選不足 3 張"
      : resolving
        ? "同票決選 · 還差 " + need + " 張"
        : choosingNow
          ? "決選 · 挑出最喜歡的 3 張"
          : tie
            ? "等待 19 決定同票名額"
            : "已送出你的 3 張";
  $("finalInfo").textContent = done
    ? b.candidates.length === 3
      ? "候選剛好 3 張，全部入選。"
      : "三人各選 3 張，按決選票數入選。" +
        (final.tie ? "同票名額由 19 選定。" : "")
    : tooFew
      ? summary +
        (keys.length < 3
          ? "本輪圖片不足 3 張。"
          : canExpand
            ? "可擴大到至少一票，仍不足時列出本輪全部圖片。"
            : "請由 19 擴大候選範圍。")
      : resolving
        ? "只需從下列同票圖片選出 " + need + " 張。較高票的圖片已保留。"
        : choosingNow
          ? summary +
            (final.expand ? "已擴大候選範圍。" : "") +
            "點圖放大，按下方按鈕選取。每人限投 3 張。"
          : tie
            ? "三人已投完，最後的入選名額同票。"
            : "三人都送出後會顯示共同結果。";
  $("finalNote").textContent =
    tooFew || b.candidates.length === 3
      ? ""
      : displayOrder
          .map((s) => numberOf[s] + (b.ballots[s] ? " 已送出" : " 未送出"))
          .join("　");
  const submit = $("finalSubmit");
  submit.hidden = !(choosingNow || resolving || canExpand);
  submit.textContent = canExpand
    ? "擴大候選範圍"
    : resolving
      ? "確認入選"
      : "送出我的 3 張";
  $("editFinal").hidden = !mine || editing || resolving;
  $("winnerList").hidden = $("winnerZip").hidden = !done;
  const grid = $("finalGrid");
  grid.classList.toggle("winners", done);
  const interactive = choosingNow || resolving;
  const buttons = [];
  function paint() {
    $("finalCount").textContent = interactive
      ? "已選 " + choosing.length + " / " + need
      : done
        ? "共 3 張"
        : "";
    submit.disabled = finalBusy || (!canExpand && choosing.length !== need);
    for (const [k, btn] of buttons) {
      const picked = choosing.includes(k);
      btn.textContent = picked ? "✓ 已選取" : "選這張";
      btn.setAttribute("aria-pressed", String(picked));
      btn.disabled = finalBusy || (!picked && choosing.length >= need);
    }
  }
  grid.replaceChildren(
    ...(tooFew ? b.candidates : items).map((item) => {
      const card = document.createElement("article");
      const score = done || tie ? item.points : undefined;
      const badge =
        score !== undefined && b.candidates.length > 3
          ? "決選 " + score + " 票"
          : "初選 " + item.score + " 票";
      const name = document.createElement("div");
      name.textContent = names[item.key];
      card.append(finalPicture(item, badge), name);
      if (interactive) {
        const btn = button("", () => {
          if (choosing.includes(item.key))
            choosing = choosing.filter((k) => k !== item.key);
          else if (choosing.length < need) choosing.push(item.key);
          paint();
        });
        buttons.push([item.key, btn]);
        card.append(btn);
      }
      return card;
    }),
  );
  paint();
  submit.onclick = async () => {
    if (finalBusy || submit.disabled) return;
    if (
      mine &&
      kind === "ballot" &&
      !confirm("要更新你的決選票嗎？會重新計算共同結果。")
    )
      return;
    finalBusy = true;
    paint();
    warn();
    try {
      const action = {
        kind,
        who: seat,
        picks: [...choosing],
        guard,
        signature: b.signature,
        token: state.token,
      };
      if (demo) {
        const result = decide(keys, rows, final, action);
        await db.write({ ["final/" + state.token]: result });
      } else await db.finalVote(action);
      editing = false;
      draftId = "";
      status(savedText());
      $("finalPanel").scrollIntoView({ block: "start" });
    } catch (e) {
      report(e);
    } finally {
      finalBusy = false;
      renderFinal();
    }
  };
}
$("winnerList").onclick = () =>
  download(
    board().winners.map((x) => names[x.key]),
    "最喜歡的3張.txt",
  );
$("winnerZip").onclick = () =>
  bundle(
    false,
    board().winners.map((x) => x.key),
  );

