import http from "node:http";
import { SMTPServer } from "smtp-server";

const messages = [];
const smtpPort = Number(process.env.TEST_SMTP_PORT ?? 11025);
const inboxPort = Number(process.env.TEST_INBOX_PORT ?? 18025);
const smtp = new SMTPServer({
  disabledCommands: ["STARTTLS", "AUTH"],
  authOptional: true,
  onData(stream, session, done) {
    const chunks = [];
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("end", () => {
      const body = Buffer.concat(chunks).toString().replace(/=\r?\n/g, "").replace(/=3D/g, "=");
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
  const matching = messages.filter((entry) => entry.recipients.includes(email));
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(matching.map(({ body }) => body)));
}).listen(inboxPort, "127.0.0.1");
