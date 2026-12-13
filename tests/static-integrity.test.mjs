// Static integrity (no browser, no network, Node >= 22): offline guarantees and release consistency.
// Run: node tests/static-integrity.test.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const rd = (f) => fs.readFileSync(path.join(root, f), "utf8");
let ok = 0, bad = 0;
const check = (name, cond, extra) => {
  if (cond) { ok++; console.log("  ok   " + name); }
  else { bad++; console.log("  FAIL " + name + (extra !== undefined ? " -> " + JSON.stringify(extra) : "")); }
};

const html = rd("index.html");
const app = JSON.parse(rd("app.json"));

// 1. CSP: present, closed network, every inline script covered by a hash.
const csp = (html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/) || [])[1] || "";
check("CSP meta present", csp.length > 0);
check("CSP: default-src 'none'", /default-src 'none'/.test(csp));
const dir = (n) => ((csp.match(new RegExp("(?:^|;)\\s*" + n + "\\s+([^;]*)")) || [])[1] || "");
check("CSP: connect-src has no remote host", !/https?:\/\/|\*/.test(dir("connect-src")), dir("connect-src"));
const rem = csp.split(";").map((d) => d.trim()).filter((d) => /https?:\/\//.test(d) && !/^frame-src/.test(d));
check("CSP: remote hosts only allowed in frame-src (user-click embeds)", rem.length === 0, rem);
const hashes = new Set([...csp.matchAll(/'sha256-([A-Za-z0-9+/=]+)'/g)].map((m) => m[1]));
const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter((m) => !/type="(application\/json|application\/ld\+json|text\/template)"/i.test(m[1]));
const missing = inline.filter((m) => !hashes.has(crypto.createHash("sha256").update(m[2]).digest("base64")));
check("every inline script has a CSP hash (" + inline.length + " scripts)", missing.length === 0, missing.length);

// 2. No remote resources loaded by markup.
const remote = [...html.matchAll(/<(?:script|link|img|iframe|source|audio|video|embed|object)\b[^>]*\b(?:src|href|data)\s*=\s*["']\s*(?:https?:)?\/\/[^"']+/gi)]
  .map((m) => m[0].slice(0, 80)).filter((s) => !/rel=["']?(?:canonical|alternate|license)/i.test(s));
check("no remote src/href on loading elements", remote.length === 0, remote.slice(0, 3));
check("no @import of remote CSS", !/@import\s+(?:url\()?["']?https?:/i.test(html));

// 3. Release consistency.
const sw = fs.existsSync(path.join(root, "sw.js")) ? rd("sw.js") : "";
if (sw) {
  const v = (sw.match(/VERSION = "([^"]+)"/) || [])[1];
  check("sw.js VERSION matches app.json version", v === app.version, [v, app.version]);
  check("sw.js has no remote importScripts", !/importScripts\s*\(\s*["']https?:/.test(sw));
}
if (fs.existsSync(path.join(root, "manifest.webmanifest"))) {
  const man = JSON.parse(rd("manifest.webmanifest"));
  check("manifest: start_url is relative", !/^https?:/.test(man.start_url || ""));
  const miss = (man.icons || []).filter((i) => !fs.existsSync(path.join(root, i.src)));
  check("manifest: all icons exist", miss.length === 0, miss.map((i) => i.src));
}
check("app.json: egress declared (array)", Array.isArray(app.egress));
if (fs.existsSync(path.join(root, "CHANGELOG.md"))) {
  check("CHANGELOG.md mentions current version", rd("CHANGELOG.md").includes(app.version), app.version);
}

// 4. i18n / docs parity: one README per declared language.
const langs = (app.features && app.features.i18n) || [];
const noReadme = langs.filter((l) => l !== "en" && !fs.existsSync(path.join(root, "README." + l + ".md")));
check("a README.<lang>.md exists for each declared language", noReadme.length === 0, noReadme);
check("<html> declares lang", !!(html.match(/<html[^>]*\blang="([^"]+)"/) || [])[1]);

console.log(ok + " ok, " + bad + " FAIL");
process.exit(bad ? 1 : 0);
