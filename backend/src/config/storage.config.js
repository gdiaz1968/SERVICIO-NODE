import { Files } from "files-sdk";
import { neon } from "files-sdk/neon";
import { getEnvironment, validateStorageEnvironment } from "./environment.js";

let storageClient;

export function getStorageClient() {
  if (storageClient) return storageClient;

  validateStorageEnvironment();

  const { storageBucket } = getEnvironment();
  storageClient = new Files({
    adapter: neon({ bucket: storageBucket })
  });

  return storageClient;
}
