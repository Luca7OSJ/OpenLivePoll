import http from "node:http";
import { SMTPServer } from "smtp-server";

const messages = [];
const rejected = new Set();
const smtpPort = Number(process.env.TEST_SMTP_PORT ?? 11025);
const inboxPort = Number(process.env.TEST_INBOX_PORT ?? 18025);
const smtp = new SMTPServer({
  disabledCommands: ["STARTTLS", "AUTH"],
  authOptional: true,
  onRcptTo({ address }, _session, done) {
    done(rejected.has(address.toLowerCase()) ? Object.assign(new Error("Mailbox unavailable"), { responseCode: 550 }) : undefined);
  },
  onData(stream, session, done) {
    const chunks = [];
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("end", () => {
      const body = Buffer.from(Buffer.concat(chunks).toString("latin1").replace(/=\r?\n/g, "")
        .replace(/=([0-9A-F]{2})/g, (_match, hex) => String.fromCharCode(parseInt(hex, 16))), "latin1").toString();
      const recipients = session.envelope.rcptTo.map(({ address }) => address.toLowerCase());
      messages.push({ body, recipients });
      done();
    });
    stream.on("error", done);
  },
});
smtp.listen(smtpPort, "127.0.0.1");
http.createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  const email = url.searchParams.get("email");
  if (request.method === "PUT") rejected.add(email);
  if (request.method === "DELETE") rejected.delete(email);
  const matching = messages.filter((entry) => entry.recipients.includes(email));
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(matching.map(({ body }) => body)));
}).listen(inboxPort, "127.0.0.1");
