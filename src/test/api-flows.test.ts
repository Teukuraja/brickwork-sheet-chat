import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { AUTH_TOKEN_KEY, apiFetch, clearAuthToken, getAuthToken, setAuthToken } from "@/lib/api";
import {
  activityQuery,
  budgetQuery,
  fetchArchive,
  meQuery,
  prDetailQuery,
  projectsQuery,
  prsQuery,
  usersQuery,
  workersQuery,
} from "@/lib/queries";

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
  },
}));

describe("apiFetch and query endpoints", () => {
  const fetchMock = vi.fn<typeof fetch>();
  const replaceMock = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/", replace: replaceMock },
    });
  });

  it("attaches Bearer token from localStorage and sends JSON body", async () => {
    setAuthToken("jwt-123");
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ id: "p1", code: "P5" }), { status: 200 }),
    );

    const data = await apiFetch<{ id: string }>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ code: "P5", name: "Test" }),
    });

    expect(data.id).toBe("p1");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/projects");
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer jwt-123");
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("preserves multipart boundary when sending FormData attachments", async () => {
    setAuthToken("jwt-123");
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: "att-1" }), { status: 201 }));

    const form = new FormData();
    form.append("kind", "nota");
    form.append("file", new Blob(["hello"], { type: "text/plain" }), "nota.txt");

    await apiFetch("/api/prs/pr-1/attachments", { method: "POST", body: form });

    const [, init] = fetchMock.mock.calls[0]!;
    const headers = new Headers(init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer jwt-123");
    expect(headers.has("Content-Type")).toBe(false);
  });

  it("clears token, shows Indonesian toast, and redirects to /auth on 401/403", async () => {
    setAuthToken("expired-jwt");
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "Expired" }), { status: 401 }),
    );

    await expect(apiFetch("/api/projects")).rejects.toThrow("Sesi berakhir, silakan masuk kembali");

    expect(getAuthToken()).toBeNull();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
    expect(toast.error).toHaveBeenCalledWith("Sesi berakhir, silakan masuk kembali");
    expect(replaceMock).toHaveBeenCalledWith("/auth");
  });

  it("does not clear token or redirect on login 401 when skipAuthRedirect is true", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "Email atau kata sandi salah." }), { status: 401 }),
    );

    await expect(
      apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: "a@b.com", password: "wrong" }),
        skipAuthRedirect: true,
      }),
    ).rejects.toThrow("Email atau kata sandi salah.");

    expect(replaceMock).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("routes all queries to /api/* and clears token on logout", async () => {
    const qc = new QueryClient();
    expect(await qc.fetchQuery(meQuery)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    setAuthToken("valid-jwt");
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        return new Response(
          JSON.stringify({ id: "u1", email: "a@b.com", name: "Admin", roles: ["admin"] }),
        );
      }
      if (url === "/api/prs/pr-1") {
        return new Response(JSON.stringify({ approvals: [], attachments: [] }));
      }
      if (url === "/api/archive/activity") {
        return new Response(
          JSON.stringify([
            {
              id: "a1",
              actor_id: "u1",
              actorName: "Admin",
              table_name: "projects",
              action: "INSERT",
              record_id: "p1",
              detail: { code: "P5" },
              created_at: "2026-01-01T00:00:00Z",
            },
          ]),
        );
      }
      return new Response(JSON.stringify([]));
    });

    await qc.fetchQuery({ ...meQuery, staleTime: 0 });
    await qc.fetchQuery(projectsQuery);
    await qc.fetchQuery(budgetQuery("p1"));
    await qc.fetchQuery(prsQuery("p1"));
    await qc.fetchQuery(prDetailQuery("pr-1"));
    await qc.fetchQuery(workersQuery("p1"));
    await qc.fetchQuery(usersQuery);
    const activity = await qc.fetchQuery(activityQuery);
    await fetchArchive();

    expect(activity[0]?.data).toEqual({ code: "P5" });
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
      "/api/auth/me",
      "/api/projects",
      "/api/budget?project_id=p1",
      "/api/prs?project_id=p1",
      "/api/prs/pr-1",
      "/api/workers?project_id=p1",
      "/api/users",
      "/api/archive/activity",
      "/api/archive/export",
    ]);

    clearAuthToken();
    expect(getAuthToken()).toBeNull();
  });
});
