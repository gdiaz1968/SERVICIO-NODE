import { createHmac, timingSafeEqual } from "node:crypto";

const TOKEN_LIFETIME_SECONDS = 12 * 60 * 60;
const TOKEN_SUBJECT = "fotossgm-pwa";

function getTokenSecret() {
  const secret = process.env.API_TOKEN_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error("API_TOKEN_SECRET debe contener al menos 32 caracteres.");
  }
  return secret;
}

function sign(payload) {
  return createHmac("sha256", getTokenSecret())
    .update(payload)
    .digest("base64url");
}

export function createAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({
    sub: TOKEN_SUBJECT,
    iat: now,
    exp: now + TOKEN_LIFETIME_SECONDS
  })).toString("base64url");

  const signature = sign(payload);
  return {
    token: `${payload}.${signature}`,
    expiresIn: TOKEN_LIFETIME_SECONDS,
    expiresAt: new Date((now + TOKEN_LIFETIME_SECONDS) * 1000).toISOString()
  };
}

function isValidToken(token) {
  if (typeof token !== "string" || token.length > 2048) return false;

  const parts = token.split(".");
  if (parts.length !== 2) return false;

  const [payload, suppliedSignature] = parts;
  let expectedSignature;

  try {
    expectedSignature = sign(payload);
  } catch {
    return false;
  }

  const supplied = Buffer.from(suppliedSignature);
  const expected = Buffer.from(expectedSignature);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return false;
  }

  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const now = Math.floor(Date.now() / 1000);
    return claims.sub === TOKEN_SUBJECT &&
      Number.isInteger(claims.iat) &&
      Number.isInteger(claims.exp) &&
      claims.iat <= now + 60 &&
      claims.exp > now &&
      claims.exp - claims.iat <= TOKEN_LIFETIME_SECONDS;
  } catch {
    return false;
  }
}

export function requireApiAuth(request, response, next) {
  const authorization = request.headers.authorization ?? "";
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(authorization);

  if (!match || !isValidToken(match[1])) {
    response.setHeader("WWW-Authenticate", "Bearer");
    return response.status(401).json({
      success: false,
      code: "AUTHENTICATION_REQUIRED",
      message: "Se requiere una sesión válida para utilizar este servicio."
    });
  }

  return next();
}
