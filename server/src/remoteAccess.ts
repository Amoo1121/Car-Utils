import type { FastifyReply, FastifyRequest } from "fastify";

// A tunnel connects from loopback. Proxy headers can only restrict access;
// they never authenticate a user or grant local privileges.
export function isTunnelRequest(request: FastifyRequest) {
  const hostname = process.env.CAR_UTILS_REMOTE_HOST?.toLowerCase();
  return Boolean(hostname && request.hostname.toLowerCase() === hostname) ||
    ["cf-connecting-ip", "cf-ray", "cf-access-jwt-assertion", "cf-visitor"].some(key => key in request.headers);
}

const remoteRoutes = new Set([
  "/api/auth/login", "/api/auth/logout", "/api/auth/session", "/api/store",
  "/api/fuel/recognize", "/api/product-lookup", "/api/system", "/api/health",
]);

export function restrictTunnel(request: FastifyRequest, reply: FastifyReply) {
  if (!isTunnelRequest(request)) return false;
  const host = process.env.CAR_UTILS_REMOTE_HOST?.toLowerCase();
  const origin = request.headers.origin;
  const write = !["GET", "HEAD", "OPTIONS"].includes(request.method);
  const route = request.routeOptions.url;
  if (!host || request.host.toLowerCase() !== host || request.headers["x-forwarded-proto"] !== "https" ||
      ((write || origin !== undefined) && origin !== "https://" + host) ||
      (route && route.startsWith("/api/") && !remoteRoutes.has(route))) {
    reply.code(403).send({ error: "REMOTE_RESTRICTED", message: "此操作未开放远程访问，请在本机操作。" });
    return true;
  }
  reply.header("Strict-Transport-Security", "max-age=86400");
  reply.header("X-Frame-Options", "DENY");
  reply.header("Referrer-Policy", "same-origin");
  return false;
}
