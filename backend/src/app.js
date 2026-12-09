import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import healthRoutes from "./routes/health.routes.js";
import storageHealthRoutes from "./routes/storage-health.routes.js";
import photosRoutes from "./routes/photos.routes.js";

const app = express();
const frontendPath = fileURLToPath(new URL("../../frontend/", import.meta.url));

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use(express.static(frontendPath));
app.use("/api/health", healthRoutes);
app.use("/api/storage/health", storageHealthRoutes);
app.use("/api/photos", photosRoutes);

app.use((error, _request, response, _next) => {
  if (error.type === "entity.too.large") {
    return response.status(413).json({
      success: false,
      code: "FILE_TOO_LARGE",
      message: "La fotografía supera el límite de 25 MB."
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
