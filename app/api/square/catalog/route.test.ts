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

import { NextRequest } from "next/server";
import { GET } from "./route";

const withInventory = () => new NextRequest("http://localhost/api/square/catalog?inventory=1");

describe("GET /api/square/catalog — Square inventory call", () => {
  // Regression: batchGetCounts returns a Promise of a pager. The route used
  // to iterate it un-awaited, so a Square timeout became an UNHANDLED
  // rejection that killed the whole serverless function (and any order
  // submission running on it). A timeout must now be absorbed.
  it("still returns the catalog when the inventory request times out", async () => {
    batchGetCounts.mockRejectedValue(new Error("timeout"));

    const res = await GET(withInventory());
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

    const res = await GET(withInventory());
    const body = await res.json();
    expect(body.items[0].variations[0].inventoryCount).toBe(7);
  });

  it("skips the Square inventory call by default so shop loads stay fast", async () => {
    batchGetCounts.mockClear();
    const res = await GET(new NextRequest("http://localhost/api/square/catalog"));
    expect(res.status).toBe(200);
    expect(batchGetCounts).not.toHaveBeenCalled();
  });
});
