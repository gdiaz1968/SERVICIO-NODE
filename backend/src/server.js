import app from "./app.js";
import { getEnvironment } from "./config/environment.js";
import {
  startPhotoDownloadWorker,
  stopPhotoDownloadWorker
} from "./services/photo-download.service.js";

const { port } = getEnvironment();

const server = app.listen(port, "127.0.0.1", () => {
  console.log(`SERVICIO-NODE escuchando en http://127.0.0.1:${port}`);
  startPhotoDownloadWorker();
});

function shutdown(signal) {
  console.log(`[SERVER] Señal ${signal} recibida. Deteniendo el worker y cerrando HTTP.`);
  stopPhotoDownloadWorker();
  server.close(() => {
    process.exit(0);
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
