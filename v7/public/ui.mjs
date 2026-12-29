import {
  apply,
  seats,
  count,
  groups,
  phase,
  ranking,
  voters,
} from "./model.mjs";
const $ = (id) => document.getElementById(id),
  app = $("app"),
  msg = (t) => ($("error").textContent = t);
let s,
  b,
  r,
  at,
  review = false,
  pin = null,
  filter = 4,
  chosen = new Set(),
  busy = false,
  queue = [],
  historyIndex = -1,
  scope = "all",
  last = "",
  names;
const url = (i, t = "p") => "media/" + t + i + ".jpg";
const escape = (x) =>
  x.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const btn = (key, title, c = "", off = false) =>
  '<button data-key="' +
  key +
  '" class="' +
  c +
  '" ' +
  (off ? "disabled" : "") +
  ">" +
  title +
  "</button>";
const img = (i, t = "t") =>
  "<img " +
  (t === "t" ? 'loading="lazy"' : "") +
  ' data-key="zoom:' +
  i +
  '" src="' +
  url(i, t) +
  '" alt="' +
  escape(names[i]) +
  '">';
const label = { yes: "喜歡", no: "淘汰", later: "稍後再看" };
const key = () => "book7:" + s;
const current = () => b.rounds.at(-1);
function status(t) {
  $("status").textContent = t + (last ? " · " + last : "");
}
function home() {
  app.innerHTML =
    '<section class="hero"><small>畢業紀念冊　／　215 張版型</small><h1>一起挑出<br>最喜歡的那一頁。</h1><p>點選自己的號碼，接續上次進度。</p><div class="trio">' +
    seats.map((n) => btn("seat:" + n, n + " 號", "primary")).join("") +
    "</div></section>";
}
$("home").onclick = () => {
  if (!queue.length && !busy) location.reload();
  else msg("請等待同步後再切換。");
};
$("close").onclick = () => document.querySelector("dialog").close();
function zoom(ids) {
  $("large").innerHTML = ids
    .map((i) => "<div>" + img(i, "o") + escape(names[i]) + "</div>")
    .join("");
  document.querySelector("dialog").showModal();
}
$("large").onclick = (e) => {
  if (e.target.tagName === "IMG") e.target.classList.toggle("big");
};
function download(data, name) {
  const href = URL.createObjectURL(
    data instanceof Blob ? data : new Blob([data]),
  );
  Object.assign(document.createElement("a"), { href, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}
function reset() {
  view = "";
  at = null;
  review = false;
  pin = null;
  filter = 4;
  historyIndex = -1;
  scope = "all";
  chosen = new Set();
}

if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("/sw.js")
    .catch(() => msg("目前無法離線重開。"));
const draftKey = () => [key(), b.epoch, b.rounds.length, phase(r, s)].join(":");
const cacheKey = () => key() + ":cache";
function persist(snapshot, pending) {
  const stored = JSON.parse(localStorage.getItem(cacheKey()) || "null");
  if (stored?.pending?.length && stored.pending.at(-1).id !== queue.at(-1)?.id)
    throw Error("other tab");
  localStorage.setItem(
    cacheKey(),
    JSON.stringify({ snapshot, pending, names }),
  );
}
async function sync() {
  let drain = false;
  if (!s || busy) return;
  busy = true;
  const action = queue[0];
  if (action) status("同步中");
  try {
    if (!names) {
      const m = await fetch("media/names.json", {
        signal: AbortSignal.timeout(10000),
      });
      names = await m.json();
      if (names.length !== 215) {
        names = null;
        throw Error();
      }
    }
    const res = await fetch(
      action ? "/api/action" : "/api/state",
      action
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(action),
            signal: AbortSignal.timeout(10000),
          }
        : { cache: "no-store", signal: AbortSignal.timeout(10000) },
    );
    if (!res.ok && res.status !== 409) throw Error();
    const next = await res.json();
    if (!action && queue.length) {
      drain = true;
      return;
    }
    if (action) {
      const pending = res.ok ? queue.slice(1) : [];
      if (!res.ok)
        try {
          localStorage.setItem(key() + ":conflict", JSON.stringify(queue));
        } catch {}
      try {
        persist(pending.length ? b : next, pending);
      } catch {
        msg("另一分頁有待送出的進度，請在原分頁繼續。");
      }
      queue = pending;
      if (pending.length) {
        drain = true;
        return;
      }
    } else {
      try {
        persist(next, []);
      } catch {}
    }

    if (
      !action &&
      b &&
      historyIndex < 0 &&
      b.rounds.at(-1).rev[s] !== next.rounds.at(-1).rev[s]
    ) {
      at = null;
      review = false;
      pin = null;
    }
    const changed = !b || b.version !== next.version;
    if (
      b &&
      (b.rounds.length !== next.rounds.length || b.epoch !== next.epoch)
    ) {
      reset();
      document.querySelector("dialog").close();
    }
    if (res.status === 409) {
      view = "";
      msg("進度已在別處變更，未同步選票未套用。請核對後重投。");
      reset();
    } else if (action) {
      msg("");
    }
    b = next;
    last = new Date().toLocaleTimeString("zh-TW", { hour12: false });
    status(res.status === 409 ? "同步失敗" : action ? "已儲存" : "已同步");
    // Other seats can update while the current image is decoding or a swipe is active.
    if (
      res.ok &&
      historyIndex < 0 &&
      $("stage") &&
      view === b.rounds.length + phase(current(), s) &&
      r.rev[s] === current().rev[s] &&
      current().mode === "pick"
    ) {
      r = current();
      document.querySelectorAll(".trio progress").forEach((bar, j) => {
        const seat = seats[j],
          n = count(r, seat);
        bar.value = n;
        bar.previousSibling.textContent =
          seat + "　" + n + " / " + r.pool.length;
      });
    } else if (
      changed ||
      res.status === 409 ||
      !r ||
      (action && (action.type !== "vote" || !$("stage")))
    )
      render();
    else if (historyIndex < 0) r = current();
    if (action && action.type !== "vote") scrollTo(0, 0);
  } catch (e) {
    status(
      navigator.onLine ? "同步失敗" : queue.length ? "離線待同步" : "離線",
    );
    if (!b)
      app.innerHTML =
        "<section>連線中斷，將自動重試。" +
        btn("retry", "重新連線") +
        "</section>";
  } finally {
    busy = false;
    if (drain || (!action && queue.length)) sync();
  }
}
function send(type, args) {
  if (
    (queue.length && (type !== "vote" || queue[0].type !== "vote")) ||
    historyIndex >= 0
  )
    return;
  const a = {
    type,
    seat: s,
    version: b.version,
    round: b.rounds.length,
    epoch: b.epoch,
    rev: r.rev[s],
    id: crypto.randomUUID(),
    ...args,
  };
  const projected = type === "vote" ? apply(structuredClone(b), a) : b;
  const pending = [...queue, a];
  try {
    persist(projected, pending);
  } catch {
    return msg("無法暫存，請檢查可用空間或其他分頁的待同步選票。");
  }
  queue = pending;
  if (type === "vote") {
    b = projected;
    review = false;
    at = a.value === "back" ? a.i : null;
    scope = "all";
    render();
  }
  status(navigator.onLine ? "同步中" : "離線待同步");
  sync();
}
function retryImages() {
  for (const image of document.images)
    if (image.complete && !image.naturalWidth) image.src = image.src;
}
addEventListener("online", () => {
  retryImages();
  sync();
});
document.addEventListener(
  "error",
  (e) => {
    if (e.target.parentElement?.id === "stage") {
      $("error").textContent = "圖片載入失敗，請檢查連線。";
      const retry = document.createElement("button");
      retry.textContent = "重新載圖";
      retry.onclick = () => {
        msg("");
        retryImages();
      };
      $("error").append(retry);
    }
  },
  true,
);
addEventListener("offline", () => status(queue.length ? "離線待同步" : "離線"));
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) sync();
});
setInterval(() => {
  if (!document.hidden) sync();
}, 3000);
function candidate() {
  const row = r.votes[s];
  if (at != null && r.pool.includes(at)) return at;
  return (
    r.resume?.[s] ??
    r.pool.find((i) => !row[i]) ??
    r.pool.find((i) => row[i] === "later") ??
    r.pool[0]
  );
}
function card(i, details, select = true) {
  return (
    "<article>" +
    img(i) +
    "<div>" +
    escape(names[i]) +
    "</div><small>" +
    details +
    "</small>" +
    (select
      ? btn(
          "toggle:" + i,
          chosen.has(i) ? "✓ 已選" : "選取",
          chosen.has(i) ? "on" : "",
        )
      : "") +
    "</article>"
  );
}
function gallery() {
  const row = r.votes[s],
    list = r.pool.filter(
      (i) => scope === "all" || (row[i] || "none") === scope,
    );
  return (
    '<div class="row"><select id="scope">' +
    Object.entries({ all: "全部", none: "未投票", ...label })
      .map(
        ([k, l]) =>
          '<option value="' +
          k +
          '" ' +
          (scope === k ? "selected" : "") +
          ">" +
          l +
          "</option>",
      )
      .join("") +
    '</select><select id="jump"><option value="">跳至版型 · ' +
    list.length +
    " 張</option>" +
    list
      .map((i) => '<option value="' + i + '">' + escape(names[i]) + "</option>")
      .join("") +
    "</select></div>"
  );
}
function viewer() {
  at = candidate();
  const row = r.votes[s],
    later = r.pool.filter((i) => row[i] === "later"),
    blank = r.pool.filter((i) => !row[i]);
  for (const next of [...blank, ...later].filter((i) => i !== at).slice(0, 5))
    new Image().src = url(next);
  return (
    "<section>" +
    gallery() +
    '<div id="stage">' +
    (pin !== null && pin !== at ? img(pin, "p") : "") +
    img(at, "p") +
    "</div><p>" +
    (pin !== null ? "參考圖 " + escape(names[pin]) + " ｜ " : "") +
    "目前投票　" +
    escape(names[at]) +
    " · " +
    (label[row[at]] || "待選") +
    '</p><div id="choices" class="trio">' +
    btn("no", "← 淘汰") +
    btn("later", "稍後再看") +
    btn("yes", "喜歡 →", "primary") +
    '</div><div class="row">' +
    btn("back", "回上張", "", !r.trail[s].length) +
    btn("pin", pin === null ? "固定比較" : "解除固定") +
    btn("blank", "未投 " + blank.length, "", !blank.length) +
    btn("defer", "稍後 " + later.length, "", !later.length) +
    (review ? btn("return", "結束檢查") : "") +
    "</div><small>固定後換圖可比較，只投目前版型。點圖看原圖，左右滑動或按方向鍵投票。</small>" +
    (later.length === 1 && !blank.length
      ? "<p>只剩這一張，請選喜歡或淘汰才能完成。</p>"
      : "") +
    "</section>"
  );
}
function stats() {
  const g = groups(r),
    labels = [
      "無人喜歡",
      "只有一人",
      "剛好兩人",
      "三人都喜歡",
      "至少兩人",
      "全部",
    ];
  return (
    '<section><h2>共同喜好統計</h2><div class="row">' +
    [3, 4, 2, 1, 0, 5]
      .map((k) =>
        btn(
          "filter:" + k,
          labels[k] + " · " + g[k].length,
          k === filter ? "on" : "",
        ),
      )
      .join("") +
    '</div><p>切換分類保留勾選。至少選 3 張，才能開新輪或決選。</p><div class="row">' +
    btn("all", "加選本類") +
    btn("clear", "清空勾選") +
    '</div><div class="grid">' +
    g[filter]
      .map((i) => card(i, (voters(r, i).join("、") || "無人") + " 喜歡"))
      .join("") +
    "</div>" +
    bar(false) +
    "</section>"
  );
}
function bar(final) {
  const n = chosen.size,
    need = final ? (phase(r, s) === "tie" ? ranking(r).slots : 3) : 0;
  return (
    "<nav><b>已選 " +
    n +
    (need ? " / " + need : "") +
    "</b>" +
    btn("compare", "並排比較", "", n < 2 || n > 3) +
    (final
      ? btn("confirm", "確認送出", "primary", n !== need)
      : historyIndex < 0 && s === "19"
        ? (b.rounds.length < 49
            ? btn("next", "開下一輪", "", n < 3)
            : "最後一輪，請進入決選") +
          btn("final", "進入決選", "primary", n < 3)
        : "") +
    "</nav>"
  );
}
function finals(p) {
  const info = (i) => voters(r, i).join("、") || "無票";
  if (p === "done") {
    const { best, list } = ranking(r);
    return (
      '<section><h2>最後入選的 3 張</h2><div class="grid">' +
      best
        .map((i) =>
          card(i, info(i) + " · " + voters(r, i).length + " 票", false),
        )
        .join("") +
      "</div><p>" +
      (r.tie ? "同票名額由 19 加選。" : "同票並列。") +
      "</p>" +
      btn("export", "下載原圖與結果 ZIP", "primary") +
      "<h3>決選排名</h3>" +
      list
        .map(
          (x) =>
            "<p>第 " +
            (list.findIndex((y) => y.n === x.n) + 1) +
            " 名　" +
            escape(names[x.i]) +
            " · " +
            x.n +
            " 票　" +
            info(x.i) +
            "</p>",
        )
        .join("") +
      "</section>"
    );
  }
  if (p === "tie" && s !== "19")
    return "<section>最後名額同票，等待 19 從同票版型補選。</section>";
  if (p === "final" && r.picks[s])
    return (
      '<section><h2>決選已送出</h2>等待其他人完成。<div class="grid">' +
      r.picks[s].map((i) => card(i, "我的選擇", false)).join("") +
      "</div></section>"
    );
  const tie = p === "tie",
    list = tie ? ranking(r).tied : r.pool;
  return (
    "<section><h2>" +
    (tie
      ? "同票加選 · 請補選 " + ranking(r).slots + " 張"
      : "選出最喜歡的 3 張") +
    '</h2>點圖看原圖，再按一次已選可取消。<div class="grid">' +
    list.map((i) => card(i, tie ? info(i) : "")).join("") +
    "</div>" +
    bar(true) +
    "</section>"
  );
}
let view = "";
function render() {
  r = historyIndex < 0 ? current() : b.rounds[historyIndex];
  const p = phase(r, s),
    index = historyIndex < 0 ? b.rounds.length : historyIndex + 1;
  if (view !== index + p) {
    chosen = new Set(p === "stats" ? groups(r)[4] : []);
    if (["final", "tie"].includes(p) && historyIndex < 0) {
      try {
        const saved = JSON.parse(localStorage.getItem(draftKey()) || "[]");
        const pool = p === "tie" ? ranking(r).tied : r.pool;
        chosen = new Set(
          saved
            .filter((i) => pool.includes(i))
            .slice(0, p === "tie" ? ranking(r).slots : 3),
        );
      } catch {}
    }
    view = index + p;
    review = false;
    at = null;
  }
  const body =
    queue.length && ["waiting", "stats"].includes(p)
      ? "<section>本輪選票待同步，連線後會自動確認。</section>"
      : review
        ? viewer()
        : p === "waiting"
          ? "<section><h2>第 " +
            index +
            " 輪已完成</h2>等待 " +
            seats.filter((x) => count(r, x) < r.pool.length).join("、") +
            " 完成，結果會自動顯示。</section>"
          : p === "stats"
            ? stats()
            : r.mode === "final"
              ? finals(p)
              : viewer();
  app.innerHTML =
    '<div class="row"><h2>第 ' +
    index +
    " 輪 · " +
    (r.mode === "final" ? "決選" : index === 1 ? "初選" : "進階篩選") +
    "</h2>" +
    (historyIndex >= 0
      ? btn("live", "返回目前輪次")
      : ["waiting", "stats"].includes(p) && !review
        ? btn("review", "檢查與改票")
        : "") +
    '</div><div class="trio">' +
    seats
      .map(
        (x) =>
          '<div class="' +
          (s === x ? "current" : "") +
          '">' +
          x +
          "　" +
          (r.mode === "final"
            ? r.picks[x]
              ? "已送出"
              : "選擇中"
            : count(r, x) + " / " + r.pool.length) +
          '<progress max="' +
          r.pool.length +
          '" value="' +
          (r.mode === "final"
            ? r.picks[x]
              ? r.pool.length
              : 0
            : count(r, x)) +
          '"></progress></div>',
      )
      .join("") +
    "</div>" +
    body +
    '<div class="row">' +
    b.rounds
      .slice(0, -1)
      .map((_, j) => btn("archive:" + j, "第 " + (j + 1) + " 輪結果"))
      .join("") +
    btn("backup", "備份投票紀錄") +
    "</div>";
}

function vote(value) {
  if (!r || !$("stage") || historyIndex >= 0) return;
  const preview = $("stage").lastElementChild;
  if (value !== "back" && !preview.naturalWidth)
    return msg("圖片尚未載入，請稍後再投票。");
  msg("");
  const i = value === "back" ? r.trail[s].at(-1) : at;
  if (i == null) return;
  if (value === "later" && r.votes[s][i] === "later") {
    const other = r.pool.find(
      (k) => k !== i && (!r.votes[s][k] || r.votes[s][k] === "later"),
    );
    if (other != null) {
      at = other;
      render();
    } else msg("請選喜歡或淘汰，才能完成。");
    return;
  }
  send("vote", { i, value });
}
app.onclick = async (e) => {
  const action = e.target.closest("[data-key]")?.dataset.key;
  if (!action) return;
  const [k, v] = action.split(":"),
    i = Number(v);
  if (k === "seat") {
    if (s) return;
    s = v;

    app.textContent = "正在讀取進度…";
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey()));
      if (cached && (cached.pending.length || !navigator.onLine)) {
        b = cached.snapshot;
        queue = cached.pending;
        names = cached.names;
        render();
      }
    } catch {
      msg("讀取暫存失敗，正在重新連線。");
    }
    sync();
    return;
  }
  if (k === "retry") return sync();
  if (k === "zoom") return zoom([i]);
  if (k === "compare") return zoom([...chosen]);
  if (k === "backup" && queue.length) return msg("請待同步完成後再備份。");
  if (k === "backup") return download(JSON.stringify(b), "拾頁備份.json");
  if (k === "export") {
    const zip = new JSZip(),
      { best, list } = ranking(r);
    try {
      e.target.disabled = true;
      for (const id of best) {
        let res = await fetch(url(id, "o"));
        if (!res.ok) throw Error();
        zip.file(names[id], await res.blob());
      }
      zip.file(
        "結果.csv",
        "\uFEFF排名,檔名,票數,號碼,入選\r\n" +
          list
            .map((x) =>
              [
                1 + list.findIndex((y) => y.n === x.n),
                '"' + names[x.i].replaceAll('"', '""') + '"',
                x.n,
                voters(r, x.i).join("、"),
                best.includes(x.i) ? "是" : "否",
              ].join(","),
            )
            .join("\r\n"),
      );
      download(await zip.generateAsync({ type: "blob" }), "拾頁決選.zip");
    } catch {
      msg("下載失敗，請重試");
    } finally {
      e.target.disabled = false;
    }
    return;
  }

  msg("");
  if (["no", "later", "yes", "back"].includes(k)) return vote(k);
  if (queue.length) return msg("正在同步上一筆，請稍候。");
  if (k === "pin") pin = pin === null ? at : null;
  if (k === "blank" || k === "defer")
    at = r.pool.find((x) =>
      k === "blank" ? !r.votes[s][x] : r.votes[s][x] === "later",
    );
  if (k === "review") {
    review = true;
    at = r.trail[s].at(-1);
  }
  if (k === "return") {
    review = false;
    pin = null;
  }
  if (k === "filter") filter = i;
  if (k === "clear") chosen.clear();
  if (k === "all") groups(r)[filter].forEach((x) => chosen.add(x));
  if (k === "toggle") {
    if (chosen.has(i)) chosen.delete(i);
    else if (
      r.mode === "pick" ||
      chosen.size < (phase(r, s) === "tie" ? ranking(r).slots : 3)
    )
      chosen.add(i);
    else return msg("請先取消一張再替換。");
  }
  if (k === "toggle" && r.mode === "final")
    try {
      localStorage.setItem(draftKey(), JSON.stringify([...chosen]));
    } catch {
      msg("無法暫存決選草稿。");
    }
  if (["next", "final", "confirm"].includes(k)) {
    if (
      confirm(
        k === "confirm"
          ? "確認送出？送出後不能更改。"
          : "以 " + chosen.size + " 張開始新階段？本輪將封存。",
      )
    )
      send(k === "confirm" ? (phase(r, s) === "tie" ? "tie" : "submit") : k, {
        items: [...chosen],
      });
    return;
  }
  if (k === "archive" || k === "live") {
    reset();
    view = "";
    historyIndex = k === "live" ? -1 : i;
    scrollTo(0, 0);
  }
  render();
};
app.onchange = (e) => {
  if (e.target.id === "scope") scope = e.target.value;
  if (e.target.id === "jump" && e.target.value !== "")
    at = Number(e.target.value);
  render();
};
document.onkeydown = (e) => {
  if (
    e.repeat ||
    e.target.matches("select,input") ||
    document.querySelector("dialog").open ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey
  )
    return;
  const value = {
    ArrowLeft: "no",
    ArrowRight: "yes",
    ArrowUp: "later",
    ArrowDown: "back",
  }[e.key];
  if (value && $("stage")) {
    e.preventDefault();
    vote(value);
  }
};
let touch;
app.ontouchstart = (e) =>
  (touch =
    e.target === $("stage")?.lastElementChild && e.touches.length === 1
      ? e.touches[0]
      : null);
app.ontouchend = (e) => {
  if (!touch) return;
  const end = e.changedTouches[0],
    dx = end.clientX - touch.clientX,
    dy = end.clientY - touch.clientY;
  touch = null;
  if (Math.abs(dx) > 65 && Math.abs(dx) > 2 * Math.abs(dy)) {
    e.preventDefault();
    vote(dx > 0 ? "yes" : "no");
  }
};
app.ontouchcancel = () => (touch = null);
app.addEventListener(
  "error",
  (e) => {
    if (e.target.tagName === "IMG" && e.target.parentElement?.id !== "stage")
      msg("圖片載入失敗，請確認網路後重新整理。");
  },
  true,
);
home();
