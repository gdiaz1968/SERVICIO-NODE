import app from "./app.js";
import { getEnvironment } from "./config/environment.js";
import {
  startPhotoDownloadWorker,
  stopPhotoDownloadWorker
} from "./services/photo-download.service.js";

const { port, host, localDownloadFeaturesEnabled } = getEnvironment();

const server = app.listen(port, host, () => {
  console.log(`SERVICIO-NODE escuchando en http://${host}:${port}`);

  if (localDownloadFeaturesEnabled) {
    startPhotoDownloadWorker();
  } else {
    console.log("[SERVER] Funciones locales de descarga deshabilitadas en este entorno.");
  }
});

function shutdown(signal) {
  console.log(`[SERVER] Señal ${signal} recibida. Cerrando HTTP.`);
  if (localDownloadFeaturesEnabled) stopPhotoDownloadWorker();
  server.close(() => {
    process.exit(0);
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
