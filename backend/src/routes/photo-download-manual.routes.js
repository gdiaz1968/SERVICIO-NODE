import { Router } from "express";
import { runManualPhotoDownload } from "../services/photo-download.service.js";

const router = Router();

router.post("/", async (request, response, next) => {
  const fotoId = request.body?.fotoId;

  if (
    typeof fotoId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(fotoId)
  ) {
    return response.status(400).json({
      success: false,
      code: "INVALID_FOTO_ID",
      message: "Debe indicar un FOTO_ID con formato UUID válido."
    });
  }

  try {
    const result = await runManualPhotoDownload(fotoId);

    if (result.status === "downloaded") {
      return response.status(200).json({
        success: true,
        message: "Fotografía descargada y verificada; Neon actualizado.",
        ...result
      });
    }

    if (result.status === "not_claimed") {
      return response.status(409).json({
        success: false,
        code: "PHOTO_NOT_ELIGIBLE",
        message: "La fotografía no está disponible para descarga manual. Puede no existir o no estar en un estado elegible.",
        ...result
      });
    }

    return response.status(502).json({
      success: false,
      code: "MANUAL_DOWNLOAD_FAILED",
      message: "La descarga no finalizó correctamente. Revisar el estado y el historial en Neon.",
      ...result
    });
  } catch (error) {
    if (error.code === "AUTOMATIC_WORKER_ENABLED") {
      return response.status(409).json({
        success: false,
        code: error.code,
        message: error.message
      });
    }

    if (error.code === "DOWNLOAD_ALREADY_RUNNING") {
      return response.status(409).json({
        success: false,
        code: error.code,
        message: error.message
      });
    }

    if (error.code === "INVALID_FOTO_ID") {
      return response.status(400).json({
        success: false,
        code: error.code,
        message: error.message
      });
    }

    return next(error);
  }
});

export default router;
