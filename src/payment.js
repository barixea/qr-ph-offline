const PHP_NETWORKS = new Set(["com.p2pqrpay", "ph.ppmi.p2p", "ph.ppmi.p2m"]);
export const textEncoder = new TextEncoder();

function parseFields(characters) {
  const fields = new Map();
  let offset = 0;
  while (offset < characters.length) {
    const tag = characters.slice(offset, offset + 2).join("");
    const length = characters.slice(offset + 2, offset + 4).join("");
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(length)) {
      throw new Error("The QR payload contains an invalid field header.");
    }
    const end = offset + 4 + Number(length);
    if (length === "00" || end > characters.length || fields.has(tag)) {
      throw new Error(`The QR payload contains an invalid or repeated field (${tag}).`);
    }
    fields.set(tag, characters.slice(offset + 4, end).join(""));
    offset = end;
  }
  return fields;
}

function crc16(text) {
  let crc = 0xffff;
  for (const byte of textEncoder.encode(text)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = ((crc << 1) ^ ((crc & 0x8000) ? 0x1021 : 0)) & 0xffff;
    }
  }
  return crc.toString(16).padStart(4, "0").toUpperCase();
}

export function readPayment(text) {
  const payload = text.trim();
  if (payload.length > 4096) throw new Error("The QR payload is too long.");
  const fields = parseFields(Array.from(payload));
  const tags = [...fields.keys()];
  const checksum = fields.get("63");
  if (tags[0] !== "00" || fields.get("00") !== "01") {
    throw new Error("Import a payment QR from a Philippine bank or wallet.");
  }
  if (tags.at(-1) !== "63" || !/^[0-9A-Fa-f]{4}$/.test(checksum ?? "") ||
      checksum.toUpperCase() !== crc16(payload.slice(0, -4))) {
    throw new Error("The QR checksum does not match. Import the original from your bank or wallet.");
  }
  let network;
  const bankCodes = [];
  for (const [tag, value] of fields) {
    if (Number(tag) < 26 || Number(tag) > 51) continue;
    try {
      const routing = parseFields(Array.from(value));
      const id = routing.get("00")?.toLowerCase();
      if (PHP_NETWORKS.has(id)) {
        network ??= id === "ph.ppmi.p2m" ? "QR Ph Merchant" : "QR Ph / InstaPay";
        const bankCode = routing.get("01");
        if (bankCode) bankCodes.push(bankCode);
      }
    } catch {
      // An unrelated routing template can be passed through unchanged.
    }
  }
  if (!network || fields.get("53") !== "608" || fields.get("58") !== "PH") {
    throw new Error("This QR format is unsupported. Import a QR Ph or InstaPay payment QR in PHP.");
  }
  if (fields.has("54")) normalizeAmount(fields.get("54"));
  const additional = fields.has("62") ? parseFields(Array.from(fields.get("62"))) : new Map();
  return { payload, fields, additional, network, bankCodes, name: fields.get("59") || "Recipient from imported QR" };
}

export function normalizeAmount(value) {
  const input = value.trim();
  if (!input) return "";
  if (!/^\d+(\.\d{1,2})?$/.test(input)) {
    throw new Error("Enter a peso amount with up to two decimal places, or leave it blank.");
  }
  const [whole, fraction = ""] = input.split(".");
  const amount = whole.replace(/^0+(?=\d)/, "") + "." + fraction.padEnd(2, "0");
  if (amount === "0.00" || amount.length > 13) {
    throw new Error("Enter a positive amount of up to 13 characters, including the decimal point.");
  }
  return amount;
}

function serialize(fields) {
  return Array.from(fields, ([tag, value]) => {
    const length = Array.from(value).length;
    if (length > 99) throw new Error(`QR field ${tag} exceeds its 99-character limit.`);
    return tag + String(length).padStart(2, "0") + value;
  }).join("");
}

function finish(fields) {
  const body = serialize(fields) + "6304";
  return body + crc16(body);
}

function withFields(original, changes) {
  const entries = [...original];
  for (const [tag, value] of changes) {
    const existing = entries.findIndex(([id]) => id === tag);
    if (existing !== -1) entries.splice(existing, 1, ...(value ? [[tag, value]] : []));
    else if (value) {
      const next = entries.findIndex(([id]) => id > tag);
      entries.splice(next === -1 ? entries.length : next, 0, [tag, value]);
    }
  }
  return new Map(entries);
}

function label(value, length) {
  return value.replace(/[^\x20-\x7E]/g, "").trim().slice(0, length).trimEnd();
}

export function editPayment(source, { amount, name, reference, keepInitiation, cardOnly }) {
  const originalAmount = source.fields.get("54") ?? "";
  const changes = [["54", amount === normalizeAmount(originalAmount) ? originalAmount : amount]];
  if (!cardOnly && name.trim()) {
    const recipient = label(name, 25);
    if (!recipient) throw new Error("Use at least one printable Latin character in the QR name.");
    changes.push(["59", recipient]);
  }
  if (!cardOnly && reference !== null) {
    const value = label(reference, 25);
    if (reference.trim() && !value) throw new Error("Use at least one printable Latin character in the QR reference.");
    changes.push(["62", serialize(withFields(source.additional, [["05", value]]))]);
  }
  if (changes.every(([tag, value]) => value === (source.fields.get(tag) ?? ""))) return source.payload;
  if (!keepInitiation) changes.push(["01", amount ? "12" : "11"]);
  return finish(withFields(source.fields, [...changes, ["63", ""]]));
}

export function createReceivingPayment({ bic, account, city }) {
  const bank = bic.trim().toUpperCase();
  const number = account.replace(/[\s-]/g, "");
  if (!/^[A-Z]{4}PH[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(bank)) {
    throw new Error("Enter the bank’s 8- or 11-character Philippine routing code.");
  }
  if (!/^\+?\d{1,40}$/.test(number)) throw new Error("Enter the receiving account or mobile number.");

  const routing = serialize([["00", "com.p2pqrpay"], ["01", bank], ["04", number]]);
  const fields = [["00", "01"], ["01", "11"], ["27", routing], ["52", "6016"], ["53", "608"], ["58", "PH"]];
  const location = label(city, 15);
  if (location) fields.push(["60", location]);
  return readPayment(finish(fields));
}
