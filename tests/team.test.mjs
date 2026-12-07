import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import handler, { teamRequest } from "../api/team.js";
import { readPayment } from "../src/payment.js";

const fixtures = JSON.parse(readFileSync(new URL("./original-qr-fixtures.json", import.meta.url)));
const recipient = {
  id: "12345678-9012-1234-1234-123456789012",
  name: "Original Account",
  payload: fixtures["merchant-qr"],
};
const env = {
  SUPABASE_URL: "https://team.example.invalid",
  SUPABASE_PUBLISHABLE_KEY: "publishable",
  SUPABASE_SECRET_KEY: "secret",
};

test("sign-in and every team action require admin membership", async ({ mock }) => {
  let role = "staff";
  let active = true;
  const history = [];
  mock.method(globalThis, "fetch", async (url, options) => {
    const body = options.body && JSON.parse(options.body);
    const profile = { id: "12345678-9012-1234-1234-123456789034", email: "admin@example.invalid" };
    if (url.pathname === "/auth/v1/token") {
      assert.equal(options.headers.apikey, "publishable");
      return Response.json({ user: profile, access_token: "signed-in" });
    }
    if (url.pathname === "/auth/v1/user") {
      assert.equal(options.headers.Authorization, "Bearer signed-in");
      return Response.json(profile);
    }
    assert.equal(options.headers.apikey, "secret");
    switch (url.pathname) {
      case "/rest/v1/team_members":
        return Response.json(role ? [{ role }] : []);
      case "/rest/v1/team_recipients":
        if (options.method === "PATCH") {
          active = body.active;
          return new Response(null, { status: 204 });
        }
        return Response.json(active ? [recipient] : []);
      case "/rest/v1/team_qr_history":
        history.push(body);
        return new Response(null, { status: 201 });
      default:
        assert.fail("Unexpected request to " + url.pathname);
    }
  });

  const credentials = { email: "admin@example.invalid", password: "test-password" };
  await assert.rejects(teamRequest("history", {}, null, {}), { status: 503 });
  await assert.rejects(teamRequest("history", {}, null, env), { status: 401 });
  await assert.rejects(teamRequest("login", credentials, null, env), { status: 403 });
  for (const action of ["recipients", "history", "generate", "approve", "disable"]) {
    await assert.rejects(teamRequest(action, {}, "signed-in", env), { status: 403 });
  }
  role = "admin";
  const session = await teamRequest("login", credentials, null, env);
  assert.equal(session.token, "signed-in");
  await assert.rejects(teamRequest("generate", { id: recipient.id, amount: "1.234" }, "signed-in", env), { status: 400 });
  await assert.rejects(teamRequest("generate", { id: recipient.id, amount: "", name: "a".repeat(61) }, "signed-in", env), { status: 400 });
  const result = await teamRequest("generate", {
    id: recipient.id, amount: "75.5", name: "  Event Booth  ", payload: fixtures["manual-bank"],
  }, "signed-in", env);
  const issued = readPayment(result.payload);
  const original = readPayment(recipient.payload);
  assert.equal(issued.fields.get("27"), original.fields.get("27"));
  assert.equal(issued.fields.get("59"), original.fields.get("59"));
  assert.equal(issued.fields.get("54"), "75.50");
  assert.equal(result.name, "Event Booth");
  assert.equal(history[0].name, recipient.name);
  assert.equal(history[0].amount, "75.50");
  assert.equal(history[0].issuer, credentials.email);
  assert.equal("payload" in history[0], false);

  const renamed = await teamRequest("generate", {
    id: recipient.id, amount: "23", name: "Event Booth", includeNameInQr: true,
  }, "signed-in", env);
  const renamedQr = readPayment(renamed.payload);
  assert.equal(renamedQr.fields.get("59"), "Event Booth");
  assert.equal(renamedQr.fields.get("27"), original.fields.get("27"));
  await assert.rejects(teamRequest("generate", {
    id: recipient.id, amount: "23", name: "商店", includeNameInQr: true,
  }, "signed-in", env), { status: 400 });

  await teamRequest("disable", { id: recipient.id }, "signed-in", env);
  await assert.rejects(teamRequest("generate", { id: recipient.id, amount: "" }, "signed-in", env), { status: 404 });
  assert.equal(history.length, 2);
  role = null;
  await assert.rejects(teamRequest("recipients", {}, "signed-in", env), { status: 403 });
});

test("stay signed in uses a private rotating cookie and clears it on logout", async context => {
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  context.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const profile = { id: recipient.id, email: "admin@example.invalid" };
  let role = "admin";
  context.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.pathname === "/auth/v1/logout") {
      assert.equal(url.searchParams.get("scope"), "local");
      assert.equal(options.headers.Authorization, "Bearer access");
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/rest/v1/team_members") return Response.json([{ role }]);
    assert.equal(url.pathname, "/auth/v1/token");
    assert.equal(options.headers.apikey, "publishable");
    if (url.searchParams.get("grant_type") === "refresh_token") {
      assert.deepEqual(JSON.parse(options.body), { refresh_token: "original" });
      return Response.json({ user: profile, access_token: "new-access", refresh_token: "rotated" });
    }
    return Response.json({ user: profile, access_token: "access", refresh_token: "original" });
  });

  async function request(action, body = {}, headers = {}) {
    const result = { headers: {} };
    await handler({ method: "POST", body: { ...body, action }, headers: { "content-type": "application/json", ...headers } }, {
      setHeader(name, value) { result.headers[name] = value; },
      status(code) { result.status = code; return this; },
      json(value) { result.body = value; },
    });
    return result;
  }

  const credentials = { email: profile.email, password: "local-test-password" };
  const temporary = await request("login", credentials);
  assert.match(temporary.headers["Set-Cookie"], /^__Host-qr-team=; Max-Age=0;/);
  assert.equal((await request("restore")).body, null);

  const remembered = await request("login", { ...credentials, staySignedIn: true });
  assert.equal(remembered.headers["Set-Cookie"],
    "__Host-qr-team=original; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=Strict");
  assert.deepEqual(remembered.body, { user: { email: profile.email }, token: "access" });
  const restored = await request("restore", {}, { cookie: "__Host-qr-team=original" });
  assert.match(restored.headers["Set-Cookie"], /^__Host-qr-team=rotated;/);
  assert.deepEqual(restored.body, { user: { email: profile.email }, token: "new-access" });

  const logout = await request("logout", {}, { authorization: "Bearer access" });
  assert.match(logout.headers["Set-Cookie"], /^__Host-qr-team=; Max-Age=0;/);
  role = "staff";
  const denied = await request("restore", {}, { cookie: "__Host-qr-team=original" });
  assert.equal(denied.status, 403);
  assert.match(denied.headers["Set-Cookie"], /^__Host-qr-team=; Max-Age=0;/);
});
