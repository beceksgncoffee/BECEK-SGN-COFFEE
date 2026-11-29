// Penghubung ke Supabase untuk runtime Deno (Edge Functions). Tidak ada kunci yang ditulis di sini.
import { createClient } from "npm:@supabase/supabase-js@2";
import type { Deps, Payment } from "./core.ts";

export function makeDeps(): Deps {
  const url = Deno.env.get("SUPABASE_URL")!;
  // SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY disuntik otomatis oleh Supabase ke setiap Edge Function.
  // Jika project Anda sudah memakai kunci API baru dan variabel itu tidak ada, isi secret KK_SERVICE_KEY
  // dengan Secret key (sb_secret_...) dari Settings -> API Keys.
  const key = Deno.env.get("KK_SERVICE_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const T = "kk_payments";
  const fail = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
  return {
    env: Deno.env.toObject(),
    fetch: (i, o) => fetch(i, o),
    now: () => new Date(),
    async auth(token) {
      const { data, error } = await admin.auth.getUser(token);
      if (error || !data.user) return null;
      const r = await admin.from("kk_profiles").select("role").eq("id", data.user.id).maybeSingle();
      return { id: data.user.id, role: r.data?.role ?? "none" };
    },
    repo: {
      async insert(p) { const r = await admin.from(T).insert(p).select().single(); fail(r.error); return r.data as Payment; },
      async get(id) { const r = await admin.from(T).select("*").eq("id", id).maybeSingle(); fail(r.error); return (r.data as Payment) ?? null; },
      async getByCheckout(c) { const r = await admin.from(T).select("*").eq("checkout_id", c).maybeSingle(); fail(r.error); return (r.data as Payment) ?? null; },
      async update(id, patch) { const r = await admin.from(T).update(patch).eq("id", id); fail(r.error); },
      async countRecent(uid, since) {
        const r = await admin.from(T).select("id", { count: "exact", head: true }).eq("created_by", uid).eq("status", "pending").gte("created_at", since);
        fail(r.error); return r.count ?? 0;
      },
    },
  };
}
