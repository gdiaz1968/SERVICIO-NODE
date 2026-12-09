import app from "./app.js";
import { getEnvironment } from "./config/environment.js";

const { port } = getEnvironment();

app.listen(port, "127.0.0.1", () => {
  console.log(`SERVICIO-NODE escuchando en http://127.0.0.1:${port}`);
});
