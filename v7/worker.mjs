import { init, apply, check } from "./public/model.mjs";
const reply = (obj, status = 200) =>
  Response.json(obj, { status, headers: { "Cache-Control": "no-store" } });
export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (!["/api/state", "/api/action", "/api/restore"].includes(path))
      return reply({}, 404);
    if (
      path === "/api/state"
        ? req.method !== "GET"
        : req.method !== "POST" ||
          req.headers.get("Content-Type") !== "application/json" ||
          req.headers.get("Origin") !== new URL(req.url).origin
    )
      return reply({}, 403);
    if (
      path === "/api/restore" &&
      (!env.RESTORE_SECRET ||
        req.headers.get("Authorization") !== "Bearer " + env.RESTORE_SECRET)
    )
      return reply({}, 403);
    if (
      Number(req.headers.get("Content-Length")) >
      (path === "/api/restore" ? 1500000 : 4096)
    )
      return reply({}, 413);
    return env.BOOK.get(env.BOOK.idFromName("2026")).fetch(req);
  },
};
export class Book {
  constructor(ctx) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS book (id INTEGER PRIMARY KEY,body TEXT)",
    );
  }
  async fetch(req) {
    const a = req.method === "POST" ? await req.json().catch(() => null) : null;
    return this.ctx.storage.transactionSync(() => {
      let b =
        JSON.parse(
          this.sql.exec("SELECT body FROM book WHERE id=1").toArray()[0]
            ?.body || "null",
        ) || init();
      if (req.method === "GET") return reply(b);
      try {
        if (new URL(req.url).pathname === "/api/restore") {
          const fresh = init();
          check(a.rounds.length > 0 && a.rounds.length <= 50);
          for (const [idx, r] of a.rounds.entries()) {
            const act = (seat, type, args) =>
              apply(fresh, {
                seat,
                type,
                epoch: 0,
                version: fresh.version,
                round: fresh.rounds.length,
                rev: fresh.rounds.at(-1).rev[seat],
                ...args,
              });
            if (idx)
              act("19", r.mode === "pick" ? "next" : "final", {
                items: r.pool,
              });
            check(
              JSON.stringify(r.pool) ===
                JSON.stringify(fresh.rounds.at(-1).pool) &&
                r.mode === fresh.rounds.at(-1).mode,
            );
            for (const s of ["19", "18", "2"]) {
              for (const i of r.trail[s])
                act(s, "vote", { i, value: r.votes[s][i] });
              check(Object.keys(r.votes[s]).length === r.trail[s].length);
              if (r.resume?.[s] != null) {
                const i = r.resume[s];
                check(!r.votes[s][i]);
                act(s, "vote", { i, value: "later" });
                act(s, "vote", { i, value: "back" });
              }
              if (r.picks[s]) act(s, "submit", { items: r.picks[s] });
            }
            if (r.tie) act("19", "tie", { items: r.tie });
          }
          check(Object.values(fresh.rounds[0].trail).some((row) => row.length));
          fresh.epoch = b.epoch + 1;
          fresh.version = b.version + 1;
          b = fresh;
        } else {
          check(typeof a.id === "string" && /^[a-f0-9-]{36}$/.test(a.id));
          if (b.recent?.includes(a.id)) return reply(b);
          apply(b, a);
          b.recent = [...(b.recent || []).slice(-29), a.id];
        }
      } catch {
        return reply(
          JSON.parse(
            this.sql.exec("SELECT body FROM book WHERE id=1").toArray()[0]
              ?.body || "null",
          ) || init(),
          409,
        );
      }
      this.sql.exec(
        "INSERT OR REPLACE INTO book VALUES(1,?)",
        JSON.stringify(b),
      );
      return reply(b);
    });
  }
}
