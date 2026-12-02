import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/log-error", () => ({ logError: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/admin-auth", () => ({ requireAdmin: vi.fn().mockResolvedValue(null) }));

const batchGetCounts = vi.hoisted(() => vi.fn());
vi.mock("@/lib/square", () => ({
  getLocationId: () => "LOC1",
  getSquareClient: () => ({
    catalog: {
      searchItems: vi.fn().mockResolvedValue({
        items: [
          {
            id: "ITEM1",
            itemData: {
              name: "Cookie",
              variations: [{ id: "VAR1", itemVariationData: { name: "Regular", trackInventory: true } }],
            },
          },
        ],
      }),
    },
    inventory: { batchGetCounts },
  }),
}));

import { GET } from "./route";

describe("GET /api/square/catalog — Square inventory call", () => {
  // Regression: batchGetCounts returns a Promise of a pager. The route used
  // to iterate it un-awaited, so a Square timeout became an UNHANDLED
  // rejection that killed the whole serverless function (and any order
  // submission running on it). A timeout must now be absorbed.
  it("still returns the catalog when the inventory request times out", async () => {
    batchGetCounts.mockRejectedValue(new Error("timeout"));

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items[0].variations[0].inventoryCount).toBe(0);

    // Let any stray rejection surface; vitest fails the run on unhandled ones.
    await new Promise((r) => setTimeout(r, 20));
  });

  it("reads real inventory counts once the pager promise is awaited", async () => {
    batchGetCounts.mockResolvedValue({
      async *[Symbol.asyncIterator]() {
        yield { catalogObjectId: "VAR1", state: "IN_STOCK", quantity: "7" };
      },
    });

    const res = await GET();
    const body = await res.json();
    expect(body.items[0].variations[0].inventoryCount).toBe(7);
  });
});
