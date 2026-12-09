import express from "express";
import healthRoutes from "./routes/health.routes.js";
import storageHealthRoutes from "./routes/storage-health.routes.js";

const app = express();

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use("/api/health", healthRoutes);
app.use("/api/storage/health", storageHealthRoutes);

app.use((request, response) => {
  response.status(404).json({
    success: false,
    message: "Ruta no encontrada.",
    path: request.originalUrl
  });
});

export default app;
