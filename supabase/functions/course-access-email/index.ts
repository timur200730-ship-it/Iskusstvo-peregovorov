import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: corsHeaders });

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, reason: "method_not_allowed" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("course-access-email: missing server configuration");
      return json({ ok: false, reason: "server_configuration" }, 500);
    }

    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ ok: false, reason: "unauthorized" }, 401);

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user?.id || !authData.user.email) {
      return json({ ok: false, reason: "unauthorized" }, 401);
    }

    const db = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const body = await req.json();
    const action = String(body?.action || "");
    const userId = authData.user.id;

    if (action === "activate") {
      const code = String(body?.code || "").trim().toUpperCase();
      if (!/^[A-Z0-9-]{10,32}$/.test(code)) {
        return json({ ok: false, reason: "invalid_code_format" }, 400);
      }
      const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
      const ipHash = await sha256(forwarded);
      const { data, error } = await db.rpc("redeem_course_access_for_user", {
        p_code: code,
        p_user_id: userId,
        p_ip_hash: ipHash,
      });
      if (error) {
        console.error("redeem_course_access_for_user failed", error);
        return json({ ok: false, reason: "server_error" }, 500);
      }
      return json(data);
    }

    if (action === "check") {
      const { data, error } = await db.rpc("check_course_access_for_user", {
        p_user_id: userId,
        p_course_slug: "iskusstvo-peregovorov",
      });
      if (error) {
        console.error("check_course_access_for_user failed", error);
        return json({ ok: false, reason: "server_error" }, 500);
      }
      return json(data);
    }

    return json({ ok: false, reason: "unknown_action" }, 400);
  } catch (error) {
    console.error("course-access-email error", error);
    return json({ ok: false, reason: "server_error" }, 500);
  }
});
