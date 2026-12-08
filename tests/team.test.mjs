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
  for (const action of [
    "recipients", "history", "generate", "approve", "disable", "save-qrs", "saved-qrs",
    "open-saved-qr", "update-saved-qr", "delete-saved-qr", "delete-history",
    "account-settings", "save-account-settings", "change-password",
  ]) {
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

test("admins can save and manage a batch independently of history", async ({ mock }) => {
  const saved = [];
  const history = [];
  const date = "2026-12-07T09:00:00.123456+00:00";
  const profiles = {
    first: { id: "12345678-9012-1234-1234-123456789034", email: "first@example.invalid" },
    second: { id: "12345678-9012-1234-1234-123456789056", email: "second@example.invalid" },
  };
  const idFor = value => "12345678-9012-1234-1234-" + String(value).padStart(12, "0");
  const empty = () => new Response(null, { status: 204 });
  let recipientAvailable = true;
  mock.method(globalThis, "fetch", async (url, options) => {
    const { method } = options;
    const body = options.body && JSON.parse(options.body);
    const id = url.searchParams.get("id")?.slice(3);
    const select = url.searchParams.get("select")?.split(",");
    switch (url.pathname) {
      case "/auth/v1/user":
        return Response.json(profiles[options.headers.Authorization.slice(7)]);
      case "/rest/v1/team_members":
        assert.ok(Object.values(profiles).some(profile => url.searchParams.get("user_id") === "eq." + profile.id));
        return Response.json([{ role: "admin" }]);
      case "/rest/v1/team_recipients":
        return Response.json([recipient]);
      case "/rest/v1/rpc/save_team_qrs":
        if (!recipientAvailable) return Response.json(false);
        assert.equal(body.p_recipient_id, recipient.id);
        assert.equal(body.p_issuer, profiles.first.email);
        assert.equal(body.p_issued_by, profiles.first.id);
        body.p_payments.forEach((payment, index) => {
          saved.push({ ...payment, active: true, id: idFor(index + 1), created_at: date });
          history.push({ id: idFor(index + 101), name: recipient.name, amount: payment.amount });
        });
        return Response.json(true);
      case "/rest/v1/team_saved_qrs": {
        if (method === "DELETE") {
          saved.splice(saved.findIndex(row => row.id === id), 1);
          return empty();
        }
        if (method === "PATCH") {
          const row = saved.find(row => row.id === id);
          if (row) row.active = body.active;
          return Response.json(row ? [row] : []);
        }
        const cursor = url.searchParams.get("or");
        if (cursor) assert.equal(cursor, `(created_at.lt.${date},and(created_at.eq.${date},id.lt.${idFor(1)}))`);
        return Response.json(saved.filter(row => !cursor && (!id || row.id === id && row.active))
          .map(row => Object.fromEntries(select.map(field => [field, row[field]]))));
      }
      case "/rest/v1/team_qr_history":
        assert.equal(method, "DELETE");
        history.splice(history.findIndex(row => row.id === id), 1);
        return empty();
      case "/rest/v1/team_history_display":
        assert.equal(method, "GET");
        return Response.json(history);
      default:
        assert.fail("Unexpected request to " + url.pathname);
    }
  });

  const call = (action, body = {}, admin = "second") => teamRequest(action, body, admin, env);
  await assert.rejects(call("save-qrs", { id: recipient.id, amounts: ["23", "not an amount"] }, "first"), { status: 400 });
  await assert.rejects(call("save-qrs", { id: recipient.id, amounts: Array(21).fill("23") }, "first"), { status: 400 });
  assert.equal(saved.length, 0);
  assert.deepEqual(await call("save-qrs", {
    id: recipient.id, amounts: ["23", "75.5"], name: "Pop-up Shop", includeNameInQr: true,
  }, "first"), { count: 2 });
  const { entries } = await call("saved-qrs");
  assert.deepEqual(entries.map(entry => entry.amount), ["23.00", "75.50"]);
  assert.equal(readPayment(entries[0].payload).fields.get("54"), "23.00");
  assert.deepEqual(await call("saved-qrs", { before: entries[0] }), { entries: [], more: false });

  const id = entries[0].id;
  const opened = await call("open-saved-qr", { id });
  assert.equal(readPayment(opened.payload).fields.get("59"), "Pop-up Shop");
  assert.equal(readPayment(opened.payload).fields.get("54"), "23.00");
  const disabled = await call("update-saved-qr", { id, active: false });
  assert.equal("payload" in disabled, false);
  assert.equal("payload" in (await call("saved-qrs")).entries[0], false);
  await assert.rejects(call("open-saved-qr", { id }), { status: 404 });
  const enabled = await call("update-saved-qr", { id, active: true });
  assert.equal(enabled.payload, opened.payload);
  await call("delete-history", { id: history[0].id });
  assert.equal((await call("open-saved-qr", { id })).payload, opened.payload);
  await call("delete-saved-qr", { id: entries[1].id });
  assert.equal((await call("history")).length, 1);
  assert.equal((await call("saved-qrs")).entries.length, 1);
  await assert.rejects(call("open-saved-qr", { id: entries[1].id }), { status: 404 });

  recipientAvailable = false;
  await assert.rejects(call("save-qrs", { id: recipient.id, amounts: ["23"] }, "first"), { status: 404 });
  assert.equal(saved.length, 1);
});

test("only the signed-in admin can set their nickname and History uses the display view", async ({ mock }) => {
  const own = { id: recipient.id, email: "one@example.invalid" };
  const other = { id: "12345678-9012-1234-1234-123456789099", email: "two@example.invalid" };
  const members = new Map([own, other].map(user => [user.id, { role: "admin", nickname: "", history_nickname_only: false }]));
  mock.method(globalThis, "fetch", async (url, options) => {
    if (url.pathname === "/auth/v1/user") {
      return Response.json(options.headers.Authorization === "Bearer own" ? own : other);
    }
    if (url.pathname === "/rest/v1/team_members") {
      const id = url.searchParams.get("user_id")?.slice(3);
      const member = members.get(id);
      if (options.method === "PATCH") {
        assert.equal(id, own.id);
        const body = JSON.parse(options.body);
        assert.deepEqual(Object.keys(body), ["nickname", "history_nickname_only"]);
        Object.assign(member, body);
      }
      return Response.json([member]);
    }
    assert.equal(url.pathname, "/rest/v1/team_history_display");
    assert.equal(url.searchParams.get("select"), "id,name,amount,issuer,created_at");
    const member = members.get(own.id);
    return Response.json([{ name: "Previous generation", issuer: member.history_nickname_only ? member.nickname : own.email }]);
  });

  const call = (action, body = {}, token = "own") => teamRequest(action, body, token, env);
  assert.deepEqual(await call("account-settings"), { nickname: "", historyNicknameOnly: false });
  await assert.rejects(call("save-account-settings", { nickname: "  ", historyNicknameOnly: true }), { status: 400 });
  assert.deepEqual(await call("save-account-settings", {
    user_id: other.id, role: "staff", nickname: "  Booth Lead  ", historyNicknameOnly: true,
  }), { nickname: "Booth Lead", historyNicknameOnly: true });
  assert.deepEqual(await call("account-settings", {}, "other"), { nickname: "", historyNicknameOnly: false });
  assert.deepEqual(await call("history", {}, "other"), [{ name: "Previous generation", issuer: "Booth Lead" }]);
  await call("save-account-settings", { nickname: "Booth Lead", historyNicknameOnly: false });
  assert.equal((await call("history", {}, "other"))[0].issuer, own.email);
});

test("password changes verify the current password and clear the remembered cookie on success", async context => {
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
  let currentPassword = "local-test-password";
  let temporarySignOuts = 0;
  context.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.pathname === "/auth/v1/logout") {
      assert.equal(url.searchParams.get("scope"), "local");
      if (options.headers.Authorization === "Bearer verified") temporarySignOuts++;
      else assert.equal(options.headers.Authorization, "Bearer access");
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/auth/v1/user") {
      if (options.method === "PUT") {
        assert.equal(options.headers.Authorization, "Bearer verified");
        assert.equal(options.headers.apikey, "publishable");
        const body = JSON.parse(options.body);
        assert.deepEqual(body, { current_password: currentPassword, password: "new-test-password" });
        currentPassword = body.password;
      } else {
        assert.equal(options.headers.Authorization, "Bearer access");
      }
      return Response.json(profile);
    }
    if (url.pathname === "/rest/v1/team_members") return Response.json([{ role }]);
    assert.equal(url.pathname, "/auth/v1/token");
    assert.equal(options.headers.apikey, "publishable");
    if (url.searchParams.get("grant_type") === "refresh_token") {
      assert.deepEqual(JSON.parse(options.body), { refresh_token: "original" });
      return Response.json({ user: profile, access_token: "new-access", refresh_token: "rotated" });
    }
    const credentials = JSON.parse(options.body);
    if (credentials.password !== currentPassword) {
      return Response.json({ error_code: "invalid_credentials" }, { status: 400 });
    }
    return Response.json({ user: profile, access_token: "verified", refresh_token: "original" });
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
  assert.deepEqual(remembered.body, { user: { email: profile.email }, token: "verified" });
  const restored = await request("restore", {}, { cookie: "__Host-qr-team=original" });
  assert.match(restored.headers["Set-Cookie"], /^__Host-qr-team=rotated;/);
  assert.deepEqual(restored.body, { user: { email: profile.email }, token: "new-access" });

  const logout = await request("logout", {}, { authorization: "Bearer access" });
  assert.match(logout.headers["Set-Cookie"], /^__Host-qr-team=; Max-Age=0;/);
  const authorization = { authorization: "Bearer access", cookie: "__Host-qr-team=original" };
  const incorrect = await request("change-password", { currentPassword: "wrong", newPassword: "new-test-password" }, authorization);
  assert.equal(incorrect.status, 400);
  assert.equal(incorrect.body.error, "The current password is incorrect.");
  assert.equal(incorrect.headers["Set-Cookie"], undefined);
  const changed = await request("change-password", { currentPassword, newPassword: "new-test-password" }, authorization);
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.body, { ok: true });
  assert.match(changed.headers["Set-Cookie"], /^__Host-qr-team=; Max-Age=0;/);
  assert.equal(temporarySignOuts, 1);
  assert.equal((await request("login", credentials)).status, 401);
  assert.equal((await request("login", { ...credentials, password: currentPassword })).status, 200);
  role = "staff";
  const denied = await request("restore", {}, { cookie: "__Host-qr-team=original" });
  assert.equal(denied.status, 403);
  assert.match(denied.headers["Set-Cookie"], /^__Host-qr-team=; Max-Age=0;/);
});

test("the API rejects cross-origin and oversized browser requests before processing a session", async () => {
  async function request(headers, body = { action: "restore" }) {
    const result = { headers: {} };
    await handler({ method: "POST", body, headers: {
      host: "portal.example.invalid", "content-type": "application/json", ...headers,
    } }, {
      setHeader(name, value) { result.headers[name] = value; },
      status(code) { result.status = code; return this; },
      json(value) { result.body = value; },
    });
    return result;
  }

  for (const headers of [
    { origin: "https://another.example.invalid" },
    { origin: "null" },
    { "sec-fetch-site": "same-site" },
    { "sec-fetch-site": "cross-site" },
    { origin: "https://portal.example.invalid:8443", "sec-fetch-site": "same-origin" },
  ]) {
    const blocked = await request(headers, { action: "logout" });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.headers["Set-Cookie"], undefined);
  }
  const sameOrigin = { origin: "https://portal.example.invalid", "sec-fetch-site": "same-origin" };
  const valid = await request(sameOrigin);
  assert.equal(valid.status, 200);
  assert.equal(valid.headers["Cache-Control"], "no-store");
  assert.equal(valid.body, null);
  assert.equal((await request({})).status, 200);
  assert.equal((await request({ ...sameOrigin, "content-length": "40000" })).status, 413);
  assert.equal((await request(sameOrigin, { action: "restore", excess: "😀".repeat(9000) })).status, 413);
});
