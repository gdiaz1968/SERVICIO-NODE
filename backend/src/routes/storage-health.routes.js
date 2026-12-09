import { Router } from "express";
import { getEnvironment } from "../config/environment.js";
import { getStorageClient } from "../config/storage.config.js";

const router = Router();

// Prefijo reservado para comprobar permisos de lectura sin modificar objetos.
const HEALTH_CHECK_PREFIX = "__servicio_node_healthcheck__/";

router.get("/", async (_request, response) => {
  try {
    const files = getStorageClient();

    // La operación list es de solo lectura y queda limitada al prefijo reservado.
    await files.list({ prefix: HEALTH_CHECK_PREFIX });

    const { storageBucket } = getEnvironment();

    return response.status(200).json({
      success: true,
      service: "SERVICIO-NODE",
      storage: "CONNECTED",
      bucket: storageBucket,
      operation: "READ_ONLY_LIST",
      timestamp: new Date().toISOString()
    });
  } catch {
    console.error(
      "[STORAGE_HEALTH] No se pudo verificar la conexión con Neon Object Storage."
    );

    return response.status(503).json({
      success: false,
      service: "SERVICIO-NODE",
      storage: "UNAVAILABLE",
      code: "STORAGE_CONNECTION_FAILED",
      message:
        "No fue posible verificar el acceso a Neon Object Storage. Revisá la configuración del backend.",
      timestamp: new Date().toISOString()
    });
  }
});

export default router;
