// R: FR-616
// Spec 006 notification plug-ins: a spec run can tell a human "question X needs
// you", "spec approved" and "approval refused: <blockers>" through configured
// plug-ins. None are required; the default is none. Every transport is
// injected, so no test touches the network. The red for this file is its own
// absence: src/notify/index.mjs does not exist yet.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadNotifyConfig,
  buildPlugins,
  createNotifier,
  formatMessage,
  loadNodemailer,
} from "../src/notify/index.mjs";

// -- fake transports: every network touch in these tests goes through one ----
const fakeTransports = () => {
  const written = [];
  const fetched = [];
  const mailed = [];
  const logged = [];
  return {
    written,
    fetched,
    mailed,
    logged,
    transports: {
      stdout: { write: (s) => written.push(String(s)) },
      fetch: async (url, init) => {
        fetched.push({ url, init });
        return { ok: true, status: 200 };
      },
      sendMail: async (options) => {
        mailed.push(options);
        return { messageId: "<fake>" };
      },
      log: { error: (...a) => logged.push(a.map(String).join(" ")) },
    },
  };
};

const questionPayload = { id: "Q-3", text: "Which store owns the data?", spec: "007-x" };

describe("FR-616 — notification plug-ins", () => {
  let env;
  beforeEach(() => {
    env = { ...process.env };
    process.env.SPEC_NOTIFY_SMTP_HOST = "smtp.test.internal";
    process.env.SPEC_NOTIFY_SMTP_USER = "notify-user";
    process.env.SPEC_NOTIFY_SMTP_PASS = "notify-pass";
  });
  afterEach(() => {
    process.env = env;
  });

  describe("the three events reach a human in words", () => {
    it("a question event says the question needs you", () => {
      const m = formatMessage("question", questionPayload);
      expect(m.subject).toMatch(/needs you/);
      expect(m.text).toContain("Which store owns the data?");
      expect(m.text).toContain("007-x");
    });
    it("an approval event says the spec was approved", () => {
      const m = formatMessage("spec-approved", { spec: "007-x" });
      expect(m.subject + " " + m.text).toMatch(/approved/i);
    });
    it("a refusal event names every blocker", () => {
      const m = formatMessage("approval-refused", {
        spec: "007-x",
        blockers: ["forced question 4 unanswered", "no stack map"],
      });
      expect(m.subject + " " + m.text).toMatch(/refused/i);
      expect(m.text).toContain("forced question 4 unanswered");
      expect(m.text).toContain("no stack map");
    });
    it("an unknown event still delivers, naming itself", () => {
      const m = formatMessage("something-new", { a: 1 });
      expect(m.subject + " " + m.text).toContain("something-new");
    });
  });

  describe("the four plug-ins", () => {
    it("stdout writes the message", async () => {
      const f = fakeTransports();
      const notifier = createNotifier({
        plugins: buildPlugins([{ type: "stdout" }], f.transports),
      });
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 1, failed: 0 });
      expect(f.written.join("\n")).toContain("needs you");
      expect(f.written.join("\n")).toContain("Which store owns the data?");
    });

    it("webhook POSTs the event as JSON", async () => {
      const f = fakeTransports();
      const notifier = createNotifier({
        plugins: buildPlugins(
          [{ type: "webhook", url: "https://hooks.test.internal/in" }],
          f.transports,
        ),
      });
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 1, failed: 0 });
      expect(f.fetched).toHaveLength(1);
      expect(f.fetched[0].url).toBe("https://hooks.test.internal/in");
      const body = JSON.parse(f.fetched[0].init.body);
      expect(body.event).toBe("question");
      expect(body.payload.id).toBe("Q-3");
      expect(body.subject).toContain("needs you");
      expect(body.text).toContain("Which store owns the data?");
    });

    it("slack POSTs Slack's own shape", async () => {
      const f = fakeTransports();
      const notifier = createNotifier({
        plugins: buildPlugins(
          [{ type: "slack", url: "https://hooks.slack.test/services/T0/B0/x" }],
          f.transports,
        ),
      });
      const r = await notifier.notify("spec-approved", { spec: "007-x" });
      expect(r).toMatchObject({ sent: 1, failed: 0 });
      expect(f.fetched[0].url).toBe("https://hooks.slack.test/services/T0/B0/x");
      const body = JSON.parse(f.fetched[0].init.body);
      expect(typeof body.text).toBe("string");
      expect(body.text).toMatch(/approved/i);
    });

    it("email resolves host/user/pass from the ENV NAMES the config gives", async () => {
      const f = fakeTransports();
      const config = {
        type: "email",
        to: "ops@test.internal",
        from: "spec-runner@test.internal",
        hostEnv: "SPEC_NOTIFY_SMTP_HOST",
        userEnv: "SPEC_NOTIFY_SMTP_USER",
        passEnv: "SPEC_NOTIFY_SMTP_PASS",
      };
      const notifier = createNotifier({ plugins: buildPlugins([config], f.transports) });
      const r = await notifier.notify("approval-refused", {
        spec: "007-x",
        blockers: ["floor not satisfied"],
      });
      expect(r).toMatchObject({ sent: 1, failed: 0 });
      expect(f.mailed).toHaveLength(1);
      expect(f.mailed[0]).toMatchObject({
        host: "smtp.test.internal",
        user: "notify-user",
        pass: "notify-pass",
        to: "ops@test.internal",
        from: "spec-runner@test.internal",
      });
      expect(f.mailed[0].text).toContain("floor not satisfied");
      // the config carries env NAMES only — no literal host/user/pass values
      expect(config).not.toHaveProperty("host");
      expect(config).not.toHaveProperty("user");
      expect(config).not.toHaveProperty("pass");
    });
  });

  describe("the default is none", () => {
    it("an empty config notifies nothing and fails nothing", async () => {
      const f = fakeTransports();
      const notifier = createNotifier({ plugins: buildPlugins([], f.transports) });
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 0, failed: 0 });
      expect(f.written).toHaveLength(0);
      expect(f.fetched).toHaveLength(0);
      expect(f.mailed).toHaveLength(0);
    });
  });

  describe("one failing plug-in never blocks the others or the run", () => {
    it("a bad URL is logged, not thrown, and the next plug-in still delivers", async () => {
      const f = fakeTransports();
      const notifier = createNotifier({
        plugins: buildPlugins(
          [
            { type: "webhook", url: "not a url at all" },
            { type: "stdout" },
          ],
          f.transports,
        ),
      });
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 1, failed: 1 });
      expect(f.logged.join("\n")).toMatch(/webhook/i);
      expect(f.written.join("\n")).toContain("needs you");
    });

    it("a rejecting fetch is logged, not thrown", async () => {
      const f = fakeTransports();
      const transports = {
        ...f.transports,
        fetch: async () => {
          throw new Error("ECONNREFUSED");
        },
      };
      const notifier = createNotifier({
        plugins: buildPlugins(
          [
            { type: "webhook", url: "https://hooks.test.internal/in" },
            { type: "stdout" },
          ],
          transports,
        ),
      });
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 1, failed: 1 });
      expect(f.logged.join("\n")).toMatch(/webhook.*failed/); // FR-655: never the error body
      expect(f.logged.join("\n")).not.toMatch(/ECONNREFUSED/);
      expect(f.written.join("\n")).toContain("needs you");
    });

    it("an SMTP error is logged, not thrown", async () => {
      const f = fakeTransports();
      const transports = {
        ...f.transports,
        sendMail: async () => {
          throw new Error("EAUTH: invalid credentials");
        },
      };
      const notifier = createNotifier({
        plugins: buildPlugins(
          [
            {
              type: "email",
              to: "ops@test.internal",
              from: "spec-runner@test.internal",
              hostEnv: "SPEC_NOTIFY_SMTP_HOST",
              userEnv: "SPEC_NOTIFY_SMTP_USER",
              passEnv: "SPEC_NOTIFY_SMTP_PASS",
            },
            { type: "stdout" },
          ],
          transports,
        ),
      });
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 1, failed: 1 });
      expect(f.logged.join("\n")).toMatch(/EAUTH/);
      expect(f.written.join("\n")).toContain("needs you");
    });

    it("a missing env variable fails that plug-in only", async () => {
      delete process.env.SPEC_NOTIFY_SMTP_PASS;
      const f = fakeTransports();
      const notifier = createNotifier({
        plugins: buildPlugins(
          [
            {
              type: "email",
              to: "ops@test.internal",
              from: "spec-runner@test.internal",
              hostEnv: "SPEC_NOTIFY_SMTP_HOST",
              userEnv: "SPEC_NOTIFY_SMTP_USER",
              passEnv: "SPEC_NOTIFY_SMTP_PASS",
            },
            { type: "stdout" },
          ],
          f.transports,
        ),
      });
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 1, failed: 1 });
      expect(f.logged.join("\n")).toMatch(/SPEC_NOTIFY_SMTP_PASS/);
      expect(f.written.join("\n")).toContain("needs you");
    });

    it("an unknown plug-in type is logged, not thrown", async () => {
      const f = fakeTransports();
      const notifier = createNotifier({
        plugins: buildPlugins(
          [
            { type: "carrier-pigeon" },
            { type: "stdout" },
          ],
          f.transports,
        ),
      });
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 1, failed: 1 });
      expect(f.logged.join("\n")).toMatch(/carrier-pigeon/);
      expect(f.written.join("\n")).toContain("needs you");
    });
  });

  describe("FR-616 — email rides on nodemailer, an OPTIONAL dependency", () => {
    const emailConfig = {
      type: "email",
      to: "ops@test.internal",
      from: "spec-runner@test.internal",
      hostEnv: "SPEC_NOTIFY_SMTP_HOST",
      userEnv: "SPEC_NOTIFY_SMTP_USER",
      passEnv: "SPEC_NOTIFY_SMTP_PASS",
    };

    it("loads nodemailer through a dynamic import when installed", async () => {
      const mod = await loadNodemailer();
      expect(typeof mod.createTransport).toBe("function");
    });

    it("a mailer loaded dynamically is used to send", async () => {
      const f = fakeTransports();
      const mailed = [];
      // No injected sendMail here: this test is about the loadMail path.
      const transports = {
        stdout: f.transports.stdout,
        fetch: f.transports.fetch,
        log: f.transports.log,
        loadMail: async () => ({
          createTransport: () => ({
            sendMail: async (options) => {
              mailed.push(options);
              return { messageId: "<fake>" };
            },
          }),
        }),
      };
      const notifier = createNotifier({
        plugins: buildPlugins([emailConfig], transports),
      });
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 1, failed: 0 });
      expect(mailed).toHaveLength(1);
      expect(mailed[0]).toMatchObject({
        host: "smtp.test.internal",
        user: "notify-user",
        pass: "notify-pass",
        to: "ops@test.internal",
      });
      expect(mailed[0].text).toContain("Which store owns the data?");
    });

    it("missing nodemailer: the plug-in logs 'install nodemailer', is skipped, others run", async () => {
      const f = fakeTransports();
      // No injected sendMail: the loadMail path must fail as if nodemailer
      // were not installed.
      const transports = {
        stdout: f.transports.stdout,
        fetch: f.transports.fetch,
        log: f.transports.log,
        loadMail: async () => {
          const e = new Error("Cannot find package 'nodemailer'");
          e.code = "ERR_MODULE_NOT_FOUND";
          throw e;
        },
      };
      const notifier = createNotifier({
        plugins: buildPlugins(
          [emailConfig, { type: "stdout" }],
          transports,
        ),
      });
      // A throw out of notify() would reject this await and fail the test.
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 1, failed: 1 });
      expect(f.logged.join("\n")).toMatch(/install nodemailer/i);
      expect(f.written.join("\n")).toContain("needs you");
    });

    it("a non-SPEC_ env name is refused: logged, skipped, others run, never throws", async () => {
      // spec.config.json lives in the repo, so a PR can edit it — a config
      // could otherwise name AWS_SECRET_ACCESS_KEY as passEnv. Only
      // /^SPEC_[A-Z0-9_]+$/ env names are allowed (the #56 rule).
      const f = fakeTransports();
      const mailed = [];
      const transports = {
        stdout: f.transports.stdout,
        fetch: f.transports.fetch,
        log: f.transports.log,
        sendMail: async (options) => {
          mailed.push(options);
        },
      };
      const notifier = createNotifier({
        plugins: buildPlugins(
          [
            {
              type: "email",
              to: "ops@test.internal",
              from: "spec-runner@test.internal",
              hostEnv: "AWS_SECRET_ACCESS_KEY", // no SPEC_ prefix — refused
              userEnv: "SPEC_NOTIFY_SMTP_USER",
              passEnv: "SPEC_NOTIFY_SMTP_PASS",
            },
            { type: "stdout" },
          ],
          transports,
        ),
      });
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 1, failed: 1 });
      expect(mailed).toHaveLength(0); // refused BEFORE any send
      expect(f.logged.join("\n")).toMatch(/SPEC_[A-Z0-9_]+/);
      expect(f.written.join("\n")).toContain("needs you");
    });

    it("every one of hostEnv, userEnv, passEnv and portEnv is checked", async () => {
      for (const field of ["hostEnv", "userEnv", "passEnv", "portEnv"]) {
        const f = fakeTransports();
        const mailed = [];
        const transports = {
          stdout: f.transports.stdout,
          fetch: f.transports.fetch,
          log: f.transports.log,
          sendMail: async (options) => {
            mailed.push(options);
          },
        };
        const cfg = {
          type: "email",
          to: "ops@test.internal",
          from: "spec-runner@test.internal",
          hostEnv: "SPEC_NOTIFY_SMTP_HOST",
          userEnv: "SPEC_NOTIFY_SMTP_USER",
          passEnv: "SPEC_NOTIFY_SMTP_PASS",
          [field]: "lowercase-and-dashes", // invalid in whichever field it sits
        };
        const notifier = createNotifier({ plugins: buildPlugins([cfg], transports) });
        const r = await notifier.notify("question", questionPayload);
        expect(r, `${field} should be refused`).toMatchObject({ sent: 0, failed: 1 });
        expect(mailed, `${field} should refuse before sending`).toHaveLength(0);
        expect(f.logged.join("\n"), `${field} should log the rule`).toMatch(/SPEC_[A-Z0-9_]+/);
      }
    });

    it("a valid SPEC_ name passes the check", async () => {
      const f = fakeTransports();
      const mailed = [];
      const transports = {
        stdout: f.transports.stdout,
        fetch: f.transports.fetch,
        log: f.transports.log,
        sendMail: async (options) => {
          mailed.push(options);
        },
      };
      const cfg = { ...emailConfig, portEnv: "SPEC_NOTIFY_SMTP_PORT" };
      const notifier = createNotifier({ plugins: buildPlugins([cfg], transports) });
      const r = await notifier.notify("question", questionPayload);
      expect(r).toMatchObject({ sent: 1, failed: 0 });
      expect(mailed).toHaveLength(1);
      expect(mailed[0].port).toBe(587); // SPEC_NOTIFY_SMTP_PORT unset -> the default
    });
  });

  describe("the config key", () => {
    let dir;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "notify-cfg-"));
    });
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it("reads notify: [{type, ...}] from spec.config.json", () => {
      const file = join(dir, "spec.config.json");
      writeFileSync(
        file,
        JSON.stringify({ notify: [{ type: "stdout" }, { type: "webhook", url: "https://x.test/in" }] }),
      );
      const cfg = loadNotifyConfig(file);
      expect(cfg).toHaveLength(2);
      expect(cfg[0]).toMatchObject({ type: "stdout" });
      expect(cfg[1]).toMatchObject({ type: "webhook", url: "https://x.test/in" });
    });

    it("a missing file means no plug-ins, not an error", () => {
      expect(loadNotifyConfig(join(dir, "absent.config.json"))).toEqual([]);
    });

    it("a malformed notify key means no plug-ins, not an error", () => {
      const file = join(dir, "spec.config.json");
      writeFileSync(file, JSON.stringify({ notify: "stdout please" }));
      expect(loadNotifyConfig(file)).toEqual([]);
      writeFileSync(file, "{ not json");
      expect(loadNotifyConfig(file)).toEqual([]);
    });
  });
});
