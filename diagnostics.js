/**
 * Looking into one phone from the PBX's side, on demand:
 *
 *   - the address of the phone's own web interface, from its config and where it registered from
 *   - what Asterisk's log says about it          (/var/log/asterisk/full)
 *   - what the phone itself logged, if phones send syslog to the PBX   (/var/log/phones.log)
 *   - what Asterisk knows about its endpoint     (asterisk -rx "pjsip show endpoint 1001")
 *
 * The logs are read with tail and grep over the SSH connection the app already holds.
 * Everything that reaches the shell is either a fixed string from this file or a value
 * held to characters that cannot break out of the single quotes around it.
 */

const { isValidExtension } = require("./resync");

const DEFAULT_PBX_LOG_PATH = "/var/log/asterisk/full";
const DEFAULT_PHONE_LOG_PATH = "/var/log/phones.log";
const DEFAULT_ENDPOINT_COMMAND = 'asterisk -rx "pjsip show endpoint {ext}"';

// How far back a search goes, and how much of what it finds is kept. A busy PBX writes
// tens of thousands of lines a day; the newest matches are the ones that explain a
// phone that is misbehaving now.
const SCAN_LINES = 50000;
const KEEP_LINES = 300;
// Long enough for any real log line; a line longer than this is cut when shown.
const MAX_LINE_LENGTH = 2000;

// Exit statuses the log command uses to say why it printed nothing.
const EXIT_MISSING = 66;
const EXIT_UNREADABLE = 77;

// A search term or path goes inside single quotes, so neither may hold one - nor
// anything else a log path or an address has no use for.
const TERM_PATTERN = /^[0-9A-Za-z_.:-]{1,64}$/;
const PATH_PATTERN = /^\/[0-9A-Za-z_.\/-]{1,255}$/;

// Lines worth showing when someone asks what went wrong. For Asterisk: anything it
// marked as a warning, error or notice, and a contact coming or going, which it files
// under VERBOSE.
const PBX_PROBLEM_PATTERN = "(WARNING|ERROR|NOTICE|SECURITY)\\[|[Uu]nreachable|Reachable|Added contact|Removed contact|[Cc]ontact .* (expired|removed|deleted)";
// For a phone's own log: the syslog severities that mean trouble, and the words phones
// use for it whatever severity they chose.
const PHONE_PROBLEM_PATTERN = "(^| )(emerg|alert|crit|err|error|warning|warn)( |:|$)|fail|error|timeout|timed out|denied|refused|unreachable|rejected|unable";

function validateLogPath(value, what) {
  const text = String(value == null ? "" : value).trim();
  if (!text) {
    return "";
  }
  if (!PATH_PATTERN.test(text) || text.split("/").includes("..")) {
    throw new Error(`${what} must be a full path such as ${DEFAULT_PBX_LOG_PATH}, using only letters, digits, '.', '_', '-' and '/'.`);
  }
  return text;
}

function resolvePbxLogPath(value) {
  return validateLogPath(value, "PBX log file") || DEFAULT_PBX_LOG_PATH;
}

function resolvePhoneLogPath(value) {
  return validateLogPath(value, "Phone log file") || DEFAULT_PHONE_LOG_PATH;
}

/** A template for the endpoint command, or "" for "use the default". Throws if unusable. */
function validateEndpointCommand(template) {
  const command = String(template == null ? "" : template).trim();
  if (!command) {
    return "";
  }
  if (command.length > 500) {
    throw new Error("Endpoint details command is too long.");
  }
  if (/[\r\n]/.test(command)) {
    throw new Error("Endpoint details command must be a single line.");
  }
  if (!command.includes("{ext}")) {
    throw new Error("Endpoint details command must contain {ext}, which is replaced with the phone's extension.");
  }
  return command;
}

function resolveEndpointCommand(template) {
  return validateEndpointCommand(template) || DEFAULT_ENDPOINT_COMMAND;
}

function buildEndpointCommand(template, ext) {
  const extension = String(ext == null ? "" : ext).trim();
  if (!isValidExtension(extension)) {
    throw new Error(`Extension "${extension}" contains characters that cannot be sent to the PBX.`);
  }
  return resolveEndpointCommand(template).split("{ext}").join(extension);
}

/** The MAC address a config file is named after (spa001122334455.xml), or "" if it is not named that way. */
function macFromFileName(fileName) {
  const m = String(fileName || "").match(/^spa([0-9a-f]{12})\.xml$/i);
  return m ? m[1].toLowerCase() : "";
}

function isSearchTerm(value) {
  return TERM_PATTERN.test(String(value == null ? "" : value));
}

/** The terms that are safe to search for, in order, without repeats or blanks. */
function cleanTerms(terms) {
  const seen = new Set();
  const out = [];
  for (const term of Array.isArray(terms) ? terms : []) {
    const text = String(term == null ? "" : term).trim();
    if (text && isSearchTerm(text) && !seen.has(text.toLowerCase())) {
      seen.add(text.toLowerCase());
      out.push(text);
    }
  }
  return out;
}

/** What to look for in Asterisk's log: the extension, and the address the phone registered from. */
function pbxLogTerms({ ext, ip } = {}) {
  return cleanTerms([ext, ip]);
}

/**
 * What to look for in the phones' log. Not the extension: every phone that calls this
 * one mentions it. The address identifies the sender; the MAC does too when the phone
 * is set to put it in its messages, and survives the phone changing address.
 */
function phoneLogTerms({ ip, mac } = {}) {
  const plain = String(mac || "").toLowerCase();
  const colons = /^[0-9a-f]{12}$/.test(plain) ? plain.match(/../g).join(":") : "";
  return cleanTerms([ip, plain, colons]);
}

/**
 * The shell command that pulls a phone's lines out of a log: the newest KEEP_LINES of
 * the lines, among the last SCAN_LINES, that mention any of `terms` as a whole word.
 * With `problemPattern` only the lines that also match it are kept.
 */
function buildLogCommand({ path, terms, problemPattern = "", ignoreCase = false, scanLines = SCAN_LINES, keepLines = KEEP_LINES }) {
  const file = validateLogPath(path, "Log file");
  if (!file) {
    throw new Error("No log file to read.");
  }
  const wanted = cleanTerms(terms);
  if (wanted.length === 0) {
    throw new Error("Nothing to search the log for.");
  }
  if (problemPattern && problemPattern.includes("'")) {
    throw new Error("The pattern cannot be passed to the PBX.");
  }

  const match = `grep -a -w -F${ignoreCase ? " -i" : ""} ${wanted.map((term) => `-e '${term}'`).join(" ")}`;
  const filter = problemPattern ? ` | grep -a -E${ignoreCase ? " -i" : ""} '${problemPattern}'` : "";
  return [
    `f='${file}'`,
    `[ -e "$f" ] || { echo "pbxmgr: no such file" >&2; exit ${EXIT_MISSING}; }`,
    `[ -r "$f" ] || { echo "pbxmgr: cannot read the file" >&2; exit ${EXIT_UNREADABLE}; }`,
    `tail -n ${Number(scanLines) || SCAN_LINES} "$f" | ${match}${filter} | tail -n ${Number(keepLines) || KEEP_LINES}`
  ].join("; ");
}

function clip(text) {
  const line = String(text);
  return line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH)}...` : line;
}

const ASTERISK_LEVELS = { ERROR: "error", WARNING: "warning", NOTICE: "notice", SECURITY: "notice" };

/** One line of Asterisk's log: "[2026-01-02 10:11:12] WARNING[123][C-0000001] file.c: text". */
function parsePbxLogLine(raw) {
  const text = clip(raw);
  const m = text.match(/^\[([^\]]+)\]\s+([A-Z]+)\[[^\]]*\](?:\[[^\]]*\])?:?\s*(.*)$/);
  if (!m) {
    return { time: "", level: "info", label: "", text };
  }
  let level = ASTERISK_LEVELS[m[2]] || "info";
  // Asterisk files a contact going away under VERBOSE; to whoever is asking why a
  // phone dropped off, it is the line that matters.
  if (level === "info" && /is now Unreachable|Removed contact|[Cc]ontact .* (expired|removed|deleted)/.test(m[3])) {
    level = "warning";
  }
  // And a refused registration under NOTICE, which reads as routine and is not.
  if (level === "notice" && /fail|reject|denied|wrong password|no matching|unreachable|timeout/i.test(m[3])) {
    level = "warning";
  }
  return { time: m[1], level, label: m[2], text: m[3] };
}

const SYSLOG_LEVELS = {
  emerg: "error", alert: "error", crit: "error", err: "error", error: "error",
  warning: "warning", warn: "warning", notice: "notice", info: "info", debug: "info"
};

/**
 * One line of the phones' log. As the README sets rsyslog up, a line reads
 * "2026-01-02T10:11:12-05:00 192.168.1.50 err tag: text". Anything else is shown as
 * it is, with the level guessed from its words.
 */
function parsePhoneLogLine(raw) {
  const text = clip(raw);
  const m = text.match(/^(\S+)\s+(\S+)\s+(emerg|alert|crit|err|error|warning|warn|notice|info|debug)\s+(.*)$/i);
  if (m) {
    const severity = m[3].toLowerCase();
    // 2026-01-02T10:11:12.123456-05:00 as the PBX's clock had it, without the offset.
    const time = m[1].replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d).*$/, "$1 $2");
    return { time, host: m[2], level: SYSLOG_LEVELS[severity], label: severity, text: m[4] };
  }
  const level = /\b(emerg|alert|crit|err|error|fail\w*|denied|refused|rejected|unable)\b/i.test(text)
    ? "error"
    : (/\b(warn\w*|timeout|timed out|unreachable)\b/i.test(text) ? "warning" : "info");
  return { time: "", host: "", level, label: "", text };
}

/**
 * What a log command printed, as something to show. `parseLine` is one of the two
 * parsers above. Never throws: a log that cannot be read is an answer too.
 */
function readLogOutput({ code, stdout = "", stderr = "", truncated = false }, parseLine) {
  if (code === EXIT_MISSING) {
    return { status: "missing", lines: [], more: false, detail: "" };
  }
  if (code === EXIT_UNREADABLE) {
    return { status: "unreadable", lines: [], more: false, detail: "" };
  }
  const lines = String(stdout).split(/\r?\n/).filter((line) => line.trim() !== "").map(parseLine);
  const said = String(stderr).trim();
  if (lines.length === 0 && said) {
    return { status: "failed", lines: [], more: false, detail: said.slice(0, 500) };
  }
  // As many as were asked for means there were probably more, further back.
  return { status: "ok", lines, more: truncated || lines.length >= KEEP_LINES, detail: said.slice(0, 500) };
}

// --- the phone's own web interface ---------------------------------------------------

function entryText(entries, key) {
  const found = (Array.isArray(entries) ? entries : []).find((e) => e && e.key === key);
  return found ? String(found.value == null ? "" : found.value).trim() : "";
}

/**
 * What a phone's config says about its web server. A tag the config does not have is
 * left as the phone's default: served, with the admin pages, over HTTP on port 80.
 */
function findWebSettings(entries) {
  const portText = entryText(entries, "Web_Server_Port");
  const port = /^\d{1,5}$/.test(portText) && Number(portText) >= 1 && Number(portText) <= 65535 ? Number(portText) : null;
  const protocolText = entryText(entries, "Enable_Protocol").toLowerCase();
  return {
    enabled: !/^no$/i.test(entryText(entries, "Enable_Web_Server")),
    admin: !/^no$/i.test(entryText(entries, "Enable_Web_Admin_Access")),
    protocol: protocolText === "https" || protocolText === "http" ? protocolText : "",
    port
  };
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV6 = /^[0-9a-f:]{2,39}$/i;
const HOSTNAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

/**
 * The address of a phone's web interface, or "" when it has none to offer: the phone
 * is not registered (so where it is is not known), its web server is switched off, or
 * the PBX reported something that is not an address.
 */
function buildPhoneWebUrl(web, ip) {
  const settings = web || { enabled: true, admin: true, protocol: "", port: null };
  const host = String(ip || "").trim();
  if (!settings.enabled || !host) {
    return "";
  }
  let authority;
  if (IPV4.test(host) || HOSTNAME.test(host)) {
    authority = host;
  } else if (IPV6.test(host) && host.includes(":")) {
    authority = `[${host}]`;
  } else {
    return "";
  }
  // A config that names the port but not the protocol: 443 is only ever HTTPS.
  const protocol = settings.protocol || (settings.port === 443 ? "https" : "http");
  const usual = protocol === "https" ? 443 : 80;
  const port = settings.port && settings.port !== usual ? `:${settings.port}` : "";
  return `${protocol}://${authority}${port}${settings.admin ? "/admin/advanced" : "/"}`;
}

module.exports = {
  DEFAULT_PBX_LOG_PATH,
  DEFAULT_PHONE_LOG_PATH,
  DEFAULT_ENDPOINT_COMMAND,
  SCAN_LINES,
  KEEP_LINES,
  EXIT_MISSING,
  EXIT_UNREADABLE,
  PBX_PROBLEM_PATTERN,
  PHONE_PROBLEM_PATTERN,
  validateLogPath,
  resolvePbxLogPath,
  resolvePhoneLogPath,
  validateEndpointCommand,
  resolveEndpointCommand,
  buildEndpointCommand,
  macFromFileName,
  pbxLogTerms,
  phoneLogTerms,
  buildLogCommand,
  parsePbxLogLine,
  parsePhoneLogLine,
  readLogOutput,
  findWebSettings,
  buildPhoneWebUrl
};
