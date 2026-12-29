export const seats = ["19", "18", "2"];
export const ids = Array.from({ length: 215 }, (_, i) => i);
export const round = (pool, mode = "pick") => ({
  pool,
  mode,
  votes: { 19: {}, 18: {}, 2: {} },
  trail: { 19: [], 18: [], 2: [] },
  rev: { 19: 0, 18: 0, 2: 0 },
  picks: {},
});
export const init = () => ({ version: 0, epoch: 0, rounds: [round(ids)] });
export const count = (r, s) =>
  r.pool.filter((i) => ["yes", "no"].includes(r.votes[s][i])).length;
export const complete = (r) =>
  seats.every((s) => count(r, s) === r.pool.length);
export const voters = (r, i) =>
  seats.filter((s) =>
    r.mode === "pick" ? r.votes[s][i] === "yes" : r.picks[s]?.includes(i),
  );
export function groups(r) {
  const sets = [[], [], [], [], [], []];
  for (const i of r.pool) {
    let n = voters(r, i).length;
    sets[n].push(i);
    if (n >= 2) sets[4].push(i);
    sets[5].push(i);
  }
  return sets;
}
export function ranking(r) {
  const list = r.pool
    .map((i) => ({ i, n: voters(r, i).length }))
    .sort((a, b) => b.n - a.n);
  const cut = list[2].n,
    fixed = list.filter((x) => x.n > cut).map((x) => x.i),
    tied = list.filter((x) => x.n === cut).map((x) => x.i);
  const slots = 3 - fixed.length;
  return {
    list,
    tied,
    slots,
    best:
      tied.length === slots
        ? [...fixed, ...tied]
        : r.tie
          ? [...fixed, ...r.tie]
          : null,
  };
}
export function phase(r, s) {
  if (r.mode === "final")
    return !seats.every((x) => r.picks[x])
      ? "final"
      : ranking(r).best
        ? "done"
        : "tie";
  if (complete(r)) return "stats";
  if (count(r, s) === r.pool.length) return "waiting";
  if (r.pool.every((i) => r.votes[s][i])) return "later";
  return !r.rev[s] ? "start" : "voting";
}
export function check(ok) {
  if (!ok) throw Error("操作無效或進度已變更");
}
const subset = (a, p) =>
  Array.isArray(a) &&
  a.length >= 3 &&
  new Set(a).size === a.length &&
  a.every((i) => p.includes(i));
export function apply(b, a) {
  const r = b.rounds.at(-1),
    { seat: s, type, i, value, items } = a;
  check(
    seats.includes(s) && a.round === b.rounds.length && a.epoch === b.epoch,
  );
  if (type === "vote") {
    check(
      r.mode === "pick" &&
        r.pool.includes(i) &&
        a.rev === r.rev[s] &&
        ["yes", "no", "later", "back"].includes(value),
    );
    const q = r.trail[s];
    if (value === "back") {
      check(q.at(-1) === i);
      delete r.votes[s][i];
      q.pop();
      r.resume ??= {};
      r.resume[s] = i;
    } else {
      r.votes[s][i] = value;
      r.trail[s] = q.filter((k) => k !== i).concat(i);
      if (r.resume) delete r.resume[s];
    }
  } else if (type === "next" || type === "final") {
    check(
      s === "19" &&
        a.version === b.version &&
        r.mode === "pick" &&
        complete(r) &&
        subset(items, r.pool) &&
        b.rounds.length < (type === "next" ? 49 : 50),
    );
    b.rounds.push(round(items, type === "final" ? "final" : "pick"));
  } else if (type === "submit") {
    check(
      r.mode === "final" &&
        !r.picks[s] &&
        items?.length === 3 &&
        subset(items, r.pool),
    );
    r.picks[s] = items;
  } else {
    check(
      type === "tie" &&
        s === "19" &&
        phase(r, s) === "tie" &&
        a.version === b.version,
    );
    const { slots, tied } = ranking(r);
    check(
      Array.isArray(items) &&
        items.length === slots &&
        new Set(items).size === slots &&
        items.every((x) => tied.includes(x)),
    );
    r.tie = items;
  }
  if (b.rounds.at(-1) === r) r.rev[s]++;
  b.version++;
  return b;
}
