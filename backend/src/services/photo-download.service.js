import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import path from "node:path";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { neon } from "@neondatabase/serverless";
import {
  getEnvironment,
  validateDatabaseEnvironment
} from "../config/environment.js";
import { getStorageClient } from "../config/storage.config.js";

let databaseClient;
let intervalHandle;
let cycleRunning = false;
let manualRunning = false;
let started = false;

const enabled = (process.env.PHOTO_DOWNLOAD_ENABLED ?? "false").toLowerCase() === "true";
const intervalMs = readPositiveInteger("PHOTO_DOWNLOAD_INTERVAL_MS", 300000);
const batchSize = Math.min(readPositiveInteger("PHOTO_DOWNLOAD_BATCH_SIZE", 5), 50);
const leaseMs = Math.max(readPositiveInteger("PHOTO_DOWNLOAD_LEASE_MS", 600000), 60000);
const workerName = hostname() + ":" + process.pid;

const status = {
  enabled,
  started: false,
  running: false,
  intervalMs,
  batchSize,
  leaseMs,
  lastStartedAt: null,
  lastFinishedAt: null,
  lastError: null,
  cycles: 0,
  downloaded: 0,
  retries: 0,
  permanentErrors: 0
};

function readPositiveInteger(name, fallback) {
  const parsed = Number.parseInt(process.env[name] ?? String(fallback), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getDatabase() {
  if (databaseClient) return databaseClient;
  validateDatabaseEnvironment();
  databaseClient = neon(process.env.DATABASE_URL);
  return databaseClient;
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function createCodedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isPermanentError(error) {
  return [
    "INVALID_FILE_NAME",
    "INVALID_STORAGE_KEY",
    "STORAGE_BUCKET_MISMATCH",
    "LOCAL_FILE_CONFLICT",
    "PHOTO_SIZE_MISMATCH",
    "PHOTO_HASH_MISMATCH"
  ].includes(error?.code);
}

function safeFilePath(fileName) {
  if (
    typeof fileName !== "string" ||
    fileName.length === 0 ||
    fileName.length > 255 ||
    fileName === "." ||
    fileName === ".." ||
    path.basename(fileName) !== fileName ||
    fileName.includes("/") ||
    fileName.includes("\\")
  ) {
    throw createCodedError(
      "INVALID_FILE_NAME",
      "El nombre del archivo registrado no es seguro."
    );
  }

  const baseDirectory = path.resolve(getEnvironment().localPhotosPath);
  const targetPath = path.resolve(baseDirectory, fileName);

  if (path.dirname(targetPath) !== baseDirectory) {
    throw createCodedError(
      "INVALID_FILE_NAME",
      "La ruta local de la fotografía no es válida."
    );
  }

  return { baseDirectory, targetPath };
}

function validateStorageKey(storageKey) {
  if (
    typeof storageKey !== "string" ||
    !storageKey.startsWith("recepcion/") ||
    storageKey.split("/").some((segment) => segment === ".." || segment === "")
  ) {
    throw createCodedError(
      "INVALID_STORAGE_KEY",
      "La clave de almacenamiento registrada no es válida."
    );
  }
}

function verifyBuffer(buffer, photo) {
  const expectedSize = Number(photo.sizeBytes);

  if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0) {
    throw createCodedError(
      "PHOTO_SIZE_MISMATCH",
      "El tamaño registrado en PostgreSQL no es válido."
    );
  }

  if (buffer.length !== expectedSize) {
    throw createCodedError(
      "PHOTO_SIZE_MISMATCH",
      `Tamaño incorrecto: esperado ${expectedSize} bytes; recibido ${buffer.length} bytes.`
    );
  }

  const actualHash = sha256(buffer);
  const expectedHash = String(photo.sha256 ?? "").trim().toLowerCase();

  if (!/^[a-f0-9]{64}$/.test(expectedHash) || actualHash !== expectedHash) {
    throw createCodedError(
      "PHOTO_HASH_MISMATCH",
      "El SHA-256 del archivo descargado no coincide con PostgreSQL."
    );
  }
}

async function claimNextPhoto(fotoId = null) {
  const database = getDatabase();
  const claimToken = workerName + ":" + randomUUID();

  const rows = await database`
    WITH candidata AS (
      SELECT
        r.foto_id,
        r.estado AS estado_anterior
      FROM public.fotossgm_registro AS r
      WHERE
        (
          r.estado IN ('RECIBIDA', 'PENDIENTE_DESCARGA')
          OR (
            r.estado = 'PROCESANDO'
            AND COALESCE(
            (
              SELECT MAX(h.fecha_evento)
              FROM public.fotossgm_historial AS h
              WHERE h.foto_id = r.foto_id
                AND h.evento = 'DESCARGA_INICIADA'
            ),
            'epoch'::timestamptz
            ) < NOW() - (${leaseMs} * INTERVAL '1 millisecond')
          )
        )
        AND (${fotoId}::uuid IS NULL OR r.foto_id = ${fotoId}::uuid)
      ORDER BY r.fecha_servidor, r.foto_id
      LIMIT 1
      FOR UPDATE OF r SKIP LOCKED
    ),
    reclamada AS (
      UPDATE public.fotossgm_registro AS r
      SET
        estado = 'PROCESANDO',
        intentos_proceso = r.intentos_proceso + 1,
        ultimo_error = NULL,
        version_registro = r.version_registro + 1
      FROM candidata AS c
      WHERE r.foto_id = c.foto_id
      RETURNING
        r.foto_id,
        r.nombre_archivo,
        r.nombre_storage,
        r.bucket,
        r.tamanio_bytes,
        r.sha256,
        r.intentos_proceso
    ),
    evento AS (
      INSERT INTO public.fotossgm_historial (
        evento_id,
        foto_id,
        estado_anterior,
        estado_nuevo,
        evento,
        detalle,
        equipo_proceso,
        intento
      )
      SELECT
        ${randomUUID()}::uuid,
        r.foto_id,
        c.estado_anterior,
        'PROCESANDO',
        'DESCARGA_INICIADA',
        'SERVICIO-NODE reclamó la fotografía para descargarla y verificar su integridad.',
        ${claimToken},
        r.intentos_proceso
      FROM reclamada AS r
      JOIN candidata AS c ON c.foto_id = r.foto_id
      RETURNING foto_id
    )
    SELECT
      r.foto_id::text AS "fotoId",
      r.nombre_archivo AS "fileName",
      r.nombre_storage AS "storageKey",
      r.bucket,
      r.tamanio_bytes::text AS "sizeBytes",
      BTRIM(r.sha256) AS sha256,
      r.intentos_proceso AS attempt,
      ${claimToken} AS "claimToken"
    FROM reclamada AS r
    JOIN evento AS e ON e.foto_id = r.foto_id
  `;

  return rows[0] ?? null;
}

async function markDownloaded(photo, localPath) {
  const database = getDatabase();

  const rows = await database`
    WITH actualizado AS (
      UPDATE public.fotossgm_registro AS r
      SET
        estado = 'DESCARGADA',
        fecha_descarga = NOW(),
        ruta_local = ${localPath},
        ultimo_error = NULL,
        version_registro = r.version_registro + 1
      WHERE r.foto_id = ${photo.fotoId}::uuid
        AND r.estado = 'PROCESANDO'
        AND EXISTS (
          SELECT 1
          FROM public.fotossgm_historial AS h
          WHERE h.foto_id = r.foto_id
            AND h.evento = 'DESCARGA_INICIADA'
            AND h.equipo_proceso = ${photo.claimToken}
          ORDER BY h.fecha_evento DESC
          LIMIT 1
        )
      RETURNING r.foto_id, r.intentos_proceso
    ),
    evento AS (
      INSERT INTO public.fotossgm_historial (
        evento_id,
        foto_id,
        estado_anterior,
        estado_nuevo,
        evento,
        detalle,
        equipo_proceso,
        intento
      )
      SELECT
        ${randomUUID()}::uuid,
        foto_id,
        'PROCESANDO',
        'DESCARGADA',
        'FOTOGRAFIA_DESCARGADA_VERIFICADA',
        'Archivo guardado localmente. Tamaño y SHA-256 coinciden con el registro de PostgreSQL.',
        ${photo.claimToken},
        intentos_proceso
      FROM actualizado
      RETURNING foto_id
    )
    SELECT actualizado.foto_id::text AS "fotoId"
    FROM actualizado
    JOIN evento ON evento.foto_id = actualizado.foto_id
  `;

  return rows.length > 0;
}

async function markFailure(photo, error, permanent) {
  const database = getDatabase();
  const nextState = permanent ? "ERROR" : "PENDIENTE_DESCARGA";
  const detail = String(error?.message ?? "Error desconocido durante la descarga.").slice(0, 1500);
  const eventName = permanent ? "DESCARGA_ERROR" : "DESCARGA_REINTENTO_PROGRAMADO";

  const rows = await database`
    WITH actualizado AS (
      UPDATE public.fotossgm_registro AS r
      SET
        estado = ${nextState},
        ultimo_error = ${detail},
        version_registro = r.version_registro + 1
      WHERE r.foto_id = ${photo.fotoId}::uuid
        AND r.estado = 'PROCESANDO'
        AND EXISTS (
          SELECT 1
          FROM public.fotossgm_historial AS h
          WHERE h.foto_id = r.foto_id
            AND h.evento = 'DESCARGA_INICIADA'
            AND h.equipo_proceso = ${photo.claimToken}
          ORDER BY h.fecha_evento DESC
          LIMIT 1
        )
      RETURNING r.foto_id, r.intentos_proceso
    ),
    evento AS (
      INSERT INTO public.fotossgm_historial (
        evento_id,
        foto_id,
        estado_anterior,
        estado_nuevo,
        evento,
        detalle,
        equipo_proceso,
        intento
      )
      SELECT
        ${randomUUID()}::uuid,
        foto_id,
        'PROCESANDO',
        ${nextState},
        ${eventName},
        ${detail},
        ${photo.claimToken},
        intentos_proceso
      FROM actualizado
      RETURNING foto_id
    )
    SELECT actualizado.foto_id::text AS "fotoId"
    FROM actualizado
    JOIN evento ON evento.foto_id = actualizado.foto_id
  `;

  return rows.length > 0;
}

async function getVerifiedLocalFile(photo, targetPath) {
  try {
    const existingBuffer = await readFile(targetPath);
    verifyBuffer(existingBuffer, photo);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    if (error.code === "PHOTO_SIZE_MISMATCH" || error.code === "PHOTO_HASH_MISMATCH") {
      throw createCodedError(
        "LOCAL_FILE_CONFLICT",
        "Ya existe un archivo con ese nombre, pero su tamaño o SHA-256 no coincide. No se sobrescribió."
      );
    }
    throw error;
  }
}

async function downloadToLocal(photo) {
  const { storageBucket } = getEnvironment();

  if (photo.bucket !== storageBucket) {
    throw createCodedError(
      "STORAGE_BUCKET_MISMATCH",
      "El bucket del registro no coincide con el bucket configurado."
    );
  }

  validateStorageKey(photo.storageKey);

  const { baseDirectory, targetPath } = safeFilePath(photo.fileName);
  await mkdir(baseDirectory, { recursive: true });

  if (await getVerifiedLocalFile(photo, targetPath)) {
    return targetPath;
  }

  const files = getStorageClient();
  const remoteFile = await files.download(photo.storageKey);
  const downloadedBuffer = Buffer.from(await remoteFile.arrayBuffer());

  verifyBuffer(downloadedBuffer, photo);

  const temporaryPath = path.join(
    baseDirectory,
    `.${photo.fileName}.${randomUUID()}.part`
  );

  try {
    await writeFile(temporaryPath, downloadedBuffer, { flag: "wx" });

    try {
      await rename(temporaryPath, targetPath);
    } catch (error) {
      if (error.code === "EEXIST" || error.code === "EPERM") {
        if (await getVerifiedLocalFile(photo, targetPath)) {
          return targetPath;
        }
        throw createCodedError(
          "LOCAL_FILE_CONFLICT",
          "No se pudo colocar el archivo porque ya existe otro archivo diferente con ese nombre."
        );
      }
      throw error;
    }
  } finally {
    await unlink(temporaryPath).catch(() => {});
  }

  const finalBuffer = await readFile(targetPath);
  verifyBuffer(finalBuffer, photo);

  return targetPath;
}

async function processClaim(photo) {
  try {
    const localPath = await downloadToLocal(photo);
    const finalized = await markDownloaded(photo, localPath);

    if (!finalized) {
      console.warn(
        `[PHOTO_DOWNLOAD] Se perdió la reclamación de ${photo.fotoId}; el archivo local se conserva.`
      );
      return "claim_lost";
    }

    console.log(
      `[PHOTO_DOWNLOAD] Fotografía ${photo.fotoId} descargada y verificada en ${localPath}.`
    );
    return "downloaded";
  } catch (error) {
    const permanent = isPermanentError(error);
    await markFailure(photo, error, permanent);

    console.error(
      `[PHOTO_DOWNLOAD] ${permanent ? "Error permanente" : "Error recuperable"} en ${photo.fotoId}: ${error.message}`
    );

    return permanent ? "permanent_error" : "retry";
  }
}

async function runCycle() {
  if (!enabled || cycleRunning) return;

  cycleRunning = true;
  status.running = true;
  status.lastStartedAt = new Date().toISOString();
  status.lastError = null;

  try {
    for (let index = 0; index < batchSize; index += 1) {
      const photo = await claimNextPhoto();
      if (!photo) break;

      const result = await processClaim(photo);

      if (result === "downloaded") status.downloaded += 1;
      if (result === "retry") status.retries += 1;
      if (result === "permanent_error") status.permanentErrors += 1;
    }
  } catch (error) {
    status.lastError = String(error?.message ?? "Error desconocido.").slice(0, 1000);
    console.error("[PHOTO_DOWNLOAD] Falló el ciclo de descarga:", status.lastError);
  } finally {
    status.cycles += 1;
    status.lastFinishedAt = new Date().toISOString();
    status.running = false;
    cycleRunning = false;
  }
}


export async function runManualPhotoDownload(fotoId) {
  if (enabled) {
    throw createCodedError(
      "AUTOMATIC_WORKER_ENABLED",
      "La descarga manual está bloqueada mientras el worker automático esté habilitado."
    );
  }

  if (typeof fotoId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(fotoId)) {
    throw createCodedError("INVALID_FOTO_ID", "El FOTO_ID no tiene un formato UUID válido.");
  }

  if (manualRunning || cycleRunning) {
    throw createCodedError("DOWNLOAD_ALREADY_RUNNING", "Ya hay un proceso de descarga en ejecución.");
  }

  manualRunning = true;
  try {
    const photo = await claimNextPhoto(fotoId);
    if (!photo) return { status: "not_claimed", fotoId };

    const result = await processClaim(photo);
    return { status: result, fotoId: photo.fotoId };
  } finally {
    manualRunning = false;
  }
}

export function startPhotoDownloadWorker() {
  if (started) return;
  started = true;
  status.started = true;

  if (!enabled) {
    console.log(
      "[PHOTO_DOWNLOAD] Worker deshabilitado. Para activarlo, configurar PHOTO_DOWNLOAD_ENABLED=true en .env."
    );
    return;
  }

  console.log(
    `[PHOTO_DOWNLOAD] Worker habilitado. Intervalo: ${intervalMs} ms; lote máximo: ${batchSize}; destino: ${getEnvironment().localPhotosPath}`
  );

  void runCycle();
  intervalHandle = setInterval(() => {
    void runCycle();
  }, intervalMs);
  intervalHandle.unref?.();
}

export function stopPhotoDownloadWorker() {
  if (intervalHandle) clearInterval(intervalHandle);
  intervalHandle = undefined;
  started = false;
  status.started = false;
}

export function getPhotoDownloadStatus() {
  return { ...status };
}
