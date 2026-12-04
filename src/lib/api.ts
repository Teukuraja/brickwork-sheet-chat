import { toast } from "sonner";

export const AUTH_TOKEN_KEY = "rapi.authToken";

export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(AUTH_TOKEN_KEY);
}

export function setAuthToken(token: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(AUTH_TOKEN_KEY, token);
}

export function clearAuthToken() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(AUTH_TOKEN_KEY);
}

let sessionExpiredNotified = false;

export function handleUnauthorizedSession() {
  clearAuthToken();
  if (!sessionExpiredNotified) {
    sessionExpiredNotified = true;
    toast.error("Sesi berakhir, silakan masuk kembali");
    window.setTimeout(() => {
      sessionExpiredNotified = false;
    }, 3000);
  }
  if (typeof window !== "undefined" && window.location.pathname !== "/auth") {
    window.location.replace("/auth");
  }
}

export type ApiFetchOptions = RequestInit & {
  skipAuthRedirect?: boolean;
};

export async function apiFetch<T = unknown>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const { skipAuthRedirect = false, headers: rawHeaders, ...rest } = options;
  const headers = new Headers(rawHeaders);

  const token = getAuthToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  if (rest.body !== undefined && !(rest.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, { ...rest, headers });

  if ((res.status === 401 || res.status === 403) && !skipAuthRedirect) {
    handleUnauthorizedSession();
    throw new Error("Sesi berakhir, silakan masuk kembali");
  }

  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    const message =
      payload &&
      typeof payload === "object" &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : res.statusText || "Terjadi kesalahan";
    throw new Error(message);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}
