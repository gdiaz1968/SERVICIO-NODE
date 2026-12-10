import { Router } from "express";
import { getPhotoDownloadStatus } from "../services/photo-download.service.js";

const router = Router();

router.get("/", (_request, response) => {
  return response.status(200).json({
    success: true,
    service: "SERVICIO-NODE",
    worker: getPhotoDownloadStatus(),
    timestamp: new Date().toISOString()
  });
});

export default router;
