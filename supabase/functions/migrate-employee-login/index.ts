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
    const token = authHeader.replace(/^Bearer\\s+/i, "");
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
      return json({ error: "Только активный руководитель может менять логин сотрудника" }, 403);
    }

    const body = await req.json();
    const employeeId = String(body.employee_id || "").trim();
    const username = String(body.username || "").trim().toLowerCase();

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(employeeId)) {
      return json({ error: "Некорректный ID сотрудника" }, 400);
    }
    if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
      return json({ error: "Логин: 3–24 символа, только латинские буквы, цифры, точка, дефис и _" }, 400);
    }

    const { data: employee, error: employeeError } = await admin
      .from("profiles")
      .select("id, full_name, role, username")
      .eq("id", employeeId)
      .single();

    if (employeeError || !employee || employee.role !== "employee") {
      return json({ error: "Сотрудник не найден или это не учётная запись сотрудника" }, 404);
    }

    const { data: authData, error: authGetError } = await admin.auth.admin.getUserById(employeeId);
    if (authGetError || !authData.user) return json({ error: "Не удалось найти Auth-аккаунт сотрудника" }, 404);

    const email = username + "@employees.pfc.invalid";
    const oldEmail = authData.user.email || "";
    const oldUsername = employee.username || null;
    const metadata = { ...(authData.user.user_metadata || {}), full_name: employee.full_name, username };

    const { error: profileUpdateError } = await admin
      .from("profiles")
      .update({ username })
      .eq("id", employeeId);

    if (profileUpdateError) {
      return json({ error: profileUpdateError.message }, 400);
    }

    const { error: authUpdateError } = await admin.auth.admin.updateUserById(employeeId, {
      email,
      email_confirm: true,
      user_metadata: metadata,
    });

    if (authUpdateError) {
      await admin.from("profiles").update({ username: oldUsername }).eq("id", employeeId);
      return json({ error: authUpdateError.message }, 400);
    }

    return json({
      success: true,
      employee: { id: employeeId, full_name: employee.full_name, username },
      message: "Логин сотрудника обновлён. История отметок сохранена.",
    }, 200);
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
