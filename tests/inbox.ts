import { expect } from "@playwright/test";

const inbox = `http://127.0.0.1:${process.env.TEST_INBOX_PORT ?? "18025"}`;
const address = (email: string) => `${inbox}/?email=${encodeURIComponent(email)}`;

export async function messagesFor(email: string) {
  return await (await fetch(address(email))).json() as string[];
}

export async function htmlMessagesFor(email: string) {
  return await (await fetch(`${address(email)}&html`)).json() as string[];
}

export async function rejectMail(email: string, reject: boolean) {
  await fetch(address(email), { method: reject ? "PUT" : "DELETE" });
}

export async function newestLink(email: string, operation: string) {
  let link: string | undefined;
  await expect.poll(async () => {
    link = (await messagesFor(email)).flatMap((message) => message.match(/https?:\/\/[^\s]+/g) ?? [])
      .filter((url) => new URL(url).pathname.includes(operation)).at(-1);
    return Boolean(link);
  }).toBe(true);
  return link!;
}
