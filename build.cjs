const { createHash } = require("node:crypto");
const { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { buildSync } = require("esbuild");
const portal = process.argv.includes("--portal") || process.env.QR_SITE === "portal";
const team = portal || process.argv.includes("--team");

function read(path) {
  return readFileSync(join(__dirname, path), "utf8").replace(/\r\n?/g, "\n");
}

function hash(text) {
  return "'sha256-" + createHash("sha256").update(text).digest("base64") + "'";
}

const result = buildSync({
  absWorkingDir: __dirname,
  entryPoints: ["src/app.jsx"],
  outdir: "dist",
  platform: "browser",
  format: "iife",
  target: ["chrome120", "safari17"],
  loader: { ".woff2": "dataurl", ".svg": "dataurl", ".png": "dataurl" },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    __QR_TEAM__: JSON.stringify(team),
    __QR_PORTAL__: JSON.stringify(portal),
  },
  jsx: "automatic",
  bundle: true,
  minify: true,
  legalComments: "inline",
  write: false,
});
const styles = result.outputFiles.find(file => file.path.endsWith(".css")).text;
const app = result.outputFiles.find(file => file.path.endsWith(".js")).text;
const installStyles = `
(() => {
  const css = ${JSON.stringify(styles)};
  if ("adoptedStyleSheets" in document && typeof CSSStyleSheet.prototype.replaceSync === "function") {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  } else {
    const sheet = document.createElement("style");
    sheet.textContent = css;
    document.head.append(sheet);
  }
})();
`;
const notices = [
  "Astryx, MIT license\n" + read("vendor/ASTRYX-LICENSE.txt"),
  "React\n" + read("node_modules/react/LICENSE"),
  "Urbanist, SIL Open Font License\n" + read("src/fonts/Urbanist-OFL.txt"),
  "DM Sans, SIL Open Font License\n" + read("src/fonts/DM-Sans-OFL.txt"),
  "QR Ph logo geometry: https://commons.wikimedia.org/wiki/File:QR_Ph_Logo.svg (CC0 1.0), recolored.",
];
const script = [
  "/* qrcode-generator, MIT license, upstream commit 83b7e8fe3fddd3b0368dbafd6ce56995bd25e3c8",
  read("vendor/qrcode.LICENSE.txt"),
  "jsQR 1.4.0, Apache 2.0 license, upstream commit 8e6a036beafa7053dd44b1b76ac578d22b1b3311. Modified to return the sampled QR matrix.",
  read("vendor/jsQR.LICENSE.txt"),
  ...notices,
  "*/",
  installStyles,
  read("vendor/qrcode.js"),
  read("vendor/jsQR.js"),
  app,
].join("\n");
if (/<\/(script|style)/i.test(script) || /<\/style/i.test(styles)) {
  throw new Error("Bundled source contains an unexpected HTML closing tag.");
}

const policy = [
  "default-src 'none'",
  "script-src " + hash(script),
  "style-src " + hash(styles),
  "font-src data:",
  "img-src blob: data:",
  "connect-src " + (team ? "'self'" : "'none'"),
  ...(team ? ["media-src 'self'"] : []),
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const values = {
  __CONTENT_POLICY__: policy,
  __SCRIPT__: script,
  __FAVICON__: portal ? '<link rel="icon" type="image/png" sizes="64x64" href="data:image/png;base64,' +
    readFileSync(join(__dirname, "src/qr-ph-icon.png")).toString("base64") + '">' : "",
  __TITLE__: portal ? "PHC User Portal" : team ? "QR Ph Team" : "QR Ph Offline",
};
const html = read("src/index.html").replace(/__CONTENT_POLICY__|__SCRIPT__|__FAVICON__|__TITLE__/g, key => values[key]);
if (team) {
  mkdirSync(join(__dirname, "dist"), { recursive: true });
  copyFileSync(join(__dirname, "motion/qr-ready/qr-ready.webm"), join(__dirname, "dist/qr-ready.webm"));
}
const destination = join(__dirname, team ? "dist/index.html" : "QR-Ph-Offline.html");
const temporary = destination + "." + process.pid + ".tmp";
try {
  writeFileSync(temporary, html, "utf8");
  renameSync(temporary, destination);
} finally {
  rmSync(temporary, { force: true });
}
