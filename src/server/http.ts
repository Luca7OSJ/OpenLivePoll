import type { Request, Response } from "express";
import { z } from "zod";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "./auth";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const identifier = z.uuid();
export const readId = (id: string | string[] | undefined) => {
  const result = identifier.safeParse(id);
  if (!result.success) throw new HttpError(404, "Dieser Eintrag wurde nicht gefunden.");
  return result.data;
};

export async function hostId(req: Request) {
  const login = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!login?.user.emailVerified) throw new HttpError(401, "Melde dich mit einem bestätigten Konto an.");
  return login.user.id;
}

export function handleError(error: unknown, _req: Request, res: Response, next: (error?: unknown) => void) {
  if (res.headersSent) { next(error); return; }
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: "Prüfe deine Eingaben und versuche es erneut." });
    return;
  }
  if (typeof error === "object" && error !== null && "status" in error && (error.status === 400 || error.status === 413)) {
    res.status(error.status).json({ error: "Die Anfrage ist ungültig oder zu groß." });
    return;
  }
  console.error("Request failed", error instanceof Error ? error.name : "Unknown error");
  res.status(500).json({ error: "Ein Serverfehler ist aufgetreten. Versuche es erneut." });
}
