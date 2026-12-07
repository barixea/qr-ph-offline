import { readPayment } from "../src/payment.js";
import { generateTeamPayment, paymentAmount } from "../src/team-payment.js";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const fields = "id,name,active";
const historyFields = "id,name,amount,issuer,created_at";

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function teamRequest(action, body, token, env = process.env) {
  const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: publicKey, SUPABASE_SECRET_KEY: secretKey } = env;
  if (!url || !publicKey || !secretKey) throw new RequestError(503, "The team database is not configured.");

  async function supabase(path, { key = secretKey, bearer, data, method, prefer } = {}) {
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
      if (path.startsWith("/auth/") && response.status < 500) {
        throw new RequestError(401, "Sign-in failed or your session expired.");
      }
      throw new RequestError(502, "The team database is temporarily unavailable.");
    }
    const result = await response.text();
    return result ? JSON.parse(result) : null;
  }

  async function admin(profile) {
    const [record] = await supabase("/rest/v1/team_members?select=role&user_id=eq." + profile.id);
    if (record?.role !== "admin") throw new RequestError(403, "This account does not have QR admin access.");
    return { email: profile.email };
  }

  if (action === "login") {
    if (typeof body.email !== "string" || body.email.length > 254 ||
        typeof body.password !== "string" || !body.password || body.password.length > 200) {
      throw new RequestError(400, "Enter your email and password.");
    }
    const result = await supabase("/auth/v1/token?grant_type=password", {
      key: publicKey, data: { email: body.email.trim(), password: body.password },
    });
    return { user: await admin(result.user), token: result.access_token };
  }

  if (!token) throw new RequestError(401, "Sign in to use the team panel.");
  const profile = await supabase("/auth/v1/user", { key: publicKey, bearer: token });
  const user = await admin(profile);
  if (action === "recipients") {
    return supabase("/rest/v1/team_recipients?select=" + fields + "&active=eq.true&order=name.asc");
  }
  if (action === "history") {
    return supabase("/rest/v1/team_qr_history?select=" + historyFields + "&order=created_at.desc&limit=100");
  }
  if (action === "generate") {
    if (typeof body.id !== "string" || !uuid.test(body.id)) throw new RequestError(400, "Select an approved recipient.");
    const name = body.name ?? "";
    if (typeof name !== "string" || name.length > 60) throw new RequestError(400, "Use up to 60 characters for the custom name.");
    let amount;
    try {
      amount = paymentAmount(body.amount);
    } catch (error) {
      throw new RequestError(400, error.message);
    }
    const [recipient] = await supabase("/rest/v1/team_recipients?select=id,name,payload&active=eq.true&id=eq." + body.id);
    if (!recipient) throw new RequestError(404, "This recipient is no longer available.");
    let payment;
    try {
      payment = generateTeamPayment(recipient, amount, { name, includeNameInQr: body.includeNameInQr === true });
    } catch (error) {
      throw new RequestError(400, error.message);
    }
    await supabase("/rest/v1/team_qr_history", {
      data: { recipient_id: recipient.id, name: recipient.name, amount, issuer: user.email, issued_by: profile.id },
    });
    return { ...payment, name: name.trim() || recipient.name, amount };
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
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    return response.status(415).json({ error: "Use JSON." });
  }
  try {
    const body = request.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError(400, "Enter a valid request.");
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1];
    response.status(200).json(await teamRequest(body.action, body, token));
  } catch (error) {
    const status = error instanceof RequestError ? error.status : 502;
    response.status(status).json({ error: error instanceof RequestError ? error.message : "The team service is temporarily unavailable." });
  }
}
