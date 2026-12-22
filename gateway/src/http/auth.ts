import { createHash, timingSafeEqual } from "node:crypto";
import { jsonResponse } from "@/http/http-utils";

/**
 * Verifies an HTTP `Authorization: Bearer <token>` header using constant-time
 * SHA-256 digest comparison. Returns `true` when no `expectedToken` is configured.
 */
export function isAuthorizedBearer(request: Request, expectedToken?: string): boolean {
  if (!expectedToken) return true;
  const authHeader = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match?.[1]) return false;
  const providedDigest = createHash("sha256").update(match[1]).digest();
  const expectedDigest = createHash("sha256").update(expectedToken).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export function unauthorizedBearerResponse(realm: string, errorMessage: string): Response {
  return jsonResponse({ error: errorMessage }, 401, {
    "www-authenticate": `Bearer realm="${realm}"`,
  });
}
