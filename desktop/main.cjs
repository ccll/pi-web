/* eslint-disable @typescript-eslint/no-require-imports */
"use strict";

const { app, BrowserWindow, ipcMain, session, shell } = require("electron");
const crypto = require("node:crypto");
const path = require("node:path");

const DEFAULT_APP_URL = "http://127.0.0.1:30141";
const MAX_LEASES = 64;
const MAX_WORKSPACE_LENGTH = 4096;
const OPEN_REQUEST_CHANNEL = "pi-web-browser:open-requested";

/** @type {BrowserWindow | null} */
let appWindow = null;
/** @type {Map<string, { lease: string, partition: string, workspace: string, owner: Electron.WebContents, guest: Electron.WebContents | null, createdAt: number }>} */
const leases = new Map();
/** @type {Array<{ lease: string, partition: string, owner: Electron.WebContents }>} */
const pendingAttachments = [];
/** @type {Set<string>} */
const configuredPartitions = new Set();

function resolveAppUrl(argv, env) {
  let raw = env.PI_WEB_URL || DEFAULT_APP_URL;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--url") {
      raw = argv[index + 1] || raw;
      index += 1;
    } else if (arg.startsWith("--url=")) {
      raw = arg.slice("--url=".length);
    }
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid Pi Web URL: ${raw}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Pi Web desktop only loads http:// or https:// URLs");
  }
  return parsed.href;
}

function isHttpUrl(raw) {
  if (typeof raw !== "string" || raw === "") return false;
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === "http:" || parsed.protocol === "https:")
      && parsed.username === ""
      && parsed.password === "";
  } catch {
    return false;
  }
}

function partitionForWorkspace(workspace) {
  const hash = crypto.createHash("sha256").update(workspace).digest("hex").slice(0, 32);
  // No `persist:` prefix: cookies and storage live in memory for the app's lifetime.
  return `pi-web-browser-${hash}`;
}

function isAppFrame(event) {
  if (appWindow === null || appWindow.isDestroyed()) return false;
  if (event.sender !== appWindow.webContents) return false;
  return event.senderFrame === appWindow.webContents.mainFrame;
}

function ensureGuestSession(partition) {
  if (configuredPartitions.has(partition)) return;
  configuredPartitions.add(partition);
  const guestSession = session.fromPartition(partition);
  guestSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  guestSession.setPermissionCheckHandler(() => false);
  guestSession.on("will-download", (event) => {
    event.preventDefault();
  });
  // The remote dev-preview proxy serves a loopback dev server under this
  // origin. A proxied guest must not reach the Pi Web app's own API, which
  // trusts same-origin requests; only the preview proxy and its WebSocket
  // relay paths are allowed on the app origin.
  guestSession.webRequest.onBeforeRequest({ urls: [`${APP_ORIGIN}/*`] }, (details, callback) => {
    let pathname = "";
    try {
      pathname = new URL(details.url).pathname;
    } catch {
      pathname = "";
    }
    const allowed = pathname.startsWith("/browser-proxy/") || pathname.startsWith("/browser-proxy-ws/");
    callback(allowed ? {} : { cancel: true });
  });
}

function releaseLeaseInternal(lease, owner) {
  const record = leases.get(lease);
  if (record === undefined) return;
  if (owner !== undefined && record.owner !== owner) return;
  leases.delete(lease);
  for (let index = pendingAttachments.length - 1; index >= 0; index -= 1) {
    if (pendingAttachments[index].lease === lease) pendingAttachments.splice(index, 1);
  }
  if (record.guest !== null && !record.guest.isDestroyed()) {
    try {
      record.guest.destroy();
    } catch {
      /* already gone */
    }
  }
}

function releaseLeasesForOwner(owner) {
  for (const lease of [...leases.keys()]) releaseLeaseInternal(lease, owner);
  for (let index = pendingAttachments.length - 1; index >= 0; index -= 1) {
    if (pendingAttachments[index].owner === owner) pendingAttachments.splice(index, 1);
  }
}

function pruneDeadOwners() {
  for (const [lease, record] of leases) {
    if (record.owner === null || record.owner === undefined || record.owner.isDestroyed()) {
      releaseLeaseInternal(lease);
    }
  }
}

function isGuestNavigationAllowed(url, lease) {
  if (typeof url !== "string" || url === "") return false;
  if (url === "about:blank" || url === `about:blank#${lease}`) return true;
  return isHttpUrl(url);
}

function leaseFromAttachment(params) {
  const src = typeof params.src === "string" ? params.src : "";
  const bootstrap = /^about:blank#([A-Za-z0-9-]+)$/.exec(src);
  if (bootstrap !== null) return bootstrap[1];
  const name = typeof params.name === "string" ? params.name : "";
  if (name !== "" && leases.has(name)) return name;
  return null;
}

function registerIpc() {
  ipcMain.handle("pi-web-browser:acquire", async (event, workspace) => {
    if (!isAppFrame(event)) throw new Error("browser acquire is only available to the Pi Web app window");
    if (typeof workspace !== "string" || workspace.trim() === "" || workspace.length > MAX_WORKSPACE_LENGTH) {
      throw new Error("workspace must be a bounded non-empty string");
    }
    pruneDeadOwners();
    if (leases.size >= MAX_LEASES) throw new Error("Too many browser leases are open");
    const lease = crypto.randomUUID();
    const partition = partitionForWorkspace(workspace);
    ensureGuestSession(partition);
    leases.set(lease, {
      lease,
      partition,
      workspace,
      owner: event.sender,
      guest: null,
      createdAt: Date.now(),
    });
    return { lease, partition };
  });

  ipcMain.handle("pi-web-browser:release", async (event, lease) => {
    if (!isAppFrame(event)) throw new Error("browser release is only available to the Pi Web app window");
    if (typeof lease !== "string" || lease === "" || lease.length > 200) throw new Error("lease is required");
    const record = leases.get(lease);
    if (record === undefined) return;
    if (record.owner !== event.sender) throw new Error("lease belongs to another window");
    releaseLeaseInternal(lease, event.sender);
  });
}

function configureAppWindow(window) {
  const webContents = window.webContents;

  webContents.setWindowOpenHandler(({ url }) => {
    if (isHttpUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  const allowAppNavigation = (url) => {
    try {
      return new URL(url).origin === APP_ORIGIN;
    } catch {
      return false;
    }
  };
  webContents.on("will-navigate", (details) => {
    if (!allowAppNavigation(details.url)) details.preventDefault();
  });
  webContents.on("will-redirect", (details) => {
    if (!allowAppNavigation(details.url)) details.preventDefault();
  });

  // A renderer reload or main-frame navigation destroys its attached guests:
  // release their leases so re-acquiring after reload starts clean.
  webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame === true && details.isSameDocument !== true) releaseLeasesForOwner(webContents);
  });
  webContents.on("destroyed", () => releaseLeasesForOwner(webContents));

  webContents.on("will-attach-webview", (event, webPreferences, params) => {
    const lease = leaseFromAttachment(params);
    if (lease === null) {
      event.preventDefault();
      return;
    }
    const record = leases.get(lease);
    if (record === undefined || record.owner !== webContents) {
      event.preventDefault();
      return;
    }
    const src = typeof params.src === "string" ? params.src : "";
    if (src !== `about:blank#${lease}` && !isHttpUrl(src)) {
      event.preventDefault();
      return;
    }
    ensureGuestSession(record.partition);
    // Overwrite everything security-relevant; the guest never gets Node or preloads.
    delete webPreferences.preload;
    delete webPreferences.preloadURL;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
    webPreferences.webviewTag = false;
    webPreferences.plugins = false;
    webPreferences.partition = record.partition;
    try {
      params.partition = record.partition;
    } catch {
      /* params may be frozen in a future Electron */
    }
    pendingAttachments.push({ lease, partition: record.partition, owner: webContents });
  });

  webContents.on("did-attach-webview", (_event, guest) => {
    let index = -1;
    // The bootstrap URL still names the approved lease when Electron attaches
    // the guest; prefer that exact match over queue or partition order.
    try {
      const guestUrl = guest.getURL();
      const lease = /^about:blank#([A-Za-z0-9-]+)$/.exec(guestUrl)?.[1];
      if (lease !== undefined) {
        index = pendingAttachments.findIndex((entry) => entry.lease === lease && entry.owner === webContents);
      }
    } catch {
      /* fall through to partition matching */
    }
    if (index === -1) {
      let partition = "";
      try {
        const prefs = guest.getLastWebPreferences();
        partition = typeof prefs.partition === "string" ? prefs.partition : "";
      } catch {
        partition = "";
      }
      if (partition !== "") {
        index = pendingAttachments.findIndex((entry) => entry.partition === partition && entry.owner === webContents);
      }
      if (index === -1) {
        // Some Electron builds omit the partition from getLastWebPreferences();
        // attach order still matches the approved queue for this window.
        index = pendingAttachments.findIndex((entry) => entry.owner === webContents);
      }
    }
    if (index === -1) {
      try {
        guest.destroy();
      } catch {
        /* ignore */
      }
      return;
    }
    const [pending] = pendingAttachments.splice(index, 1);
    const record = leases.get(pending.lease);
    if (record === undefined || record.owner !== webContents) {
      try {
        guest.destroy();
      } catch {
        /* ignore */
      }
      return;
    }
    record.guest = guest;

    guest.setWindowOpenHandler(({ url }) => {
      if (isHttpUrl(url)) {
        const current = leases.get(pending.lease);
        if (current !== undefined && current.owner === webContents && !current.owner.isDestroyed()) {
          try {
            current.owner.send(OPEN_REQUEST_CHANNEL, { lease: pending.lease, url });
          } catch {
            /* owner gone */
          }
        }
      }
      return { action: "deny" };
    });

    guest.on("will-navigate", (details) => {
      if (!isGuestNavigationAllowed(details.url, pending.lease)) details.preventDefault();
    });
    guest.on("will-redirect", (details) => {
      if (!isGuestNavigationAllowed(details.url, pending.lease)) details.preventDefault();
    });
    guest.on("will-frame-navigate", (details) => {
      if (details.isMainFrame === false) return;
      if (!isGuestNavigationAllowed(details.url, pending.lease)) details.preventDefault();
    });

    guest.on("destroyed", () => {
      const current = leases.get(pending.lease);
      if (current !== undefined && current.guest === guest) {
        current.guest = null;
        releaseLeaseInternal(pending.lease);
      }
    });
  });
}

const APP_URL = resolveAppUrl(process.argv, process.env);
const APP_ORIGIN = new URL(APP_URL).origin;

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    title: "Pi Web",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      webviewTag: true,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  appWindow = window;
  configureAppWindow(window);
  window.on("closed", () => {
    try {
      if (!window.isDestroyed()) releaseLeasesForOwner(window.webContents);
    } catch {
      /* the webContents destroyed handler already released its leases */
    }
    if (appWindow === window) appWindow = null;
  });
  void window.loadURL(APP_URL).catch((error) => {
    console.error("[pi-web-desktop] failed to load Pi Web:", error instanceof Error ? error.message : error);
  });
}

registerIpc();

app.whenReady().then(createWindow);

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
