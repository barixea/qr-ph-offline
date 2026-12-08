import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { teamRequest } from "../api/team.js";
import { createReceivingPayment, editPayment, readPayment } from "../src/payment.js";
import { requestAudit } from "../server/portal.js";

const fixtures = JSON.parse(readFileSync(new URL("./original-qr-fixtures.json", import.meta.url)));
const user = { id: "12345678-9012-1234-1234-123456789012", email: "member@example.invalid" };
const otherId = "12345678-9012-1234-1234-123456789013";
const ownId = "12345678-9012-1234-1234-123456789014";
const env = { SUPABASE_URL: "https://test.invalid", SUPABASE_PUBLISHABLE_KEY: "public", SUPABASE_SECRET_KEY: "server" };
const portal = { ...env, QR_SITE: "portal", VERCEL: "1" };
const expiresAt = new Date(Date.now() + 5 * 3600000).toISOString();

test("portal users can save and use their own receiving QR immediately", async ({ mock }) => {
  const source = readPayment(fixtures["merchant-qr"]);
  let active = true;
  let quota = 0;
  let recipient;
  let revokedSessions = 0;
  let savedExpired = false;
  let savedPayload = source.payload;
  const requests = [];
  mock.method(globalThis, "fetch", async (url, options) => {
    const data = options.body && JSON.parse(options.body);
    requests.push(url.pathname);
    switch (url.pathname) {
      case "/auth/v1/token":
        return Response.json({ user, access_token: "signed-in" });
      case "/auth/v1/logout":
        assert.equal(url.searchParams.get("scope"), "local");
        assert.equal(options.headers.Authorization, "Bearer signed-in");
        revokedSessions++;
        return new Response(null, { status: 204 });
      case "/auth/v1/user":
        return Response.json(user);
      case "/rest/v1/team_members":
        return Response.json([]);
      case "/rest/v1/portal_members":
        assert.equal(url.searchParams.get("user_id"), "eq." + user.id);
        return Response.json(active ? [{ active }] : []);
      case "/rest/v1/rpc/portal_login":
        assert.deepEqual(data, { p_user: user.id, p_ip: "203.0.113.10", p_device: "Browser" });
        return Response.json(active);
      case "/rest/v1/rpc/portal_save_recipient":
        assert.deepEqual(data, { p_user: user.id, p_name: source.name, p_payload: source.payload });
        recipient = { id: ownId, payload: source.payload, name: source.name };
        return Response.json(ownId);
      case "/rest/v1/portal_recipients":
        assert.equal(url.searchParams.get("user_id"), "eq." + user.id);
        assert.equal(url.searchParams.get("status"), "eq.approved");
        return Response.json(recipient ? [recipient] : []);
      case "/rest/v1/portal_activity": {
        assert.equal(url.searchParams.get("user_id"), "eq." + user.id);
        assert.equal(url.searchParams.get("event"), "eq.generate");
        const selected = url.searchParams.get("select");
        assert.doesNotMatch(selected, /ip|device|email/);
        if (selected === "id") {
          assert.equal(url.searchParams.get("limit"), "5");
          assert.equal(url.searchParams.get("payload"), null);
          assert.equal(url.searchParams.get("counts_toward_quota"), "eq.true");
          return Response.json(Array.from({ length: Math.min(quota, 5) }, () => ({ id: ownId })));
        }
        assert.match(url.searchParams.get("expires_at"), /^gt\./);
        assert.equal(url.searchParams.get("payload"), "not.is.null");
        return Response.json(savedExpired || url.searchParams.get("id") === "eq." + otherId ? [] : [{
          id: ownId, name: "Card label", amount: "23.00", payload: savedPayload, expires_at: expiresAt,
          ip: "203.0.113.10", email: user.email,
        }]);
      }
      case "/rest/v1/rpc/portal_generate":
        assert.equal(data.p_user, user.id);
        assert.equal(data.p_recipient, ownId);
        assert.equal(data.p_ip, "203.0.113.10");
        assert.equal(data.p_name, "Card label");
        assert.equal(readPayment(data.p_payload).fields.get("27"), source.fields.get("27"));
        assert.match(data.p_fingerprint, /^[0-9a-f]{64}$/);
        if (quota >= 5) return Response.json({ error: "limit" });
        savedPayload = data.p_payload;
        return Response.json({ id: ownId, remaining: 5 - ++quota, expires_at: expiresAt });
      default:
        assert.fail("Unexpected request path " + url.pathname);
    }
  });
  const headers = { "x-vercel-forwarded-for": "203.0.113.10", "user-agent": "Browser" };
  const call = (action, body = {}) => teamRequest(action, body, "signed-in", portal, undefined, headers);
  await call("login", { email: user.email, password: "test-password" });
  await assert.rejects(teamRequest("history", {}, "signed-in", env), { status: 403 });
  await assert.rejects(call("history"), { status: 400 });
  await assert.rejects(call("portal-admin-overview"), { status: 400 });
  await assert.rejects(call("portal-admin-history"), { status: 400 });
  await assert.rejects(call("delete-saved-qr", { id: ownId }), { status: 400 });
  await assert.rejects(call("open-saved-qr", { id: otherId }), { status: 404 });
  const saved = (await call("saved-qrs", { user_id: otherId })).entries[0];
  assert.equal(saved.id, ownId);
  assert.equal(saved.expires_at, expiresAt);
  assert.equal("ip" in saved || "email" in saved, false);
  assert.equal("ip" in await call("open-saved-qr", { id: ownId }), false);
  const body = { id: ownId, amount: "23", name: "Card label", p_ip: "198.51.100.3" };
  await assert.rejects(call("portal-generate", body), { status: 404 });
  await assert.rejects(call("portal-save-recipient", { payload: "invalid" }), { status: 400 });
  assert.deepEqual(await call("portal-save-recipient", { payload: source.payload, user_id: otherId, name: "Override" }),
    { id: ownId, name: source.name });
  for (let remaining = 4; remaining >= 0; remaining--) {
    const includeNameInQr = remaining === 4;
    const issued = await call("portal-generate", { ...body, includeNameInQr });
    assert.equal(issued.remaining, remaining);
    assert.equal(issued.expires_at, expiresAt);
    const expectedQrName = includeNameInQr ? body.name : source.name;
    assert.equal(readPayment(issued.payload).name, expectedQrName);
    assert.equal(issued.name, body.name);
    if (includeNameInQr) {
      const reopened = await call("open-saved-qr", { id: ownId });
      assert.equal(readPayment(reopened.payload).name, body.name);
    }
  }
  savedExpired = true;
  assert.deepEqual((await call("saved-qrs")).entries, []);
  await assert.rejects(call("open-saved-qr", { id: ownId }), { status: 404 });
  const status = await call("portal-status");
  assert.equal(status.limit, 5);
  assert.equal(status.remaining, 0);
  await assert.rejects(call("portal-generate", body), { status: 429 });
  active = false;
  await assert.rejects(call("login", { email: user.email, password: "test-password" }), { status: 403 });
  await assert.rejects(teamRequest("restore", {}, null, portal, "remembered"), { status: 403 });
  assert.equal(revokedSessions, 2);
  await assert.rejects(call("portal-save-recipient", { payload: source.payload }), { status: 403 });
  await assert.rejects(call("saved-qrs"), { status: 403 });
  assert.ok(requests.includes("/rest/v1/rpc/portal_login"));
});

test("portal audit columns and QR previews are restricted to admin History", async ({ mock }) => {
  let admin = false;
  let auditReads = 0;
  let expired = false;
  const event = { id: ownId, email: user.email, event: "generate", ip: "203.0.113.10", device: "Browser", expires_at: expiresAt };
  mock.method(globalThis, "fetch", async url => {
    switch (url.pathname) {
      case "/auth/v1/user":
        return Response.json(user);
      case "/rest/v1/team_members":
        return Response.json(admin ? [{ role: "admin" }] : []);
      case "/rest/v1/portal_members":
      case "/rest/v1/portal_recipients":
        return Response.json([]);
      case "/rest/v1/portal_activity": {
        auditReads++;
        const selected = url.searchParams.get("select");
        if (selected === "name,payload,expires_at") {
          assert.equal(url.searchParams.get("event"), "eq.generate");
          assert.equal(url.searchParams.get("id"), "eq." + ownId);
          assert.match(url.searchParams.get("expires_at"), /^gt\./);
          assert.equal(url.searchParams.get("payload"), "not.is.null");
          return Response.json(expired ? [] : [{ name: "Portal QR", payload: fixtures["merchant-qr"], expires_at: expiresAt }]);
        }
        assert.match(selected, /ip,device,recipient_id/);
        assert.doesNotMatch(selected, /payload/);
        return Response.json([event]);
      }
      default:
        assert.fail("Unexpected request path " + url.pathname);
    }
  });

  const call = (action, body = {}) => teamRequest(action, body, "signed-in", env);
  await assert.rejects(call("portal-admin-history"), { status: 403 });
  admin = true;
  assert.deepEqual(await call("portal-admin-accounts"), { accounts: [], requests: [] });
  assert.equal(auditReads, 0);
  assert.deepEqual(await call("portal-admin-history"), [event]);
  assert.deepEqual(await call("portal-admin-generated-qr", { id: ownId }),
    { name: "Portal QR", payload: fixtures["merchant-qr"], expires_at: expiresAt });
  expired = true;
  await assert.rejects(call("portal-admin-generated-qr", { id: ownId }), { status: 404 });
  assert.deepEqual(await call("portal-admin-history"), [event]);
});

test("MariBank or SeaBank routing blocks new and previously saved portal QRs", async ({ mock }) => {
  const personal = bic => createReceivingPayment({ bic, account: "0000000000", city: "Test City" }).payload;
  const blocked = personal("LAUIPHM2XXX");
  const merchant = readPayment(fixtures["merchant-qr"]);
  merchant.fields.set("28", merchant.fields.get("27").replace("TESTPHM0XXX", "LAUIPHM2XXX"));
  const multipleRoutes = editPayment(merchant, { amount: "25.00", name: "", reference: null, keepInitiation: true, cardOnly: true });
  const saved = { id: ownId, name: "Saved test QR", amount: "25.00", payload: blocked, expires_at: expiresAt };
  const allowed = { ...saved, id: otherId, name: "MariBank fundraiser", payload: fixtures["merchant-qr"] };

  mock.method(globalThis, "fetch", async url => {
    switch (url.pathname) {
      case "/auth/v1/user":
        return Response.json(user);
      case "/rest/v1/portal_members":
        return Response.json([{ active: true }]);
      case "/rest/v1/portal_recipients":
        return Response.json([{ id: ownId, name: "Previously saved recipient", payload: blocked }]);
      case "/rest/v1/portal_activity":
        if (url.searchParams.get("select") === "id") return Response.json([]);
        if (url.searchParams.get("id") === "eq." + ownId) return Response.json([saved]);
        if (url.searchParams.get("id") === "eq." + otherId) return Response.json([allowed]);
        return Response.json([saved, allowed]);
      default:
        assert.fail("Blocked QRs must not reach a write operation: " + url.pathname);
    }
  });

  const call = (action, body = {}) => teamRequest(action, body, "signed-in", portal);
  for (const payload of [personal("LAUIPHM2"), blocked, multipleRoutes]) {
    await assert.rejects(call("portal-save-recipient", { payload }), { status: 422, message: /MariBank and SeaBank/ });
  }
  const status = await call("portal-status");
  assert.equal(status.approved, null);
  assert.equal(status.receivingBankBlocked, true);
  await assert.rejects(call("portal-generate", { id: ownId, amount: "25" }), { status: 422 });
  await assert.rejects(call("open-saved-qr", { id: ownId }), { status: 422 });
  const { entries } = await call("saved-qrs");
  assert.equal(entries[0].active, false);
  assert.equal(entries[0].blockedBank, true);
  assert.equal("payload" in entries[0], false);
  assert.equal(entries[1].active, true);
  assert.equal((await call("open-saved-qr", { id: otherId })).payload, allowed.payload);
});

test("audit IP comes from the Vercel header and device text is bounded", () => {
  assert.deepEqual(requestAudit({ "x-forwarded-for": "203.0.113.10", "user-agent": "Phone" }, true),
    { p_ip: null, p_device: "Phone" });
  assert.equal(requestAudit({ "x-vercel-forwarded-for": "203.0.113.10" }, false).p_ip, null);
  assert.equal(requestAudit({
    "x-vercel-forwarded-for": "2001:db8::42", "user-agent": "\u0000" + "x".repeat(400),
  }, true).p_device.length, 256);
});
