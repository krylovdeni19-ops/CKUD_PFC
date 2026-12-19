import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Необходима авторизация руководителя" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const callerClient = createClient(supabaseUrl, anonKey);
    const { data: userData, error: userError } = await callerClient.auth.getUser(token);
    if (userError || !userData.user) return json({ error: "Недействительная сессия" }, 401);

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: manager, error: managerError } = await admin
      .from("profiles")
      .select("role, is_active")
      .eq("id", userData.user.id)
      .single();
    if (managerError || manager?.role !== "manager" || manager?.is_active !== true) {
      return json({ error: "Только активный руководитель может добавлять сотрудников" }, 403);
    }

    const body = await req.json();
    const full_name = String(body.full_name || "").trim();
    const username = String(body.username || "").trim().toLowerCase();
    const email = username + "@employees.pfc.invalid";
    const password = String(body.password || "");
    if (full_name.length < 2 || full_name.length > 100) return json({ error: "Проверьте ФИО сотрудника" }, 400);
    if (!/^[a-z0-9._-]{3,24}$/.test(username)) return json({ error: "Логин: 3–24 символа, только латинские буквы, цифры, точка, дефис и _" }, 400);
    if (password.length < 8) return json({ error: "Пароль должен содержать минимум 8 символов" }, 400);

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name, username },
    });
    if (createError || !created.user) return json({ error: createError?.message || "Не удалось создать аккаунт" }, 400);

    const { error: profileError } = await admin.from("profiles").insert({
      id: created.user.id,
      full_name,
      role: "employee",
      username,
      is_active: true,
    });
    if (profileError) {
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ error: profileError.message }, 400);
    }

    return json({ success: true, employee: { id: created.user.id, full_name, username } }, 200);
  } catch (error) {
    return json({ error: error?.message || "Внутренняя ошибка" }, 500);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
