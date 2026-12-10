# SERVICIO-NODE

Backend Node.js para recibir fotografías de FOTOSSGM-APP, almacenarlas en Neon Object Storage y registrar sus metadatos e historial en Neon PostgreSQL.

## Estado del proyecto

- Estructura y backend Express: implementados.
- Conexión de lectura con Neon Object Storage: validada previamente.
- Recepción de fotografías desde FOTOSSGM-APP: implementada en código.
- Registro idempotente en Neon PostgreSQL: implementado en código.
- Descarga automática a PC, sincronización con SQL Server y asociación con OT: etapas posteriores.
- Servicio de Windows: todavía no instalado.

## Arquitectura

- `frontend/`: interfaz técnica anterior.
- `backend/`: API Node.js + Express.
- Neon Object Storage: bucket privado `fotos-sgm`.
- Neon PostgreSQL: tablas `fotossgm_registro` y `fotossgm_historial`.

## Requisitos

- Node.js 22 o superior.
- npm.
- Bucket privado `fotos-sgm habilitado en Neon.
- Cadena de conexión PostgreSQL de la rama `production`.

## Preparación local

Desde PowerShell:

```powershell
cd C:\proyectos\SERVICIO-NODE\backend
npm install
Copy-Item .env.example .env
```

Completar en `.env`:

- `DATABASE_URL`: cadena de conexión PostgreSQL de Neon, preferentemente conexión directa para esta API local.
- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`
- `AWS_ENDPOINT_URL_S3`
- `AWS_REGION=us-east-2`
- `NEON_STORAGE_BUCKET=fotos-sgm`
- `CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173`

El archivo `.env` contiene secretos y no debe subirse a Git ni compartirse.

## Ejecutar el backend

```powershell
npm run dev
```

El backend escucha exclusivamente en `127.0.0.1:3030`. Esta restricción es deliberada: en esta etapa solo permite pruebas desde la misma computadora y evita exponer una API de recepción sin autenticación a la red.

Comprobación:

```
GET http://127.0.0.1:3030/api/health
GET http://127.0.0.1:3030/api/storage/health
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
4. Sube el archivo a Neon Object Storage usando una clave determinística por UUID y hash.
5. Registra la fotografía en `fotossgm_registro`.
6. Registra el evento inicial en `fotossgm_historial`.
7. Devuelve confirmación con UUID, estado, fecha de servidor y hash.

Una respuesta HTTP 200 con `success: true` y el mismo `fotoId` confirma que el backend completó el registro. La PWA elimina su copia local pendiente únicamente después de validar esa respuesta.

### PATCH /api/photos/:fotoId/observation

Actualiza la observación de una fotografía ya recibida y agrega un evento al historial.

### POST /api/photos/roundtrip

Se conserva como prueba técnica anterior de subida, descarga y verificación SHA-256 en una carpeta local. No es el endpoint que utiliza la PWA para la recepción definitiva.

## Tablas de Neon

### fotossgm_registro

Registro maestro de la fotografía, metadatos, hash, ubicación en Storage y estados de procesamiento.

### fotossgm_historial

Auditoría de eventos y cambios de estado asociados a cada fotografía.

El objeto físico no se elimina en esta etapa. Tampoco se descarga a la PC ni se sincroniza con SQL Server.

## Seguridad y límites de esta etapa

- Las credenciales de Neon permanecen en el backend.
- El bucket es privado.
- El servidor escucha solo en loopback (`127.0.0.1`).
- CORS restringe los orígenes configurados; CORS no sustituye autenticación.
- No se habilita acceso desde celulares por LAN ni desde Internet todavía.
- No se despliega en Render.
- No se instala servicio Windows.
- No se modifica SQL Server.
- Se trabaja en la rama `SERVICIO`; no se crean ramas adicionales.

## Configuración de FOTOSSGM-APP

En la raíz del proyecto PWA, crear un archivo local `.env.local` a partir de `.env.example`:

```env
VITE_API_BASE_URL=http://localhost:3030
```

Luego reiniciar Vite. El valor `localhost` sirve únicamente si el navegador y SERVICIO-NODE se ejecutan en la misma computadora. Para usar celulares será necesario definir posteriormente un endpoint HTTPS accesible desde los dispositivos y un mecanismo de autenticación antes de exponer el backend.

## Próxima validación

1. Instalar dependencias del backend.
2. Configurar `.env` con DATABASE_URL y credenciales de Storage.
3. Ejecutar backend local.
4. Enviar una foto desde FOTOSSGM-APP.
5. Verificar el objeto privado en Neon Storage.
6. Verificar registro y evento en Neon PostgreSQL.
7. Repetir el mismo UUID y comprobar que no duplica registros.
