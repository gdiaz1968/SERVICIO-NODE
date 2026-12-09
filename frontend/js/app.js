const fileInput = document.querySelector("#photo-file");
const runButton = document.querySelector("#run-test");
const statusElement = document.querySelector("#status");
const resultElement = document.querySelector("#result");

runButton.addEventListener("click", async () => {
  const file = fileInput.files?.[0];

  resultElement.hidden = true;
  resultElement.textContent = "";

  if (!file) {
    statusElement.textContent = "Seleccioná una fotografía antes de ejecutar la prueba.";
    return;
  }

  runButton.disabled = true;
  statusElement.textContent = "Subiendo, descargando y verificando la fotografía...";

  try {
    const response = await fetch("/api/photos/roundtrip", {
      method: "POST",
      headers: { "Content-Type": file.type },
      body: file
    });

    const result = await response.json();
    resultElement.textContent = JSON.stringify(result, null, 2);
    resultElement.hidden = false;
    statusElement.textContent = result.success
      ? "PRUEBA EXITOSA: los hashes SHA-256 coinciden."
      : `PRUEBA NO COMPLETADA: ${result.message ?? "Revisá el resultado."}`;
  } catch {
    statusElement.textContent =
      "No se pudo contactar al backend. Verificá que SERVICIO-NODE esté iniciado.";
  } finally {
    runButton.disabled = false;
  }
});
