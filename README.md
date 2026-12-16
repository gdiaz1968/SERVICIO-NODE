# SERVICIO-NODE

Backend Node.js para recibir fotografías de FOTOSSGM-APP, almacenarlas en Neon Object Storage y registrar sus metadatos e historial en Neon PostgreSQL. Incluye un worker local para descargar y verificar las fotografías en la PC.

## Estado del proyecto

- Recepción de fotografías desde FOTOSSGM-APP: implementada.
- Registro idempotente en Neon PostgreSQL: implementado.
- Autenticación de API con contraseña de operador y tokens Bearer de duración limitada: implementada en la rama de preparación.
- Descarga automática Neon Storage -> PC: implementada en código; requiere habilitación y prueba local.
- Sincronización con SQL Server y asociación con OT: etapas posteriores.
- Servicio de Windows: todavía no instalado.

## Arquitectura

- `frontend/`: interfaz técnica anterior.
- `backend/`: API Node.js + Express y worker de descarga.
- Neon Object Storage: bucket privado `fotos-sgm`.
- Neon PostgreSQL: tablas `fotossgm_registro` y `fotossgm_historial`.
- Carpeta local: `C:\proyectos\FOTOSSGM\FOTOS`.

## Requisitos

- Node.js 22 o superior.
- npm.
- Bucket privado `fotos-sgm` habilitado en Neon.
- Cadena de conexión PostgreSQL de la rama `production`.
- Credenciales vigentes de Neon Storage.

## Preparación local

Desde PowerShell:

```powershell
cd C:\proyectos\SERVICIO-NODE\backend
npm install
Copy-Item .env.example .env
```

Completar en `.env`:

- `DATABASE_URL`: cadena de conexión PostgreSQL de Neon.
- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `AWS_ENDPOINT_URL_S3`
- `AWS_REGION=us-east-2`
- `NEON_STORAGE_BUCKET=fotos-sgm`
- `LOCAL_PHOTOS_PATH=C:/proyectos/FOTOSSGM/FOTOS`
- `CORS_ORIGINS`: orígenes autorizados de FOTOSSGM-APP.
- `API_ACCESS_PASSWORD`: contraseña de acceso que ingresará el operador en la PWA.
- `API_TOKEN_SECRET`: secreto aleatorio de al menos 32 caracteres para firmar tokens.

El archivo `.env` contiene secretos y no debe subirse a Git ni compartirse. Si una credencial fue expuesta, debe revocarse y reemplazarse antes de habilitar el worker.

## Autenticación de la API

- `POST /api/auth/session` recibe JSON con `password` y devuelve un token Bearer firmado con vencimiento de 12 horas.
- Las rutas de fotografías, observaciones, estado/descarga local y comprobación de Neon Object Storage exigen `Authorization: Bearer <token>`.
- `GET /api/health` queda público y solo informa que el proceso HTTP está activo.
- La emisión de sesiones limita a cinco intentos fallidos por IP durante una ventana de 15 minutos.
- Cambiar `API_TOKEN_SECRET` invalida los tokens ya emitidos.

La contraseña y el token nunca deben escribirse en el repositorio. La comunicación con la API publicada debe utilizar HTTPS. La PWA debe solicitar la contraseña al operador, obtener el token y enviarlo en las solicitudes protegidas; no se debe incrustar una contraseña fija ni un token permanente en el código JavaScript.

## Ejecutar el backend

```powershell
npm start
```

En desarrollo local escucha en `127.0.0.1:3032`. En producción (`NODE_ENV=production`) escucha en `0.0.0.0`, salvo que se indique `HOST`. Render debe definir `LOCAL_DOWNLOAD_FEATURES_ENABLED=false` para desactivar las funciones que requieren el disco local.

Comprobaciones:

```
GET http://127.0.0.1:3032/api/health
POST http://127.0.0.1:3032/api/auth/session
GET http://127.0.0.1:3032/api/storage/health  (requiere Bearer)
```

## API de recepción

### POST /api/photos

Requiere autenticación Bearer y recibe una fotografía mediante `multipart/form-data`.

Campos requeridos:

| Campo | Tipo | Descripción |
|---|---|---|
| `photo` | Archivo | JPG, PNG, WEBP, GIF, HEIC, HEIF o AVIF; máximo 25 MB |
| `fotoId` | UUID | Identificador generado por FOTOSSGM-APP |
| `fileName` | Texto | Nombre automático generado por la PWA |
| `capturedAt` | Fecha ISO 8601 | Fecha/hora registrada por el dispositivo |
| `observation` | Texto | Opcional, máximo 500 caracteres |

Proceso:

1. Valida los campos y el formato.
2. Calcula SHA-256 del contenido recibido.
3. Comprueba si el UUID ya existe. Si ya existe con el mismo hash, responde como recepción idempotente; si el contenido es distinto, responde HTTP 409.
4. Sube el archivo a Neon Object Storage.
5. Registra la fotografía en `fotossgm_registro`.
6. Registra el evento inicial en `fotossgm_historial`.
7. Devuelve confirmación con UUID, estado, fecha de servidor y hash.

La PWA elimina su copia local pendiente únicamente después de validar la respuesta de recepción.

### PATCH /api/photos/:fotoId/observation

Requiere autenticación Bearer. Actualiza la observación de una fotografía ya recibida y agrega un evento al historial.

## Worker de descarga automática

El worker se ejecuta dentro del proceso local de SERVICIO-NODE. No requiere una aplicación adicional ni un Windows Service.

Las funciones locales están controladas por `LOCAL_DOWNLOAD_FEATURES_ENABLED`:
- Windows: `true` (valor predeterminado), habilita worker, estado, descarga manual y prueba roundtrip.
- Render: `false`, evita iniciar el worker y no monta las rutas de descarga local. La ruta `/api/photos/roundtrip` responde 404.

Variables de configuración:

| Variable | Valor predeterminado | Función |
|---|---:|---|
| `PHOTO_DOWNLOAD_ENABLED` | `false` | Habilita el worker |
| `PHOTO_DOWNLOAD_INTERVAL_MS` | `300000` | Intervalo de 5 minutos |
| `PHOTO_DOWNLOAD_BATCH_SIZE` | `5` | Máximo de fotografías por ciclo |
| `PHOTO_DOWNLOAD_LEASE_MS` | `600000` | Tiempo de vencimiento de una reclamación abandonada |

Para habilitarlo, primero rotar las credenciales que fueron expuestas y actualizar el `.env` local. Después configurar:

```env
PHOTO_DOWNLOAD_ENABLED=true
PHOTO_DOWNLOAD_INTERVAL_MS=300000
PHOTO_DOWNLOAD_BATCH_SIZE=5
PHOTO_DOWNLOAD_LEASE_MS=600000
```

El worker:
1. Reclama atómicamente una fotografía en estado `RECIBIDA` o `PENDIENTE_DESCARGA`.
2. Descarga el objeto desde el bucket configurado.
3. Verifica que el tamaño y SHA-256 coincidan con PostgreSQL.
4. Escribe primero un archivo temporal y luego lo renombra al nombre definitivo.
5. Si el archivo local ya existe y coincide, no vuelve a descargarlo.
6. Actualiza el registro a `DESCARGADA` y agrega el evento de auditoría.
7. Ante fallos recuperables, vuelve a `PENDIENTE_DESCARGA` para reintentar en otro ciclo. Ante diferencias de integridad o conflictos de archivo, registra `ERROR` y no sobrescribe el archivo existente.

**En esta etapa no se elimina ningún objeto de Neon Storage.** Tampoco se modifica SQL Server ni se asocia una fotografía a una OT.

El worker funciona solo mientras SERVICIO-NODE esté ejecutándose y la PC tenga conexión a Neon. Todavía no se instala como servicio de Windows.

## Seguridad y límites

- Las credenciales de Neon permanecen en el backend.
- El bucket es privado.
- CORS restringe orígenes, pero no sustituye autenticación.
- La autenticación agregada es una primera protección de acceso para la API; no sustituye controles adicionales como validación real del contenido de imagen, monitoreo, límites de consumo y gestión de usuarios individuales.
- No publicar hasta probar la autenticación y conectar la PWA para enviar tokens.
- En Render definir `NODE_ENV=production`, `LOCAL_DOWNLOAD_FEATURES_ENABLED=false`, `PHOTO_DOWNLOAD_ENABLED=false`, `CORS_ORIGINS` con el origen exacto de la PWA y las credenciales vigentes de Neon.
- Render debe proporcionar `PORT`; el servidor escucha en `0.0.0.0` en producción.
- No se instala servicio Windows.
- No se modifica SQL Server.
- El trabajo se mantiene en la rama `feature/separacion-api-local`; no se modifica `SERVICIO`, `main` ni `developer`.

## Configuración de FOTOSSGM-APP

La PWA debe configurar su URL de API, solicitar la contraseña del operador para obtener una sesión y adjuntar el token Bearer en cada llamada protegida. No incrustar credenciales en el bundle público.
