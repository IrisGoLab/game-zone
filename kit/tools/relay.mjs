// Local room relay for `npm run play` and for the multiplayer checks.
// It follows the real relay's envelope v1, limits and close codes, plus two additions:
//   A. GET /v1/rooms with a WebSocket upgrade: creates a room, sends one `room_created` frame, closes 1000.
//   B. GET /room/<CODE>?role=guest|host&explain=1: a refused join gets one `error` frame, then close 4004.
// Optional --lag / --jitter (ms) delay every forwarded message, per direction, order preserved.
import http from "node:http";
import crypto from "node:crypto";
import { WebSocketServer } from "ws";

export const DEFAULTS = {
  CREATE_PER_IP_PER_MIN: 3, CREATE_PER_IP_PER_HOUR: 12, OPEN_ROOMS_PER_IP: 3, MAX_ROOMS: 100,
  CONNECT_PER_IP_PER_MIN: 30, FAILS_PER_IP_PER_10MIN: 10,
  CLAIM_MS: 120_000, HOST_GRACE_MS: 60_000, MAX_ROOM_MS: 4 * 3600_000,
  MAX_MESSAGE_BYTES: 64 * 1024, MAX_PEERS: 8, GUEST_MSG_PER_SEC: 20, HOST_MSG_PER_SEC: 200, STRIKES_BEFORE_CLOSE: 3,
};
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const CODE_RE = /^[2-9A-HJ-NP-Z]{10}$/;
const RESERVED = new Set(["welcome", "peer_joined", "peer_left", "host_left", "error"]);
const newCode = () => Array.from(crypto.randomBytes(10), (b) => ALPHABET[b & 31]).join("");
const newSecret = () => crypto.randomBytes(32).toString("base64url");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const send = (ws, o) => { try { ws.send(JSON.stringify(o)); } catch { /* gone */ } };

// opts: { port, host, limits, lag, jitter, origins (null = any), testIp (honour x-test-ip), dailyLimit (test switch: no new rooms, answer daily_limit; { retryAfter: seconds } or {} for none) }
export function startRelay(opts = {}) {
  const L = { ...DEFAULTS, ...(opts.limits || {}) };
  const lag = opts.lag || 0, jitter = opts.jitter || 0;
  const rooms = new Map();           // code -> room
  const counters = new Map();        // "kind|ip" -> [timestamps]
  const stats = { rooms: 0, dropped: 0, closed4029: 0, peakGuest: 0, peakHost: 0, maxBytes: 0, closed1009: 0 };

  const hit = (kind, ip, max, win, now = Date.now()) => {
    const k = kind + "|" + ip, a = (counters.get(k) || []).filter((t) => now - t < win);
    if (a.length >= max) { counters.set(k, a); return false; }
    a.push(now); counters.set(k, a); return true;
  };
  const count = (kind, ip, win, now = Date.now()) => (counters.get(kind + "|" + ip) || []).filter((t) => now - t < win).length;
  const retryIn = (kind, ip, win) => { const a = counters.get(kind + "|" + ip) || []; return a.length ? Math.max(1, Math.ceil((a[0] + win - Date.now()) / 1000)) : 1; };
  const ipOf = (req) => (opts.testIp && req.headers["x-test-ip"]) || req.socket.remoteAddress || "unknown";
  const originOk = (req) => {
    const o = req.headers.origin;
    if (o === undefined) return true;
    if (!opts.origins) return true;
    return opts.origins.includes(o) || o === "http://" + req.headers.host;
  };

  function deliver(ws, obj) {                       // lag/jitter, order kept
    const text = JSON.stringify(obj);
    if (!lag && !jitter) { try { ws.send(text); } catch { /* closing */ } return; }
    const at = Math.max(ws._lastAt || 0, Date.now() + lag + Math.random() * jitter);
    ws._lastAt = at;
    setTimeout(() => { try { ws.send(text); } catch { /* closing */ } }, at - Date.now());
  }

  // a close comes after the last delayed message of that socket, as on a real network (otherwise `end` or `host_left` is lost behind it)
  function closeAfter(ws, code, reason) {
    const doClose = () => { try { ws.close(code, reason); } catch { /* gone */ } };
    if (!lag && !jitter) return doClose();
    const at = Math.max(ws._lastAt || 0, Date.now()) + 1;
    ws._lastAt = at;
    setTimeout(doClose, at - Date.now());
  }

  function closeRoom(room, code = 4002) {
    for (const w of [room.host, ...room.guests.values()]) if (w) closeAfter(w, code, "room_closed");
    clearTimeout(room.claimT); clearTimeout(room.graceT); clearTimeout(room.maxT);
    rooms.delete(room.code);
  }

  function create(ip) {
    if (opts.dailyLimit) return { status: 503, error: "daily_limit", retryAfter: opts.dailyLimit.retryAfter };   // the real server stops opening rooms for the rest of the UTC day
    const now = Date.now();
    // every attempt counts against the per-minute and per-hour budgets, refused or not (as the real relay does)
    if (!hit("cmin", ip, L.CREATE_PER_IP_PER_MIN, 60_000, now)) return { status: 429, error: "rate_limited", retryAfter: retryIn("cmin", ip, 60_000) };
    if (!hit("chour", ip, L.CREATE_PER_IP_PER_HOUR, 3600_000, now)) return { status: 429, error: "rate_limited", retryAfter: retryIn("chour", ip, 3600_000) };
    const mine = [...rooms.values()].filter((r) => r.ip === ip).length;
    if (mine >= L.OPEN_ROOMS_PER_IP) return { status: 429, error: "too_many_rooms", retryAfter: 60 };
    if (rooms.size >= L.MAX_ROOMS) return { status: 503, error: "capacity", retryAfter: 60 };
    let code; do code = newCode(); while (rooms.has(code));
    const secret = newSecret();
    const room = { code, ip, hash: sha(secret), host: null, guests: new Map(), live: false };
    room.claimT = setTimeout(() => { if (!room.live) closeRoom(room); }, L.CLAIM_MS);
    room.maxT = setTimeout(() => closeRoom(room), L.MAX_ROOM_MS);
    rooms.set(code, room); stats.rooms++;
    return { ok: true, code, secret };
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const json = (st, b, extra) => { res.writeHead(st, { "content-type": "application/json", ...extra }); res.end(JSON.stringify(b)); };
    if (url.pathname === "/health") { res.end("ok"); return; }
    if (url.pathname === "/v1/rooms") {
      if (req.method !== "POST") return json(405, { error: "method_not_allowed" }, { allow: "POST" });
      if (!originOk(req)) return json(403, { error: "origin" });
      const r = create(ipOf(req));
      if (!r.ok) return json(r.status, { error: r.error }, r.retryAfter ? { "retry-after": String(r.retryAfter) } : undefined);
      return json(201, { room: r.code, hostSecret: r.secret, wsPath: `/room/${r.code}`, claimWithinMs: L.CLAIM_MS, maxRoomMs: L.MAX_ROOM_MS });
    }
    if (opts.onHttp && opts.onHttp(req, res, url)) return;
    if (/^\/room\/[A-Za-z0-9]+$/.test(url.pathname)) return json(426, { error: "websocket_only" });
    json(404, { error: "not_found" });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: L.MAX_MESSAGE_BYTES, handleProtocols: (set, req) => req._proto || false });

  const REASON = { 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 409: "Conflict", 429: "Too Many Requests" };
  // an answer to a failed upgrade: the same JSON the real relay sends (a plain string for "room full")
  const refuseHttp = (socket, status, body, headers = {}) => {
    const isText = typeof body === "string";
    const text = isText ? body : JSON.stringify(body);
    const hs = { "content-type": isText ? "text/plain;charset=UTF-8" : "application/json", "content-length": Buffer.byteLength(text), connection: "close", ...headers };
    socket.write(`HTTP/1.1 ${status} ${REASON[status] || "Error"}\r\n` + Object.entries(hs).map(([k, v]) => `${k}: ${v}\r\n`).join("") + "\r\n" + text);
    socket.destroy();
  };

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, "http://x");
    const ip = ipOf(req);
    const explain = url.searchParams.get("explain") === "1";
    const finish = (fn) => wss.handleUpgrade(req, socket, head, fn);
    const refuseWs = (reason, extra = {}) => finish((ws) => {   // addition B: the page can read why
      deliver(ws, { v: 1, type: "error", room: (url.pathname.match(/\/room\/([A-Za-z0-9]+)/) || [])[1] || "", from: "relay", seq: 0, payload: { reason, ...extra } });
      closeAfter(ws, 4004, reason);
    });

    // addition A: create a room over WebSocket
    if (url.pathname === "/v1/rooms") {
      if (!originOk(req)) return refuseHttp(socket, 403, { error: "origin" });
      const r = create(ip);
      return finish((ws) => {
        if (r.ok) {
          deliver(ws, { v: 1, type: "room_created", room: r.code, from: "relay", seq: 0, payload: { hostSecret: r.secret, claimWithinMs: L.CLAIM_MS, maxRoomMs: L.MAX_ROOM_MS } });
          closeAfter(ws, 1000);
        } else {
          deliver(ws, { v: 1, type: "error", room: "", from: "relay", seq: 0, payload: { reason: r.error, retryAfter: r.retryAfter } });
          closeAfter(ws, 4003, r.error);
        }
      });
    }

    const m = url.pathname.match(/^\/room\/([A-Za-z0-9]+)$/);
    if (!m) return refuseHttp(socket, 404, { error: "not_found" });
    const code = m[1].toUpperCase();
    if (!CODE_RE.test(code)) return refuseHttp(socket, 400, { error: "bad_room_code" });
    if (!originOk(req)) return refuseHttp(socket, 403, { error: "origin" });
    const role = url.searchParams.get("role");
    if (role !== "host" && role !== "guest") return refuseHttp(socket, 400, { error: "bad_role" });
    const refuse = (status, reason) => (explain ? refuseWs(reason) : reason === "room_full" ? refuseHttp(socket, status, "room full") : refuseHttp(socket, status, { error: reason }, reason === "rate_limited" ? { "retry-after": String(retryIn("conn", ip, 60_000)) } : {}));
    const fail = () => hit("fail", ip, 1e9, 600_000);
    const failsSpent = () => count("fail", ip, 600_000) >= L.FAILS_PER_IP_PER_10MIN;

    let proto;
    if (role === "host") {
      proto = String(req.headers["sec-websocket-protocol"] || "").split(",").map((s) => s.trim()).find((s) => s.startsWith("host."));
      if (!proto || proto.length < 10) return explain ? refuseWs("bad_host_secret") : refuseHttp(socket, 401, { error: "host_secret_required" });
      req._proto = proto;                                           // echo the offered subprotocol even on a refusal
    }
    if (failsSpent() || !hit("conn", ip, L.CONNECT_PER_IP_PER_MIN, 60_000)) return refuse(429, "rate_limited");
    const room = rooms.get(code);
    if (!room) { fail(); return refuse(404, "no_such_room"); }
    if (role === "host") {
      const a = Buffer.from(sha(proto.slice(5))), b = Buffer.from(room.hash);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { fail(); return refuse(403, "bad_host_secret"); }
    } else {
      if (!room.live || !room.host) return refuse(404, "no_such_room");   // no host (not yet, or gone for a moment): the hosted server turns a guest away too, with 404 / no_such_room (4004 when explain=1)
      if ((room.host ? 1 : 0) + room.guests.size >= L.MAX_PEERS) return refuse(409, "room_full");
    }

    finish((ws) => {
      const id = role === "host" ? "host" : "g" + crypto.randomBytes(3).toString("hex");
      const att = { id, role, win: Date.now(), n: 0, strikes: 0 };
      ws._att = att; ws._room = room;
      if (role === "host") {
        if (room.host) { room.host._replaced = true; closeAfter(room.host, 4001, "replaced"); }
        room.host = ws; room.live = true;
        clearTimeout(room.claimT); clearTimeout(room.graceT);
      } else room.guests.set(id, ws);
      const peers = (room.host ? 1 : 0) + room.guests.size;
      deliver(ws, { v: 1, type: "welcome", room: code, from: "relay", seq: 0, payload: { id, role, peers, max: L.MAX_PEERS } });
      if (role === "guest" && room.host) deliver(room.host, { v: 1, type: "peer_joined", room: code, from: "relay", seq: 0, payload: { id } });

      ws.on("message", (data, isBinary) => {
        if (ws._replaced) return;
        const text = isBinary ? null : data.toString();
        if (text === "ping") { try { ws.send("pong"); } catch { /* */ } return; }
        const cap = att.role === "host" ? L.HOST_MSG_PER_SEC : L.GUEST_MSG_PER_SEC;
        const now = Date.now();
        if (now - att.win >= 1000) {
          att.strikes = att.n > cap ? att.strikes + 1 : 0; att.win = now; att.n = 0;
          if (att.strikes >= L.STRIKES_BEFORE_CLOSE) { stats.closed4029++; return closeAfter(ws, 4029, "rate limit"); }
        }
        att.n++;
        if (att.role === "host") stats.peakHost = Math.max(stats.peakHost, att.n); else stats.peakGuest = Math.max(stats.peakGuest, att.n);
        stats.maxBytes = Math.max(stats.maxBytes, data.length);
        if (att.n > cap) { stats.dropped++; return; }
        const rej = (reason) => send(ws, { v: 1, type: "error", room: code, from: "relay", seq: 0, payload: { reason } });
        let env; try { env = JSON.parse(text); } catch { return rej("bad_json"); }
        if (!env || env.v !== 1 || typeof env.type !== "string" || env.type.length > 32 || !Number.isInteger(env.seq)) return rej("bad_envelope");
        if (RESERVED.has(env.type)) return rej("reserved_type");
        const out = { v: 1, type: env.type, room: code, from: att.id, seq: env.seq, payload: env.payload };
        if (att.role === "guest") { if (room.host) deliver(room.host, out); else rej("no_host"); }
        else {
          const to = typeof env.to === "string" ? env.to : "*";
          for (const [gid, g] of room.guests) if (to === "*" || to === gid) deliver(g, out);
        }
      });
      ws.on("close", () => {
        if (ws._replaced) return;
        if (role === "host") {
          room.host = null;
          for (const g of room.guests.values()) { deliver(g, { v: 1, type: "host_left", room: code, from: "relay", seq: 0, payload: {} }); closeAfter(g, 4000, "host_left"); }
          room.graceT = setTimeout(() => closeRoom(room), L.HOST_GRACE_MS);
        } else {
          room.guests.delete(id);
          if (room.host) deliver(room.host, { v: 1, type: "peer_left", room: code, from: "relay", seq: 0, payload: { id } });
        }
      });
      ws.on("error", () => {});
      ws.on("close", (code) => { if (code === 1009) stats.closed1009++; });
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port || 0, opts.host || "127.0.0.1", () => {
      resolve({
        server, stats, rooms, port: server.address().port,
        close: () => new Promise((r) => { for (const room of [...rooms.values()]) closeRoom(room); for (const c of wss.clients) c.terminate(); server.closeAllConnections?.(); server.close(() => r()); }),
      });
    });
  });
}
