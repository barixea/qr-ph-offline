import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Table } from "@astryxdesign/core/Table";
import { TextInput } from "@astryxdesign/core/TextInput";
import { QrImage } from "./qr-image.jsx";
import { qrExpiry, useDeadline } from "./qr-expiry.js";
import { prepareQr } from "./qr.js";

function PortalManagement({ team }) {
  const [overview, setOverview] = useState(null);
  const [email, setEmail] = useState("");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    let current = true;
    team.call("portal-admin-accounts").then(result => {
      if (current) setOverview(result);
    }).catch(error => {
      if (current) setError(error.message);
    });
    return () => { current = false; };
  }, [team]);

  async function run(task) {
    if (busy) return;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      await task();
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  function change(action, body, message) {
    return run(async () => {
      await team.call(action, body);
      setStatus(message);
      setOverview(await team.call("portal-admin-accounts"));
    });
  }

  function show(id) {
    return run(async () => {
      const qr = await team.call("portal-admin-receiving-qr", { id });
      const next = { name: qr.name, matrix: prepareQr(qr.payload) };
      setPreview(next);
    });
  }

  return <div className="team-form portal-management">
    <form className="team-form" onSubmit={event => {
      event.preventDefault();
      change("portal-admin-access", { email, active: true }, "Portal access enabled.");
    }}>
      <TextInput label="Portal user email" type="email" value={email} onChange={setEmail} width="100%" isRequired />
      <p className="message">Use the email of a confirmed Supabase Auth user.</p>
      <Button label="Allow portal access" className="small-button" type="submit" isLoading={busy}
        isDisabled={!overview || !email.trim()} />
    </form>
    <Button label="Refresh portal records" className="small-button" isDisabled={busy}
      onClick={() => run(async () => setOverview(await team.call("portal-admin-accounts")))} />
    <p className="message" role="status">{status || (!overview && !error ? "Loading portal records…" : "")}</p>
    <p className="message error" role="alert">{error}</p>
    {preview && <section className="team-form portal-review-preview" aria-label="Receiving QR preview">
      <strong>{preview.name}</strong>
      <QrImage matrix={preview.matrix} label="Receiving QR" size={800} />
      <Button label="Close preview" className="small-button" onClick={() => setPreview(null)} />
    </section>}
    {overview && <>
      <details>
        <summary>Portal users</summary>
        <ul className="history-list">
          {overview.accounts.map(account => <li className="team-history-row" key={account.user_id}>
            <span>{account.email} · {account.active ? "Active" : "Suspended"}</span>
            <Button label={account.active ? "Suspend" : "Restore access"} className="small-button" isDisabled={busy}
              onClick={() => change("portal-admin-access", { email: account.email, active: !account.active },
                account.active ? "Portal access suspended." : "Portal access enabled.")} />
          </li>)}
        </ul>
        {!overview.accounts.length && <p className="message">No portal users.</p>}
      </details>
      <details>
        <summary>Receiving accounts</summary>
        <ul className="history-list">
          {overview.requests.map(request => <li key={request.id} className="team-history-row">
            <div className="history-detail">
              <strong>{request.name}</strong>
              <small>{request.portal_members?.email}</small>
            </div>
            <div className="team-row-actions">
              <Button label="Preview receiving QR" className="small-button" isDisabled={busy}
                onClick={() => show(request.id)} />
              <Button label="Revoke" className="small-button" isDisabled={busy}
                onClick={() => change("portal-admin-review", { id: request.id, decision: "revoked" }, "Receiving account revoked.")} />
            </div>
          </li>)}
        </ul>
        {!overview.requests.length && <p className="message">No active receiving accounts.</p>}
      </details>
    </>}
  </div>;
}

export function PortalAdmin({ team }) {
  const [open, setOpen] = useState(false);
  return <details className="payment-details portal-admin" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>User portal management</summary>
    {open && <PortalManagement team={team} />}
  </details>;
}

export function PortalHistory({ team, formatAmount, historyDate }) {
  const [events, setEvents] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(null);
  const [error, setError] = useState("");

  useDeadline(qrExpiry(preview), () => setPreview(null));

  useEffect(() => {
    let current = true;
    team.call("portal-admin-history").then(result => {
      if (current) setEvents(result);
    }).catch(error => {
      if (current) setError(error.message);
    });
    return () => { current = false; };
  }, [team]);

  async function show(event) {
    if (previewing) return;
    setPreviewing(event.id);
    setError("");
    try {
      const qr = await team.call("portal-admin-generated-qr", { id: event.id });
      setPreview({ name: qr.name, matrix: prepareQr(qr.payload), expires_at: qr.expires_at });
    } catch (error) {
      setError(error.message);
    } finally {
      setPreviewing(null);
    }
  }

  const columns = [
    { key: "created_at", header: "Date and time", width: 145, renderCell: event =>
      <time dateTime={event.created_at}>{historyDate.format(new Date(event.created_at))}</time> },
    { key: "event", header: "Event", width: 110, renderCell: event =>
      event.event === "login" ? "Sign-in" : "Generated QR" },
    { key: "email", header: "Portal user", width: 180 },
    { key: "ip", header: "IP address", width: 140, renderCell: event => event.ip || "Unavailable" },
    { key: "device", header: "Device", width: 220, renderCell: event => event.device || "Unavailable" },
    { key: "recipient_name", header: "Receiving account", width: 170, renderCell: event => event.recipient_id ?
      <section className="portal-audit-detail"><strong>{event.recipient_name}</strong><small>{event.recipient_id}</small></section> : "—" },
    { key: "name", header: "QR name", width: 145, renderCell: event => event.name || "—" },
    { key: "amount", header: "Amount", width: 115, renderCell: event =>
      event.event === "generate" ? formatAmount(event.amount) : "—" },
    { key: "fingerprint", header: "QR fingerprint", width: 170, renderCell: event => event.fingerprint || "—" },
    { key: "id", header: "QR", width: 105, renderCell: event => {
      if (event.event !== "generate") return "—";
      if (qrExpiry(event) <= Date.now()) return "Expired";
      return <Button label={"Preview QR for " + event.name} className="small-button"
        isLoading={previewing === event.id} isDisabled={previewing !== null && previewing !== event.id}
        onClick={() => show(event)}>Preview</Button>;
    } },
  ];

  return <section className="payment-details team-form portal-audit" aria-labelledby="portal-audit-heading">
    <h3 id="portal-audit-heading">Portal activity</h3>
    <p className="message">Latest 100 portal sign-ins and QR generations. Device details are reported by the browser.</p>
    {events?.length > 0 && <div className="portal-audit-scroll" role="region" tabIndex={0} aria-label="Portal activity table">
      <div className="portal-audit-table">
        <Table data={events} columns={columns} idKey="id" density="compact" verticalAlign="top" />
      </div>
    </div>}
    <p className="message" role="status">{events === null && !error ? "Loading portal activity…" :
      events?.length === 0 ? "No portal activity." : ""}</p>
    <p className="message error" role="alert">{error}</p>
    <Dialog aria-label="Generated QR preview" className="qr-dialog" isOpen={preview !== null}
      onOpenChange={open => { if (!open) setPreview(null); }} width="min(calc(100% - 24px), 400px)">
      {preview && <section className="team-form portal-review-preview">
        <strong>{preview.name}</strong>
        <QrImage matrix={preview.matrix} label="Generated QR code" size={800} />
        <Button label="Close preview" className="small-button" onClick={() => setPreview(null)} />
      </section>}
    </Dialog>
  </section>;
}
