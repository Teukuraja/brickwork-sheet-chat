import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setAuthToken } from "@/lib/api";
import { bricksQuery, budgetRevisionsQuery, trackerQuery, vendorsQuery } from "@/lib/queries";
import { routeTree } from "@/routeTree.gen";

describe("Stage 5 & 6 routes and queries", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
  });

  it("registers /tracker and /bricks routes in TanStack Router", () => {
    const router = createRouter({
      routeTree,
      context: { queryClient: new QueryClient() },
    });

    const trackerMatches = router.matchRoutes("/tracker");
    const bricksMatches = router.matchRoutes("/bricks");

    expect(trackerMatches.at(-1)?.routeId).not.toBe(rootRouteId);
    expect(bricksMatches.at(-1)?.routeId).not.toBe(rootRouteId);
    expect(trackerMatches.at(-1)?.routeId).toContain("/tracker");
    expect(bricksMatches.at(-1)?.routeId).toContain("/bricks");
  });

  it("calls /api/tracker, /api/bricks, /api/vendors, and /api/budget/revisions", async () => {
    const qc = new QueryClient();
    setAuthToken("jwt-abc");
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ rows: [], zones: [], logs: [], summary: {} }), {
          status: 200,
        }),
    );

    await qc.fetchQuery(trackerQuery("proj-1"));
    await qc.fetchQuery(bricksQuery("proj-1"));
    await qc.fetchQuery(vendorsQuery);
    await qc.fetchQuery(budgetRevisionsQuery("proj-1"));

    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
      "/api/tracker?projectId=proj-1",
      "/api/bricks?projectId=proj-1",
      "/api/vendors",
      "/api/budget/revisions?projectId=proj-1",
    ]);
  });
});
