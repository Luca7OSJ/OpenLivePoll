import type { Response } from "express";
import type { Viewer } from "../shared/model";
import { HttpError } from "./http";

type Client = { response: Response; viewer: Viewer };
type Channel = "all" | "hosts" | "host";
const rooms = new Map<string, Set<Client>>();
const pending = new Map<string, { event: Channel; timer: NodeJS.Timeout }>();
let connections = 0;
let closing = false;

export function notify(room: string, channel: Channel = "all") {
  const current = pending.get(room);
  if (current) {
    if (channel === "all" || current.event === "host") current.event = channel;
    return;
  }
  if (!rooms.has(room)) return;
  const event = {
    event: channel,
    timer: setTimeout(() => {
      pending.delete(room);
      for (const client of rooms.get(room) ?? []) {
        const { response, viewer } = client;
        if (event.event === "host" && viewer !== "host" && viewer !== "moderator") continue;
        if (event.event === "hosts" && viewer === "guest") continue;
        if (!response.write("event: change\ndata: {}\n\n")) response.end();
      }
    }, 100),
  };
  pending.set(room, event);
}

export function subscribe(room: string, viewer: Viewer, response: Response) {
  if (closing) throw new HttpError(503, "Der Live-Kanal startet neu.");
  const clients = rooms.get(room) ?? new Set<Client>();
  if (clients.size >= 400 || connections >= 2000) throw new HttpError(503, "Der Live-Kanal ist gerade ausgelastet.");
  const client = { response, viewer };
  clients.add(client);
  rooms.set(room, clients);
  connections++;
  const heartbeat = setInterval(() => {
    if (!response.write(": heartbeat\n\n")) response.end();
  }, 15000);
  response.once("close", () => {
    clearInterval(heartbeat);
    connections--;
    clients.delete(client);
    if (!clients.size) rooms.delete(room);
  });
  response.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform" });
  response.flushHeaders();
  response.write("retry: 1500\n\n");
}

export function closeStreams() {
  closing = true;
  for (const { timer } of pending.values()) clearTimeout(timer);
  pending.clear();
  for (const clients of rooms.values()) for (const { response } of clients) response.end();
}
