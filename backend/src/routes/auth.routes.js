import { Router } from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { createAccessToken } from "../middleware/api-auth.middleware.js";

const router = Router();
const failedAttempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;

function getAttemptState(key) {
  const now = Date.now();

  if (failedAttempts.size > 1000) {
    for (const [storedKey, state] of failedAttempts) {
      if (now - state.startedAt >= WINDOW_MS) failedAttempts.delete(storedKey);
    }
  }

  const current = failedAttempts.get(key);
  if (!current || now - current.startedAt >= WINDOW_MS) {
    const fresh = { count: 0, startedAt: now };
    failedAttempts.set(key, fresh);
    return fresh;
  }

  return current;
}

function passwordsMatch(provided, expected) {
  const providedDigest = createHash("sha256").update(provided).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

router.post("/session", (request, response) => {
  response.setHeader("Cache-Control", "no-store");

  const configuredPassword = process.env.API_ACCESS_PASSWORD;
  const configuredSecret = process.env.API_TOKEN_SECRET;
  const password = request.body?.password;

  if (!configuredPassword || !configuredSecret || configuredSecret.length < 32) {
    console.error("[AUTH] Faltan API_ACCESS_PASSWORD o API_TOKEN_SECRET válidos.");
    return response.status(503).json({
      success: false,
      code: "AUTH_NOT_CONFIGURED",
      message: "La autenticación no está configurada en el servidor."
    });
  }

  const key = request.ip || request.socket.remoteAddress || "unknown";
  const attempts = getAttemptState(key);

  if (attempts.count >= MAX_FAILED_ATTEMPTS) {
    const retryAfter = Math.max(1, Math.ceil(
      (WINDOW_MS - (Date.now() - attempts.startedAt)) / 1000
    ));
    response.setHeader("Retry-After", String(retryAfter));
    return response.status(429).json({
      success: false,
      code: "TOO_MANY_ATTEMPTS",
      message: "Se alcanzó el límite de intentos. Esperá antes de volver a intentar."
    });
  }

  if (
    typeof password !== "string" ||
    password.length === 0 ||
    password.length > 256 ||
    !passwordsMatch(password, configuredPassword)
  ) {
    attempts.count += 1;
    return response.status(401).json({
      success: false,
      code: "INVALID_CREDENTIALS",
      message: "La contraseña de acceso no es correcta."
    });
  }

  failedAttempts.delete(key);

  try {
    const session = createAccessToken();
    return response.status(200).json({
      success: true,
      tokenType: "Bearer",
      accessToken: session.token,
      expiresIn: session.expiresIn,
      expiresAt: session.expiresAt
    });
  } catch (error) {
    console.error("[AUTH] No se pudo emitir una sesión.", error);
    return response.status(503).json({
      success: false,
      code: "AUTH_NOT_CONFIGURED",
      message: "No se pudo habilitar la autenticación."
    });
  }
});

export default router;
