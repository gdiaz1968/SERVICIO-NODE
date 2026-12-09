import app from "./app.js";
import { getEnvironment } from "./config/environment.js";

const { port } = getEnvironment();

app.listen(port, () => {
  console.log(`SERVICIO-NODE escuchando en http://localhost:${port}`);
});
