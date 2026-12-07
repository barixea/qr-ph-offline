import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { decodeFile } from "./qr.js";

export function PortalControls({ team, onIssue }) {
  const [status, setStatus] = useState(null);
  const [amount, setAmount] = useState("");
  const [name, setName] = useState("");
  const [payload, setPayload] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef(null);

  useEffect(() => {
    let current = true;
    team.call("portal-status").then(result => {
      if (current) setStatus(result);
    }).catch(error => {
      if (current) setError(error.message);
    });
    return () => { current = false; };
  }, [team]);

  async function run(task) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  const pending = status?.latest?.status === "pending";
  const approved = status?.approved;
  return <section className="payment-details team-form" aria-label="Generate payment QR">
    <h2>Generate QR</h2>
    {!status && !error && <p role="status" className="message">Loading your receiving account…</p>}
    {status && <>
      {approved ? <form className="team-form" onSubmit={event => {
        event.preventDefault();
        run(async () => {
          const qr = await team.call("portal-generate", { id: approved.id, name, amount });
          setStatus(previous => ({ ...previous, remaining: qr.remaining }));
          onIssue(qr);
        });
      }}>
        <div><span>Receiving account</span><br /><strong>{approved.name}</strong></div>
        <TextInput label="Card display name" value={name} onChange={setName} width="100%" maxLength={60} />
        <TextInput label="Amount (PHP)" value={amount} onChange={setAmount} width="100%" maxLength={13}
          inputMode="decimal" placeholder="Open amount" />
        <p className="message" role="status">{status.remaining} of 20 QRs left today. Resets at midnight Philippine time.</p>
        <Button label="Generate and save QR" className="small-button" type="submit" isLoading={busy}
          isDisabled={status.remaining === 0} />
      </form> : <p className="message">An admin must verify your receiving account before you can generate a QR.</p>}
      {pending ? <div className="team-form">
        <p className="message" role="status">Receiving QR for <strong>{status.latest.name}</strong> is awaiting review.</p>
        <Button label="Refresh approval status" className="small-button" isDisabled={busy}
          onClick={() => run(async () => setStatus(await team.call("portal-status")))} />
      </div> : <details className="team-form" open={!approved || undefined}>
        <summary>{approved ? "Request a replacement receiving account" : "Submit a receiving account"}</summary>
        {!approved && status.latest && <p className="message">Previous request was {status.latest.status}.</p>}
        <form className="team-form team-recipient-form" onSubmit={event => {
          event.preventDefault();
          run(async () => {
            await team.call("portal-submit-recipient", { payload });
            setPayload("");
            setStatus(await team.call("portal-status"));
          });
        }}>
          <input ref={fileInput} type="file" accept="image/*" disabled={busy} hidden onChange={event => {
            const file = event.target.files[0];
            event.target.value = "";
            if (file) run(async () => setPayload((await decodeFile(file)).data));
          }} />
          <Button label="Upload receiving QR" className="small-button team-upload" isDisabled={busy}
            onClick={() => fileInput.current.click()} />
          <TextArea label="Receiving QR payload" value={payload} onChange={setPayload}
            width="100%" rows={3} maxLength={4096} hasAutoCorrect={false} />
          <Button label="Submit for approval" className="small-button" type="submit" isLoading={busy}
            isDisabled={!payload.trim()} />
        </form>
      </details>}
    </>}
    <p className="message error" role="alert">{error}</p>
  </section>;
}
