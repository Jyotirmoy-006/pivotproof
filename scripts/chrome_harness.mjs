/**
 * Shared hardened Chromium launcher + diagnostic CDP pipe helper and isolated
 * ephemeral TLS certificate generator for PivotProof local tests.
 *
 * Security & isolation guarantees:
 *  - Uses only temporary PivotProof-owned user-data-dir profiles and cert dirs in os.tmpdir().
 *  - Never touches OS/shared trust stores or user browser profiles.
 *  - Never passes --no-sandbox, --disable-web-security, --ignore-certificate-errors,
 *    --remote-debugging-port, or --host-resolver-rules.
 *  - For isolated local HTTPS socket tests, accepts ONLY the exact ephemeral test SPKI
 *    fingerprint via --ignore-certificate-errors-spki-list=<base64-sha256>.
 */

import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";

export function findBrowserBin() {
  const localAppData = process.env.LOCALAPPDATA || "";
  const candidates = [
    process.env.CHROME,
    process.env.CHROME_BIN,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    localAppData ? path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe") : null,
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(
    `Chromium/Chrome binary not found. Set CHROME or CHROME_BIN. Checked: ${candidates.join(", ")}`
  );
}

/**
 * Generate an ephemeral self-signed TLS cert+key scoped strictly to a temporary folder,
 * covering DNS:localhost, IP:127.0.0.1, and IP:::1, plus its SHA-256 SPKI pin.
 */
export function createIsolatedTlsMaterial() {
  const tlsDir = mkdtempSync(path.join(os.tmpdir(), "pivotproof-tls-"));
  const cfgPath = path.join(tlsDir, "san.cnf");
  const keyPath = path.join(tlsDir, "key.pem");
  const certPath = path.join(tlsDir, "cert.pem");

  writeFileSync(
    cfgPath,
    [
      "[req]",
      "distinguished_name = dn",
      "x509_extensions = v3_req",
      "prompt = no",
      "[dn]",
      "CN = PivotProof Isolated Test TLS",
      "[v3_req]",
      "subjectAltName = DNS:localhost, IP:127.0.0.1, IP:::1",
      "keyUsage = digitalSignature, keyEncipherment",
      "extendedKeyUsage = serverAuth",
      "",
    ].join("\n"),
    "utf8"
  );

  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "2",
      "-config",
      cfgPath,
      "-extensions",
      "v3_req",
    ],
    { stdio: "pipe" }
  );

  const certPem = readFileSync(certPath, "utf8");
  const keyPem = readFileSync(keyPath, "utf8");
  const spkiDer = crypto.createPublicKey(certPem).export({ type: "spki", format: "der" });
  const spkiSha256Base64 = crypto.createHash("sha256").update(spkiDer).digest("base64");
  const httpsAgent = new https.Agent({ ca: certPem });

  return {
    tlsDir,
    certPath,
    keyPath,
    certPem,
    keyPem,
    spkiSha256Base64,
    httpsAgent,
    cleanup() {
      rmSync(tlsDir, { recursive: true, force: true });
    },
  };
}

export class DiagnosticChromePipe {
  constructor(child, writable, readable, meta = {}) {
    this.child = child;
    this.writable = writable;
    this.readable = readable;
    this.meta = {
      binaryPath: meta.binaryPath || "unknown",
      browserVersion: null,
      lastCdpStep: "spawn",
      exitCode: null,
      signal: null,
      stderrLines: [],
      stdoutLines: [],
      pipeClosed: false,
    };
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = [];
    this.chunks = [];
    this.exitSettled = new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        this.meta.exitCode = child.exitCode;
        this.meta.signal = child.signalCode;
        resolve();
        return;
      }
      child.once("exit", (code, signal) => {
        this.meta.exitCode = code;
        this.meta.signal = signal;
        resolve();
      });
    });

    const captureStream = (stream, arr) => {
      if (!stream) return;
      stream.setEncoding("utf8");
      stream.on("data", (chunk) => {
        for (const line of String(chunk).split(/\r?\n/)) {
          const clean = line.trim();
          if (clean) {
            arr.push(clean);
            if (arr.length > 40) arr.shift();
          }
        }
      });
    };
    captureStream(child.stderr, this.meta.stderrLines);
    captureStream(child.stdout, this.meta.stdoutLines);

    readable.on("data", (buf) => this.#onData(buf));
    readable.on("close", () => {
      this.meta.pipeClosed = true;
      this.#failPendingOnPipeClose("pipe closed");
    });
    readable.on("error", (err) => {
      this.meta.pipeClosed = true;
      this.#failPendingOnPipeClose(`pipe error: ${err.message}`);
    });
  }

  onEvent(fn) {
    this.listeners.push(fn);
  }

  #onData(buf) {
    let offset = 0;
    while (offset < buf.length) {
      const nul = buf.indexOf(0, offset);
      if (nul === -1) {
        this.chunks.push(buf.subarray(offset));
        return;
      }
      this.chunks.push(buf.subarray(offset, nul));
      const raw = Buffer.concat(this.chunks).toString("utf8");
      this.chunks = [];
      offset = nul + 1;
      if (!raw) continue;
      const msg = JSON.parse(raw);
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) {
          p.reject(new Error(`CDP error at ${p.method}: ${msg.error.message} ${this.formatDiagnostics()}`));
        } else {
          this.meta.lastCdpStep = `${p.method} OK`;
          p.resolve(msg.result);
        }
      } else if (msg.method) {
        for (const fn of this.listeners) fn(msg);
      }
    }
  }

  async #failPendingOnPipeClose(reason) {
    if (this.pending.size === 0) return;
    await Promise.race([this.exitSettled, new Promise((r) => setTimeout(r, 300))]);
    const diag = this.formatDiagnostics();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(`${reason} during ${p.method} ${diag}`));
    }
    this.pending.clear();
  }

  formatDiagnostics() {
    const stderrText = this.meta.stderrLines.slice(-8).join(" | ") || "(empty stderr)";
    const sandboxHint = /No usable sandbox/i.test(stderrText)
      ? " [ENVIRONMENT_RESTRICTION: Chromium OS sandbox failed to initialize]"
      : "";
    return `[binary=${this.meta.binaryPath}; version=${this.meta.browserVersion || "unknown"}; exitCode=${this.meta.exitCode}; signal=${this.meta.signal}; lastCdpStep=${this.meta.lastCdpStep}; stderr=${stderrText}]${sandboxHint}`;
  }

  send(method, params = {}, sessionId = undefined) {
    if (this.meta.pipeClosed) {
      return Promise.reject(new Error(`pipe already closed before ${method} ${this.formatDiagnostics()}`));
    }
    const id = this.nextId++;
    this.meta.lastCdpStep = `sending:${method}`;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout (25s) at ${method} ${this.formatDiagnostics()}`));
      }, 25000);
      this.pending.set(id, { resolve, reject, method, timer });
      try {
        this.writable.write(Buffer.from(JSON.stringify(payload) + "\0", "utf8"));
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(new Error(`CDP write failed at ${method}: ${err.message} ${this.formatDiagnostics()}`));
      }
    });
  }
}

export async function launchHeadlessChrome({
  profileDir,
  spkiPinBase64 = null,
  windowSize = "1360,1180",
} = {}) {
  const binaryPath = findBrowserBin();
  const ownedProfile = !profileDir;
  const resolvedProfile = profileDir || mkdtempSync(path.join(os.tmpdir(), "pivotproof-chrome-prof-"));

  const args = [
    "--headless=new",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-component-update",
    "--no-first-run",
    "--no-default-browser-check",
    "--password-store=basic",
    "--use-mock-keychain",
    `--window-size=${windowSize}`,
    `--user-data-dir=${resolvedProfile}`,
    "--remote-debugging-pipe",
  ];
  if (spkiPinBase64) {
    args.push(`--ignore-certificate-errors-spki-list=${spkiPinBase64}`);
  }
  args.push("about:blank");

  const chrome = spawn(binaryPath, args, {
    stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
  });
  const pipe = new DiagnosticChromePipe(chrome, chrome.stdio[3], chrome.stdio[4], { binaryPath });

  const versionInfo = await pipe.send("Browser.getVersion");
  pipe.meta.browserVersion = versionInfo?.product || versionInfo?.userAgent || "unknown";
  const targets = await pipe.send("Target.getTargets");
  const pageTarget =
    targets.targetInfos.find((ti) => ti.type === "page") ||
    targets.targetInfos[0];
  if (!pageTarget) {
    throw new Error(`No page target exposed by Chromium ${pipe.formatDiagnostics()}`);
  }
  const { sessionId } = await pipe.send("Target.attachToTarget", {
    targetId: pageTarget.targetId,
    flatten: true,
  });
  await pipe.send("Page.enable", {}, sessionId);
  await pipe.send("Runtime.enable", {}, sessionId);

  return {
    chrome,
    pipe,
    sessionId,
    binaryPath,
    browserVersion: pipe.meta.browserVersion,
    close() {
      try {
        chrome.kill();
      } catch {}
      if (ownedProfile) {
        try {
          rmSync(resolvedProfile, { recursive: true, force: true });
        } catch {}
      }
    },
  };
}
