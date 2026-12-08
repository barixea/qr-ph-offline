import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { readPayment } from "../src/payment.js";
import { generateTeamPayment, paymentAmount } from "../src/team-payment.js";
import { RequestError } from "./request-error.js";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const date = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/;
const recipients = "/rest/v1/portal_recipients";
const members = "/rest/v1/portal_members";
const activity = "/rest/v1/portal_activity";
const pageSize = 25;
const portalDailyLimit = 5;
// MariBank and its former name SeaBank Philippines use the same bank identifier.
const blockedBankCode = /^LAUIPHM2(?:[A-Z0-9]{3})?$/i;
const blockedBankMessage = "MariBank and SeaBank receiving QRs are blocked. Use a receiving QR from another bank or wallet.";

function search(path, filters) {
  return path + "?" + new URLSearchParams(filters);
}

function rpc(db, name, data) {
  return db("/rest/v1/rpc/portal_" + name, { data });
}

function requireId(id) {
  if (typeof id !== "string" || !uuid.test(id)) throw new RequestError(400, "Choose a valid record.");
  return id;
}

function savedPayment({ id, name, amount, payload, network, created_at, expires_at }) {
  return { id, name, amount, payload, network, created_at, expires_at };
}

function availableQrFilters() {
  return { event: "eq.generate", expires_at: "gt." + new Date().toISOString(), payload: "not.is.null" };
}

function isBlockedBank({ bankCodes }) {
  return bankCodes.some(code => blockedBankCode.test(code.trim()));
}

export function requestAudit(headers, onVercel) {
  const ip = onVercel && headers["x-vercel-forwarded-for"];
  const agent = headers["user-agent"];
  return {
    p_ip: typeof ip === "string" && isIP(ip) ? ip : null,
    p_device: typeof agent === "string" ? agent.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 256) || null : null,
  };
}

export async function portalAccess(db, userId) {
  const [member] = await db(search(members, { select: "active", user_id: "eq." + userId, active: "eq.true" }));
  if (!member?.active) throw new RequestError(403, "This account has not been approved for the QR Ph user portal or has been suspended.");
}

export async function recordPortalLogin(db, userId, audit) {
  if (!await rpc(db, "login", { p_user: userId, ...audit })) {
    throw new RequestError(403, "This account has not been approved for the QR Ph user portal or has been suspended.");
  }
}

export async function portalAction(db, userId, action, body, audit) {
  const ownership = { user_id: "eq." + userId };
  if (action === "portal-status") {
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const dayStart = today + "T00:00:00+08:00";
    const [generated, [approved]] = await Promise.all([
      db(search(activity, { ...ownership, select: "id", event: "eq.generate", counts_toward_quota: "eq.true",
        created_at: "gte." + dayStart, limit: portalDailyLimit })),
      db(search(recipients, { ...ownership, status: "eq.approved", select: "id,name,payload" })),
    ]);
    const receivingBankBlocked = !!approved && isBlockedBank(readPayment(approved.payload));
    return {
      approved: approved && !receivingBankBlocked ? { id: approved.id, name: approved.name } : null,
      receivingBankBlocked,
      limit: portalDailyLimit,
      remaining: portalDailyLimit - generated.length,
      resets_at: new Date(Date.parse(dayStart) + 86400000).toISOString(),
    };
  }
  if (action === "portal-save-recipient" || action === "portal-submit-recipient") {
    if (typeof body.payload !== "string") throw new RequestError(400, "Upload or paste the receiving QR.");
    let source;
    try {
      source = readPayment(body.payload);
    } catch (error) {
      throw new RequestError(400, error.message);
    }
    if (isBlockedBank(source)) throw new RequestError(422, blockedBankMessage);
    const id = await rpc(db, "save_recipient", { p_user: userId, p_name: source.name, p_payload: source.payload });
    if (!id) throw new RequestError(403, "Your user portal access has been suspended.");
    return { id, name: source.name };
  }
  if (action === "portal-generate") {
    const id = requireId(body.id);
    const alias = body.name ?? "";
    if (typeof alias !== "string" || alias.length > 60 || /[\u0000-\u001f\u007f]/.test(alias)) {
      throw new RequestError(400, "Enter a display name of up to 60 characters.");
    }
    const [recipient] = await db(search(recipients, { ...ownership, id: "eq." + id, status: "eq.approved", select: "id,name,payload" }));
    if (!recipient) throw new RequestError(404, "Choose your active receiving account.");
    if (isBlockedBank(readPayment(recipient.payload))) throw new RequestError(422, blockedBankMessage);
    let amount, payment;
    try {
      amount = paymentAmount(body.amount);
      payment = generateTeamPayment(recipient, amount, { name: alias, includeNameInQr: body.includeNameInQr === true });
    } catch (error) {
      throw new RequestError(400, error.message);
    }
    const name = alias.trim() || recipient.name;
    const result = await rpc(db, "generate", {
      p_user: userId, p_recipient: id, p_name: name, p_amount: amount, p_payload: payment.payload,
      p_network: payment.network, p_fingerprint: createHash("sha256").update(payment.payload).digest("hex"), ...audit,
    });
    if (result.error === "limit") {
      throw new RequestError(429, `You have used today's ${portalDailyLimit} QRs. Your limit resets at midnight Philippine time.`);
    }
    if (result.error === "access") throw new RequestError(403, "Your user portal access has been suspended.");
    if (!result.id) throw new RequestError(404, "Your receiving account changed. Refresh and try again.");
    return { ...payment, id: result.id, name, amount, remaining: result.remaining, expires_at: result.expires_at };
  }
  if (action === "saved-qrs" || action === "open-saved-qr") {
    const filters = { ...ownership, ...availableQrFilters(), select: "id,name,amount,payload,network,created_at,expires_at" };
    if (action === "open-saved-qr") {
      const [qr] = await db(search(activity, { ...filters, id: "eq." + requireId(body.id) }));
      if (!qr) throw new RequestError(404, "This saved QR has expired or is unavailable.");
      if (isBlockedBank(readPayment(qr.payload))) throw new RequestError(422, blockedBankMessage);
      return savedPayment(qr);
    }
    Object.assign(filters, { order: "created_at.desc,id.desc", limit: pageSize + 1 });
    if (body.before !== undefined) {
      const id = requireId(body.before?.id);
      const stamp = body.before?.created_at;
      if (typeof stamp !== "string" || !date.test(stamp)) throw new RequestError(400, "Invalid saved QR page.");
      filters.or = `(created_at.lt.${stamp},and(created_at.eq.${stamp},id.lt.${id}))`;
    }
    const rows = await db(search(activity, filters));
    return {
      entries: rows.slice(0, pageSize).map(row => {
        const { payload, ...payment } = savedPayment(row);
        return isBlockedBank(readPayment(payload)) ? { ...payment, active: false, blockedBank: true } :
          { ...payment, payload, active: true };
      }),
      more: rows.length > pageSize,
    };
  }
  throw new RequestError(400, "Unknown user portal action.");
}

export async function portalAdminAction(db, action, body) {
  if (action === "portal-admin-accounts" || action === "portal-admin-overview") {
    const legacy = action === "portal-admin-overview";
    const [accounts, requests, events] = await Promise.all([
      db(search(members, { select: "user_id,email,active", order: "email.asc", limit: 100 })),
      db(search(recipients, {
        select: "id,user_id,name,status,created_at,portal_members(email)", status: legacy ? "in.(pending,approved)" : "eq.approved",
        order: "created_at.desc", limit: 100,
      })),
      legacy ? adminHistory(db) : null,
    ]);
    return legacy ? { accounts, requests, events } : { accounts, requests };
  }
  if (action === "portal-admin-history") {
    return adminHistory(db);
  }
  if (action === "portal-admin-access") {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof body.active !== "boolean") {
      throw new RequestError(400, "Enter a valid email and choose whether to allow access.");
    }
    if (!await rpc(db, "set_access", { p_email: email, p_active: body.active })) {
      throw new RequestError(404, "Use the email of a confirmed Supabase user who is not a team admin.");
    }
    return { ok: true };
  }
  if (action === "portal-admin-review") {
    if (!["approved", "rejected", "revoked"].includes(body.decision)) throw new RequestError(400, "Choose a recipient decision.");
    if (!await rpc(db, "review_recipient", { p_id: requireId(body.id), p_decision: body.decision })) {
      throw new RequestError(409, "That receiving account or request is no longer available for this action.");
    }
    return { ok: true };
  }
  if (action === "portal-admin-receiving-qr" || action === "portal-admin-generated-qr") {
    const path = action === "portal-admin-receiving-qr" ? recipients : activity;
    const [qr] = await db(search(path, {
      select: path === activity ? "name,payload,expires_at" : "name,payload",
      id: "eq." + requireId(body.id),
      ...(path === activity ? availableQrFilters() : {}),
    }));
    if (!qr?.payload) throw new RequestError(404, "This QR is unavailable.");
    return qr;
  }
  throw new RequestError(400, "Unknown portal management action.");
}

function adminHistory(db) {
  return db(search(activity, {
    select: "id,email,event,ip,device,recipient_id,recipient_name,name,amount,fingerprint,created_at,expires_at",
    order: "created_at.desc,id.desc", limit: 100,
  }));
}
