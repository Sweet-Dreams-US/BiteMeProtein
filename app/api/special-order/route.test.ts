import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/log-error", () => ({
  logError: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => ({
      insert: () => ({
        select: () => ({
          single: () => Promise.resolve({ data: { id: "req_123" }, error: null }),
        }),
      }),
    }),
  }),
}));

import { POST } from "./route";
import { logError } from "@/lib/log-error";

function makeRequest(overrides: Record<string, unknown> = {}) {
  return new NextRequest("http://localhost/api/special-order", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Test Customer",
      phone: "555-0100",
      email: "test@example.com",
      orderType: "cake",
      details: { size: "8 inch" },
      ...overrides,
    }),
  });
}

describe("POST /api/special-order — admin notification email", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
    vi.mocked(logError).mockClear();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllEnvs();
  });

  // Regression: the email used to be fired without awaiting. On Vercel the
  // function is frozen once the response goes out, so Haley never got the
  // email. The response must not be sent until Resend has been called AND
  // has answered.
  it("does not respond until the Resend request has finished", async () => {
    let finishResend!: () => void;
    const resendDone = new Promise<Response>((resolve) => {
      finishResend = () => resolve(new Response("{}", { status: 200 }));
    });
    const fetchMock = vi.fn().mockReturnValue(resendDone);
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    let responded = false;
    const pending = POST(makeRequest()).then((res) => {
      responded = true;
      return res;
    });

    // Let the route run up to the point where it is waiting on Resend.
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://api.resend.com/emails");
    expect(responded).toBe(false);

    finishResend();
    const res = await pending;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, requestId: "req_123" });
  });

  it("still returns success and logs the failure when Resend is down", async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("fetch failed")) as unknown as typeof fetch;

    const res = await POST(makeRequest());

    expect(res.status).toBe(200);
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it("silently drops bot submissions dated 1970 without saving or emailing", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await POST(
      makeRequest({ orderType: "event", name: "Jlvp Qvhqb", dateNeeded: "1970-05-31", fulfillment: "delivery" }),
    );

    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
