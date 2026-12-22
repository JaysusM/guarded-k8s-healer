import { describe, expect, test } from "bun:test";
import { isAuthorizedBearer, unauthorizedBearerResponse } from "@/http/auth";
import { PayloadTooLargeError, mapHttpError, readBoundedJson } from "@/http/http-utils";
import { z } from "zod";

describe("HTTP Auth & Utilities", () => {
  test("isAuthorizedBearer allows all requests when no token is configured", () => {
    const req = new Request("http://localhost/mcp");
    expect(isAuthorizedBearer(req, undefined)).toBe(true);
    expect(isAuthorizedBearer(req, "")).toBe(true);
  });

  test("isAuthorizedBearer verifies Bearer tokens in constant time and rejects malformed headers", () => {
    const valid = new Request("http://localhost/mcp", {
      headers: { authorization: "Bearer super-secret-token" },
    });
    const caseInsensitive = new Request("http://localhost/mcp", {
      headers: { authorization: "bearer super-secret-token" },
    });
    const wrong = new Request("http://localhost/mcp", {
      headers: { authorization: "Bearer wrong-token" },
    });
    const basic = new Request("http://localhost/mcp", {
      headers: { authorization: "Basic dXNlcjpwYXNz" },
    });
    const missing = new Request("http://localhost/mcp");

    expect(isAuthorizedBearer(valid, "super-secret-token")).toBe(true);
    expect(isAuthorizedBearer(caseInsensitive, "super-secret-token")).toBe(true);
    expect(isAuthorizedBearer(wrong, "super-secret-token")).toBe(false);
    expect(isAuthorizedBearer(basic, "super-secret-token")).toBe(false);
    expect(isAuthorizedBearer(missing, "super-secret-token")).toBe(false);
  });

  test("unauthorizedBearerResponse returns 401 with WWW-Authenticate realm header", async () => {
    const res = unauthorizedBearerResponse("test-realm", "Unauthorized");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Bearer realm="test-realm"');
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("Unauthorized");
  });

  test("readBoundedJson parses valid payloads and rejects oversized content-length or body", async () => {
    const okReq = new Request("http://localhost/webhooks/incident", {
      method: "POST",
      body: JSON.stringify({ hello: "world" }),
    });
    expect(await readBoundedJson(okReq, 128)).toEqual({ hello: "world" });

    const oversizedHeaderReq = new Request("http://localhost/webhooks/incident", {
      method: "POST",
      headers: { "content-length": "999" },
      body: "{}",
    });
    await expect(readBoundedJson(oversizedHeaderReq, 64)).rejects.toBeInstanceOf(
      PayloadTooLargeError,
    );

    const oversizedBodyReq = new Request("http://localhost/webhooks/incident", {
      method: "POST",
      body: JSON.stringify({ pad: "x".repeat(200) }),
    });
    await expect(readBoundedJson(oversizedBodyReq, 64)).rejects.toBeInstanceOf(
      PayloadTooLargeError,
    );
  });

  test("mapHttpError maps PayloadTooLargeError, ZodError, SyntaxError, and generic Error", async () => {
    const r413 = mapHttpError(new PayloadTooLargeError(64));
    expect(r413.status).toBe(413);

    const parsed = z.object({ id: z.string() }).safeParse({});
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const r400Zod = mapHttpError(parsed.error);
      expect(r400Zod.status).toBe(400);
      const body = (await r400Zod.json()) as { error: string; issues: unknown[] };
      expect(body.error).toBe("Validation failed");
      expect(body.issues.length).toBeGreaterThan(0);
    }

    const r400Syntax = mapHttpError(new SyntaxError("Unexpected token"));
    expect(r400Syntax.status).toBe(400);

    const r500 = mapHttpError(new Error("boom"));
    expect(r500.status).toBe(500);
    const errBody = (await r500.json()) as { error: string; message: string };
    expect(errBody.error).toBe("Internal gateway error");
    expect(errBody.message).toBe("boom");
  });
});
