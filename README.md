# Salud Integral — React + Node.js

Aplicación académica de consultorio: frontend **React**, API **Node.js + Express**, persistencia **Turso/libSQL**, tres roles, citas, atención clínica, cobros, reportes y auditoría.

## Requisitos

- Node.js 24 y npm.
- Una base Turso y su token de autenticación para ejecución remota.
- Windows, Linux o macOS.

## Desarrollo local

Instale dependencias y configure el archivo `.env` (ya ignorado por Git):

```dotenv
TURSO_DATABASE_URL=file:./data/salud.db
```

Esta URL elige explícitamente una base libSQL local para desarrollo; no se usa un fallback automático. No necesita token para `file:`. Para probar contra una base remota, configure además `TURSO_AUTH_TOKEN` con el token de esa base. No imprima ni incluya tokens en el repositorio.

```sh
npm ci
npm run init -- --demo
npm run build
npm start
```

La inicialización interactiva solicita usuario, correo de recuperación y contraseña del administrador; las contraseñas se solicitan ocultas y se guardan como hashes scrypt. También crea los usuarios y horarios de demostración si se indicó `--demo`. Abra http://127.0.0.1:3000. No hay contraseñas predeterminadas. Para iniciar sin datos demo, ejecute `npm run init`.

Desarrollo con recarga:

```sh
npm run dev
```

Abra http://127.0.0.1:5173. Vite reenvía `/api` a Node en el puerto 3000.

Para depurar localmente contra la base de **producción** (todas las escrituras locales afectarán esa base), use `vercel env pull .env.development.local --environment=production` y luego `npm run dev:production`. Vercel no permite descargar valores sensibles; reemplace los marcadores `[SENSITIVE]` de `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN` en ese archivo local con los valores obtenidos directamente de Turso. No comparta esos valores. Para el trabajo habitual, use `npm run dev` con la base SQLite local.

## Despliegue en Vercel

1. Cree una base de datos Turso y genere un token de autenticación para ella.
2. Importe este proyecto en Vercel usando la raíz del repositorio. El build genera `dist/`; `vercel.json` configura el build y las rutas de frontend.
3. En **Project → Settings → Environment Variables**, configure estos nombres exactamente para los entornos deseados:
   - `TURSO_DATABASE_URL` — URL de la base Turso.
   - `TURSO_AUTH_TOKEN` — token privado de esa base.
   - `RESEND_API_KEY` — clave privada de Resend para enviar recuperación por correo.
   - `EMAIL_FROM` — remitente verificado en Resend, por ejemplo `Salud Integral <no-reply@tu-dominio.com>`.
   - `PUBLIC_BASE_URL` — origen público de la app, por ejemplo `https://tu-dominio.com`.
4. Vuelva a desplegar después de añadir o cambiar variables.

`api/index.js` entrega todas las rutas `/api/*` a una instancia Express compartida durante la vida de la función; `vercel.json` las reescribe a esa función antes del fallback del frontend. La instancia del cliente libSQL se conserva entre invocaciones cálidas; no se crea una conexión nueva por petición. Vercel sirve el frontend estático y enruta las rutas de cliente a `index.html`, excluyendo `/api/*`. En producción la aplicación rechaza explícitamente URLs `file:` o credenciales Turso ausentes.

El enlace **¿Olvidó su contraseña?** envía un token de un solo uso, válido por 30 minutos, mediante Resend. Para activar esta opción se requieren las tres variables de correo anteriores y un remitente verificado. Administración puede guardar el correo de cada cuenta y restablecer las contraseñas de otros usuarios desde **Administración**. Ambas formas cierran las sesiones activas de la cuenta. Las solicitudes públicas responden de forma genérica para no revelar si un correo pertenece a una cuenta.

**Registrarse** crea una solicitud pendiente, no una cuenta con acceso inmediato. Administración la revisa, asigna recepción o médico y define la contraseña inicial; no se puede solicitar ni asignar el rol de administrador desde el formulario público. Entregue la contraseña inicial por un canal seguro. Los datos duplicados no revelan si ya existe una cuenta.

La aplicación no se ha desplegado ni probado contra una base Turso o proyecto Vercel real en esta entrega.

## Inicialización e importación

`npm run init -- --demo` inicializa la base indicada por las variables de entorno. Solicita un correo para recuperación del administrador. La inicialización debe ejecutarse una vez por base nueva; no crea usuarios en cada arranque. Las cuentas demo no tienen correo hasta que administración lo configure.

Si pierde el acceso al administrador `admin`, puede restablecerlo desde una terminal interactiva. Confirme primero que `.env.development.local` apunta a la base Turso de producción y ejecute `node --env-file=.env.development.local scripts/reset-admin-password.js`. El comando pide confirmación explícita, solicita la contraseña dos veces sin mostrarla y revoca las sesiones existentes. No comparta ni registre la nueva contraseña.

La antigua base SQLite **no se transfiere automáticamente**. Para una base existente pequeña, primero configure `.env` con el destino Turso y luego use:

```sh
npm run import -- "data/salud.db"
```

La importación abre el SQLite de origen en solo lectura, se rechaza si el destino tiene registros y permite hasta 5.000 registros en total para limitar el tamaño y duración de la transacción. Solo imprime el conteo final, nunca los valores de filas. Haga y verifique un respaldo cifrado del origen antes de migrar; trate ambos archivos y el destino como datos sensibles. Para bases mayores, prepare una migración por lotes revisada y ensayada en una base no productiva.

## Docker y copias de seguridad

`compose.yaml` también requiere `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN` en el entorno de Docker Compose. Mantenga el token en el gestor de secretos del despliegue o en un `.env` local ignorado por Git. Caddy termina HTTPS; active `COOKIE_SECURE=1` y use `TRUST_PROXY=1` solo detrás del proxy controlado.

La base reside en Turso, no en un volumen de SQLite del contenedor. Configure y compruebe la política de respaldo/exportación desde Turso y mantenga copias protegidas fuera del servicio según sus requisitos de recuperación. Los respaldos anteriores de SQLite no se restauran directamente como respaldo de Turso; pueden importarse mediante el paso anterior.

## Pruebas

```sh
npm test
npm run build
```

Las pruebas usan `file::memory:` con el cliente libSQL y datos ficticios; no necesitan credenciales de nube. Cubren rutas, sesión/CSRF, roles, reglas de agenda, transacciones clínicas, cobros, auditoría, recuperación por token y restablecimiento administrativo. La prueba opcional `npm run verify:browser` requiere Chromium de Playwright.

## Variables de entorno

| Variable             | Propósito                                                 |
| -------------------- | --------------------------------------------------------- |
| `TURSO_DATABASE_URL` | URL Turso; localmente puede ser `file:./data/salud.db`    |
| `TURSO_AUTH_TOKEN`   | Token de la base remota; requerido con URLs Turso         |
| `RESEND_API_KEY`     | Clave de Resend para enviar correos de recuperación        |
| `EMAIL_FROM`         | Remitente verificado en Resend                             |
| `PUBLIC_BASE_URL`    | Origen público HTTPS para enlaces de recuperación          |
| `HOST`               | Interfaz local de escucha (predeterminado `127.0.0.1`)    |
| `PORT`               | Puerto del servidor (predeterminado `3000`)               |
| `COOKIE_SECURE`      | `1` para cookies HTTPS                                    |
| `TRUST_PROXY`        | `1` solo detrás de un proxy confiable                     |
| `TZ`                 | Zona horaria del proceso; contenedor usa `America/Bogota` |

No se admiten `DATABASE` ni un fallback implícito a SQLite. Sin la configuración apropiada, el servidor falla al iniciar con un error claro.

## Estructura

```text
client/src/                 React y API HTTP same-origin
server/app.js               Rutas Express y coordinación
server/security.js          Sesiones, hash y permisos
server/domain.js            Agenda, atención y cobros
server/db.js                Cliente libSQL async y esquema
api/[...path].js            Función Node para /api/* en Vercel
scripts/init.js             Inicialización interactiva
scripts/import-sqlite.js    Importación acotada del SQLite anterior
tests/                      Pruebas locales libSQL en memoria
```

Es un proyecto académico con datos ficticios. Antes de uso clínico real se requiere revisión normativa, seguridad, retención, cifrado, monitorización y pruebas operativas representativas.
