import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { QrImage } from "./qr-image.jsx";
import { decodeFile, encodeQr } from "./qr.js";
import { qrExpiry, useDeadline } from "./qr-expiry.js";

async function callApi(action, body, token) {
  const response = await fetch("/api/team", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify({ ...body, action }),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || "The team service is unavailable."), { status: response.status });
  return result;
}

export function TeamGate({ App, Header, ThemeProvider, portal }) {
  const [session, setSession] = useState(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [staySignedIn, setStaySignedIn] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const restoring = useRef(null);
  const signingOut = useRef(false);

  const restore = useCallback(() => {
    restoring.current ??= callApi("restore").finally(() => { restoring.current = null; });
    return restoring.current;
  }, []);

  useEffect(() => {
    restore().then(setSession).catch(error => {
      if (error.status !== 401 && error.status !== 403) setError(error.message);
    }).finally(() => setChecking(false));
  }, [restore]);

  async function signOut() {
    signingOut.current = true;
    setError("");
    try {
      const renewed = await restoring.current?.catch(() => null);
      await callApi("logout", {}, renewed?.token ?? session.token);
      setSession(null);
      setStaySignedIn(false);
    } catch (error) {
      setError("Sign-out could not be confirmed. Try again.");
    } finally {
      signingOut.current = false;
    }
  }

  async function login(event) {
    event.preventDefault();
    if (busy || checking) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setSession(await callApi("login", { email, password, staySignedIn }));
    } catch (error) {
      setError(error.message);
    } finally {
      setPassword("");
      setBusy(false);
    }
  }

  async function call(action, body = {}) {
    try {
      return await callApi(action, body, session.token);
    } catch (error) {
      if (error.status === 401 && !signingOut.current) {
        try {
          const renewed = await restore();
          if (renewed?.user.email === session.user.email && !signingOut.current) {
            setSession(renewed);
            return await callApi(action, body, renewed.token);
          }
        } catch (renewalError) {
          error = renewalError;
        }
      }
      if (error.status === 401 || error.status === 403) {
        setSession(null);
        setError(error.message);
      }
      throw error;
    }
  }

  async function changePassword(passwords) {
    await call("change-password", passwords);
    setEmail(session.user.email);
    setSession(null);
    setStaySignedIn(false);
    setNotice("Password changed. Sign in with your new password.");
  }

  if (session) return <App team={{ user: session.user, call, signOut, changePassword, accountError: error, portal }} />;
  return <ThemeProvider>
    <section className={"app team-app team-sign-in" + (portal ? " portal-app" : "")}>
      <Header portal={portal} />
      <main className="workspace">
        <h1 className="panel-title">{portal ? "User Portal" : "QR Ph Team"}</h1>
        {portal && <p className="portal-credit">Created by PHC-Shade</p>}
        {checking ? <p className="message team-session-status" role="status">Checking sign-in…</p> :
        <form className="payment-details team-form" onSubmit={login}>
          <h2>{portal ? "User sign-in" : "Admin sign-in"}</h2>
          {notice && <p className="message" role="status">{notice}</p>}
          <TextInput label="Email" type="email" value={email} onChange={setEmail}
            autoComplete="username" width="100%" isRequired />
          <TextInput label="Password" type="password" value={password} onChange={setPassword}
            autoComplete="current-password" width="100%" isRequired />
          <label className="team-name-option">
            <input type="checkbox" checked={staySignedIn} onChange={event => setStaySignedIn(event.target.checked)} />
            Stay signed in
          </label>
          <Button className="small-button" label="Sign in" type="submit" isLoading={busy} />
          {portal && <p className="message">Successful sign-ins and QR generation record your IP and browser-reported device details for fraud review.</p>}
          {error && <p className="message error" role="alert">{error}</p>}
        </form>}
      </main>
    </section>
  </ThemeProvider>;
}

export function TeamControls({ team, onIssue, onSave }) {
  const [recipients, setRecipients] = useState(null);
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState("single");
  const [amount, setAmount] = useState("");
  const [batchAmounts, setBatchAmounts] = useState("");
  const [name, setName] = useState("");
  const [includeNameInQr, setIncludeNameInQr] = useState(false);
  const [payload, setPayload] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const qrFile = useRef(null);
  const batch = mode === "batch";

  useEffect(() => {
    let current = true;
    team.call("recipients").then(items => {
      if (current) setRecipients(items);
    }).catch(error => {
      if (current) setError(error.message);
    });
    return () => { current = false; };
  }, [team]);

  async function run(task) {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await task();
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="payment-details team-form" aria-label="Team QR controls">
    <form className="team-form" onSubmit={event => {
      event.preventDefault();
      run(async () => {
        const options = { id: selected, name, includeNameInQr };
        if (mode === "single") {
          onIssue(await team.call("generate", { ...options, amount }));
          setStatus("QR generated.");
        } else {
          const amounts = batch ? batchAmounts.split("\n").map(line => line.trim()).filter(Boolean) : [amount];
          await team.call("save-qrs", { ...options, amounts });
          if (batch) setBatchAmounts("");
          onSave();
        }
      });
    }}>
      <label className="team-form">Approved recipient
        <select id="team-recipient" className="team-select" value={selected} onChange={event => setSelected(event.target.value)}
          required disabled={busy || !recipients?.length}>
          <option value="">{recipients === null ? "Loading recipients…" : recipients.length ? "Choose a recipient" : "No approved recipients"}</option>
          {recipients?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <TextInput label="Custom name" value={name} onChange={setName}
        placeholder="Use approved recipient name" width="100%" maxLength={60} />
      <label className="team-name-option">
        <input type="checkbox" checked={includeNameInQr} onChange={event => setIncludeNameInQr(event.target.checked)}
          aria-describedby={includeNameInQr ? "team-name-help" : undefined} />
        Include custom name in the QR
      </label>
      {includeNameInQr && <p className="message" id="team-name-help">The QR name uses up to 25 basic Latin characters.</p>}
      <label className="team-form">Generation mode
        <select className="team-select" value={mode} onChange={event => setMode(event.target.value)} disabled={busy}>
          <option value="single">Generate one QR</option>
          <option value="saved">Generate and save one QR</option>
          <option value="batch">Generate and save multiple QRs</option>
        </select>
      </label>
      {batch ? <>
        <TextArea label="QR amounts (PHP)" value={batchAmounts} onChange={setBatchAmounts} rows={4} width="100%"
          maxLength={300} hasAutoCorrect={false} />
        <p className="message">Enter one amount per line, up to 20 QRs per batch.</p>
      </> : <TextInput label="QR amount (PHP)" value={amount} onChange={setAmount} inputMode="decimal"
        placeholder="Open amount" width="100%" maxLength={13} />}
      <Button label={batch ? "Generate and save QRs" : mode === "saved" ? "Generate and save QR" : "Generate QR"}
        className="small-button" type="submit" isDisabled={!selected || (batch && !batchAmounts.trim())} isLoading={busy} />
    </form>
    <details className="qr-options">
      <summary>Manage recipients</summary>
      <form className="team-form team-recipient-form" onSubmit={event => {
        event.preventDefault();
        run(async () => {
          const recipient = await team.call("approve", { payload });
          setRecipients(items => [...(items ?? []).filter(item => item.id !== recipient.id), recipient]);
          setSelected(recipient.id);
          setPayload("");
          setStatus("Recipient approved.");
        });
      }}>
        <input ref={qrFile} type="file" accept="image/*" disabled={busy} hidden onChange={event => {
          const file = event.target.files[0];
          event.target.value = "";
          if (file) run(async () => {
            setPayload((await decodeFile(file)).data);
            setStatus("QR image read. Review and approve the recipient.");
          });
        }} />
        <Button label="Upload receiving QR" className="small-button team-upload" isDisabled={busy}
          onClick={() => qrFile.current.click()} />
        <TextArea label="Receiving QR payload" value={payload} onChange={setPayload}
          rows={3} width="100%" maxLength={4096} hasAutoCorrect={false} />
        <Button label="Approve recipient" className="small-button" type="submit" isDisabled={busy || !payload.trim()} />
      </form>
      {recipients?.length > 0 && <ul className="history-list" aria-label="Approved recipients">
        {recipients.map(item => <li key={item.id} className="team-history-row">
          <strong>{item.name}</strong>
          <Button label={"Disable " + item.name} className="small-button" isDisabled={busy} onClick={() => run(async () => {
            await team.call("disable", { id: item.id });
            setRecipients(items => items.filter(recipient => recipient.id !== item.id));
            if (selected === item.id) setSelected("");
            setStatus("Recipient disabled for future generation.");
          })}>Disable</Button>
        </li>)}
      </ul>}
    </details>
    <p className="message" role="status">{status}</p>
    <p className="message error" role="alert">{error}</p>
  </section>;
}

export function TeamHistory({ team, formatAmount, historyDate }) {
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    let current = true;
    team.call("history").then(result => {
      if (current) setEntries(result);
    }).catch(error => {
      if (current) setError(error.message);
    });
    return () => { current = false; };
  }, [team]);
  async function remove(entry) {
    if (!window.confirm("Delete this generation from QR History?")) return;
    setDeleting(true);
    setError("");
    try {
      await team.call("delete-history", { id: entry.id });
      setEntries(items => items.filter(item => item.id !== entry.id));
      setEntries(await team.call("history"));
    } catch (error) {
      setError(error.message);
    } finally {
      setDeleting(false);
    }
  }

  return <>
    <p className="message">Last 100 QRs generated by admins</p>
    {entries?.length > 0 && <ul className="history-list" aria-label="Generated team QRs">
      {entries.map(entry => <li className="team-history-row" key={entry.id}>
        <section className="history-detail" aria-label="Generation details">
          <strong>{entry.name}</strong>
          <time dateTime={entry.created_at}>{historyDate.format(new Date(entry.created_at))}</time>
          <small>{entry.issuer}</small>
        </section>
        <div className="team-row-actions">
          <strong className="history-amount">{formatAmount(entry.amount)}</strong>
          <Button label={"Delete history entry for " + entry.name} className="small-button history-delete"
            isDisabled={deleting} onClick={() => remove(entry)}>Delete</Button>
        </div>
      </li>)}
    </ul>}
    <p className="message" role="status">{error ? "" : entries === null ? "Loading…" : entries.length === 0 ? "No team QRs yet" : ""}</p>
    <p className="message error" role="alert">{error}</p>
  </>;
}

function SavedQrPreview({ entry }) {
  const matrix = useMemo(() => {
    try {
      return entry.payload ? encodeQr(entry.payload) : null;
    } catch {
      return null;
    }
  }, [entry.payload]);

  return <div className="team-saved-preview">
    {matrix ? <QrImage matrix={matrix} size={420} label={"QR preview for " + entry.name} /> :
      <span>{entry.blockedBank ? "Receiving bank blocked" : entry.active ? "Preview unavailable" : "QR disabled"}</span>}
  </div>;
}

export function TeamSavedQrs({ team, formatAmount, historyDate, onOpen, onExport, onUnavailable }) {
  const [entries, setEntries] = useState(null);
  const [before, setBefore] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selection = useRef(null);

  useDeadline(Math.min(...(entries ?? []).map(qrExpiry)), () => {
    const now = Date.now();
    setEntries(items => items.filter(item => qrExpiry(item) > now));
  });

  useEffect(() => () => { selection.current = null; }, []);

  useEffect(() => {
    let current = true;
    team.call("saved-qrs").then(result => {
      if (!current) return;
      setEntries(result.entries);
      setBefore(result.more ? result.entries.at(-1) : undefined);
    }).catch(error => {
      if (current) setError(error.message);
    });
    return () => { current = false; };
  }, [team]);

  async function run(task) {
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

  function useEntry(entry, show) {
    run(async () => {
      const request = team.call("open-saved-qr", { id: entry.id });
      selection.current = request;
      const payment = await request;
      if (selection.current === request) show(payment);
    });
  }

  return <>
    {onOpen && !team.portal && <p className="message">Saved QRs are shared with all admins.</p>}
    {entries?.length > 0 && <ul className="history-list team-saved-grid" aria-label={team.portal ? "Your saved QRs" : "Saved team QRs"}>
      {entries.map(entry => {
        const amount = formatAmount(entry.amount);
        const label = entry.name + ", " + amount;
        return <li className="team-saved-card" key={entry.id}>
          <SavedQrPreview entry={entry} />
          <div className="team-saved-details">
            <strong>{entry.name}</strong>
            <strong className="history-amount">{amount}</strong>
            <time dateTime={entry.created_at}>{historyDate.format(new Date(entry.created_at))}</time>
            {entry.expires_at && <small>Expires <time dateTime={entry.expires_at}>
              {historyDate.format(new Date(entry.expires_at))}
            </time></small>}
          </div>
          <div className="team-saved-actions">
            {onOpen && <Button label={"Open " + label} className="small-button" isDisabled={busy || !entry.active}
              onClick={() => useEntry(entry, onOpen)}>Open</Button>}
            <Button label={"Export " + label} className="small-button" isDisabled={busy || !entry.active}
              onClick={() => useEntry(entry, onExport)}>Export</Button>
            {onOpen && !team.portal && <>
              <Button label={(entry.active ? "Disable " : "Enable ") + label} className="small-button"
                isDisabled={busy} onClick={() => run(async () => {
                  const updated = await team.call("update-saved-qr", { id: entry.id, active: !entry.active });
                  setEntries(items => items.map(item => item.id === updated.id ? updated : item));
                  if (!updated.active) onUnavailable(updated.id);
                })}>{entry.active ? "Disable" : "Enable"}</Button>
              <Button label={"Delete saved QR for " + label} className="small-button team-saved-delete"
                isDisabled={busy} onClick={() => {
                  if (!window.confirm("Delete this saved QR for all admins?")) return;
                  run(async () => {
                    await team.call("delete-saved-qr", { id: entry.id });
                    setEntries(items => items.filter(item => item.id !== entry.id));
                    onUnavailable(entry.id);
                  });
                }}>Delete</Button>
            </>}
          </div>
        </li>;
      })}
    </ul>}
    {before && <Button label="Load more" className="small-button" isLoading={busy}
      onClick={() => run(async () => {
        const { id, created_at } = before;
        const result = await team.call("saved-qrs", { before: { id, created_at } });
        setEntries(items => [...items, ...result.entries]);
        setBefore(result.more ? result.entries.at(-1) : undefined);
      })} />}
    <p className="message" role="status">{error ? "" : entries === null ? "Loading…" : !entries.length && !before ? "No saved QRs yet" : ""}</p>
    <p className="message error" role="alert">{error}</p>
  </>;
}
