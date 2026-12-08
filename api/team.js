import { readPayment } from "../src/payment.js";
import { generateTeamPayment, paymentAmount } from "../src/team-payment.js";
import { RequestError } from "../server/request-error.js";
import { portalAccess, portalAction, portalAdminAction, recordPortalLogin, requestAudit } from "../server/portal.js";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const fields = "id,name,active";
const historyFields = "id,name,amount,issuer,created_at";
const accountFields = "nickname,history_nickname_only";
const passwordErrors = new Map([
  ["invalid_credentials", "The current password is incorrect."],
  ["current_password_mismatch", "The current password is incorrect."],
  ["same_password", "Choose a password different from your current password."],
  ["weak_password", "The new password does not meet the password requirements."],
]);
const savedFields = "id,name,amount,active,created_at,payload";
const savedPageSize = 25;
const savedTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/;
const sessionCookie = "__Host-qr-team";
const sessionAge = 7 * 24 * 60 * 60;
const maxRequestBytes = 32 * 1024;

function rememberedToken(cookie = "") {
  return cookie.match(/(?:^|;\s*)__Host-qr-team=([A-Za-z0-9_-]+)(?:;|$)/)?.[1];
}

function writeSessionCookie(response, token) {
  if (token && !/^[A-Za-z0-9_-]+$/.test(token)) throw new RequestError(502, "The team sign-in service returned an invalid session.");
  response.setHeader("Set-Cookie",
    `${sessionCookie}=${token || ""}; Max-Age=${token ? sessionAge : 0}; Path=/; HttpOnly; Secure; SameSite=Strict`);
}

function savedPreview({ payload, ...entry }) {
  return entry.active ? { ...entry, payload } : entry;
}

function accountSettings({ nickname, history_nickname_only }) {
  return { nickname, historyNicknameOnly: history_nickname_only };
}

export async function teamRequest(action, body, token, env = process.env, refreshToken, headers = {}) {
  if (action === "restore" && !refreshToken) return null;
  const portal = env.QR_SITE === "portal";
  const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: publicKey, SUPABASE_SECRET_KEY: secretKey } = env;
  if (!url || !publicKey || !secretKey) throw new RequestError(503, "The team database is not configured.");

  async function supabase(path, { key = secretKey, bearer, data, method, prefer, changingPassword } = {}) {
    const response = await fetch(new URL(path, url), {
      method: method ?? (data ? "POST" : "GET"),
      redirect: "error",
      headers: {
        apikey: key,
        ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
        ...(data ? { "Content-Type": "application/json" } : {}),
        ...(prefer ? { Prefer: prefer } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    if (!response.ok) {
      if (response.status === 429) throw new RequestError(429, "Too many requests. Try again in a moment.");
      if (changingPassword) {
        const error = await response.json().catch(() => null);
        const message = passwordErrors.get(error?.error_code);
        if (message) throw new RequestError(400, message);
        throw new RequestError(502, "The password change could not be confirmed. Try signing in again.");
      }
      if (path.startsWith("/auth/") && response.status < 500) {
        throw new RequestError(401, "Sign-in failed or your session expired.");
      }
      throw new RequestError(502, "The team database is temporarily unavailable.");
    }
    const result = await response.text();
    return result ? JSON.parse(result) : null;
  }

  async function admin(profile) {
    const [record] = await supabase("/rest/v1/team_members?select=role," + accountFields + "&user_id=eq." + profile.id);
    if (record?.role !== "admin") throw new RequestError(403, "This account does not have QR admin access.");
    return record;
  }

  async function signOut(accessToken) {
    await supabase("/auth/v1/logout?scope=local", { key: publicKey, bearer: accessToken, method: "POST" });
  }

  async function checkPortalSession(result, audit) {
    try {
      if (audit) await recordPortalLogin(supabase, result.user.id, audit);
      else await portalAccess(supabase, result.user.id);
    } catch (error) {
      if (error instanceof RequestError && error.status === 403 && result.access_token) {
        await signOut(result.access_token).catch(() => {});
      }
      throw error;
    }
  }

  if (action === "login") {
    if (typeof body.email !== "string" || body.email.length > 254 ||
        typeof body.password !== "string" || !body.password || body.password.length > 200) {
      throw new RequestError(400, "Enter your email and password.");
    }
    const result = await supabase("/auth/v1/token?grant_type=password", {
      key: publicKey, data: { email: body.email.trim(), password: body.password },
    });
    if (portal) await checkPortalSession(result, requestAudit(headers, env.VERCEL === "1"));
    else await admin(result.user);
    return {
      user: { email: result.user.email },
      token: result.access_token,
      refreshToken: body.staySignedIn === true ? result.refresh_token : null,
    };
  }
  if (action === "restore") {
    const result = await supabase("/auth/v1/token?grant_type=refresh_token", {
      key: publicKey, data: { refresh_token: refreshToken },
    });
    if (portal) await checkPortalSession(result);
    else await admin(result.user);
    return { user: { email: result.user.email }, token: result.access_token, refreshToken: result.refresh_token };
  }
  if (action === "logout") {
    if (token) {
      try {
        await signOut(token);
      } catch (error) {
        if (error.status !== 401) throw error;
      }
    }
    return null;
  }

  if (!token) throw new RequestError(401, portal ? "Sign in to use the QR Ph user portal." : "Sign in to use the team panel.");
  const profile = await supabase("/auth/v1/user", { key: publicKey, bearer: token });
  if (portal) {
    await portalAccess(supabase, profile.id);
    return portalAction(supabase, profile.id, action, body, requestAudit(headers, env.VERCEL === "1"));
  }
  const member = await admin(profile);
  if (typeof action === "string" && action.startsWith("portal-admin-")) return portalAdminAction(supabase, action, body);
  if (action === "account-settings") return accountSettings(member);
  if (action === "save-account-settings") {
    const { nickname, historyNicknameOnly } = body;
    if (typeof nickname !== "string" || nickname.length > 40 || /[\u0000-\u001f\u007f]/.test(nickname)) {
      throw new RequestError(400, "Use a nickname of up to 40 characters.");
    }
    if (typeof historyNicknameOnly !== "boolean") throw new RequestError(400, "Choose how your name appears in History.");
    if (historyNicknameOnly && !nickname.trim()) throw new RequestError(400, "Enter a nickname before hiding your email.");
    const [updated] = await supabase("/rest/v1/team_members?select=" + accountFields + "&user_id=eq." + profile.id, {
      method: "PATCH", prefer: "return=representation",
      data: { nickname: nickname.trim(), history_nickname_only: historyNicknameOnly },
    });
    if (!updated) throw new RequestError(403, "This account does not have QR admin access.");
    return accountSettings(updated);
  }
  if (action === "change-password") {
    const { currentPassword, newPassword } = body;
    if ([currentPassword, newPassword].some(value => typeof value !== "string" || !value || value.length > 200)) {
      throw new RequestError(400, "Enter your current password and a new password.");
    }
    if (currentPassword === newPassword) throw new RequestError(400, "Choose a password different from your current password.");

    // Reauthenticate even when the Supabase project does not require the current password.
    const verified = await supabase("/auth/v1/token?grant_type=password", {
      key: publicKey, data: { email: profile.email, password: currentPassword }, changingPassword: true,
    });
    if (verified.user?.id !== profile.id || !verified.access_token) {
      throw new RequestError(502, "The password change could not be confirmed. Try signing in again.");
    }
    try {
      await supabase("/auth/v1/user", {
        key: publicKey, bearer: verified.access_token, method: "PUT", changingPassword: true,
        data: { current_password: currentPassword, password: newPassword },
      });
    } finally {
      await signOut(verified.access_token).catch(() => {});
    }
    return { ok: true };
  }
  if (action === "recipients") {
    return supabase("/rest/v1/team_recipients?select=" + fields + "&active=eq.true&order=name.asc");
  }
  if (action === "history") {
    return supabase("/rest/v1/team_history_display?select=" + historyFields + "&order=created_at.desc&limit=100");
  }
  if (action === "saved-qrs") {
    const query = new URLSearchParams({
      select: savedFields,
      order: "created_at.desc,id.desc",
      limit: savedPageSize + 1,
    });
    if (body.before !== undefined) {
      const { id, created_at: date } = body.before ?? {};
      if (typeof id !== "string" || !uuid.test(id) || typeof date !== "string" || !savedTimestamp.test(date)) {
        throw new RequestError(400, "Invalid saved QR page.");
      }
      query.set("or", `(created_at.lt.${date},and(created_at.eq.${date},id.lt.${id}))`);
    }
    const rows = await supabase("/rest/v1/team_saved_qrs?" + query);
    return { entries: rows.slice(0, savedPageSize).map(savedPreview), more: rows.length > savedPageSize };
  }
  if (["open-saved-qr", "update-saved-qr", "delete-saved-qr", "delete-history"].includes(action)) {
    if (typeof body.id !== "string" || !uuid.test(body.id)) throw new RequestError(400, "Select a QR.");
    const filter = "?id=eq." + body.id;
    if (action === "delete-history") {
      await supabase("/rest/v1/team_qr_history" + filter, { method: "DELETE" });
      return { ok: true };
    }
    const path = "/rest/v1/team_saved_qrs" + filter;
    if (action === "open-saved-qr") {
      const [payment] = await supabase(path + "&active=eq.true&select=id,payload,network,name,amount");
      if (!payment) throw new RequestError(404, "This saved QR is disabled or has been deleted.");
      return payment;
    }
    if (action === "delete-saved-qr") {
      await supabase(path, { method: "DELETE" });
      return { ok: true };
    }
    if (typeof body.active !== "boolean") throw new RequestError(400, "Choose whether to enable or disable this QR.");
    const [updated] = await supabase(path + "&select=" + savedFields, {
      method: "PATCH", data: { active: body.active }, prefer: "return=representation",
    });
    if (!updated) throw new RequestError(404, "This saved QR has been deleted.");
    return savedPreview(updated);
  }
  if (action === "generate" || action === "save-qrs") {
    if (typeof body.id !== "string" || !uuid.test(body.id)) throw new RequestError(400, "Select an approved recipient.");
    const name = body.name ?? "";
    if (typeof name !== "string" || name.length > 60) throw new RequestError(400, "Use up to 60 characters for the custom name.");
    const requested = action === "generate" ? [body.amount] : body.amounts;
    if (!Array.isArray(requested) || !requested.length || requested.length > 20) {
      throw new RequestError(400, "Enter between 1 and 20 QR amounts.");
    }
    let amounts;
    try {
      amounts = requested.map(paymentAmount);
      if (amounts.length > 1 && amounts.includes("")) throw new Error("Enter an amount for every QR in a batch.");
    } catch (error) {
      throw new RequestError(400, error.message);
    }
    const [recipient] = await supabase("/rest/v1/team_recipients?select=id,name,payload&active=eq.true&id=eq." + body.id);
    if (!recipient) throw new RequestError(404, "This recipient is no longer available.");
    let payments;
    try {
      payments = amounts.map(amount => ({
        ...generateTeamPayment(recipient, amount, { name, includeNameInQr: body.includeNameInQr === true }),
        name: name.trim() || recipient.name,
        amount,
      }));
    } catch (error) {
      throw new RequestError(400, error.message);
    }
    const generation = { recipient_id: recipient.id, name: recipient.name, issuer: profile.email, issued_by: profile.id };
    if (action === "save-qrs") {
      const saved = await supabase("/rest/v1/rpc/save_team_qrs", {
        data: { p_recipient_id: recipient.id, p_issuer: profile.email, p_issued_by: profile.id, p_payments: payments },
      });
      if (!saved) throw new RequestError(404, "This recipient is no longer available.");
      return { count: payments.length };
    }
    await supabase("/rest/v1/team_qr_history", { data: { ...generation, amount: amounts[0] } });
    return payments[0];
  }
  if (action !== "approve" && action !== "disable") throw new RequestError(400, "Unknown team action.");
  if (action === "disable") {
    if (typeof body.id !== "string" || !uuid.test(body.id)) throw new RequestError(400, "Select a recipient.");
    await supabase("/rest/v1/team_recipients?id=eq." + body.id, { method: "PATCH", data: { active: false } });
    return { ok: true };
  }
  if (typeof body.payload !== "string") throw new RequestError(400, "Upload or paste the receiving QR.");
  let source;
  try {
    source = readPayment(body.payload);
  } catch (error) {
    throw new RequestError(400, error.message);
  }
  const [recipient] = await supabase("/rest/v1/team_recipients?on_conflict=payload&select=" + fields, {
    data: { name: source.name, payload: source.payload, active: true },
    prefer: "resolution=merge-duplicates,return=representation",
  });
  return recipient;
}

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ error: "Use POST." });
  }
  const { origin, host, "sec-fetch-site": fetchSite } = request.headers;
  const allowedOrigin = host && (origin === `https://${host}` ||
    (process.env.VERCEL !== "1" && origin === `http://${host}`));
  if ((fetchSite !== undefined && fetchSite !== "same-origin") || (origin !== undefined && !allowedOrigin)) {
    return response.status(403).json({ error: "Open this site directly to continue." });
  }
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    return response.status(415).json({ error: "Use JSON." });
  }
  try {
    const body = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError(400, "Enter a valid request.");
    if (Number(request.headers["content-length"]) > maxRequestBytes ||
      Buffer.byteLength(JSON.stringify(body)) > maxRequestBytes) {
      throw new RequestError(413, "This request is too large.");
    }
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (body.action === "logout") writeSessionCookie(response);
    const result = await teamRequest(body.action, body, token, process.env, rememberedToken(request.headers.cookie), request.headers);
    if (body.action === "change-password") writeSessionCookie(response);
    if (result && (body.action === "login" || body.action === "restore")) {
      const { refreshToken, ...session } = result;
      writeSessionCookie(response, refreshToken);
      return response.status(200).json(session);
    }
    response.status(200).json(result);
  } catch (error) {
    const status = error instanceof RequestError ? error.status : 502;
    if (request.body?.action === "restore" && (status === 401 || status === 403)) writeSessionCookie(response);
    response.status(status).json({ error: error instanceof RequestError ? error.message : "The team service is temporarily unavailable." });
  }
}
