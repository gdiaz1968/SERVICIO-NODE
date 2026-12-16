# SERVICIO-NODE

Backend Node.js para recibir fotografías de FOTOSSGM-APP, almacenarlas en Neon Object Storage y registrar sus metadatos e historial en Neon PostgreSQL. Incluye un worker local para descargar y verificar las fotografías en la PC.

## Estado del proyecto

- Recepción de fotografías desde FOTOSSGM-APP: implementada.
- Registro idempotente en Neon PostgreSQL: implementado.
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

El archivo `.env` contiene secretos y no debe subirse a Git ni compartirse. Si una credencial fue expuesta, debe revocarse y reemplazarse antes de habilitar el worker.

## Ejecutar el backend

```powershell
npm start
```

En desarrollo local escucha en `127.0.0.1:3032`. En producción (`NODE_ENV=production`) escucha en `0.0.0.0`, salvo que se indique `HOST`. Render debe definir `LOCAL_DOWNLOAD_FEATURES_ENABLED=false` para desactivar las funciones que requieren el disco local.

Comprobaciones:

```
GET http://127.0.0.1:3032/api/health
GET http://127.0.0.1:3032/api/storage/health
GET http://127.0.0.1:3032/api/download/status
```

## API de recepción

### POST /api/photos

Recibe una fotografía mediante `multipart/form-data`.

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

Actualiza la observación de una fotografía ya recibida y agrega un evento al historial.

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

1. Reclama atómicamente una fotografía en estado `RECIBIDA` o `PENDIENTE_DESCARGA`. Usa bloqueo de filas y vencimiento de reclamaciones para evitar procesamiento concurrente y recuperar tareas abandonadas.
2. Descarga el objeto desde el bucket configurado.
3. Verifica que el tamaño y SHA-256 coincidan con PostgreSQL.
4. Escribe primero un archivo temporal y luego lo renombra al nombre definitivo.
5. Si el archivo local ya existe y coincide, no vuelve a descargarlo.
6. Actualiza el registro a `DESCARGADA` y agrega el evento de auditoría.
7. Ante fallos recuperables, vuelve a `PENDIENTE_DESCARGA` para reintentar en otro ciclo. Ante diferencias de integridad o conflictos de archivo, registra `ERROR` y no sobrescribe el archivo existente.

Estado del worker:

`GET http://127.0.0.1:3032/api/download/status`

**En esta etapa no se elimina ningún objeto de Neon Storage.** Tampoco se modifica SQL Server ni se asocia una fotografía a una OT.

El worker funciona solo mientras SERVICIO-NODE esté ejecutándose y la PC tenga conexión a Neon. Todavía no se instala como servicio de Windows.

## Tablas de Neon

### fotossgm_registro

Registro maestro de la fotografía, metadatos, hash, ubicación en Storage y estado de procesamiento.

### fotossgm_historial

Auditoría de eventos y cambios de estado asociados a cada fotografía.

## Seguridad y límites

- Las credenciales de Neon permanecen en el backend.
- El bucket es privado.
- CORS restringe orígenes, pero no sustituye autenticación.
- La API de recepción todavía no tiene autenticación. No publicar en Internet ni conectar la PWA de producción hasta implementar esa protección.
- En Render definir `NODE_ENV=production`, `LOCAL_DOWNLOAD_FEATURES_ENABLED=false`, `CORS_ORIGINS` con el origen exacto de la PWA y las credenciales vigentes de Neon.
- El servidor utiliza el puerto `PORT` proporcionado por Render y escucha en `0.0.0.0` en producción.
- No se instala servicio Windows.
- No se modifica SQL Server.
- Se trabaja en la rama `SERVICIO`; no se crean ramas adicionales.

## Configuración de FOTOSSGM-APP

En la raíz del proyecto PWA, el archivo local `.env.local` debe incluir:

```env
VITE_API_BASE_URL=http://localhost:3032
```

Luego reiniciar Vite. El valor `localhost` sirve únicamente si el navegador y SERVICIO-NODE se ejecutan en la misma computadora.

