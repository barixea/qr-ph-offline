import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { decodeFile } from "./qr.js";
import { useDeadline } from "./qr-expiry.js";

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

  useDeadline(Date.parse(status?.resets_at), () => {
    team.call("portal-status").then(next => {
      setStatus(previous => previous.resets_at === next.resets_at ? previous : next);
    }).catch(error => setError(error.message));
  });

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

  const receivingAccount = status?.approved;
  return <section className="payment-details team-form" aria-label="Generate payment QR">
    <h2>Generate QR</h2>
    {!status && !error && <p role="status" className="message">Loading your receiving account…</p>}
    {status && <>
      {receivingAccount ? <form className="team-form" onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const displayName = fields.get("displayName") ?? "";
        const includeNameInQr = fields.has("includeNameInQr");
        setName(displayName);
        run(async () => {
          const qr = await team.call("portal-generate", { id: receivingAccount.id, name: displayName, amount, includeNameInQr });
          setStatus(previous => ({ ...previous, remaining: qr.remaining }));
          onIssue(qr);
        });
      }}>
        <div><span>Receiving account</span><br /><strong>{receivingAccount.name}</strong></div>
        <TextInput label="Card display name" htmlName="displayName" value={name} onChange={setName}
          description="Shown on the payment card and QR download." width="100%" maxLength={60} />
        <label className="team-name-option">
          <input type="checkbox" name="includeNameInQr" aria-describedby="portal-qr-name-help" />
          Include custom name in the QR
        </label>
        <p className="message" id="portal-qr-name-help">The name inside the QR uses up to 25 basic Latin characters.</p>
        <TextInput label="Amount (PHP)" value={amount} onChange={setAmount} width="100%" maxLength={13}
          inputMode="decimal" placeholder="Open amount" />
        <p className="message" role="status">{status.remaining} of {status.limit} QRs left today. Resets at midnight Philippine time.</p>
        <p className="message">Saved QRs expire 5 hours after generation.</p>
        <Button label="Generate and save QR" className="small-button" type="submit" isLoading={busy}
          isDisabled={status.remaining === 0} />
      </form> : <p className="message">{status.receivingBankBlocked ?
        "MariBank and SeaBank receiving QRs are blocked. Add a different receiving QR." :
        "Add your receiving QR to start generating."}</p>}
      <details className="team-form" open={!receivingAccount || undefined}>
        <summary>{receivingAccount ? "Replace receiving account" : "Add a receiving account"}</summary>
        <form className="team-form team-recipient-form" onSubmit={event => {
          event.preventDefault();
          run(async () => {
            const saved = await team.call("portal-save-recipient", { payload });
            setPayload("");
            setStatus(previous => ({ ...previous, approved: saved, receivingBankBlocked: false }));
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
          <Button label="Save receiving QR" className="small-button" type="submit" isLoading={busy}
            isDisabled={!payload.trim()} />
        </form>
      </details>
    </>}
    <p className="message error" role="alert">{error}</p>
  </section>;
}
