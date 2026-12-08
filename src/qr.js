import { textEncoder } from "./payment.js";

export const cardBackground = "#181513";
export const classicQrColors = { ink: "#000000", paper: "#ffffff" };
const cardGold = "#edc9a2";
const artworkCache = new Map();

export function loadQrArtwork(source) {
  if (!artworkCache.has(source)) {
    const image = new Image();
    image.src = source;
    artworkCache.set(source, image.decode().then(() => image, () => null));
  }
  return artworkCache.get(source);
}

export function drawQr(canvas, matrix, maxSize, colors = classicQrColors, artwork) {
  const { ink, paper, centerMark } = colors;
  const size = matrix.getModuleCount();
  const unit = Math.floor(maxSize / (size + 8));
  canvas.width = canvas.height = (size + 8) * unit;
  const context = canvas.getContext("2d");
  context.fillStyle = paper;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = ink;
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      if (matrix.isDark(row, column)) context.fillRect((column + 4) * unit, (row + 4) * unit, unit, unit);
    }
  }
  if (artwork) {
    const payload = decode(canvas)?.data;
    if (!payload) return;
    try {
      const resilient = encodeQr(payload, "H");
      drawQr(canvas, resilient, maxSize, classicQrColors);
      const side = Math.floor(canvas.width * .16);
      const offset = Math.round((canvas.width - side) / 2);
      const inset = Math.max(2, Math.round(side * .06));
      context.fillStyle = "#ffffff";
      context.fillRect(offset, offset, side, side);
      context.drawImage(artwork, offset + inset, offset + inset, side - 2 * inset, side - 2 * inset);
      if (decode(canvas)?.data === payload) return;
    } catch {
      // Long payloads may not fit at the higher correction level.
    }
    drawQr(canvas, matrix, maxSize, classicQrColors);
  } else if (centerMark) {
    const original = decode(canvas)?.data;
    if (!original) return;
    const side = unit * Math.max(3, Math.floor(size / 7));
    const offset = Math.round((canvas.width - side) / (2 * unit)) * unit;
    context.fillStyle = paper;
    context.fillRect(offset, offset, side, side);
    context.save();
    context.translate(offset + side / 2, offset + side / 2);
    context.scale(side / 24, side / 24);
    context.lineWidth = 3;
    context.strokeStyle = "#18468e";
    context.beginPath();
    context.moveTo(-9, 2);
    context.lineTo(-9, -6);
    context.quadraticCurveTo(-9, -9, -6, -9);
    context.lineTo(2, -9);
    context.stroke();
    context.strokeStyle = "#df1826";
    context.beginPath();
    context.moveTo(9, -2);
    context.lineTo(9, 6);
    context.quadraticCurveTo(9, 9, 6, 9);
    context.lineTo(-2, 9);
    context.stroke();
    context.fillStyle = "#f5d919";
    context.beginPath();
    context.arc(0, 0, 5, 0, Math.PI * 2);
    context.fill();
    context.restore();
    if (decode(canvas)?.data !== original) drawQr(canvas, matrix, maxSize, classicQrColors);
  }
}

function decode(canvas) {
  const { width, height } = canvas;
  const pixels = canvas.getContext("2d").getImageData(0, 0, width, height);
  return globalThis.jsQR(pixels.data, width, height, { inversionAttempts: "attemptBoth" });
}

export function encodeQr(payload, correction = "M") {
  const encoder = globalThis.qrcode;
  encoder.stringToBytes = (text) => textEncoder.encode(text);
  const matrix = encoder(0, correction);
  matrix.addData(payload, "Byte");
  matrix.make();
  return matrix;
}

export function prepareQr(payload, original) {
  const matrix = original ? {
    getModuleCount: () => original.width,
    isDark: (row, column) => original.get(column, row),
  } : encodeQr(payload);
  const canvas = document.createElement("canvas");
  drawQr(canvas, matrix, 800);
  if (decode(canvas)?.data !== payload) {
    throw new Error("The QR failed its scan check. Try importing a clearer copy from your bank or wallet.");
  }
  return matrix;
}

export async function decodeFile(file) {
  if (file.size > 15 * 1024 * 1024) throw new Error("Choose an image smaller than 15 MB.");
  const asset = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = asset;
    try {
      await image.decode();
    } catch {
      throw new Error("This image could not be opened. Try a PNG or JPEG screenshot.");
    }
    const { naturalWidth: width, naturalHeight: height } = image;
    const canvas = document.createElement("canvas");
    const crops = [
      [0, 0, width, height, 1800],
      [0.12 * width, 0.1 * height, 0.76 * width, 0.6 * height, 1500],
      [0.1 * width, 0.24 * height, 0.8 * width, 0.58 * height, 1500],
      [0, 0, width, height, 900],
    ];
    for (const [x, y, w, h, limit] of crops) {
      const scale = Math.min(1, limit / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height);
      const decoded = decode(canvas);
      if (decoded) return decoded;
    }
    throw new Error("No QR found. Try cropping the screenshot closer to the QR.");
  } finally {
    URL.revokeObjectURL(asset);
  }
}

function wrapText(context, text, maxWidth) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && context.measureText(line + " " + word).width > maxWidth) {
      lines.push(line);
      line = "";
    }
    if (line) line += " ";
    for (const character of word) {
      if (context.measureText(line + character).width > maxWidth) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function drawLabeledQr(qr, name, { ink, paper }) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  const font = '500 34px "DM Sans", system-ui';
  await document.fonts.load(font, name);
  context.font = font;
  const lines = wrapText(context, name, qr.width - 64);
  const labelHeight = 24 + lines.length * 42;
  canvas.width = qr.width;
  canvas.height = qr.height + labelHeight;
  context.fillStyle = paper;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.font = font;
  context.textAlign = "center";
  context.textBaseline = "top";
  context.fillStyle = ink;
  lines.forEach((line, index) => context.fillText(line, canvas.width / 2, 24 + index * 42));
  context.drawImage(qr, 0, labelHeight);
  return canvas;
}

export async function drawCard({ matrix, name, network, amount, reference, note }, qrColors, logoSource) {
  const card = document.createElement("canvas");
  const image = document.createElement("canvas");
  const logo = new Image();
  logo.src = logoSource;
  const artwork = qrColors.artwork ? await loadQrArtwork(qrColors.artwork) : null;
  drawQr(image, matrix, 410, qrColors, artwork);
  const context = card.getContext("2d");
  const width = 560;
  const headline = '500 28px "DM Sans", system-ui';
  const small = '400 21px "DM Sans", system-ui';
  const display = '300 51px Urbanist, "DM Sans", system-ui';
  const detailsText = [reference, note, network].filter(Boolean);
  await Promise.all([
    document.fonts.load(headline, name),
    document.fonts.load(small, detailsText.join(" ")),
    document.fonts.load(display, amount),
    logo.decode(),
  ]);
  context.font = headline;
  const names = wrapText(context, name, width - 72);
  context.font = small;
  const details = detailsText.flatMap(text => wrapText(context, text, width - 72));
  const codeTop = 155 + 36 * names.length;

  card.width = width;
  card.height = codeTop + image.height + 53 + details.length * 29;
  context.fillStyle = qrColors.cardLight ? "#ffffff" : cardBackground;
  context.fillRect(0, 0, width, card.height);
  context.fillStyle = qrColors.cardLight ? "#18468e" : cardGold;
  context.fillRect(width / 2 - 36, 0, 72, 5);
  context.strokeStyle = "#51463b";
  context.strokeRect(18.5, 18.5, width - 37, card.height - 37);
  const logoHeight = qrColors.cardLight ? 36 : 28;
  const logoWidth = logoHeight * logo.naturalWidth / logo.naturalHeight;
  if (qrColors.cardLight) context.filter = "brightness(.24)";
  context.drawImage(logo, (width - logoWidth) / 2, qrColors.cardLight ? 33 : 38, logoWidth, logoHeight);
  context.filter = "none";
  context.textAlign = "center";
  context.fillStyle = qrColors.cardLight ? "#171717" : "#f2eae2";
  context.font = headline;
  names.forEach((line, index) => context.fillText(line, width / 2, 99 + index * 36));
  context.font = display;
  context.fillStyle = qrColors.cardLight ? "#18468e" : cardGold;
  context.fillText(amount, width / 2, codeTop - 27, width - 72);
  context.drawImage(image, Math.floor((width - image.width) / 2), codeTop);
  context.font = small;
  context.fillStyle = qrColors.cardLight ? "#333333" : "#c9bfb6";
  details.forEach((line, index) => context.fillText(line, width / 2, codeTop + image.height + 32 + index * 29));
  return card;
}

export async function downloadPng(canvas, filename, isCurrent) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The image could not be exported.");
  if (!isCurrent()) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

