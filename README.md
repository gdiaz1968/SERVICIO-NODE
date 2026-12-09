# SERVICIO-NODE

Servicio Node.js para gestionar la transferencia de fotografías de FOTOSSGM hacia Neon Object Storage y su recuperación en un equipo Windows.

## Estado del proyecto

**Etapa 1 — estructura y backend básico: completada.**

**Etapa 2 — comprobación de conexión con Neon: validada.** El endpoint de salud ejecutó correctamente una consulta de listado de solo lectura.

**Etapa 3 — prueba controlada de transferencia: implementada, pendiente de ejecución local.**

La instalación como servicio de Windows y la integración con SGM VB.NET todavía no están implementadas.

## Arquitectura

- `frontend/`: interfaz web en HTML, CSS y JavaScript puro.
- `backend/`: API Node.js con Express.
- `backend/src/config/`: lectura y validación de configuración.
- `backend/src/routes/`: salud del servicio, salud del almacenamiento y prueba de transferencia.
- `windows/`: documentación futura para instalación como servicio.

## Requisitos

- Node.js 22 o superior (requisito de Files SDK).
- npm.
- Acceso al bucket privado `fotos-sgm` en Neon Object Storage.

## Preparación local

Desde PowerShell:

```powershell
cd backend
npm install
Copy-Item .env.example .env
```

Completar en `.env` las variables entregadas por Neon para la rama correspondiente:

- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `AWS_ENDPOINT_URL_S3`
- `AWS_REGION`

El bucket se configura mediante `NEON_STORAGE_BUCKET` (por defecto `fotos-sgm`). El destino local por defecto es `C:/proyectos/FOTOSSGM/FOTOS`.

No subir nunca el archivo `.env` a Git ni compartir sus credenciales. El repositorio incluye `.env.example` sin credenciales.

## Ejecutar el backend

```powershell
cd backend
npm run dev
```

El servidor escucha exclusivamente en `127.0.0.1:3030` para que esta interfaz de prueba no quede expuesta a otros equipos de la red local.

Abrir en el navegador:

```
http://127.0.0.1:3030/
```

## Endpoints

### Salud del servicio

```
GET http://127.0.0.1:3030/api/health
```

Confirma que Express está funcionando; no comprueba Neon.

### Salud de Neon Object Storage

```
GET http://127.0.0.1:3030/api/storage/health
```

Ejecuta una consulta de listado de solo lectura limitada al prefijo reservado `__servicio_node_healthcheck__/`.

- HTTP 200: autenticación y consulta de lectura correctas.
- HTTP 503: no se pudo validar el acceso.
- No crea, modifica ni elimina objetos.

### Prueba de transferencia de fotografía

La interfaz permite seleccionar una imagen JPG, PNG, WEBP o GIF de hasta 25 MB y ejecuta:

```
POST /api/photos/roundtrip
Content-Type: image/jpeg | image/png | image/webp | image/gif

[cuerpo binario de la imagen]
```

El backend:

1. Calcula SHA-256 del archivo original.
2. Lo sube a Neon bajo una clave única dentro de `__servicio_node_test__/`.
3. Descarga el objeto recién subido.
4. Guarda la copia recuperada en `C:/proyectos/FOTOSSGM/FOTOS/`.
5. Compara tamaño y SHA-256 del original y la copia.

Una respuesta HTTP 200 con `success: true` e `identical: true` confirma que la copia recuperada es idéntica al archivo enviado.

Los objetos de prueba quedan en el bucket para inspección. No se borran automáticamente. Cada ejecución crea un nombre único.

## Restricciones y seguridad

- No se utiliza SQLite ni otra base local.
- No se despliega en Render.
- El trabajo se realiza sobre la rama `SERVICIO`; no se crean ramas adicionales.
- No se instala todavía un servicio de Windows.
- Las credenciales de Neon permanecen exclusivamente en el backend.
- El servidor de prueba escucha solo en loopback (`127.0.0.1`).
- La ruta de prueba acepta únicamente los cuatro tipos de imagen indicados y limita el cuerpo a 25 MB.
- La prueba escribe un objeto en el bucket y un archivo en el directorio local configurado; no elimina objetos.

## Próximo paso

Ejecutar la prueba desde el equipo Windows y comprobar que el resultado indique `identical: true`. La instalación como servicio de Windows se planificará después de validar esta transferencia.
