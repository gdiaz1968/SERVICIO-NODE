import express from "express";
import { fileURLToPath } from "node:url";
import { getEnvironment } from "./config/environment.js";
import { requireApiAuth } from "./middleware/api-auth.middleware.js";
import healthRoutes from "./routes/health.routes.js";
import authRoutes from "./routes/auth.routes.js";
import storageHealthRoutes from "./routes/storage-health.routes.js";
import photosRoutes from "./routes/photos.routes.js";
import photoDownloadStatusRoutes from "./routes/photo-download-status.routes.js";
import photoDownloadManualRoutes from "./routes/photo-download-manual.routes.js";

const app = express();
const frontendPath = fileURLToPath(new URL("../../frontend/", import.meta.url));
const { corsOrigins, localDownloadFeaturesEnabled } = getEnvironment();

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((request, response, next) => {
  const origin = request.headers.origin;

  if (origin && !corsOrigins.includes(origin)) {
    return response.status(403).json({
      success: false,
      code: "ORIGIN_NOT_ALLOWED",
      message: "El origen de la solicitud no está autorizado."
    });
  }

  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }

  response.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,OPTIONS");
  response.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type,X-Requested-With,Authorization"
  );

  if (request.method === "OPTIONS") {
    return response.sendStatus(204);
  }

  return next();
});
app.use(express.json({ limit: "1mb" }));
app.use(express.static(frontendPath));

app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/storage/health", requireApiAuth, storageHealthRoutes);
app.use("/api/photos", requireApiAuth, photosRoutes);

if (localDownloadFeaturesEnabled) {
  app.use("/api/download/status", requireApiAuth, photoDownloadStatusRoutes);
  app.use("/api/download/manual", requireApiAuth, photoDownloadManualRoutes);
}

app.use((error, _request, response, _next) => {
  if (error.code === "UNSUPPORTED_IMAGE_TYPE") {
    return response.status(415).json({
      success: false,
      code: error.code,
      message: error.message
    });
  }

  if (error.type === "entity.too.large" || error.code === "LIMIT_FILE_SIZE") {
    return response.status(413).json({
      success: false,
      code: "FILE_TOO_LARGE",
      message: "La fotografía supera el límite de 25 MB."
    });
  }

  if (error.name === "MulterError") {
    return response.status(400).json({
      success: false,
      code: "INVALID_UPLOAD",
      message: "No se pudo procesar el archivo enviado."
    });
  }

  console.error("[HTTP] Error no controlado.", error);
  return response.status(500).json({
    success: false,
    code: "INTERNAL_SERVER_ERROR",
    message: "Ocurrió un error interno en el backend."
  });
});

app.use((request, response) => {
  response.status(404).json({
    success: false,
    message: "Ruta no encontrada.",
    path: request.originalUrl
  });
});

export default app;
