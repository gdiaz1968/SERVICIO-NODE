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
    port: Number.parseInt(process.env.PORT ?? "3030", 10),
    nodeEnv: process.env.NODE_ENV ?? "development",
    storageBucket: process.env.NEON_STORAGE_BUCKET ?? "fotos-sgm",
    localPhotosPath: process.env.LOCAL_PHOTOS_PATH ?? "C:/proyectos/FOTOSSGM/FOTOS"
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
