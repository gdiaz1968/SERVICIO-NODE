import { Router } from "express";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { getEnvironment } from "../config/environment.js";
import { getStorageClient } from "../config/storage.config.js";

const router = Router();

const MAX_FILE_SIZE = 25 * 1024 * 1024;
const ALLOWED_TYPES = new Map([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["image/gif", ".gif"]
]);

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

router.post(
  "/roundtrip",
  (request, response, next) => {
    expressRawImage(request, response, next);
  },
  async (request, response) => {
    const contentType = request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
    const extension = ALLOWED_TYPES.get(contentType);

    if (!extension) {
      return response.status(415).json({
        success: false,
        code: "UNSUPPORTED_IMAGE_TYPE",
        message: "Formato no admitido. Utilizá JPG, PNG, WEBP o GIF."
      });
    }

    if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
      return response.status(400).json({
        success: false,
        code: "EMPTY_FILE",
        message: "No se recibió una fotografía."
      });
    }

    if (request.body.length > MAX_FILE_SIZE) {
      return response.status(413).json({
        success: false,
        code: "FILE_TOO_LARGE",
        message: "La fotografía supera el límite de 25 MB."
      });
    }

    const fileId = randomUUID();
    const objectKey = `__servicio_node_test__/${fileId}${extension}`;
    const localFilePath = path.join(
      getEnvironment().localPhotosPath,
      `${fileId}${extension}`
    );

    try {
      const originalBuffer = request.body;
      const originalHash = sha256(originalBuffer);
      const files = getStorageClient();

      await files.upload(objectKey, originalBuffer, { contentType });

      const downloadedFile = await files.download(objectKey);
      const downloadedBuffer = Buffer.from(await downloadedFile.arrayBuffer());
      const downloadedHash = sha256(downloadedBuffer);

      await mkdir(path.dirname(localFilePath), { recursive: true });
      await writeFile(localFilePath, downloadedBuffer);

      const identical =
        originalBuffer.length === downloadedBuffer.length &&
        originalHash === downloadedHash;

      return response.status(identical ? 200 : 409).json({
        success: identical,
        service: "SERVICIO-NODE",
        storage: "fotos-sgm",
        objectKey,
        localPath: localFilePath,
        original: {
          bytes: originalBuffer.length,
          sha256: originalHash
        },
        downloaded: {
          bytes: downloadedBuffer.length,
          sha256: downloadedHash
        },
        identical,
        message: identical
          ? "La fotografía se subió, descargó y verificó correctamente."
          : "La fotografía descargada no coincide con el archivo original."
      });
    } catch (error) {
      console.error("[PHOTO_ROUNDTRIP] Falló la prueba de transferencia.", error);

      return response.status(502).json({
        success: false,
        code: "PHOTO_TRANSFER_FAILED",
        message:
          "No se pudo completar la prueba de transferencia. Revisá la consola del backend."
      });
    }
  }
);

// Se limita el parser a imágenes y a 25 MB para esta ruta.
function expressRawImage(request, response, next) {
  import("express")
    .then(({ default: express }) =>
      express.raw({
        type: ["image/jpeg", "image/png", "image/webp", "image/gif"],
        limit: MAX_FILE_SIZE
      })(request, response, next)
    )
    .catch(next);
}

export default router;
