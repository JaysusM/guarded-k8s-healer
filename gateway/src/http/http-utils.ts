import { ZodError } from "zod";

export const MAX_JSON_BODY_BYTES = 64 * 1024;

export type RouteHandler = (request: Request, url: URL) => Promise<Response | null> | Response | null;

export class PayloadTooLargeError extends Error {
  constructor(limitBytes: number) {
    super(`Request body exceeds maximum allowed size of ${limitBytes} bytes.`);
    this.name = "PayloadTooLargeError";
  }
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

export async function readBoundedJson(
  request: Request,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<unknown> {
  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const declared = Number.parseInt(contentLength, 10);
    if (!Number.isNaN(declared) && declared > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    throw new PayloadTooLargeError(maxBytes);
  }
  return JSON.parse(raw);
}

export function mapHttpError(err: unknown): Response {
  if (err instanceof PayloadTooLargeError) {
    return jsonResponse({ error: err.message }, 413);
  }
  if (err instanceof ZodError) {
    return jsonResponse(
      {
        error: "Validation failed",
        issues: err.issues,
      },
      400,
    );
  }
  if (err instanceof SyntaxError) {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }
  return jsonResponse(
    {
      error: "Internal gateway error",
      message: err instanceof Error ? err.message : String(err),
    },
    500,
  );
}
