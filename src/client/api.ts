import { createAuthClient } from "better-auth/react";
import { useEffect, useState } from "react";

export const authClient = createAuthClient();

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function readResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, body?.error ?? "Die Verbindung ist fehlgeschlagen.");
  }
  return response.status === 204 ? undefined as T : response.json();
}

export async function api<T = void>(path: string, method = "GET", data?: unknown, signal?: AbortSignal, headers?: Record<string, string>): Promise<T> {
  const request = await fetch(`/api${path}`, {
    method,
    headers: data === undefined ? headers : { "Content-Type": "application/json", ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal,
  });
  return readResponse<T>(request);
}

export async function uploadImage(file: File, signal: AbortSignal) {
  const response = await fetch("/api/images", {
    method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file, signal,
  });
  return readResponse<{ id: string }>(response);
}

export async function uploadAudio(file: File, signal: AbortSignal) {
  const response = await fetch("/api/audio", {
    method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file, signal,
  });
  return readResponse<{ id: string }>(response);
}

export async function uploadImageBatch(images: Blob[], signal: AbortSignal) {
  const body = new FormData();
  for (const image of images) body.append("images", image, "slide.jpg");
  const response = await fetch("/api/images/batch", { method: "POST", body, signal });
  return readResponse<{ id: string }[]>(response);
}

export function message(error: unknown) {
  return error instanceof ApiError ? error.message : "Die Verbindung ist fehlgeschlagen. Versuche es erneut.";
}

export function useResource<T>(path: string | null, revision?: number): { data?: T; error?: string } {
  const [resource, setResource] = useState<{ path: string; data?: T; error?: string }>();
  useEffect(() => {
    if (path === null) return;
    const controller = new AbortController();
    api<T>(path, "GET", undefined, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResource({ path, data }); },
      (error) => { if (!controller.signal.aborted) setResource({ path, error: message(error) }); },
    );
    return () => controller.abort();
  }, [path, revision]);
  return resource?.path === path ? resource : {};
}
