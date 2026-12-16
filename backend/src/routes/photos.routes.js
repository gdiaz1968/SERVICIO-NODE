import express, { Router } from "express";
import multer from "multer";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { neon } from "@neondatabase/serverless";
import { getEnvironment, validateDatabaseEnvironment } from "../config/environment.js";
import { getStorageClient } from "../config/storage.config.js";

const router = Router();
const MAX_FILE_SIZE = 25 * 1024 * 1024;
const ALLOWED_TYPES = new Map([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["image/gif", ".gif"],
  ["image/heic", ".heic"],
  ["image/heif", ".heif"],
  ["image/avif", ".avif"]
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
  fileFilter: (_request, file, callback) => {
    if (!ALLOWED_TYPES.has(file.mimetype)) {
      const error = new Error("Formato no admitido. Utilizá JPG, PNG, WEBP, GIF, HEIC, HEIF o AVIF.");
      error.code = "UNSUPPORTED_IMAGE_TYPE";
      callback(error);
      return;
    }
    callback(null, true);
  }
});

let databaseClient;

function getDatabase() {
  if (databaseClient) return databaseClient;
  validateDatabaseEnvironment();
  databaseClient = neon(process.env.DATABASE_URL);
  return databaseClient;
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function isUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validFileName(value) {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= 255 &&
    !value.includes("/") &&
    !value.includes("\\") &&
    value !== "." &&
    value !== "..";
}

function sendPhotoSuccess(response, row, alreadyReceived = false) {
  return response.status(200).json({
    success: true,
    fotoId: row.fotoId,
    fileName: row.fileName,
    estado: row.estado,
    fechaServidor: row.fechaServidor,
    sha256: row.sha256,
    alreadyReceived,
    message: alreadyReceived
      ? "La fotografía ya había sido recibida y verificada."
      : "La fotografía fue almacenada y registrada correctamente."
  });
}

/**
 * Recepción definitiva desde FOTOSSGM-APP.
 * Multipart fields: photo, fotoId, fileName, capturedAt, observation.
 */
router.post("/", upload.single("photo"), async (request, response) => {
  const { fotoId, fileName, capturedAt, observation = "" } = request.body ?? {};
  const file = request.file;

  if (!file) {
    return response.status(400).json({
      success: false,
      code: "PHOTO_REQUIRED",
      message: "No se recibió el archivo de fotografía."
    });
  }

  if (!isUuid(fotoId)) {
    return response.status(400).json({
      success: false,
      code: "INVALID_PHOTO_ID",
      message: "El identificador de fotografía no es un UUID válido."
    });
  }

  if (!validFileName(fileName)) {
    return response.status(400).json({
      success: false,
      code: "INVALID_FILE_NAME",
      message: "El nombre del archivo no es válido."
    });
  }

  const capturedDate = new Date(capturedAt);
  if (!capturedAt || Number.isNaN(capturedDate.getTime())) {
    return response.status(400).json({
      success: false,
      code: "INVALID_CAPTURE_DATE",
      message: "La fecha de captura no es válida."
    });
  }

  if (typeof observation !== "string" || observation.length > 500) {
    return response.status(400).json({
      success: false,
      code: "INVALID_OBSERVATION",
      message: "La observación no puede superar los 500 caracteres."
    });
  }

  const extension = ALLOWED_TYPES.get(file.mimetype);
  const hash = sha256(file.buffer);
  const database = getDatabase();
  const { storageBucket } = getEnvironment();

  try {
    const existingRows = await database`
      SELECT
        foto_id::text AS "fotoId",
        nombre_archivo AS "fileName",
        estado,
        fecha_servidor AS "fechaServidor",
        sha256
      FROM public.fotossgm_registro
      WHERE foto_id = ${fotoId}::uuid
      LIMIT 1
    `;

    if (existingRows.length > 0) {
      const existing = existingRows[0];
      if (existing.sha256.trim() !== hash) {
        return response.status(409).json({
          success: false,
          code: "PHOTO_ID_CONTENT_CONFLICT",
          message: "El UUID ya existe asociado a un archivo diferente."
        });
      }
      return sendPhotoSuccess(response, existing, true);
    }

    const year = capturedDate.getUTCFullYear();
    const month = String(capturedDate.getUTCMonth() + 1).padStart(2, "0");
    const storageKey = `recepcion/${year}/${month}/${fotoId}/${hash}${extension}`;

    const files = getStorageClient();
    await files.upload(storageKey, file.buffer, { contentType: file.mimetype });

    const inserted = await database`
      WITH nuevo AS (
        INSERT INTO public.fotossgm_registro (
          foto_id,
          fecha_captura,
          nombre_archivo,
          nombre_storage,
          bucket,
          formato,
          tipo_mime,
          tamanio_bytes,
          sha256,
          estado,
          observacion,
          origen
        )
        VALUES (
          ${fotoId}::uuid,
          ${capturedDate.toISOString()}::timestamptz,
          ${fileName},
          ${storageKey},
          ${storageBucket},
          ${extension.slice(1)},
          ${file.mimetype},
          ${file.size},
          ${hash},
          'RECIBIDA',
          ${observation.trim() || null},
          'PWA'
        )
        ON CONFLICT (foto_id) DO NOTHING
        RETURNING foto_id
      )
      INSERT INTO public.fotossgm_historial (
        evento_id, foto_id, estado_anterior, estado_nuevo, evento, detalle
      )
      SELECT
        ${randomUUID()}::uuid,
        foto_id,
        NULL,
        'RECIBIDA',
        'FOTOGRAFIA_RECIBIDA',
        'Archivo recibido desde FOTOSSGM-APP y almacenado en Neon Object Storage.'
      FROM nuevo
      RETURNING foto_id::text AS "fotoId"
    `;

    const rows = await database`
      SELECT
        foto_id::text AS "fotoId",
        nombre_archivo AS "fileName",
        estado,
        fecha_servidor AS "fechaServidor",
        sha256
      FROM public.fotossgm_registro
      WHERE foto_id = ${fotoId}::uuid
      LIMIT 1
    `;

    if (rows.length === 0) {
      return response.status(502).json({
        success: false,
        code: "PHOTO_REGISTRATION_FAILED",
        message: "El archivo se almacenó, pero no se pudo confirmar su registro."
      });
    }

    const saved = rows[0];
    if (saved.sha256.trim() !== hash) {
      return response.status(409).json({
        success: false,
        code: "PHOTO_ID_CONTENT_CONFLICT",
        message: "El UUID fue registrado concurrentemente con otro contenido."
      });
    }

    return sendPhotoSuccess(response, saved, inserted.length === 0);
  } catch (error) {
    console.error("[PHOTO_RECEIVE] No se pudo recibir la fotografía.", error);
    return response.status(502).json({
      success: false,
      code: "PHOTO_RECEIVE_FAILED",
      message: "No se pudo completar la recepción. La aplicación debe conservar la copia local."
    });
  }
});

/** Actualiza la observación luego de la recepción inicial. */
router.patch("/:fotoId/observation", async (request, response) => {
  const { fotoId } = request.params;
  const { observation } = request.body ?? {};

  if (!isUuid(fotoId)) {
    return response.status(400).json({
      success: false,
      code: "INVALID_PHOTO_ID",
      message: "El identificador de fotografía no es válido."
    });
  }

  if (typeof observation !== "string" || observation.length > 500) {
    return response.status(400).json({
      success: false,
      code: "INVALID_OBSERVATION",
      message: "La observación no puede superar los 500 caracteres."
    });
  }

  try {
    const database = getDatabase();
    const rows = await database`
      WITH anterior AS (
        SELECT foto_id, estado, observacion
        FROM public.fotossgm_registro
        WHERE foto_id = ${fotoId}::uuid
      ),
      actualizado AS (
        UPDATE public.fotossgm_registro
        SET observacion = ${observation.trim() || null},
            version_registro = version_registro + 1
        WHERE foto_id = ${fotoId}::uuid
        RETURNING foto_id, estado, observacion
      ),
      evento AS (
        INSERT INTO public.fotossgm_historial (
          evento_id, foto_id, estado_anterior, estado_nuevo, evento, detalle
        )
        SELECT
          ${randomUUID()}::uuid,
          actualizado.foto_id,
          anterior.estado,
          actualizado.estado,
          'OBSERVACION_ACTUALIZADA',
          'Observación actualizada desde FOTOSSGM-APP.'
        FROM actualizado
        JOIN anterior ON anterior.foto_id = actualizado.foto_id
        WHERE anterior.observacion IS DISTINCT FROM actualizado.observacion
        RETURNING foto_id
      )
      SELECT foto_id::text AS "fotoId", observacion
      FROM actualizado
    `;

    if (rows.length === 0) {
      return response.status(404).json({
        success: false,
        code: "PHOTO_NOT_FOUND",
        message: "No existe una fotografía registrada con ese UUID."
      });
    }

    return response.status(200).json({
      success: true,
      fotoId: rows[0].fotoId,
      observation: rows[0].observacion ?? "",
      message: "Observación actualizada."
    });
  } catch (error) {
    console.error("[PHOTO_OBSERVATION] No se pudo actualizar la observación.", error);
    return response.status(502).json({
      success: false,
      code: "OBSERVATION_UPDATE_FAILED",
      message: "No se pudo actualizar la observación en Neon."
    });
  }
});

/** Prueba técnica existente: sube, descarga y verifica una copia local. */
const parseImageBody = express.raw({
  type: [...ALLOWED_TYPES.keys()],
  limit: MAX_FILE_SIZE
});

router.post("/roundtrip", parseImageBody, async (request, response) => {
  if (!getEnvironment().localDownloadFeaturesEnabled) {
    return response.status(404).json({
      success: false,
      code: "LOCAL_FEATURE_DISABLED",
      message: "La prueba roundtrip solo está disponible en el entorno local."
    });
  }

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

    const { mkdir, writeFile } = await import("node:fs/promises");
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
      original: { bytes: originalBuffer.length, sha256: originalHash },
      downloaded: { bytes: downloadedBuffer.length, sha256: downloadedHash },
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
      message: "No se pudo completar la prueba de transferencia. Revisá la consola del backend."
    });
  }
});

export default router;
