import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";

function HistoryPreferences({ team }) {
  const [settings, setSettings] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    let current = true;
    team.call("account-settings").then(settings => {
      if (current) setSettings(settings);
    }).catch(error => {
      if (current) setError(error.message);
    });
    return () => { current = false; };
  }, [team]);

  async function save(event) {
    event.preventDefault();
    if (saving || !settings) return;
    setSaving(true);
    setError("");
    setStatus("");
    try {
      setSettings(await team.call("save-account-settings", settings));
      setStatus("History settings saved.");
    } catch (error) {
      setError(error.message);
    } finally {
      setSaving(false);
    }
  }

  return <form className="payment-details team-form" onSubmit={save}>
    <h3>History display</h3>
    {settings ? <>
      <TextInput label="Nickname" value={settings.nickname} width="100%" maxLength={40}
        isDisabled={saving} isRequired={settings.historyNicknameOnly}
        onChange={nickname => {
          setSettings(previous => ({ ...previous, nickname }));
          setStatus("");
        }} />
      <label className="team-name-option team-history-toggle">
        <input type="checkbox" role="switch" checked={settings.historyNicknameOnly} disabled={saving}
          aria-describedby="team-history-privacy-help" onChange={event => {
            setSettings({ ...settings, historyNicknameOnly: event.target.checked });
            setStatus("");
          }} />
        Show only my nickname in History
      </label>
      <p id="team-history-privacy-help" className="message">Applies to your past and future entries for all admins.</p>
      <Button className="small-button" label="Save History settings" type="submit" isLoading={saving} />
    </> : !error && <p role="status" className="message">Loading settings…</p>}
    <p className="message" role="status">{status}</p>
    <p className="message error" role="alert">{error}</p>
  </form>;
}

function ChangePassword({ team }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function change(event) {
    event.preventDefault();
    if (saving) return;
    if (newPassword !== confirmation) {
      setError("The new passwords do not match.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      await team.changePassword({ currentPassword, newPassword });
    } catch (error) {
      setError(error.message);
      setCurrentPassword("");
    } finally {
      setSaving(false);
    }
  }

  return <form className="payment-details team-form" onSubmit={change}>
    <h3>Change password</h3>
    <input type="email" autoComplete="username" value={team.user.email} readOnly className="visually-hidden"
      tabIndex={-1} aria-hidden="true" />
    <TextInput label="Current password" type="password" autoComplete="current-password" width="100%" maxLength={200}
      value={currentPassword} onChange={setCurrentPassword} isRequired isDisabled={saving} />
    <TextInput label="New password" type="password" autoComplete="new-password" width="100%" maxLength={200}
      value={newPassword} onChange={setNewPassword} isRequired isDisabled={saving} />
    <TextInput label="Confirm new password" type="password" autoComplete="new-password" width="100%" maxLength={200}
      value={confirmation} onChange={setConfirmation} isRequired isDisabled={saving} />
    <Button className="small-button" label="Change password" type="submit" isLoading={saving} />
    <p className="message">Sign in again after changing your password.</p>
    <p className="message error" role="alert">{error}</p>
  </form>;
}

export function TeamAccountSettings({ team }) {
  return <div className="team-account-settings">
    <HistoryPreferences team={team} />
    <ChangePassword team={team} />
  </div>;
}
