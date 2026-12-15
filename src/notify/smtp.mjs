// A dependency-free SMTP client for the email notify plug-in (spec 006,
// FR-616). The repo carries zero runtime dependencies and the plug-in must
// stay that way, so this speaks the submission protocol directly over
// node:net / node:tls: EHLO, STARTTLS when offered, AUTH LOGIN, MAIL FROM,
// RCPT TO, DATA, QUIT — with timeouts, and every protocol error surfaced as
// a rejected promise (the plug-in wrapper turns it into a logged failure).
//
// This is deliberately small: one message, one recipient, one run. If the
// project ever adopts a mail library, swapping it in means replacing the
// sendMail export — the plug-in only sees {host, port, user, pass, to, from,
// subject, text}.

import net from "node:net";
import tls from "node:tls";

const CRLF = "\r\n";

export function sendMail(
  { host, port = 587, user, pass, to, from, subject, text, secure },
  { timeoutMs = 15000 } = {},
) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      err ? reject(err) : resolve(value);
    };
    const timer = setTimeout(
      () => done(new Error(`SMTP: no response from ${host}:${port} within ${timeoutMs}ms`)),
      timeoutMs,
    );

    const useTls = secure !== undefined ? Boolean(secure) : port === 465;
    let socket = useTls
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });
    socket.setTimeout(timeoutMs);
    socket.on("error", (e) => done(new Error(`SMTP: ${e.message}`)));
    socket.on("timeout", () => done(new Error(`SMTP: idle timeout talking to ${host}:${port}`)));

    let buffer = "";
    let upgraded = false;

    // Read one complete SMTP reply. A reply is complete when the buffer ends
    // with a line matching "NNN " (a space, not the "-" of a multi-line
    // continuation). Multi-line replies are kept whole in `text`.
    const readReply = () =>
      new Promise((res) => {
        const onData = (chunk) => {
          buffer += chunk.toString("utf8");
          const m = buffer.match(/(^|\r\n)\d{3} [^\r\n]*\r\n$/);
          if (!m) return; // still streaming; wait for more
          socket.off("data", onData);
          const body = buffer.slice(0, buffer.length - 2); // drop the trailing CRLF
          buffer = "";
          const lines = body.split(CRLF);
          const code = Number(lines[lines.length - 1].slice(0, 3));
          res({ code, text: body });
        };
        socket.on("data", onData);
      });

    const send = (line) => {
      socket.write(line + CRLF);
    };

    const expect = async (codes, what) => {
      const reply = await readReply();
      if (!codes.includes(reply.code)) {
        throw new Error(`SMTP: ${what} — expected ${codes.join("/")}, got ${reply.code} ${reply.text}`);
      }
      return reply;
    };

    const run = async () => {
      await expect([220], "greeting");

      send("EHLO notify.spec-driven-delivery");
      const ehlo = await expect([250], "EHLO");

      // STARTTLS when the server offers it and we are not already on TLS.
      // RFC 3207: after the upgrade there is NO new greeting — the client
      // sends EHLO again on the TLS stream.
      if (!useTls && /STARTTLS/i.test(ehlo.text)) {
        send("STARTTLS");
        await expect([220], "STARTTLS");
        const plain = socket;
        plain.removeAllListeners("data");
        socket = tls.connect({ socket: plain, servername: host, rejectUnauthorized: true });
        socket.setTimeout(timeoutMs);
        socket.on("error", (e) => done(new Error(`SMTP: TLS ${e.message}`)));
        upgraded = true;
        buffer = "";
        send("EHLO notify.spec-driven-delivery");
        await expect([250], "EHLO after TLS");
      }

      if (user != null && user !== "") {
        send("AUTH LOGIN");
        await expect([334], "AUTH LOGIN challenge");
        send(Buffer.from(String(user)).toString("base64"));
        await expect([334], "AUTH LOGIN user challenge");
        send(Buffer.from(String(pass ?? "")).toString("base64"));
        await expect([235], "AUTH LOGIN");
      }

      send(`MAIL FROM:<${from}>`);
      await expect([250], "MAIL FROM");
      send(`RCPT TO:<${to}>`);
      await expect([250, 251], "RCPT TO");
      send("DATA");
      await expect([354], "DATA");

      const headers = [
        `From: ${from}`,
        `To: ${to}`,
        `Subject: ${JSON.stringify(String(subject)).slice(1, -1)}`,
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "",
        String(text ?? ""),
        ".",
      ];
      send(headers.join(CRLF));
      await expect([250], "message acceptance");

      send("QUIT");
      // QUIT's reply may never come before we hang up; do not wait for it.
      done(null, { to, subject, via: upgraded ? "smtp+starttls" : useTls ? "smtps" : "smtp" });
    };

    run().catch(done);
  });
}
