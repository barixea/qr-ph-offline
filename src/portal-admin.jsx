import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { QrImage } from "./qr-image.jsx";
import { prepareQr } from "./qr.js";

function PortalManagement({ team, formatAmount, historyDate }) {
  const [overview, setOverview] = useState(null);
  const [email, setEmail] = useState("");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    let current = true;
    team.call("portal-admin-overview").then(result => {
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
      setOverview(await team.call("portal-admin-overview"));
    });
  }

  function show(action, id) {
    return run(async () => {
      const qr = await team.call(action, { id });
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
      onClick={() => run(async () => setOverview(await team.call("portal-admin-overview")))} />
    <p className="message" role="status">{status || (!overview && !error ? "Loading portal records…" : "")}</p>
    <p className="message error" role="alert">{error}</p>
    {preview && <section className="team-form portal-review-preview" aria-label="QR under review">
      <strong>{preview.name}</strong>
      <QrImage matrix={preview.matrix} label="QR under review" size={800} />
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
        <p className="message">Verify ownership of the receiving account before approving it. Approving a replacement revokes the previous account.</p>
        <ul className="history-list">
          {overview.requests.map(request => <li key={request.id} className="team-history-row">
            <div className="history-detail">
              <strong>{request.name} · {request.status}</strong>
              <small>{request.portal_members?.email}</small>
            </div>
            <div className="team-row-actions">
              <Button label="Preview receiving QR" className="small-button" isDisabled={busy}
                onClick={() => show("portal-admin-receiving-qr", request.id)} />
              {(request.status === "pending" ? [["Approve", "approved"], ["Reject", "rejected"]]
                : [["Revoke", "revoked"]]).map(([label, decision]) => <Button key={decision}
                  label={label} className="small-button" isDisabled={busy}
                  onClick={() => change("portal-admin-review", { id: request.id, decision }, "Receiving account " + decision + ".")} />)}
            </div>
          </li>)}
        </ul>
        {!overview.requests.length && <p className="message">No receiving accounts to review.</p>}
      </details>
      <details>
        <summary>Audit log</summary>
        <p className="message">Latest 100 sign-ins and QR generations. Device details are reported by the browser.</p>
        <ul className="history-list" aria-label="Portal audit records">
          {overview.events.map(event => <li key={event.id} className="team-history-row">
            <div className="history-detail">
              <strong>{event.email} · {event.event === "login" ? "Sign-in" : "Generated QR"}</strong>
              <time dateTime={event.created_at}>{historyDate.format(new Date(event.created_at))}</time>
              <small>IP {event.ip || "Unavailable"}</small>
              <small>{event.device || "Device details unavailable"}</small>
              {event.event === "generate" && <>
                <strong>{event.name} · {formatAmount(event.amount)}</strong>
                <small>Receiving account {event.recipient_name} · {event.recipient_id}</small>
                <small>QR fingerprint {event.fingerprint}</small>
              </>}
            </div>
            {event.event === "generate" && <Button label="Preview generated QR" className="small-button" isDisabled={busy}
              onClick={() => show("portal-admin-generated-qr", event.id)} />}
          </li>)}
        </ul>
        {!overview.events.length && <p className="message">No portal activity.</p>}
      </details>
    </>}
  </div>;
}

export function PortalAdmin({ team, formatAmount, historyDate }) {
  const [open, setOpen] = useState(false);
  return <details className="payment-details portal-admin" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>User portal management</summary>
    {open && <PortalManagement team={team} formatAmount={formatAmount} historyDate={historyDate} />}
  </details>;
}
