import dotenv from "dotenv";

dotenv.config();

const requiredStorageVariables = [
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_ENDPOINT_URL_S3",
  "AWS_REGION"
];

export function getEnvironment() {
  return {
    port: Number.parseInt(process.env.PORT ?? "3032", 10),
    nodeEnv: process.env.NODE_ENV ?? "development",
    host: process.env.HOST ?? (
      process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1"
    ),
    localDownloadFeaturesEnabled:
      (process.env.LOCAL_DOWNLOAD_FEATURES_ENABLED ?? "true").toLowerCase() === "true",
    storageBucket: process.env.NEON_STORAGE_BUCKET ?? "fotos-sgm",
    localPhotosPath: process.env.LOCAL_PHOTOS_PATH ?? "\\\\10.106.100.15\\h\\Desarrollo\\SistemasSGM\\FOTOS",
    corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean)
  };
}

export function validateStorageEnvironment() {
  const missing = requiredStorageVariables.filter(
    (name) => !process.env[name]?.trim()
  );

  if (missing.length > 0) {
    throw new Error(
      `Faltan variables de entorno de Neon Object Storage: ${missing.join(", ")}`
    );
  }
}

export function validateDatabaseEnvironment() {
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("Falta la variable DATABASE_URL para Neon PostgreSQL.");
  }
}
