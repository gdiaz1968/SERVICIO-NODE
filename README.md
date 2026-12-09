# SERVICIO-NODE

Servicio Node.js para gestionar la transferencia de fotografías de FOTOSSGM hacia Neon Object Storage y su recuperación en un equipo Windows.

## Estado del proyecto

**Etapa 1 — estructura y backend básico: completada.**

**Etapa 2 — comprobación de conexión con Neon: endpoint implementado, pendiente de prueba con credenciales válidas.**

La carga/descarga de fotografías, la verificación SHA-256 y la instalación como servicio de Windows todavía no están implementadas.

## Arquitectura

- `frontend/`: interfaz web mínima en HTML, CSS y JavaScript puro.
- `backend/`: API Node.js con Express.
- `backend/src/config/`: lectura y validación de configuración.
- `backend/src/routes/`: rutas HTTP de salud del servicio y almacenamiento.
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

El bucket se configura mediante `NEON_STORAGE_BUCKET` (por defecto `fotos-sgm`).

No subir nunca el archivo `.env` a Git ni compartir sus credenciales en conversaciones, capturas o registros. El repositorio incluye `.env.example` sin credenciales.

## Ejecutar el backend

```powershell
npm run dev
```

### Salud del servicio

```
GET http://localhost:3030/api/health
```

La respuesta esperada contiene `success: true` y `status: "OK"`. Este endpoint solo verifica que Express está funcionando; no comprueba Neon.

### Salud de Neon Object Storage

```
GET http://localhost:3030/api/storage/health
```

Este endpoint inicializa el adaptador oficial `files-sdk/neon` y ejecuta una consulta de listado de solo lectura limitada al prefijo reservado `__servicio_node_healthcheck__/`.

- HTTP 200: el backend pudo autenticarse y ejecutar la consulta de lectura.
- HTTP 503: no pudo validar el acceso. Revisar localmente las variables de entorno, la región, el endpoint y la correspondencia de las credenciales con la rama.
- No crea, modifica ni elimina objetos.
- No devuelve credenciales ni detalles internos de la excepción.

La comprobación requiere que las credenciales tengan permiso para listar objetos en el bucket. La respuesta exitosa confirma acceso de lectura/listado; no demuestra todavía permisos de escritura ni descarga.

## Neon Object Storage

El backend utiliza el adaptador oficial `files-sdk/neon` con el bucket existente `fotos-sgm`. La configuración no crea, modifica ni elimina buckets. La comprobación de salud solo ejecuta un listado limitado por prefijo.

## Restricciones

- No se utiliza SQLite ni otra base local.
- No se despliega en Render.
- No se crean ramas adicionales: el trabajo se realiza sobre `SERVICIO`.
- No se instala todavía un servicio de Windows.
- No se implementa aún la carga/descarga de fotografías.
- Las credenciales de Neon permanecen exclusivamente en el backend.

## Próxima etapa

Una vez validado el acceso de lectura, planificar y autorizar por separado la prueba controlada de escritura y descarga: seleccionar una fotografía, subirla a Neon, descargarla a `D:\\FOTOSSGM\\prueba\\` y comparar SHA-256 para comprobar que el archivo recuperado es idéntico al original.
