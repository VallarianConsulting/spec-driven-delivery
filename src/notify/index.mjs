// Notification plug-ins (spec 006, FR-616 — Kira-prime, 2026-12-15).
//
// A spec run can tell a human three things through configured plug-ins:
//   "question X needs you"   — event "question"
//   "spec approved"          — event "spec-approved"
//   "approval refused: ..."  — event "approval-refused"
// None are required; the default is none. Plug-ins are configured in
// spec.config.json under the key `notify: [{type, ...}]`:
//   {type: "stdout"}
//   {type: "webhook", url: "https://..."}          — POSTs the event as JSON
//   {type: "slack",   url: "https://hooks..." }    — POSTs Slack's own shape
//   {type: "email", to, from, hostEnv, userEnv, passEnv, portEnv?}
//     — SMTP host/user/pass are ENV NAMES; the config never carries values.
//
// One failing plug-in never blocks the others or the run: every delivery is
// wrapped, the failure is logged, and notify() returns a summary instead of
// throwing. Every transport is injected (the second argument of buildPlugins),
// so tests touch no network; the defaults are process.stdout, global fetch,
// nodemailer (an OPTIONAL dependency, loaded by dynamic import — when it is
// absent the email plug-in logs "install nodemailer to enable email" and is
// skipped while the others run), and console.error.

import { dirname, basename } from "node:path";
import { loadConfig } from "../config/load.mjs";

// nodemailer is an optional dependency (Kira-prime, 2026-12-15): a
// hand-written SMTP client is ours to maintain forever; nodemailer isn't.
// The dynamic import keeps the repo installable without it — and tests keep
// the transport injectable, so no test needs the package at all.
export async function loadNodemailer() {
  return import("nodemailer");
}
const isMissingModule = (e) =>
  e?.code === "ERR_MODULE_NOT_FOUND" || /Cannot find (package|module)/i.test(String(e?.message ?? e));

// -- the message -----------------------------------------------------------------------
// The words a human receives. Unknown events still deliver, naming themselves —
// a notification is never lost because the event list grew.
export function formatMessage(event, payload) {
  const p = payload && typeof payload === "object" ? payload : {};
  switch (event) {
    case "question": {
      const id = p.id != null ? String(p.id) : "?";
      const spec = p.spec != null && p.spec !== "" ? ` (spec ${p.spec})` : "";
      return {
        subject: `Question ${id} needs you${spec}`,
        text: `${p.text != null ? String(p.text) : "(no text recorded)"}${spec}`,
      };
    }
    case "spec-approved": {
      const spec = p.spec != null && p.spec !== "" ? ` ${p.spec}` : "";
      return { subject: `Spec${spec} approved`, text: `Spec${spec} approved.` };
    }
    case "approval-refused": {
      const spec = p.spec != null && p.spec !== "" ? ` ${p.spec}` : "";
      const blockers = Array.isArray(p.blockers) ? p.blockers.map(String) : [];
      const list = blockers.length ? ` — blockers: ${blockers.join("; ")}` : "";
      return {
        subject: `Approval refused${spec}${list}`,
        text: `Approval refused${spec}.${list ? `${list}.` : ""}`,
      };
    }
    default:
      return {
        subject: `Notification: ${event}`,
        text: JSON.stringify(payload ?? {}),
      };
  }
}

// -- the config --------------------------------------------------------------------------
// spec.config.json key `notify: [{type, ...}]`. A missing file, malformed JSON or
// a malformed notify key all mean NO plug-ins — the default is none, and a
// broken config must not take the spec run down with it.
export function loadNotifyConfig(path) {
  // The same loader as everything else (spec 009 FR-902). A wrong file means no plug-ins here: the command itself is
  // refused with the full list of problems before it gets this far, and a notifier must never take a run down.
  const r = loadConfig(dirname(path), { env: process.env, file: basename(path) });
  return r.ok && Array.isArray(r.config.notify) ? r.config.notify : [];
}

// -- the plug-ins ------------------------------------------------------------------------
// Each entry becomes {type, send(ctx)}; send receives {event, payload, message}
// and THROWS on failure — the wrapper below turns the throw into a logged
// failure, so no plug-in can escape notify().
function buildOne(entry, transports) {
  const type = entry?.type;
  const stdout = () => transports.stdout ?? process.stdout;
  const fetch = () => transports.fetch ?? globalThis.fetch;
  const sendMail = () => transports.sendMail ?? null; // an injected fake wins over nodemailer
  const post = async (url, body) => {
    const res = await fetch()(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(POST_TIMEOUT_MS),
    });
    if (res && res.ok === false) throw new Error(`HTTP ${res.status}`);
    return res;
  };

  switch (type) {
    case "stdout":
      return {
        type,
        send: ({ message }) => {
          stdout().write(`[notify] ${message.subject}: ${message.text}\n`);
        },
      };
    case "webhook":
      return {
        type,
        send: async ({ event, payload, message }) => {
          new URL(String(entry.url)); // a bad URL fails HERE, inside the wrapper
          await post(String(entry.url), {
            event,
            payload,
            subject: message.subject,
            text: message.text,
          });
        },
      };
    case "slack":
      return {
        type,
        send: async ({ message }) => {
          new URL(String(entry.url));
          await post(String(entry.url), { text: `${message.subject}: ${message.text}` });
        },
      };
    case "email": {
      return {
        type,
        send: async ({ message }) => {
          // spec.config.json lives in the repo, so a PR can edit it: a config
          // could otherwise name AWS_SECRET_ACCESS_KEY as passEnv and ship
          // that secret to the SMTP host. Only SPEC_-prefixed env names are
          // allowed — the same rule #56 gave model.mjs (Kira-prime, 2026-12-15).
          const ENV_NAME_RE = /^SPEC_[A-Z0-9_]+$/;
          const envName = (name) => {
            const key = entry[name];
            if (!key) throw new Error(`email: config lacks "${name}"`);
            if (!ENV_NAME_RE.test(key)) {
              throw new Error(
                `email: ${name} "${key}" must match /^SPEC_[A-Z0-9_]+$/ (e.g. SPEC_NOTIFY_SMTP_HOST) — spec.config.json is repo-editable, so only SPEC_-prefixed env names are allowed`,
              );
            }
            const value = process.env[key];
            if (value == null || value === "") {
              throw new Error(`email: environment variable ${key} (from ${name}) is not set`);
            }
            return value;
          };
          if (entry.portEnv != null && !ENV_NAME_RE.test(String(entry.portEnv))) {
            throw new Error(
              `email: portEnv "${entry.portEnv}" must match /^SPEC_[A-Z0-9_]+$/ (e.g. SPEC_NOTIFY_SMTP_PORT) — spec.config.json is repo-editable, so only SPEC_-prefixed env names are allowed`,
            );
          }
          const options = {
            host: envName("hostEnv"),
            port: entry.portEnv ? Number(process.env[entry.portEnv] || 587) : 587,
            user: envName("userEnv"),
            pass: envName("passEnv"),
            to: String(entry.to),
            from: String(entry.from),
            subject: message.subject,
            text: message.text,
          };
          // An injected transport wins (the tests); otherwise nodemailer, by
          // dynamic import, and only if it is actually installed.
          const injected = sendMail();
          if (injected) {
            await injected(options);
            return;
          }
          const load = transports.loadMail ?? loadNodemailer;
          let mailer;
          try {
            mailer = await load();
          } catch (e) {
            if (isMissingModule(e)) {
              throw new Error("email: install nodemailer to enable email (npm i nodemailer)");
            }
            throw e;
          }
          const { host, port, user, pass } = options;
          const transport = mailer.createTransport({
            host,
            port,
            secure: port === 465,
            auth: { user, pass },
          });
          // The full options go to sendMail: nodemailer reads host/port/auth
          // per message as overrides and ignores what it does not know, and
          // the injected test transports assert on exactly this shape.
          await transport.sendMail(options);
        },
      };
    }
    default:
      return {
        type: String(type),
        send: () => {
          throw new Error(`unknown notify plug-in type: ${type}`);
        },
      };
  }
}

// buildPlugins(configList, transports?) — the wrapper is the contract: a plug-in
// that throws is logged (via the injected log transport) and reported as
// failed; it never throws out to the caller and never stops the next plug-in.
const POST_TIMEOUT_MS = 10_000;
// A failure log carries the HTTP status only: an error body or message can echo
// the webhook URL (a secret) or the remote's reply.
const safeReason = (e, type) => (type !== "webhook" && type !== "slack" ? (e?.message ?? String(e)) : /^HTTP \d{3}$/.test(String(e?.message)) ? e.message : e?.name === "TimeoutError" ? "timed out" : "delivery failed");
export function buildPlugins(configList, transports = {}) {
  const log = transports.log ?? console;
  const list = Array.isArray(configList) ? configList : [];
  return list.map((entry) => {
    const plugin = buildOne(entry, transports);
    return {
      type: plugin.type,
      send: (ctx) => {
        try {
          plugin.send(ctx); // sync throw or a rejected promise — both are caught below
          return true;
        } catch (e) {
          log.error?.(`notify plug-in "${plugin.type}" failed: ${safeReason(e, plugin.type)}`);
          return false;
        }
      },
      // async plug-ins reject; the notifier awaits send() and treats a
      // rejection the same way the wrapper treats a sync throw.
      sendAsync: (ctx) =>
        Promise.resolve()
          .then(() => plugin.send(ctx))
          .then(
            () => true,
            (e) => {
              log.error?.(`notify plug-in "${plugin.type}" failed: ${safeReason(e, plugin.type)}`);
              return false;
            },
          ),
    };
  });
}

// -- the interface ------------------------------------------------------------------------
// createNotifier({plugins, log?}) -> { notify(event, payload) -> Promise }.
// notify() NEVER throws: it delivers through every plug-in, logs each failure,
// and returns {sent, failed, errors}. The spec run keeps running.
export function createNotifier({ plugins = [], log = console } = {}) {
  return {
    async notify(event, payload) {
      const message = formatMessage(event, payload);
      const ctx = { event, payload, message };
      let sent = 0;
      const errors = [];
      for (const p of plugins) {
        let ok;
        try {
          ok = await (typeof p.sendAsync === "function" ? p.sendAsync(ctx) : p.send(ctx));
        } catch (e) {
          log.error?.(`notify plug-in "${p.type}" failed: ${safeReason(e, p.type)}`);
          ok = false;
        }
        if (ok === false) errors.push(`plug-in "${p.type}" failed`);
        else sent++;
      }
      return { sent, failed: errors.length, errors };
    },
  };
}
