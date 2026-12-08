import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Theme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Icon as AstryxIcon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { deleteHistory, listHistory, packMatrix, unpackMatrix, writeHistory } from "./history.js";
import { createReceivingPayment, editPayment, normalizeAmount, readPayment } from "./payment.js";
import { cardBackground, classicQrColors, decodeFile, downloadPng, drawCard, drawLabeledQr, drawQr, loadQrArtwork, prepareQr } from "./qr.js";
import { QrImage } from "./qr-image.jsx";
import { qrExpiry, useDeadline } from "./qr-expiry.js";
import { TeamAccountSettings } from "./team-account.jsx";
import { PortalAdmin, PortalHistory } from "./portal-admin.jsx";
import { PortalControls } from "./portal-controls.jsx";
import { TeamControls, TeamGate, TeamHistory, TeamSavedQrs } from "./team.jsx";
import qrPhLogo from "./qr-ph.svg";
import philippineCube from "./philippine-cube.png";
import "./styles.css";

const qrPalettes = [
  ["Gold", "#edc9a2"],
  ["Lilac", "#cdbcf5"],
  ["Jade", "#b3dbbf"],
  ["Rose", "#e2abac"],
  ["Mist Blue", "#adc5da"],
  ["Classic", classicQrColors.ink],
];
const paletteColors = Object.fromEntries(qrPalettes.map(([label, ink]) => [
  label, label === "Classic" ? classicQrColors : { ink, paper: cardBackground },
]));
const teamThemes = [["QR Ph White", "#ffffff"], ["PH-Corner", "#18468e"]];
paletteColors["QR Ph White"] = { ...classicQrColors, cardLight: true, centerMark: true };
paletteColors["PH-Corner"] = { ...classicQrColors, cardLight: true, artwork: philippineCube };
const emptyFields = { name: "", amount: "", reference: null, note: "" };
const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const historyDate = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" });
const quickAmounts = [50, 100, 250, 500];
const panels = [["history", "History", "clock"], ["preview", "QR", QrNavigationIcon],
  ["export", "Export", "arrowDown"]];
const [historyPanel, qrPanel, exportPanel] = panels;
const teamPanels = [historyPanel, ["saved", "Saved QRs", BookmarkIcon], qrPanel,
  exportPanel, ["account", "Account", AccountIcon]];
const portalPanels = [teamPanels[1], qrPanel, exportPanel];
const icons = {
  image: <><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9" r="1.5"/><path d="m3.5 17 5-4 3 3 4.5-5 4.5 5"/></>,
  paste: <><path d="M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3"/><rect x="9" y="2" width="6" height="6" rx="2"/><path d="m9 12-3 3 3 3m6-6 3 3-3 3"/></>,
  scan: <><path d="M9 3H5a2 2 0 0 0-2 2v4m12-6h4a2 2 0 0 1 2 2v4M3 15v4a2 2 0 0 0 2 2h4m6 0h4a2 2 0 0 0 2-2v-4"/><path d="M7 12h10"/></>,
  qr: <><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><path d="M13 13h4v4h4m-8 0v4h4m4-8v1m0 6v1"/></>,
  card: <><rect x="5" y="2" width="14" height="20" rx="3"/><path d="M9 6h6m-5 12h4"/><rect x="9" y="9" width="6" height="6" rx="1"/></>,
  download: <><path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/></>,
  check: <path d="m6 12 4 4 8-8"/>,
  account: <><circle cx="12" cy="8" r="4"/><path d="M4.5 21v-1a7.5 7.5 0 0 1 15 0v1"/></>,
  edit: <path d="m13 6 5 5M5 19l1-5L16 4a2 2 0 0 1 4 4L10 18Z"/>,
  trash: <><path d="M4 7h16m-11 0V4h6v3M6 7l1 13h10l1-13m-8 4v5m4-5v5"/></>,
};

function formatAmount(amount) {
  return amount ? peso.format(Number(amount)) : "Open amount";
}

function teamCard(result, portal) {
  return {
    matrix: result.matrix ?? prepareQr(result.payload),
    name: result.name,
    network: portal ? "SCAN TO PAY" : result.network,
    amount: formatAmount(result.amount),
    hasAmount: !!result.amount,
  };
}

function BookmarkIcon(props) {
  return <svg {...props} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4-6 4Z" />
  </svg>;
}

function Icon({ name, ...props }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" {...props}>
    {icons[name]}
  </svg>;
}

function QrNavigationIcon(props) {
  return <Icon name="qr" {...props} />;
}

function AccountIcon(props) {
  return <Icon name="account" {...props} />;
}

function ImportMethod({ icon, children }) {
  return <span className="import-method">
    <span className="method-icon"><Icon name={icon} /></span>
    <span>{children}</span>
    <AstryxIcon className="method-arrow" icon="chevronRight" />
  </span>;
}

function keepDialogFocus(event) {
  if (event.key !== "Tab") return;
  const dialog = event.currentTarget;
  const controls = [...dialog.querySelectorAll("button:not(:disabled):not([aria-disabled='true']), input, textarea, summary")]
    .filter(element => {
      const closedDetails = element.closest("details:not([open])");
      return element.tabIndex >= 0 && element.getClientRects().length &&
        (!closedDetails || element === closedDetails.firstElementChild);
    });
  const first = controls[0];
  const last = controls.at(-1);
  const active = document.activeElement;
  if (event.shiftKey ? active === first || !controls.includes(active) : active === last) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

function AppHeader({ team, portal = team?.portal }) {
  return <header className="app-header">
    {portal ? <div className="portal-brand">
      <img className="portal-cube" src={philippineCube} alt="" width="28" height="28" />
      <strong>PHC</strong>
    </div> : <img className="brand" src={qrPhLogo} alt="QR Ph" width="64" height="15" />}
    {team && <section className="team-account" aria-label="Signed-in account">
      <small>{team.user.email}{team.portal ? "" : " · Admin"}</small>
      <Button label="Sign out" className="small-button" clickAction={team.signOut} />
      {team.accountError && <p className="message error" role="alert">{team.accountError}</p>}
    </section>}
  </header>;
}

function PaymentTheme({ children }) {
  return <Theme theme={neutralTheme} mode="dark">{children}</Theme>;
}

function LaunchIntro() {
  const [playing, setPlaying] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  if (!playing) return null;
  return <div className="launch-intro" aria-hidden="true" onAnimationEnd={event => {
    if (event.target === event.currentTarget) setPlaying(false);
  }}>
    <div className="launch-brand">
      <img className="launch-mark" src={qrPhLogo} alt="" />
      <img className="launch-wordmark" src={qrPhLogo} alt="" />
    </div>
  </div>;
}

function QuickAmounts({ amount, onChoose }) {
  return <fieldset className="quick-amounts">
    <legend>Quick amounts</legend>
    <div className="amount-choices">
      {quickAmounts.map(value => (
        <Button key={value} label={"₱" + value} variant="ghost" aria-pressed={Number(amount) === value}
          onClick={() => onChoose(value)} />
      ))}
    </div>
  </fieldset>;
}

function QrColorSelector({ matrix, palette, onChange, team }) {
  const sample = useMemo(() => matrix ? null : prepareQr("QR Ph Offline color preview"), [matrix]);
  return <fieldset className="accents">
    <legend>QR color</legend>
    <div className="color-preview">
      <QrImage id="color-qr" matrix={matrix || sample} size={456} colors={paletteColors[palette]}
        label={matrix ? "Payment QR color preview" : "Sample QR color preview"} />
      <span>{matrix ? palette : `Sample · ${palette}`}</span>
    </div>
    <div className="accent-options">
      {(team ? [...qrPalettes, ...teamThemes] : qrPalettes).map(([label, ink]) => (
        <Button key={label} label={label} variant="ghost" aria-pressed={palette === label}
          onClick={() => onChange(label)}>
          <span className="accent-choice">
            <span className="swatch" style={{ backgroundColor: ink }} data-classic={label === "Classic"} aria-hidden="true" />
            {label}
          </span>
        </Button>
      ))}
    </div>
  </fieldset>;
}

function HistoryRow({ entry, onOpen, onDelete }) {
  const matrix = useMemo(() => unpackMatrix(entry), [entry]);
  const amount = formatAmount(entry.amount);
  return <li className="history-row">
    <button type="button" className="history-open" onClick={() => onOpen(entry)}>
      <span className="history-thumb"><QrImage matrix={matrix} size={240} colors={paletteColors[entry.palette]} /></span>
      <span className="history-detail">
        <strong>{entry.name}</strong>
        <time dateTime={new Date(entry.savedAt).toISOString()}>{historyDate.format(entry.savedAt)}</time>
      </span>
      <span className="history-amount">{amount}</span>
    </button>
    <IconButton variant="ghost" className="history-delete" icon={<Icon name="trash" />}
      label={"Delete " + entry.name + " " + amount} title="Delete QR" onClick={() => onDelete(entry.payload)} />
  </li>;
}

function LargeQr({ payment, isOpen, onOpenChange, colors }) {
  const panel = useRef(null);
  const [fullViewport, setFullViewport] = useState(false);
  const [useClassic, setUseClassic] = useState(false);

  useEffect(() => {
    if (isOpen) return;
    setFullViewport(false);
    setUseClassic(false);
    const fullscreen = document.fullscreenElement;
    if (fullscreen?.id === "display-panel") {
      document.exitFullscreen().catch(() => {});
    }
  }, [isOpen]);

  useEffect(() => {
    function updateFullscreen() {
      setFullViewport(document.fullscreenElement === panel.current && !!panel.current);
    }
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);

  async function toggleFullscreen() {
    if (document.fullscreenElement === panel.current) {
      await document.exitFullscreen();
      return;
    }
    if (fullViewport) {
      setFullViewport(false);
      return;
    }
    if (document.fullscreenEnabled && panel.current?.requestFullscreen) {
      try {
        await panel.current.requestFullscreen();
        return;
      } catch {
        // Fill the browser viewport on browsers that decline native fullscreen.
      }
    }
    setFullViewport(true);
  }

  return (
    <Dialog id="display" aria-label="Scan to pay" onKeyDown={keepDialogFocus}
      isOpen={isOpen} onOpenChange={onOpenChange} variant={fullViewport ? "fullscreen" : "standard"}
      width="min(calc(100% - 24px), 620px)" maxHeight="calc(100dvh - 24px)" padding={0}
      className="qr-dialog">
      {payment && (
        <div id="display-panel" className="display-panel" ref={panel}>
          <div className="display-controls">
            <h2>Scan to pay</h2>
            <div className="display-actions">
              {colors !== classicQrColors && <Button label="Classic" aria-pressed={useClassic}
                onClick={() => setUseClassic(value => !value)} />}
              <Button id="fullscreen" label={fullViewport ? "Exit fullscreen" : "Fullscreen"} onClick={toggleFullscreen} />
              <Button id="close-display" label="Close" onClick={() => onOpenChange(false)} />
            </div>
          </div>
          <div className="display-content">
            <img className="brand" src={qrPhLogo} alt="QR Ph" width="84" height="20" />
            <p id="display-recipient">{payment.name}</p>
            <strong id="display-amount">{payment.amount}</strong>
            <QrImage id="display-qr" label="Enlarged payment QR code" matrix={payment.matrix} size={1050}
              colors={useClassic ? classicQrColors : colors} />
          </div>
        </div>
      )}
    </Dialog>
  );
}

function App({ team }) {
  const [qrPalette, setQrPalette] = useState(team?.portal ? "QR Ph White" : "Gold");
  const [activePanel, setActivePanel] = useState("preview");
  const [curtainsOpen, setCurtainsOpen] = useState(false);
  const [source, setSource] = useState(null);
  const [fields, setFields] = useState(emptyFields);
  const [importOpen, setImportOpen] = useState(false);
  const [importAnnouncement, setImportAnnouncement] = useState("");
  const [raw, setRaw] = useState("");
  const [rawOpen, setRawOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [exportStatus, setExportStatus] = useState("");
  const [dragging, setDragging] = useState(false);
  const [largeQrOpen, setLargeQrOpen] = useState(false);
  const [keepInitiation, setKeepInitiation] = useState(false);
  const [cardOnly, setCardOnly] = useState(false);
  const [historyEntries, setHistoryEntries] = useState(null);
  const [historyError, setHistoryError] = useState("");
  const [historyLimit, setHistoryLimit] = useState(25);
  const [historyEntry, setHistoryEntry] = useState(null);
  const [teamPayment, setTeamPayment] = useState(null);
  const [savedExport, setSavedExport] = useState(null);
  const [exportPickerOpen, setExportPickerOpen] = useState(false);
  const [motionRun, setMotionRun] = useState(0);

  const curtainStage = useRef(null);
  const workspace = useRef(null);
  const importTrigger = useRef(null);
  const focusPanel = useRef(false);
  const fileInput = useRef(null);
  const rawInput = useRef(null);
  const importId = useRef(0);
  const exportId = useRef(0);
  const pendingHistory = useRef(null);

  const qrColors = paletteColors[qrPalette];

  const { amount: amountInputValue, name, reference } = fields;
  const labelsOnCardOnly = cardOnly && !source?.manual;
  const request = useMemo(() => {
    if (team) return teamPayment ?? {};
    let amount;
    try {
      amount = normalizeAmount(amountInputValue);
    } catch (error) {
      return { amountError: error.message };
    }
    try {
      if (!source) return { amount };
      if (source.manual && !name.trim()) return { error: "Enter a recipient name to create this QR." };
      const payload = editPayment(source, { amount, name, reference, keepInitiation, cardOnly: labelsOnCardOnly });
      const matrix = payload === source.payload && source.matrix ? source.matrix : prepareQr(payload);
      return { amount, matrix, payload, edited: payload !== source.payload };
    } catch (error) {
      return { amount, error: error instanceof Error ? error.message : "This QR is too large to include a set amount." };
    }
  }, [team, teamPayment, source, amountInputValue, name, reference, keepInitiation, labelsOnCardOnly]);
  const cardReference = (reference ?? "").trim();
  const cardName = teamPayment?.name ?? (name.trim() || "QR Ph payment");
  const payment = teamPayment ? teamCard(teamPayment, team.portal) : request.matrix ? {
    matrix: request.matrix,
    name: cardName,
    network: source.network,
    amount: formatAmount(request.amount),
    hasAmount: !!request.amount,
    reference: cardReference ? "Reference " + cardReference : "",
    note: fields.note.trim(),
  } : null;
  const exportSource = savedExport ?? teamPayment;
  const exportPayment = savedExport ? teamCard(savedExport, team.portal) : payment;
  useDeadline(Math.min(qrExpiry(teamPayment), qrExpiry(savedExport)), () => {
    const now = Date.now();
    if (qrExpiry(teamPayment) <= now) {
      setTeamPayment(null);
      setLargeQrOpen(false);
      setMotionRun(0);
    }
    if (qrExpiry(savedExport) <= now) setSavedExport(null);
    if (qrExpiry(exportSource) <= now) {
      exportId.current++;
      setExportStatus("This QR expired.");
    }
  });
  const savedPayment = useMemo(() => historyEntry && ({
    matrix: unpackMatrix(historyEntry),
    name: historyEntry.name,
    amount: formatAmount(historyEntry.amount),
  }), [historyEntry]);

  useEffect(() => {
    if (team) return;
    listHistory().then(entries => {
      setHistoryEntries(entries.sort((first, second) => second.savedAt - first.savedAt));
    }).catch(() => {
      setHistoryEntries([]);
      setHistoryError("Could not load saved QRs.");
    });
  }, [team]);

  const flushHistory = useCallback(() => {
    const draft = pendingHistory.current;
    if (!draft) return;
    window.clearTimeout(draft.timer);
    pendingHistory.current = null;
    const entry = {
      payload: draft.payload,
      name: draft.name,
      amount: draft.amount,
      palette: draft.palette,
      savedAt: Date.now(),
      ...packMatrix(draft.matrix),
    };
    writeHistory(entry).then(() => {
      setHistoryEntries(entries => [entry, ...(entries ?? []).filter(item => item.payload !== entry.payload)]);
      setHistoryError("");
    }).catch(() => setHistoryError("Could not save this QR."));
  }, []);

  useEffect(() => {
    if (team || !request.matrix) return;
    const timer = window.setTimeout(flushHistory, 700);
    pendingHistory.current = {
      timer, matrix: request.matrix, payload: request.payload, amount: request.amount, name: cardName, palette: qrPalette,
    };
    return () => {
      window.clearTimeout(timer);
      if (pendingHistory.current?.timer === timer) pendingHistory.current = null;
    };
  }, [cardName, flushHistory, qrPalette, request, team]);

  useEffect(() => {
    function saveWhenHidden() {
      if (document.visibilityState === "hidden") flushHistory();
    }
    document.addEventListener("visibilitychange", saveWhenHidden);
    return () => document.removeEventListener("visibilitychange", saveWhenHidden);
  }, [flushHistory]);

  const clearExportStatus = useCallback(() => {
    exportId.current++;
    setExportStatus("");
  }, []);

  function navigate(panel) {
    if (panel === activePanel) {
      workspace.current.scrollTop = 0;
      return;
    }
    flushHistory();
    setMotionRun(0);
    focusPanel.current = true;
    setActivePanel(panel);
  }

  useLayoutEffect(() => {
    if (activePanel === "preview") {
      curtainStage.current.getBoundingClientRect();
      setCurtainsOpen(true);
    } else {
      setCurtainsOpen(false);
    }
    workspace.current.scrollTop = 0;
    if (focusPanel.current) {
      focusPanel.current = false;
      document.getElementById(activePanel + "-heading")?.focus({ preventScroll: true });
    }
  }, [activePanel]);

  useLayoutEffect(() => {
    if (request.matrix && curtainStage.current.getClientRects().length) setCurtainsOpen(true);
  }, [request.matrix]);

  useLayoutEffect(() => {
    if (teamPayment) {
      const amount = document.getElementById("preview-amount");
      amount?.focus({ preventScroll: true });
      curtainStage.current.scrollIntoView({ block: "nearest" });
    }
  }, [teamPayment]);

  const changeImportOpen = useCallback(open => {
    if (!open) {
      importId.current++;
      setImporting(false);
      setDragging(false);
      setRawOpen(false);
      setRaw("");
      setImportError("");
    } else {
      setImportAnnouncement("");
      importTrigger.current?.focus({ preventScroll: true });
    }
    setImportOpen(open);
  }, []);

  const importPayment = useCallback(async ({ image, text, receiving }) => {
    const current = ++importId.current;
    setImportError("");
    setImporting(!!image);
    try {
      const decoded = image ? await decodeFile(image) : null;
      if (current !== importId.current) return;
      const result = receiving ? createReceivingPayment(receiving) : readPayment(decoded?.data ?? text);
      const matrix = receiving ? null : prepareQr(decoded?.data ?? result.payload, decoded?.matrix);
      const manualName = receiving?.name.trim();
      if (receiving) {
        if (!manualName) throw new Error("Enter a recipient name to create this QR.");
        const payload = editPayment(result, { amount: "", name: manualName, reference: null });
        prepareQr(payload);
      }
      flushHistory();
      clearExportStatus();
      setFields({ ...emptyFields, name: manualName ?? "", amount: result.fields.get("54") ?? "" });
      setSource({ ...result, matrix, manual: !!receiving });
      setCurtainsOpen(true);
      changeImportOpen(false);
      setImportAnnouncement(receiving ? "Receiving account set." : "QR loaded.");
    } catch (error) {
      if (current === importId.current) setImportError(error.message);
    } finally {
      if (current === importId.current) setImporting(false);
    }
  }, [changeImportOpen, clearExportStatus, flushHistory]);

  useEffect(() => {
    if (team) return;
    function pasteImage(event) {
      if (activePanel !== "preview" || largeQrOpen) return;
      const image = Array.from(event.clipboardData?.files ?? []).find(file => file.type.startsWith("image/"));
      if (!image) return;
      event.preventDefault();
      if (!importOpen) changeImportOpen(true);
      importPayment({ image });
    }
    document.addEventListener("paste", pasteImage);
    return () => document.removeEventListener("paste", pasteImage);
  }, [activePanel, changeImportOpen, importOpen, importPayment, largeQrOpen, team]);

  useEffect(() => {
    if (rawOpen) rawInput.current?.focus();
  }, [rawOpen]);

  useEffect(() => {
    if (importError) document.getElementById("import-error")?.scrollIntoView({ block: "nearest" });
  }, [importError]);

  function editField(key, value) {
    clearExportStatus();
    setFields(previous => ({ ...previous, [key]: value }));
  }

  function chooseAmount(value) {
    flushHistory();
    if (value && document.activeElement?.matches("input, textarea")) document.activeElement.blur();
    editField("amount", String(value));
    if (curtainStage.current.getClientRects().length) setCurtainsOpen(true);
  }

  function restoreImportedQr() {
    flushHistory();
    clearExportStatus();
    setFields(previous => ({ ...previous, name: "", amount: source.fields.get("54") ?? "", reference: null }));
  }

  function enterReceivingAccount(event) {
    event.preventDefault();
    const receiving = Object.fromEntries(new FormData(event.currentTarget));
    importPayment({ receiving });
  }

  async function saveImage(asCard) {
    flushHistory();
    const current = ++exportId.current;
    const isCurrent = () => current === exportId.current && qrExpiry(exportSource) > Date.now();
    setExportStatus("");
    try {
      const saved = exportSource?.id && await team.call("open-saved-qr", { id: exportSource.id });
      if (!isCurrent()) return;
      const target = saved ? teamCard(saved, team.portal) : exportPayment;
      const image = asCard ? await drawCard(target, qrColors, qrPhLogo) : document.createElement("canvas");
      if (!asCard) {
        const artwork = qrColors.artwork ? await loadQrArtwork(qrColors.artwork) : null;
        drawQr(image, target.matrix, 800, qrColors, artwork);
      }
      const filename = asCard ? "payment-card" : "payment-qr";
      const name = target.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-");
      const amount = (saved || exportSource)?.amount;
      const suffix = team ? ` - ${name}${amount ? " - PHP " + amount : ""}` : "";
      const png = !asCard && team?.portal ? await drawLabeledQr(image, target.name, qrColors) : image;
      await downloadPng(png, filename + suffix + ".png", isCurrent);
      if (isCurrent()) setExportStatus("PNG download started.");
    } catch (error) {
      if (isCurrent()) setExportStatus(error.status === 404 ? error.message : "The image could not be exported.");
    }
  }

  async function removeSavedQr(payload) {
    try {
      await deleteHistory(payload);
      setHistoryEntries(entries => entries.filter(entry => entry.payload !== payload));
      setHistoryError("");
    } catch {
      setHistoryError("Could not delete this QR.");
    }
  }

  function showTeamPayment(result) {
    const matrix = prepareQr(result.payload);
    clearExportStatus();
    setSavedExport(null);
    setTeamPayment({ ...result, matrix });
    setCurtainsOpen(true);
    playReadyMotion();
  }

  function chooseSavedExport(result) {
    const matrix = prepareQr(result.payload);
    clearExportStatus();
    setSavedExport({ ...result, matrix });
    setExportPickerOpen(false);
    if (activePanel !== "export") navigate("export");
  }

  function playReadyMotion() {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) setMotionRun(run => run + 1);
  }

  return (
    <PaymentTheme>
      <div className={team ? "app team-app" + (team.portal ? " portal-app" : "") : "app"}>
        <AppHeader team={team} />
        <main className="workspace" ref={workspace}>
          <h1 className="visually-hidden">{team?.portal ? "PHC User Portal" : team ? "QR Ph Team" : "QR Ph Offline"}</h1>
          <section className={team ? "panel team-preview" : "panel"} id="preview-panel"
            aria-labelledby="preview-heading" hidden={activePanel !== "preview"}>
            <h2 className="panel-title preview-title" id="preview-heading" tabIndex={-1}>Payment Card</h2>
            {team && (team.portal ? <PortalControls team={team} onIssue={showTeamPayment} />
              : <TeamControls team={team} onIssue={showTeamPayment} onSave={() => navigate("saved")} />)}
            <div className="card-stage">
              {team && <label className="team-form qr-theme-picker">QR theme
                <select className="team-select" value={qrPalette} onChange={event => {
                  setQrPalette(event.target.value);
                  clearExportStatus();
                }}>
                  {[...qrPalettes, ...teamThemes].map(([label]) => <option key={label}>{label}</option>)}
                </select>
              </label>}
              <div className="stage">
                <div className="stand-shadow" aria-hidden="true" />
                <div className="stand-base" aria-hidden="true" />
                <div className="stand-frame">
                  {team && motionRun > 0 && activePanel === "preview" && curtainsOpen &&
                    <video key={motionRun} className="team-ready-motion" src="/qr-ready.webm"
                      muted autoPlay playsInline aria-hidden="true"
                      onEnded={() => setMotionRun(0)} onError={() => setMotionRun(0)} />}
                  <div className="curtain-stage" id="curtain-stage" data-open={curtainsOpen} ref={curtainStage}>
                    <div className="stand-face" data-light-theme={qrColors.cardLight || undefined} inert={!curtainsOpen}>
                      <img className="brand stand-brand" src={qrPhLogo} alt="" />
                      <div className="stand-body">
                        {payment ? (
                          <div id="payment-card" className="payment-card">
                            {team ? <p id="preview-recipient">{payment.name}</p> :
                            <Button className="edit-card-name" variant="ghost" label={payment.name + " Edit card name"}
                              onClick={() => document.getElementById("card-name")?.focus()} endContent={<Icon name="edit" />}>
                              <span id="preview-recipient">{payment.name}</span>
                            </Button>}
                            <strong id="preview-amount" className="card-amount" tabIndex={team ? -1 : undefined}>{payment.amount}</strong>
                            <div className="qr-reveal" key={request.payload}>
                              <QrImage matrix={payment.matrix} id="qr" label="Payment QR code" size={800} colors={qrColors} />
                              <span className="qr-trace" aria-hidden="true">
                                <i /><i /><i /><i />
                              </span>
                            </div>
                            {payment.reference && <p id="preview-reference" className="card-detail">{payment.reference}</p>}
                            {payment.note && <p id="preview-note" className="card-detail">{payment.note}</p>}
                            <p id="preview-network" className="card-network">{payment.network}</p>
                          </div>
                        ) : (
                          <div id="empty" className="empty">
                            <div className="placeholder" aria-hidden="true"><Icon name="qr" /></div>
                            {source && <p>QR preview unavailable</p>}
                          </div>
                        )}
                        {!team &&
                          <button type="button" className="import-trigger" ref={importTrigger} aria-haspopup="dialog"
                            onClick={() => changeImportOpen(true)}>Import QR</button>}
                      </div>
                    </div>
                    <div className="curtain curtain-left" aria-hidden="true" />
                    <div className="curtain curtain-right" aria-hidden="true" />
                  </div>
                </div>
              </div>
              {(source || teamPayment) && <div className="preview-actions">
                <Button id="curtain-toggle" className="small-button curtain-toggle" label={curtainsOpen ? "Close" : "Open"}
                  aria-controls="curtain-stage" aria-expanded={curtainsOpen} onClick={() => setCurtainsOpen(open => !open)} />
                <Button id="show-qr" className="display-button" label="Display large QR" isDisabled={!payment || !curtainsOpen}
                  onClick={() => { flushHistory(); setHistoryEntry(null); setLargeQrOpen(true); }}>
                  <span className="display-button-content"><Icon name="scan" />Display</span>
                </Button>
              </div>}
              {payment?.hasAmount && <p id="verified" className="verification" role="status">
                <Icon name="check" /> Amount in QR
              </p>}
              {teamPayment?.expires_at && <p className="message team-session-status">Saved until <time dateTime={teamPayment.expires_at}>
                {historyDate.format(new Date(teamPayment.expires_at))}
              </time></p>}
              {team && teamPayment && curtainsOpen && <Button label="Replay animation" variant="ghost"
                className="team-replay" onClick={playReadyMotion} />}
            </div>
            <p className="visually-hidden" role="status">{importAnnouncement}</p>
            {source && (
              <section className="payment-details" aria-labelledby="payment-details-heading">
                <h3 id="payment-details-heading">Payment details</h3>
                {!source.manual && <details className="recipient-details">
                  <summary>Verify imported recipient</summary>
                  <p>{source.name}</p>
                </details>}
                <fieldset id="payment-fields" aria-label="Payment details">
                  <TextInput id="card-name" label={labelsOnCardOnly ? "Card name" : "Recipient name"} containerClassName="payment-input"
                    value={fields.name} onChange={value => editField("name", value)} width="100%" maxLength={60}
                    aria-describedby="qr-label-help details-error" />
                  <div className="amount-input-row">
                    <TextInput id="amount" label="QR amount (PHP)" containerClassName="payment-input" inputMode="decimal"
                      value={fields.amount} onChange={value => editField("amount", value)} width="100%" maxLength={13}
                      placeholder="Open amount" aria-describedby="amount-help amount-error" />
                    <Button className="small-button" label="Clear" aria-label="Clear amount"
                      isDisabled={!fields.amount} onClick={() => chooseAmount("")} />
                  </div>
                  <p className="visually-hidden" id="amount-help">Leave blank for an open amount.</p>
                  <QuickAmounts amount={request.amount} onChoose={chooseAmount} />
                  <p id="amount-error" className="message error" role="alert">{request.amountError}</p>
                  <TextInput id="reference" label={labelsOnCardOnly ? "Card reference" : "QR reference"} containerClassName="payment-input"
                    value={fields.reference ?? ""} onChange={value => editField("reference", value)} width="100%" maxLength={25}
                    aria-describedby="qr-label-help details-error" />
                  <TextInput id="note" label="Card note" containerClassName="payment-input"
                    value={fields.note} onChange={value => editField("note", value)} width="100%" maxLength={120} />
                </fieldset>
                <p id="details-error" className="message error" role="alert">{request.error}</p>
                <details className="qr-options">
                  <summary>QR options</summary>
                  <p id="qr-label-help">Name and reference each use up to 25 basic Latin characters in the QR.</p>
                  {!source.manual && <label><input type="checkbox" checked={cardOnly} onChange={event => {
                    clearExportStatus();
                    setCardOnly(event.target.checked);
                  }} /> Name and reference on card only</label>}
                  <label><input type="checkbox" checked={keepInitiation} onChange={event => {
                    clearExportStatus();
                    setKeepInitiation(event.target.checked);
                  }} /> Keep original QR mode</label>
                  {!source.manual && request.edited && <Button className="small-button" label="Restore imported QR" onClick={restoreImportedQr} />}
                </details>
              </section>
            )}
          </section>

          <section className="panel" id="export-panel" aria-labelledby="export-heading" hidden={activePanel !== "export"}>
            <h2 className="panel-title" id="export-heading" tabIndex={-1}>Export</h2>
            {team && <div className="team-export-actions">
              <Button label="Choose saved QR" className="small-button"
                onClick={() => { clearExportStatus(); setExportPickerOpen(true); }} />
              {savedExport && teamPayment && <Button label="Use current QR" className="small-button"
                onClick={() => { clearExportStatus(); setSavedExport(null); }} />}
            </div>}
            <div className="export-layout">
              {activePanel === "export" && <QrColorSelector team={!!team} matrix={exportPayment?.matrix} palette={qrPalette}
                onChange={label => { setQrPalette(label); clearExportStatus(); }} />}
              <div className="export-files">
                {team && exportPayment && <div className="team-export-name">
                  <span>{exportSource?.id ? "Saved QR" : "Current QR"}</span><strong>{exportPayment.name}</strong>
                </div>}
                <div className="amount-row"><span>Amount</span><strong>{exportPayment?.amount ?? "—"}</strong></div>
                <Button id="save-qr" label="Download QR" className="export-option"
                  isDisabled={!exportPayment} onClick={() => saveImage(false)}>
                  <span className="export-option-content">
                    <Icon name="qr" /><span>Download QR</span><Icon name="download" />
                  </span>
                </Button>
                <Button id="save-card" label="Download card" className="export-option"
                  isDisabled={!exportPayment} onClick={() => saveImage(true)}>
                  <span className="export-option-content">
                    <Icon name="card" /><span>Download card</span><Icon name="download" />
                  </span>
                </Button>
                {!source && !exportPayment && <Button className="small-button" label="Go to Payment Card"
                  onClick={() => navigate("preview")} />}
                {!payment && source && <Button className="small-button" label="Review payment details"
                  onClick={() => navigate("preview")} />}
                <p id="export-status" className="message" role="status">{exportStatus}</p>
              </div>
            </div>
          </section>

          {!team?.portal && <section className={team ? "panel history team-history-panel" : "panel history"}
            id="history-panel" aria-labelledby="history-heading" hidden={activePanel !== "history"}>
            <h2 className="panel-title" id="history-heading" tabIndex={-1}>QR History</h2>
            {team ? (activePanel === "history" && <>
              <PortalHistory team={team} formatAmount={formatAmount} historyDate={historyDate} />
              <TeamHistory team={team} formatAmount={formatAmount} historyDate={historyDate} />
            </>) : <>
            <p className="message">Generated QRs on this device</p>
            {historyEntries?.length > 0 && <ul className="history-list" aria-label="Saved payment QRs">
              {historyEntries.slice(0, historyLimit).map(entry => (
                <HistoryRow key={entry.payload} entry={entry} onDelete={removeSavedQr}
                  onOpen={saved => { setHistoryEntry(saved); setLargeQrOpen(true); }} />
              ))}
            </ul>}
            <p className="message" role="status">
              {historyEntries === null ? "Loading…" : historyEntries.length === 0 && !historyError ? "No saved QRs" : ""}
            </p>
            <p className="message error" role="alert">{historyError}</p>
            {historyEntries?.length > historyLimit && <Button className="small-button" label="Load more"
              onClick={() => setHistoryLimit(value => value + 25)} />}
            </>}
          </section>}

          {team && <section className="panel" id="saved-panel" aria-labelledby="saved-heading" hidden={activePanel !== "saved"}>
            <h2 className="panel-title" id="saved-heading" tabIndex={-1}>Saved QRs</h2>
            {activePanel === "saved" && <TeamSavedQrs team={team} formatAmount={formatAmount} historyDate={historyDate}
              onOpen={result => {
                navigate("preview");
                showTeamPayment(result);
              }}
              onExport={chooseSavedExport}
              onUnavailable={id => {
                clearExportStatus();
                setTeamPayment(payment => payment?.id === id ? null : payment);
                setSavedExport(payment => payment?.id === id ? null : payment);
              }} />}
          </section>}
          {team && !team.portal && <section className="panel" id="account-panel" aria-labelledby="account-heading" hidden={activePanel !== "account"}>
            <h2 className="panel-title" id="account-heading" tabIndex={-1}>Account settings</h2>
            {activePanel === "account" && <>
              <TeamAccountSettings team={team} />
              <PortalAdmin team={team} />
            </>}
          </section>}
        </main>
        <nav className="app-nav" aria-label="Payment workflow">
          {(team?.portal ? portalPanels : team ? teamPanels : panels).map(([id, label, glyph]) => (
            <Button key={id} variant="ghost" label={label} className={id === "preview" ? "nav-qr" : "nav-side"}
              aria-current={id === activePanel ? "page" : undefined} onClick={() => navigate(id)}>
              <span className="nav-content">
                <span className="nav-icon"><AstryxIcon icon={glyph} size="lg" /></span>
                <span>{label}</span>
              </span>
            </Button>
          ))}
        </nav>
        {team && <Dialog aria-label="Choose saved QR" className="qr-dialog" isOpen={exportPickerOpen}
          onOpenChange={setExportPickerOpen} onKeyDown={keepDialogFocus}
          width={700} maxHeight="calc(100dvh - 32px)" padding={0}>
          {exportPickerOpen && <div className="import-content">
            <DialogHeader title="Choose saved QR" endContent={
              <IconButton label="Close" variant="ghost" icon={<AstryxIcon icon="close" />}
                onClick={() => setExportPickerOpen(false)} />
            } />
            <TeamSavedQrs team={team} formatAmount={formatAmount} historyDate={historyDate} onExport={chooseSavedExport} />
          </div>}
        </Dialog>}
        <Dialog id="qr-import-dialog" aria-label="Import QR" className="qr-dialog import-dialog" isOpen={importOpen}
          onOpenChange={changeImportOpen} onKeyDown={keepDialogFocus}
          width={440} maxHeight="calc(100dvh - 32px)" padding={0}>
          {importOpen && <div className="import-content">
            <DialogHeader className="import-header" title="Import QR" endContent={
              <IconButton label="Close" title="Close" variant="ghost" icon={<AstryxIcon icon="close" />}
                onClick={() => changeImportOpen(false)} />
            } />
            <div id="drop-zone" className={dragging ? "import-methods dragging" : "import-methods"}
              onDragOver={event => { event.preventDefault(); setDragging(true); }}
              onDragLeave={event => {
                if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
              }}
              onDrop={event => {
                event.preventDefault();
                setDragging(false);
                const image = event.dataTransfer.files[0];
                if (image) importPayment({ image });
              }}>
              <Button id="choose-file" className="import-choice" isLoading={importing} label="Upload QR"
                onClick={() => fileInput.current.click()}>
                <ImportMethod icon="image">Upload QR</ImportMethod>
              </Button>
              <Button id="toggle-raw" className="import-choice" label="Paste QR text" isDisabled={importing}
                aria-expanded={rawOpen} aria-controls="raw-details" onClick={() => setRawOpen(open => !open)}>
                <ImportMethod icon="paste">Paste QR text</ImportMethod>
              </Button>
              <input id="file" type="file" accept="image/*" ref={fileInput} hidden onChange={event => {
                const image = event.target.files[0];
                event.target.value = "";
                if (image) importPayment({ image });
              }} />
              <div id="raw-details" hidden={!rawOpen}>
                <form className="raw-form" onSubmit={event => {
                  event.preventDefault();
                  importPayment({ text: raw });
                }}>
                  <TextArea id="raw" label="EMVCo payload" value={raw} onChange={setRaw} rows={3} ref={rawInput}
                    maxLength={4096} width="100%" hasAutoCorrect={false} autoCapitalize="off" />
                  <Button className="small-button" type="submit" label="Import payload" isDisabled={importing} />
                </form>
              </div>
              <details className="manual-details">
                <summary className="import-choice"><ImportMethod icon="card">Enter receiving account</ImportMethod></summary>
                <form onSubmit={enterReceivingAccount} autoComplete="off">
                  <label>Recipient name<input name="name" required maxLength={60} /></label>
                  <label>Bank BIC<input name="bic" required maxLength={11} placeholder="e.g. GOTYPHM2XXX" spellCheck={false} /></label>
                  <label>Account or mobile number<input name="account" type="password" inputMode="tel" required maxLength={40} /></label>
                  <label>City (optional)<input name="city" maxLength={15} /></label>
                  <Button className="small-button" type="submit" label="Use receiving account" isDisabled={importing} />
                </form>
              </details>
            </div>
            <p id="import-status" className="message" role="status">{importing ? "Reading QR image…" : ""}</p>
            <p id="import-error" className="message error" role="alert">{importError}</p>
          </div>}
        </Dialog>
        <LargeQr payment={savedPayment || payment} isOpen={largeQrOpen}
          colors={historyEntry ? paletteColors[historyEntry.palette] : qrColors} onOpenChange={setLargeQrOpen} />
        {!team && <LaunchIntro />}
      </div>
    </PaymentTheme>
  );
}

createRoot(document.getElementById("root")).render(__QR_TEAM__
  ? <TeamGate App={App} Header={AppHeader} ThemeProvider={PaymentTheme} portal={__QR_PORTAL__} />
  : <App />);
