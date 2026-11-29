// Logika inti integrasi AirPay QRIS. Murni (tanpa import), supaya bisa diuji di luar Deno.
// Kunci rahasia HANYA dibaca dari environment (Supabase Edge Function Secrets), tidak pernah dari klien/tabel.

export type Env = Record<string, string | undefined>;
export type PayStatus = "pending" | "paid" | "expired" | "cancelled" | "failed";
export interface Payment {
  id: string; reference_id: string; checkout_id: string | null; amount: number; status: PayStatus;
  checkout_url: string | null; expires_at: string | null; paid_at: string | null; sale_id: string | null;
  created_by: string | null; created_at: string;
}
export interface Repo {
  insert(p: { reference_id: string; amount: number; created_by: string }): Promise<Payment>;
  get(id: string): Promise<Payment | null>;
  getByCheckout(checkoutId: string): Promise<Payment | null>;
  update(id: string, patch: Record<string, unknown>): Promise<void>;
  countRecent(userId: string, sinceIso: string): Promise<number>;
}
export interface Deps {
  env: Env;
  fetch: typeof fetch;
  repo: Repo;
  auth: (token: string) => Promise<{ id: string; role: string } | null>;
  now: () => Date;
}

const STAFF = ["owner", "manager", "cashier"];
const REQUIRED = ["AIRPAY_CLIENT_ID", "AIRPAY_SECRET_KEY", "AIRPAY_MERCHANT_EXT_ID", "AIRPAY_STORE_EXT_ID", "AIRPAY_RETURN_URL"];

function cors(env: Env): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}
export function json(env: Env, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(env), "Content-Type": "application/json" } });
}

export async function hmac(secret: string, text: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
}
export function toB64(b: Uint8Array): string { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); }
export function toHex(b: Uint8Array): string { return [...b].map((x) => x.toString(16).padStart(2, "0")).join(""); }
export async function signB64(secret: string, body: string): Promise<string> { return toB64(await hmac(secret, body)); }
export function safeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function missingEnv(env: Env): string[] { return REQUIRED.filter((k) => !env[k]); }
function baseUrl(env: Env): string {
  return env.AIRPAY_ENV === "production" ? "https://api.gw.airpay.co.id" : "https://api.gw.uat.airpay.co.id";
}

async function airpay(d: Deps, method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; data: any }> {
  const text = body === undefined ? "" : JSON.stringify(body);
  const sig = await signB64(d.env.AIRPAY_SECRET_KEY as string, text);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await d.fetch(baseUrl(d.env) + path, {
      method,
      headers: { "Content-Type": "application/json", "X-Airpay-ClientId": d.env.AIRPAY_CLIENT_ID as string, "X-Airpay-Req-H": sig },
      body: method === "POST" ? text : undefined,
      signal: ctl.signal,
    });
    let data: any = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, data };
  } finally { clearTimeout(timer); }
}

async function staffUser(req: Request, d: Deps) {
  const h = req.headers.get("authorization") || "";
  const token = h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
  if (!token) return null;
  const u = await d.auth(token);
  return u && STAFF.includes(u.role) ? u : null;
}
export async function guard(fn: () => Promise<Response>): Promise<Response> {
  try { return await fn(); } catch (e) {
    console.error("unhandled", e instanceof Error ? e.message : String(e));
    return json({}, 500, { error: "server_error" });
  }
}
async function readJson(req: Request): Promise<any> { try { return await req.json(); } catch { return null; } }

function refId(d: Deps): string {
  const n = d.now(); const p = (x: number) => String(x).padStart(2, "0");
  const r = toHex(crypto.getRandomValues(new Uint8Array(4)));
  return "KK" + String(n.getUTCFullYear()).slice(2) + p(n.getUTCMonth() + 1) + p(n.getUTCDate()) + "-" + r;
}

// ---------- POST airpay-create  { amount: Rupiah (integer) } ----------
export async function handleCreate(req: Request, d: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(d.env) });
  if (req.method !== "POST") return json(d.env, 405, { error: "method_not_allowed" });
  const user = await staffUser(req, d);
  if (!user) return json(d.env, 401, { error: "unauthorized" });
  const miss = missingEnv(d.env);
  if (miss.length) return json(d.env, 500, { error: "not_configured", missing: miss });
  const b = await readJson(req);
  const amount = b && b.amount;
  if (!Number.isInteger(amount) || amount < 1000 || amount > 10_000_000) return json(d.env, 400, { error: "invalid_amount" });
  const since = new Date(d.now().getTime() - 10 * 60_000).toISOString();
  if ((await d.repo.countRecent(user.id, since)) >= 8) return json(d.env, 429, { error: "too_many_pending" });

  const pay = await d.repo.insert({ reference_id: refId(d), amount, created_by: user.id });
  const minor = amount * 100; // AirPay: nilai x100
  const r = await airpay(d, "POST", "/v1/checkout", {
    reference_id: pay.reference_id,
    merchant_ext_id: d.env.AIRPAY_MERCHANT_EXT_ID,
    store_ext_id: d.env.AIRPAY_STORE_EXT_ID,
    amount: minor,
    currency: "IDR",
    return_url: d.env.AIRPAY_RETURN_URL,
    validity_period: 600,
    allowed_payment_method: ["qris"],
    items: [{ name: "Pesanan", quantity: 1, price: minor }],
  });
  if (r.status < 200 || r.status >= 300 || !r.data || !r.data.checkout_id || !r.data.checkout_url) {
    console.error("airpay create failed", r.status, JSON.stringify(r.data));
    await d.repo.update(pay.id, { status: "failed", last_event: "create_failed", raw: r.data });
    return json(d.env, 502, { error: "airpay_error", code: (r.data && (r.data.error_code || r.data.error || r.data.code)) || r.status });
  }
  await d.repo.update(pay.id, { checkout_id: r.data.checkout_id, checkout_url: r.data.checkout_url, expires_at: r.data.expires_at || null, raw: r.data });
  return json(d.env, 200, { id: pay.id, amount, checkout_url: r.data.checkout_url, expires_at: r.data.expires_at || null });
}

function mapStatus(s: unknown): PayStatus | null {
  const v = String(s || "").toLowerCase();
  if (v === "successful" || v === "success" || v === "paid") return "paid";
  if (v === "expired") return "expired";
  if (v === "cancelled" || v === "canceled") return "cancelled";
  if (v === "active" || v === "pending") return "pending";
  return null;
}

// ---------- POST airpay-status  { id, cancel?: true } ----------
export async function handleStatus(req: Request, d: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(d.env) });
  if (req.method !== "POST") return json(d.env, 405, { error: "method_not_allowed" });
  const user = await staffUser(req, d);
  if (!user) return json(d.env, 401, { error: "unauthorized" });
  const miss = missingEnv(d.env);
  if (miss.length) return json(d.env, 500, { error: "not_configured", missing: miss });
  const b = await readJson(req);
  if (!b || typeof b.id !== "string") return json(d.env, 400, { error: "invalid_request" });
  const pay = await d.repo.get(b.id);
  if (!pay) return json(d.env, 404, { error: "not_found" });
  const view = (p: Payment) => ({ id: p.id, status: p.status, amount: p.amount, paid_at: p.paid_at, sale_id: p.sale_id });

  if (pay.status !== "pending" || !pay.checkout_id) return json(d.env, 200, view(pay));

  if (b.cancel === true) {
    const c = await airpay(d, "POST", "/v1/checkout/cancel/" + encodeURIComponent(pay.checkout_id));
    if (c.status >= 200 && c.status < 300) {
      await d.repo.update(pay.id, { status: "cancelled", last_event: "cancelled_by_staff" });
      return json(d.env, 200, { ...view(pay), status: "cancelled" });
    }
    console.error("airpay cancel failed", c.status, JSON.stringify(c.data));
    return json(d.env, 502, { error: "airpay_error", code: (c.data && (c.data.error_code || c.data.error)) || c.status });
  }

  let g: { status: number; data: any };
  try { g = await airpay(d, "GET", "/v1/checkout/" + encodeURIComponent(pay.checkout_id)); }
  catch (e) { console.error("airpay status unreachable", e instanceof Error ? e.message : String(e)); return json(d.env, 200, view(pay)); }
  if (g.status < 200 || g.status >= 300 || !g.data) return json(d.env, 200, view(pay)); // gagal sementara: tetap pending
  const st = mapStatus(g.data.status);
  if (st === "paid") {
    const amt = g.data.amount;
    if (amt !== undefined && Number(amt) !== pay.amount * 100) {
      await d.repo.update(pay.id, { status: "failed", last_event: "amount_mismatch", raw: g.data });
      return json(d.env, 200, { ...view(pay), status: "failed" });
    }
    const paidAt = d.now().toISOString();
    await d.repo.update(pay.id, { status: "paid", paid_at: paidAt, last_event: "status_poll", raw: g.data });
    return json(d.env, 200, { ...view(pay), status: "paid", paid_at: paidAt });
  }
  if (st === "expired" || st === "cancelled") {
    await d.repo.update(pay.id, { status: st, last_event: "status_poll", raw: g.data });
    return json(d.env, 200, { ...view(pay), status: st });
  }
  return json(d.env, 200, view(pay));
}

// ---------- POST airpay-webhook (dipanggil AirPay, tanpa JWT, diverifikasi dengan HMAC) ----------
export async function handleWebhook(req: Request, d: Deps): Promise<Response> {
  if (req.method !== "POST") return json(d.env, 405, { error: "method_not_allowed" });
  if (!d.env.AIRPAY_SECRET_KEY) return json(d.env, 500, { error: "not_configured" });
  const raw = await req.text();
  const hname = (d.env.AIRPAY_WEBHOOK_SIG_HEADER || "x-airpay-req-h").toLowerCase();
  const provided = (req.headers.get(hname) || "").trim();
  const mac = await hmac(d.env.AIRPAY_SECRET_KEY, raw);
  const ok = provided !== "" && (safeEq(provided, toB64(mac)) || safeEq(provided.toLowerCase(), toHex(mac)));
  if (!ok) {
    const names: string[] = []; req.headers.forEach((_v, k) => names.push(k));
    console.warn("webhook signature mismatch; header dicari:", hname, "| header yang ada:", names.join(","));
    return json(d.env, 401, { error: "bad_signature" });
  }
  let ev: any; try { ev = JSON.parse(raw); } catch { return json(d.env, 400, { error: "invalid_json" }); }
  const data = ev && ev.data ? ev.data : {};
  const pay = data.checkout_id ? await d.repo.getByCheckout(String(data.checkout_id)) : null;
  if (!pay) return json(d.env, 200, { ok: true, ignored: true }); // 200 agar AirPay berhenti mengulang

  switch (ev.event_type) {
    case "checkout.successful": {
      if (pay.status === "paid") break; // idempoten
      if (data.amount !== undefined && Number(data.amount) !== pay.amount * 100) {
        await d.repo.update(pay.id, { status: "failed", last_event: "amount_mismatch", raw: ev });
        break;
      }
      await d.repo.update(pay.id, { status: "paid", paid_at: d.now().toISOString(), last_event: String(ev.event_id || "checkout.successful"), raw: ev });
      break;
    }
    case "checkout.expired": if (pay.status === "pending") await d.repo.update(pay.id, { status: "expired", last_event: "checkout.expired", raw: ev }); break;
    case "checkout.cancelled": if (pay.status === "pending") await d.repo.update(pay.id, { status: "cancelled", last_event: "checkout.cancelled", raw: ev }); break;
    default: await d.repo.update(pay.id, { last_event: String(ev.event_type || "unknown") });
  }
  return json(d.env, 200, { ok: true });
}
