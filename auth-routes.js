/**
 * User accounts, sessions and the authentication routes.
 *
 * Storage is the same flat-JSON approach as the rest of the app. State that
 * matters (users, sessions) is persisted so a restart does not sign everyone
 * out or lose accounts.
 */
const path = require("path");
const express = require("express");
const QRCode = require("qrcode");

const auth = require("./auth");
const { createRateLimiter } = require("./rate-limit");
const { readJsonFile, writeJsonFile } = require("./json-store");

// Failed sign-in attempts allowed per client address per 15 minutes, on top of the
// per-account lockout below. 0 switches the address limit off (tests do this).
const LOGIN_RATE_LIMIT = (() => {
  const raw = process.env.LOGIN_RATE_LIMIT;
  if (raw === undefined || raw === "") return 20;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : 20;
})();
// A session's lastSeenAt is persisted at most this often; the idle window is hours, so seconds do not matter.
const LAST_SEEN_WRITE_INTERVAL_MS = 60 * 1000;
const webauthn = require("@simplewebauthn/server");

const SESSION_COOKIE = "pbx_session";
const RP_NAME = "PBX MPP Config Manager";
const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_PASSKEYS_PER_USER = 10;
// Sign-in challenges are handed out before anyone has proved anything, so the number
// held at once is capped; beyond it the oldest is dropped (its sign-in simply restarts).
const MAX_PASSKEY_CHALLENGES = 1000;
// Likewise the half-finished sign-ins waiting for a second factor.
const MAX_PENDING_LOGINS = 1000;

// Passkeys are bound to a domain (the relying party ID). Normally both come from
// the Origin header of the browser's request; these override them for setups where
// the app sits behind a proxy that rewrites hosts, or for tests.
const PASSKEY_RP_ID = process.env.PASSKEY_RP_ID || "";
const PASSKEY_ORIGIN = process.env.PASSKEY_ORIGIN || "";
const CSRF_HEADER = "x-csrf-token";

// Session lifetimes.
const IDLE_TIMEOUT_MS = 8 * 60 * 60 * 1000;      // signed out after 8h of inactivity
const ABSOLUTE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000; // and after 7 days regardless
const PENDING_LOGIN_TTL_MS = 5 * 60 * 1000;      // window to enter an MFA code

// Brute-force protection.
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
// Names that are not accounts are counted and locked in memory exactly like real ones,
// so a lock does not tell a guesser which usernames exist. This many are remembered.
const MAX_UNKNOWN_USERNAMES = 10000;

// Methods that change state require a CSRF token.
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// admin: everything. user: edits phones. viewer: read-only.
const ROLES = new Set(["admin", "user", "viewer"]);

function createAuth({ dataDir, servesTls = false }) {
  const USERS_FILE = path.join(dataDir, "users.json");
  const SESSIONS_FILE = path.join(dataDir, "sessions.json");

  // Optional: let a reverse proxy (Authelia, Authentik, oauth2-proxy) assert identity.
  const trustProxyAuth = String(process.env.TRUST_PROXY_AUTH || "").toLowerCase() === "true";
  const proxyUserHeader = String(process.env.PROXY_USER_HEADER || "remote-user").toLowerCase();

  // Set this whenever HTTPS terminates in front of the app (a reverse proxy counts).
  // Deliberately not tied to NODE_ENV: a flag that silently does nothing is worse
  // than one that is simply off. Left unset, the cookie is Secure exactly when the app
  // serves HTTPS itself, since it then knows every request arrived over TLS; an explicit
  // COOKIE_SECURE=true or =false always wins.
  const cookieSecureSetting = String(process.env.COOKIE_SECURE || "").trim().toLowerCase();
  const cookieSecure = cookieSecureSetting === "true" || (cookieSecureSetting === "" && Boolean(servesTls));

  // Pending logins live in memory only: they are short-lived by design.
  const pendingLogins = new Map();

  // Cached by mtime and written atomically (json-store.js); an unreadable file throws
  // rather than reading as "no accounts yet", which would reopen first-run setup.
  const readJson = readJsonFile;
  const writeJson = writeJsonFile;

  const loadUsers = () => {
    const u = readJson(USERS_FILE, []);
    return Array.isArray(u) ? u : [];
  };
  const saveUsers = (users) => writeJson(USERS_FILE, users);

  const loadSessions = () => {
    const s = readJson(SESSIONS_FILE, {});
    return s && typeof s === "object" && !Array.isArray(s) ? s : {};
  };
  const saveSessions = (sessions) => writeJson(SESSIONS_FILE, sessions);

  function hasUsers() {
    return loadUsers().length > 0;
  }

  function findUser(username) {
    const target = String(username || "").trim().toLowerCase();
    return loadUsers().find((u) => u.username.toLowerCase() === target) || null;
  }

  function findUserById(id) {
    return loadUsers().find((u) => u.id === id) || null;
  }

  function updateUser(id, patch) {
    const users = loadUsers();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) {
      return null;
    }
    users[idx] = { ...users[idx], ...patch };
    saveUsers(users);
    return users[idx];
  }

  // --- sessions ------------------------------------------------------------

  function pruneSessions(sessions) {
    const now = Date.now();
    let changed = false;
    for (const [id, s] of Object.entries(sessions)) {
      if (now > s.expiresAt || now - s.lastSeenAt > IDLE_TIMEOUT_MS) {
        delete sessions[id];
        changed = true;
      }
    }
    return changed;
  }

  function createSession(userId) {
    const sessions = loadSessions();
    pruneSessions(sessions);

    const id = auth.randomToken(32);
    sessions[id] = {
      userId,
      csrfToken: auth.randomToken(24),
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
      expiresAt: Date.now() + ABSOLUTE_TIMEOUT_MS
    };

    saveSessions(sessions);
    return { id, ...sessions[id] };
  }

  function getSession(id) {
    if (!id) {
      return null;
    }

    const sessions = loadSessions();
    const pruned = pruneSessions(sessions);
    const session = sessions[id];

    if (!session) {
      if (pruned) {
        saveSessions(sessions);
      }
      return null;
    }

    // Sliding idle window, persisted once a minute rather than on every request.
    const now = Date.now();
    if (pruned || now - (session.lastSeenAt || 0) >= LAST_SEEN_WRITE_INTERVAL_MS) {
      session.lastSeenAt = now;
      saveSessions(sessions);
    } else {
      session.lastSeenAt = now;
    }
    return { id, ...session };
  }

  function destroySession(id) {
    const sessions = loadSessions();
    if (sessions[id]) {
      delete sessions[id];
      saveSessions(sessions);
    }
  }

  /** Ends a user's sessions (all of them, or all but `except`); returns how many ended. */
  function destroySessionsForUser(userId, { except = null } = {}) {
    const sessions = loadSessions();
    let ended = 0;
    for (const [id, s] of Object.entries(sessions)) {
      if (s.userId === userId && id !== except) {
        delete sessions[id];
        ended += 1;
      }
    }
    if (ended) {
      saveSessions(sessions);
    }
    return ended;
  }

  // --- cookies -------------------------------------------------------------

  function parseCookies(header) {
    const out = {};
    for (const part of String(header || "").split(";")) {
      const idx = part.indexOf("=");
      if (idx > 0) {
        const raw = part.slice(idx + 1).trim();
        let value = raw;
        try {
          value = decodeURIComponent(raw);
        } catch {
          // Another app's cookie with a bare "%": keep it as sent rather than fail every request.
        }
        out[part.slice(0, idx).trim()] = value;
      }
    }
    return out;
  }

  function setSessionCookie(res, id) {
    const attrs = [
      `${SESSION_COOKIE}=${id}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${Math.floor(ABSOLUTE_TIMEOUT_MS / 1000)}`
    ];
    // Secure requires HTTPS; setting it on plain HTTP would stop sign-in working at all.
    if (cookieSecure) {
      attrs.push("Secure");
    }
    res.setHeader("Set-Cookie", attrs.join("; "));
  }

  function clearSessionCookie(res) {
    res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }

  // --- lockout -------------------------------------------------------------

  function isLockedOut(user) {
    return Boolean(user?.lockedUntil && Date.now() < user.lockedUntil);
  }

  function registerFailure(user) {
    const failed = (user.failedAttempts || 0) + 1;
    const patch = { failedAttempts: failed };
    if (failed >= MAX_FAILED_ATTEMPTS) {
      patch.lockedUntil = Date.now() + LOCKOUT_MS;
      patch.failedAttempts = 0;
    }
    updateUser(user.id, patch);
  }

  function clearFailures(user) {
    if (user.failedAttempts || user.lockedUntil) {
      updateUser(user.id, { failedAttempts: 0, lockedUntil: null });
    }
  }

  // The same counting for names that are not accounts: lower-cased name ->
  // { failedAttempts, lockedUntil }, in memory, oldest forgotten beyond the cap.
  const unknownUsernames = new Map();

  function unknownKey(username) {
    return String(username || "").trim().toLowerCase().slice(0, 128);
  }

  function unknownLockedUntil(username) {
    const entry = unknownUsernames.get(unknownKey(username));
    return entry && entry.lockedUntil && Date.now() < entry.lockedUntil ? entry.lockedUntil : 0;
  }

  function registerUnknownFailure(username) {
    const key = unknownKey(username);
    const entry = unknownUsernames.get(key) || { failedAttempts: 0, lockedUntil: null };
    entry.failedAttempts += 1;
    if (entry.failedAttempts >= MAX_FAILED_ATTEMPTS) {
      entry.lockedUntil = Date.now() + LOCKOUT_MS;
      entry.failedAttempts = 0;
    }
    // Re-inserted so the map stays ordered by last attempt and the cap drops the stalest.
    unknownUsernames.delete(key);
    unknownUsernames.set(key, entry);
    while (unknownUsernames.size > MAX_UNKNOWN_USERNAMES) {
      unknownUsernames.delete(unknownUsernames.keys().next().value);
    }
  }

  function lockedResponse(res, lockedUntil) {
    const mins = Math.max(1, Math.ceil((lockedUntil - Date.now()) / 60000));
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${mins} minute(s).` });
  }

  // --- identity resolution -------------------------------------------------

  // Per-account settings for the interface. Unknown keys and values are dropped.
  const EDITOR_TABS = new Set(["quick", "advanced"]);
  function sanitizePreferences(input) {
    const prefs = input && typeof input === "object" ? input : {};
    return {
      editorTab: EDITOR_TABS.has(prefs.editorTab) ? prefs.editorTab : "quick"
    };
  }

  function publicUser(user) {
    return user && {
      id: user.id,
      username: user.username,
      role: user.role,
      mfaEnrolled: Boolean(user.totpSecret && user.mfaEnrolled),
      passkeys: (user.passkeys || []).length,
      preferences: sanitizePreferences(user.preferences),
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt || null
    };
  }

  // --- passkeys (WebAuthn) -------------------------------------------------
  //
  // A passkey signs in on its own: the authenticator requires the device plus a
  // biometric or PIN, which is the two-factor guarantee the password path gets
  // from TOTP. Passwords and TOTP stay exactly as they are for every account.

  // Challenges in flight, keyed by a random token (sign-in) or "reg:<user id>".
  const passkeyChallenges = new Map();

  function rememberChallenge(key, challenge) {
    // Every challenge lives equally long and the map is in insertion order, so the
    // expired ones are all at the front: stop at the first that is still good.
    for (const [k, v] of passkeyChallenges) {
      if (Date.now() <= v.expiresAt) break;
      passkeyChallenges.delete(k);
    }
    passkeyChallenges.delete(key);
    passkeyChallenges.set(key, { challenge, expiresAt: Date.now() + PASSKEY_CHALLENGE_TTL_MS });
    while (passkeyChallenges.size > MAX_PASSKEY_CHALLENGES) {
      passkeyChallenges.delete(passkeyChallenges.keys().next().value);
    }
  }

  function takeChallenge(key) {
    const entry = passkeyChallenges.get(key);
    passkeyChallenges.delete(key);
    return entry && Date.now() <= entry.expiresAt ? entry.challenge : null;
  }

  /** The origin and relying-party ID this request's ceremony must match. */
  function passkeyContext(req) {
    let origin = PASSKEY_ORIGIN || String(req.headers.origin || "");
    if (!origin) {
      const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "http").split(",")[0].trim();
      origin = `${proto}://${req.headers.host || "localhost"}`;
    }
    let url;
    try {
      url = new URL(origin);
    } catch {
      return null;
    }
    return { origin: url.origin, rpID: PASSKEY_RP_ID || url.hostname };
  }

  /** What the browser stores and what the API shows; the public key stays server-side. */
  function publicPasskey(p) {
    return { id: p.id, name: p.name, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt || null, deviceType: p.deviceType || null, backedUp: Boolean(p.backedUp), transports: p.transports || [] };
  }

  function findUserByPasskey(credentialId) {
    for (const user of loadUsers()) {
      const passkey = (user.passkeys || []).find((p) => p.id === credentialId);
      if (passkey) return { user, passkey };
    }
    return null;
  }

  /** Resolves the caller, from a trusted proxy header if enabled, else the session cookie. */
  function resolveIdentity(req) {
    if (trustProxyAuth) {
      const name = req.headers[proxyUserHeader];
      if (name) {
        const user = findUser(name);
        if (user) {
          return { user, session: null, viaProxy: true };
        }
      }
    }

    const cookies = parseCookies(req.headers.cookie);
    const session = getSession(cookies[SESSION_COOKIE]);
    if (!session) {
      return null;
    }

    const user = findUserById(session.userId);
    if (!user) {
      destroySession(session.id);
      return null;
    }

    return { user, session, viaProxy: false };
  }

  function requireAuth(req, res, next) {
    // Before any account exists the app is unusable until setup runs.
    if (!hasUsers()) {
      return res.status(409).json({ error: "Setup required.", setupRequired: true });
    }

    const identity = resolveIdentity(req);
    if (!identity) {
      return res.status(401).json({ error: "Not signed in." });
    }

    // CSRF: cookie-authenticated state changes must echo the session token.
    if (!SAFE_METHODS.has(req.method) && !identity.viaProxy) {
      const supplied = req.headers[CSRF_HEADER];
      if (!supplied || !auth.safeEqual(supplied, identity.session.csrfToken)) {
        return res.status(403).json({ error: "Invalid or missing CSRF token." });
      }
    }
    // Behind an authentication proxy there is no token, but the proxy's own cookie still
    // rides along on a cross-site request. The browser's Sec-Fetch-Site says where the
    // request came from; a custom header (which forces a CORS preflight) is the fallback.
    if (!SAFE_METHODS.has(req.method) && identity.viaProxy) {
      const site = String(req.headers["sec-fetch-site"] || "").toLowerCase();
      const sameSite = site === "same-origin" || site === "none";
      if (!sameSite && !(site === "" && req.headers[CSRF_HEADER] !== undefined)) {
        return res.status(403).json({ error: "Cross-site request refused." });
      }
    }

    req.user = identity.user;
    req.session = identity.session;
    return next();
  }

  function requireAdmin(req, res, next) {
    if (req.user?.role !== "admin") {
      return res.status(403).json({ error: "Administrator access required." });
    }
    return next();
  }

  /** Viewers can look at everything but change nothing on the PBX or in the app. */
  function requireWriter(req, res, next) {
    if (req.user?.role === "viewer") {
      return res.status(403).json({ error: "This account is read-only. Ask an administrator for the user role to make changes." });
    }
    return next();
  }

  // --- routes --------------------------------------------------------------

  const router = express.Router();

  // Address-based throttle on everything that takes a credential while signed out.
  if (LOGIN_RATE_LIMIT > 0) {
    const limiter = createRateLimiter({ maxFailures: LOGIN_RATE_LIMIT });
    router.use(["/api/auth/setup", "/api/auth/login", "/api/auth/login/mfa", "/api/auth/login/recovery", "/api/auth/passkeys/login/verify"], limiter.middleware);
  }

  router.get("/api/auth/me", (req, res) => {
    if (!hasUsers()) {
      return res.json({ authenticated: false, setupRequired: true });
    }

    const identity = resolveIdentity(req);
    if (!identity) {
      return res.json({ authenticated: false, setupRequired: false });
    }

    return res.json({
      authenticated: true,
      setupRequired: false,
      user: publicUser(identity.user),
      csrfToken: identity.session ? identity.session.csrfToken : null,
      viaProxy: identity.viaProxy
    });
  });

  /** First-run only: creates the initial administrator. */
  router.post("/api/auth/setup", (req, res) => {
    if (hasUsers()) {
      return res.status(409).json({ error: "Setup has already been completed." });
    }

    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "");

    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      return res.status(400).json({ error: "Username must be 3-32 characters (letters, numbers, . _ -)." });
    }
    if (password.length < 12) {
      return res.status(400).json({ error: "Password must be at least 12 characters." });
    }

    const user = {
      id: auth.randomToken(8),
      username,
      passwordHash: auth.hashPassword(password),
      role: "admin",
      totpSecret: null,
      mfaEnrolled: false,
      lastTotpCounter: 0,
      recoveryCodes: [],
      createdAt: Date.now(),
      lastLoginAt: null,
      failedAttempts: 0,
      lockedUntil: null
    };

    saveUsers([user]);

    const session = createSession(user.id);
    setSessionCookie(res, session.id);
    return res.json({ ok: true, user: publicUser(user), csrfToken: session.csrfToken });
  });

  router.post("/api/auth/login", (req, res) => {
    if (!hasUsers()) {
      return res.status(409).json({ error: "Setup required.", setupRequired: true });
    }

    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "");
    const user = findUser(username);

    // Same response whether the user exists or not, so usernames cannot be probed.
    const invalid = () => res.status(401).json({ error: "Incorrect username or password." });

    // The lock is consulted before the password, and answers the same whatever the
    // password is. Checking the password first would let someone keep guessing through
    // a lock and learn they had the right one from the different answer. Nothing more
    // is counted while locked, so the lock ends when it said it would. A name that is
    // not an account is counted and locked the same way, so the lock gives nothing away.
    if (!user) {
      const lockedUntil = unknownLockedUntil(username);
      if (lockedUntil) {
        return lockedResponse(res, lockedUntil);
      }
      // Spend comparable time so timing does not reveal existence.
      auth.verifyPassword(password, "scrypt$16384$8$1$00$00");
      registerUnknownFailure(username);
      return invalid();
    }

    if (isLockedOut(user)) {
      return lockedResponse(res, user.lockedUntil);
    }

    if (!auth.verifyPassword(password, user.passwordHash)) {
      registerFailure(user);
      return invalid();
    }

    clearFailures(user);

    if (user.mfaEnrolled && user.totpSecret) {
      const pendingToken = auth.randomToken(24);
      rememberPendingLogin(pendingToken, user.id);
      return res.json({ ok: true, mfaRequired: true, pendingToken });
    }

    const session = createSession(user.id);
    updateUser(user.id, { lastLoginAt: Date.now() });
    setSessionCookie(res, session.id);
    return res.json({
      ok: true,
      mfaRequired: false,
      user: publicUser(user),
      csrfToken: session.csrfToken,
      mfaSetupRequired: !user.mfaEnrolled
    });
  });

  /** Notes a password-verified sign-in awaiting its second factor, dropping stale and surplus ones. */
  function rememberPendingLogin(token, userId) {
    // Same lifetime for all and insertion-ordered, so the expired ones are at the front.
    for (const [k, v] of pendingLogins) {
      if (Date.now() <= v.expiresAt) break;
      pendingLogins.delete(k);
    }
    pendingLogins.set(token, { userId, expiresAt: Date.now() + PENDING_LOGIN_TTL_MS });
    while (pendingLogins.size > MAX_PENDING_LOGINS) {
      pendingLogins.delete(pendingLogins.keys().next().value);
    }
  }

  function consumePending(token) {
    const pending = pendingLogins.get(token);
    if (!pending) {
      return null;
    }
    if (Date.now() > pending.expiresAt) {
      pendingLogins.delete(token);
      return null;
    }
    return pending;
  }

  router.post("/api/auth/login/mfa", (req, res) => {
    const pending = consumePending(String(req.body?.pendingToken || ""));
    if (!pending) {
      return res.status(401).json({ error: "Sign-in expired. Start again." });
    }

    const user = findUserById(pending.userId);
    if (!user) {
      return res.status(401).json({ error: "Sign-in expired. Start again." });
    }
    req.auditUser = user.username;

    if (isLockedOut(user)) {
      return res.status(429).json({ error: "Too many failed attempts. Try again later." });
    }

    const counter = auth.verifyTotp(user.totpSecret, req.body?.code);
    if (counter === null) {
      registerFailure(user);
      return res.status(401).json({ error: "Incorrect authentication code." });
    }

    // Reject codes already used: a 30s window would otherwise allow replay.
    if (counter <= (user.lastTotpCounter || 0)) {
      return res.status(401).json({ error: "That code has already been used. Wait for the next one." });
    }

    pendingLogins.delete(String(req.body.pendingToken));
    updateUser(user.id, { lastTotpCounter: counter, lastLoginAt: Date.now(), failedAttempts: 0, lockedUntil: null });

    const session = createSession(user.id);
    setSessionCookie(res, session.id);
    return res.json({ ok: true, user: publicUser(user), csrfToken: session.csrfToken });
  });

  router.post("/api/auth/login/recovery", (req, res) => {
    const pending = consumePending(String(req.body?.pendingToken || ""));
    if (!pending) {
      return res.status(401).json({ error: "Sign-in expired. Start again." });
    }

    const user = findUserById(pending.userId);
    if (!user) {
      return res.status(401).json({ error: "Sign-in expired. Start again." });
    }
    req.auditUser = user.username;

    if (isLockedOut(user)) {
      return res.status(429).json({ error: "Too many failed attempts. Try again later." });
    }

    const supplied = auth.hashRecoveryCode(req.body?.code);
    const remaining = (user.recoveryCodes || []).filter((h) => h !== supplied);

    if (remaining.length === (user.recoveryCodes || []).length) {
      registerFailure(user);
      return res.status(401).json({ error: "Incorrect recovery code." });
    }

    // Single use.
    pendingLogins.delete(String(req.body.pendingToken));
    updateUser(user.id, { recoveryCodes: remaining, lastLoginAt: Date.now(), failedAttempts: 0, lockedUntil: null });

    const session = createSession(user.id);
    setSessionCookie(res, session.id);
    return res.json({ ok: true, user: publicUser(user), csrfToken: session.csrfToken, recoveryCodesRemaining: remaining.length });
  });

  // --- passkey routes ------------------------------------------------------

  router.get("/api/auth/passkeys", requireAuth, (req, res) => {
    const user = findUserById(req.user.id);
    res.json({ passkeys: (user?.passkeys || []).map(publicPasskey) });
  });

  /** Step 1 of adding a passkey: options the browser hands to the authenticator. */
  router.post("/api/auth/passkeys/register/options", requireAuth, async (req, res) => {
    const ctx = passkeyContext(req);
    if (!ctx) return res.status(400).json({ error: "Could not work out this site's origin." });
    const user = findUserById(req.user.id);
    if ((user.passkeys || []).length >= MAX_PASSKEYS_PER_USER) {
      return res.status(400).json({ error: `At most ${MAX_PASSKEYS_PER_USER} passkeys per account; remove one first.` });
    }
    try {
      const options = await webauthn.generateRegistrationOptions({
        rpName: RP_NAME,
        rpID: ctx.rpID,
        userName: user.username,
        userDisplayName: user.username,
        userID: Buffer.from(user.id, "utf8"),
        attestationType: "none",
        excludeCredentials: (user.passkeys || []).map((p) => ({ id: p.id, transports: p.transports })),
        // A discoverable credential with user verification, so it can sign in by itself;
        // sign-in requires verification, so a key that cannot verify is refused here, not then.
        authenticatorSelection: { residentKey: "required", userVerification: "required" }
      });
      rememberChallenge(`reg:${user.id}`, options.challenge);
      res.json({ options });
    } catch (error) {
      res.status(500).json({ error: `Could not start passkey registration: ${error.message}` });
    }
  });

  /** Step 2: the authenticator's answer, checked and stored. */
  router.post("/api/auth/passkeys/register/verify", requireAuth, async (req, res) => {
    const ctx = passkeyContext(req);
    const expectedChallenge = takeChallenge(`reg:${req.user.id}`);
    if (!ctx || !expectedChallenge) return res.status(400).json({ error: "Registration expired. Start again." });
    const name = String(req.body?.name || "").trim().slice(0, 60) || "Passkey";
    let verification;
    try {
      verification = await webauthn.verifyRegistrationResponse({
        response: req.body?.response,
        expectedChallenge,
        expectedOrigin: ctx.origin,
        expectedRPID: ctx.rpID,
        requireUserVerification: true
      });
    } catch (error) {
      return res.status(400).json({ error: `The passkey could not be verified: ${error.message}` });
    }
    if (!verification.verified || !verification.registrationInfo) {
      return res.status(400).json({ error: "The passkey could not be verified." });
    }
    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
    if (findUserByPasskey(credential.id)) {
      return res.status(409).json({ error: "That passkey is already registered." });
    }
    const user = findUserById(req.user.id);
    const stored = {
      id: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString("base64url"),
      counter: credential.counter || 0,
      transports: credential.transports || [],
      deviceType: credentialDeviceType,
      backedUp: Boolean(credentialBackedUp),
      name,
      createdAt: Date.now(),
      lastUsedAt: null
    };
    const passkeys = [...(user.passkeys || []), stored];
    updateUser(user.id, { passkeys });
    res.json({ ok: true, passkey: publicPasskey(stored), passkeys: passkeys.map(publicPasskey) });
  });

  router.delete("/api/auth/passkeys/:id", requireAuth, (req, res) => {
    const user = findUserById(req.user.id);
    const passkeys = (user?.passkeys || []).filter((p) => p.id !== req.params.id);
    if (passkeys.length === (user?.passkeys || []).length) {
      return res.status(404).json({ error: "No such passkey." });
    }
    updateUser(user.id, { passkeys });
    res.json({ ok: true, passkeys: passkeys.map(publicPasskey) });
  });

  /** Sign-in step 1: a challenge any registered passkey may answer (no username needed). */
  router.post("/api/auth/passkeys/login/options", async (req, res) => {
    if (!hasUsers()) return res.status(409).json({ error: "Setup required.", setupRequired: true });
    const ctx = passkeyContext(req);
    if (!ctx) return res.status(400).json({ error: "Could not work out this site's origin." });
    try {
      const options = await webauthn.generateAuthenticationOptions({
        rpID: ctx.rpID,
        userVerification: "required",
        allowCredentials: []
      });
      const token = auth.randomToken(24);
      rememberChallenge(token, options.challenge);
      res.json({ token, options });
    } catch (error) {
      res.status(500).json({ error: `Could not start passkey sign-in: ${error.message}` });
    }
  });

  /** Sign-in step 2: the signed challenge, which identifies the account by credential ID. */
  router.post("/api/auth/passkeys/login/verify", async (req, res) => {
    const ctx = passkeyContext(req);
    const expectedChallenge = takeChallenge(String(req.body?.token || ""));
    const response = req.body?.response;
    if (!ctx || !expectedChallenge || !response || typeof response.id !== "string") {
      return res.status(401).json({ error: "Passkey sign-in expired. Try again." });
    }
    const refuse = () => res.status(401).json({ error: "That passkey is not recognized here." });
    const found = findUserByPasskey(response.id);
    if (!found) return refuse();
    const { user, passkey } = found;
    req.auditUser = user.username;
    if (isLockedOut(user)) {
      return res.status(429).json({ error: "Too many failed attempts. Try again later." });
    }
    let verification;
    try {
      verification = await webauthn.verifyAuthenticationResponse({
        response,
        expectedChallenge,
        expectedOrigin: ctx.origin,
        expectedRPID: ctx.rpID,
        // The passkey stands in for password + code, so the device must have checked the person.
        requireUserVerification: true,
        credential: {
          id: passkey.id,
          publicKey: Buffer.from(passkey.publicKey, "base64url"),
          counter: passkey.counter || 0,
          transports: passkey.transports || []
        }
      });
    } catch (error) {
      registerFailure(user);
      return res.status(401).json({ error: `Passkey sign-in failed: ${error.message}` });
    }
    if (!verification.verified) {
      registerFailure(user);
      return refuse();
    }
    const passkeys = (user.passkeys || []).map((p) => (p.id === passkey.id
      ? { ...p, counter: verification.authenticationInfo.newCounter, lastUsedAt: Date.now() }
      : p));
    updateUser(user.id, { passkeys, lastLoginAt: Date.now(), failedAttempts: 0, lockedUntil: null });
    const session = createSession(user.id);
    setSessionCookie(res, session.id);
    return res.json({ ok: true, user: publicUser(findUserById(user.id)), csrfToken: session.csrfToken });
  });

  router.post("/api/auth/logout", requireAuth, (req, res) => {
    if (req.session) {
      destroySession(req.session.id);
    }
    clearSessionCookie(res);
    return res.json({ ok: true });
  });

  /**
   * Begins TOTP enrollment; nothing is stored until the code is confirmed.
   *
   * Replacing an authenticator that is already enrolled needs the account password or
   * a current code from it ({ password } or { code } in the body). Otherwise whoever
   * gets hold of a signed-in browser could swap in their own second factor without
   * knowing either. First-time enrollment needs nothing extra.
   */
  router.post("/api/auth/mfa/setup", requireAuth, async (req, res) => {
    const account = findUserById(req.user.id);
    if (account && account.mfaEnrolled && account.totpSecret) {
      const password = req.body?.password;
      const code = req.body?.code;
      if (!password && !code) {
        return res.status(400).json({
          error: "Two-factor is already set up. Enter your password or a current authenticator code to replace it.",
          reauthRequired: true
        });
      }
      if (isLockedOut(account)) {
        return lockedResponse(res, account.lockedUntil);
      }
      if (password) {
        if (!auth.verifyPassword(password, account.passwordHash)) {
          registerFailure(account);
          return res.status(401).json({ error: "Password is incorrect.", reauthRequired: true });
        }
      } else {
        const counter = auth.verifyTotp(account.totpSecret, code);
        if (counter === null || counter <= (account.lastTotpCounter || 0)) {
          registerFailure(account);
          return res.status(401).json({ error: "Incorrect authentication code.", reauthRequired: true });
        }
        updateUser(account.id, { lastTotpCounter: counter });
      }
      clearFailures(account);
    }

    const secret = auth.generateTotpSecret();
    const uri = auth.buildOtpauthUri({ secret, account: req.user.username });

    // Held on the user record but not active until /confirm succeeds.
    updateUser(req.user.id, { pendingTotpSecret: secret });

    try {
      const qrDataUrl = await QRCode.toDataURL(uri, { margin: 1, width: 220 });
      return res.json({ ok: true, secret, uri, qrDataUrl });
    } catch (error) {
      return res.status(500).json({ error: `Could not render QR code: ${error.message}` });
    }
  });

  router.post("/api/auth/mfa/confirm", requireAuth, (req, res) => {
    const user = findUserById(req.user.id);
    if (!user?.pendingTotpSecret) {
      return res.status(400).json({ error: "Start enrollment first." });
    }

    const counter = auth.verifyTotp(user.pendingTotpSecret, req.body?.code);
    if (counter === null) {
      return res.status(400).json({ error: "That code did not match. Check your device's clock and try again." });
    }

    const recoveryCodes = auth.generateRecoveryCodes(10);
    updateUser(user.id, {
      totpSecret: user.pendingTotpSecret,
      pendingTotpSecret: null,
      mfaEnrolled: true,
      lastTotpCounter: counter,
      recoveryCodes: recoveryCodes.map(auth.hashRecoveryCode)
    });

    // The only time the plaintext codes are ever returned.
    return res.json({ ok: true, recoveryCodes });
  });

  router.post("/api/auth/mfa/disable", requireAuth, (req, res) => {
    const user = findUserById(req.user.id);
    if (!auth.verifyPassword(req.body?.password, user.passwordHash)) {
      return res.status(401).json({ error: "Password is incorrect." });
    }

    updateUser(user.id, { totpSecret: null, pendingTotpSecret: null, mfaEnrolled: false, recoveryCodes: [], lastTotpCounter: 0 });
    return res.json({ ok: true });
  });

  /** Interface preferences for the signed-in account. Only the keys sent are changed. */
  router.post("/api/auth/preferences", requireAuth, (req, res) => {
    const user = findUserById(req.user.id);
    const current = sanitizePreferences(user.preferences);
    const wanted = req.body && typeof req.body === "object" ? req.body : {};
    if (wanted.editorTab !== undefined && !EDITOR_TABS.has(wanted.editorTab)) {
      return res.status(400).json({ error: "editorTab must be quick or advanced." });
    }
    const preferences = sanitizePreferences({ ...current, ...wanted });
    updateUser(user.id, { preferences });
    return res.json({ ok: true, preferences });
  });

  router.post("/api/auth/password", requireAuth, (req, res) => {
    const user = findUserById(req.user.id);
    const next = String(req.body?.newPassword || "");

    if (!auth.verifyPassword(req.body?.currentPassword, user.passwordHash)) {
      return res.status(401).json({ error: "Current password is incorrect." });
    }
    if (next.length < 12) {
      return res.status(400).json({ error: "New password must be at least 12 characters." });
    }

    updateUser(user.id, { passwordHash: auth.hashPassword(next) });
    // Whoever else holds a session on the old password is signed out; this session stays.
    const ended = destroySessionsForUser(user.id, { except: req.session ? req.session.id : null });
    return res.json({ ok: true, otherSessionsEnded: ended });
  });

  // --- user management (admin) ---------------------------------------------

  router.get("/api/users", requireAuth, requireAdmin, (req, res) => {
    res.json({ users: loadUsers().map(publicUser) });
  });

  router.post("/api/users", requireAuth, requireAdmin, (req, res) => {
    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "");
    const role = ROLES.has(req.body?.role) ? req.body.role : "user";

    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
      return res.status(400).json({ error: "Username must be 3-32 characters (letters, numbers, . _ -)." });
    }
    if (password.length < 12) {
      return res.status(400).json({ error: "Password must be at least 12 characters." });
    }
    if (findUser(username)) {
      return res.status(409).json({ error: "That username is already taken." });
    }

    const users = loadUsers();
    const user = {
      id: auth.randomToken(8),
      username,
      passwordHash: auth.hashPassword(password),
      role,
      totpSecret: null,
      mfaEnrolled: false,
      lastTotpCounter: 0,
      recoveryCodes: [],
      createdAt: Date.now(),
      lastLoginAt: null,
      failedAttempts: 0,
      lockedUntil: null
    };

    users.push(user);
    saveUsers(users);
    return res.json({ ok: true, user: publicUser(user) });
  });

  router.delete("/api/users/:id", requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id);
    const users = loadUsers();
    const target = users.find((u) => u.id === id);

    if (!target) {
      return res.status(404).json({ error: "User not found." });
    }
    if (target.id === req.user.id) {
      return res.status(400).json({ error: "You cannot delete your own account." });
    }
    if (target.role === "admin" && users.filter((u) => u.role === "admin").length === 1) {
      return res.status(400).json({ error: "Cannot remove the last administrator." });
    }

    saveUsers(users.filter((u) => u.id !== id));
    destroySessionsForUser(id);
    return res.json({ ok: true });
  });

  router.post("/api/users/:id/role", requireAuth, requireAdmin, (req, res) => {
    const role = String(req.body?.role || "");
    if (!ROLES.has(role)) {
      return res.status(400).json({ error: "Role must be admin, user or viewer." });
    }

    const users = loadUsers();
    const target = users.find((u) => u.id === String(req.params.id));
    if (!target) {
      return res.status(404).json({ error: "User not found." });
    }
    if (target.id === req.user.id) {
      return res.status(400).json({ error: "You cannot change your own role." });
    }
    if (target.role === "admin" && role !== "admin" && users.filter((u) => u.role === "admin").length === 1) {
      return res.status(400).json({ error: "Cannot demote the last administrator." });
    }

    updateUser(target.id, { role });
    return res.json({ ok: true, user: publicUser({ ...target, role }) });
  });

  /** Admin escape hatch for a user who has lost their authenticator. */
  router.post("/api/users/:id/reset-mfa", requireAuth, requireAdmin, (req, res) => {
    const target = findUserById(String(req.params.id));
    if (!target) {
      return res.status(404).json({ error: "User not found." });
    }

    updateUser(target.id, {
      totpSecret: null, pendingTotpSecret: null, mfaEnrolled: false,
      recoveryCodes: [], lastTotpCounter: 0, failedAttempts: 0, lockedUntil: null
    });
    destroySessionsForUser(target.id);
    return res.json({ ok: true });
  });

  return {
    router,
    requireAuth,
    requireAdmin,
    requireWriter,
    hasUsers,
    loadUsers,
    findUser,
    trustProxyAuth,
    proxyUserHeader,
    cookieSecure,
    SESSION_COOKIE,
    CSRF_HEADER
  };
}

module.exports = { createAuth };
