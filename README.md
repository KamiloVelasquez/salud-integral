# Salud Integral — React + Node.js
Proyecto académico completo del consultorio médico: frontend **React**, API **Node.js + Express**, persistencia **SQLite**, tres roles, citas, atención clínica, cobros, reportes y auditoría. Esta versión sustituye Flask/Jinja; la aplicación no requiere Python.

## 1. Requisitos
- **Node.js 24 LTS** (incluye npm y `node:sqlite`). Compruebe: `node --version`.
- Windows, Linux o macOS. No necesita instalar un servidor de base de datos.
- Descomprima el proyecto y abra una terminal dentro de `salud-integral-react-node` (la carpeta que contiene `package.json`).

## 2. Arranque rápido para presentar el proyecto
Ejecute estos comandos uno por uno:

```sh
npm ci
npm run init -- --demo
npm run build
npm start
```

1. `npm ci` instala exactamente las versiones del archivo de bloqueo.
2. `npm run init -- --demo` pide el nombre del administrador y tres contraseñas, ocultas al escribir. Use entre 12 y 128 caracteres. Crea recepción, médico, paciente ficticio y horarios para los siguientes 14 días. Se ejecuta una sola vez sobre una base nueva.
3. `npm run build` compila React en `dist/` (también se incluye una compilación en el ZIP).
4. `npm start` inicia Node en http://127.0.0.1:3000 y sirve tanto la web como la API.

**Abra http://127.0.0.1:3000**, no el archivo `index.html` con doble clic.

Cuentas demo:
- Administradora: el nombre que eligió.
- Recepción: `recepcion.demo`.
- Médico: `medico.demo`.

No hay contraseñas predeterminadas. Las claves elegidas se almacenan únicamente como hashes scrypt. Para comenzar sin datos demo, utilice `npm run init` en lugar del comando con `--demo`.

### Recorrido recomendado
1. Recepción: Pacientes → registrar o buscar paciente.
2. Agenda → seleccionar una fecha futura con horario, médico y turno → confirmar cita.
3. En esa fecha: «Registrar llegada» deja la cita en espera.
4. Médico: Mi agenda → misma fecha → Abrir atención → Guardar borrador → Cerrar y generar cobro.
5. Recepción: Cobros → Registrar pago → abrir comprobante → imprimir o guardar PDF.
6. Administradora: Reportes y Auditoría. También gestiona cuentas, médicos, tarifas y horarios.

La demo incluye un médico; el administrador puede registrar los cuatro del caso. El paciente no tiene portal.

## 3. Desarrollo
```sh
npm run dev
```
Abra http://127.0.0.1:5173. Vite sirve React y reenvía `/api` a Node en el puerto 3000. El backend se recarga al guardar. Si el puerto 3000 está ocupado, cierre la ejecución anterior de `npm start` antes de usar `npm run dev`.

## 4. Despliegue con Docker y HTTPS
Se incluye `Dockerfile`, `compose.yaml` y `Caddyfile`. Requiere un servidor Linux con Docker Compose, dominio que apunte al servidor y puertos 80/443 libres.

En Bash del servidor:
```sh
export DOMAIN=consultorio.su-dominio.com
docker compose up -d --build
docker compose exec app npm run init
```
Reemplace el dominio antes de ejecutar. Abra `https://SU_DOMINIO`. Caddy obtiene el certificado; requiere acceso a Internet y DNS correcto. No se ha contratado ni publicado infraestructura externa durante esta entrega.

- Caddy expone únicamente 80/443; Node escucha en la red interna, puerto 3000.
- El volumen `clinic-data` conserva la base entre despliegues.
- Sesiones opacas con cookie HttpOnly/SameSite=Strict, Secure en despliegue; en la base se guarda solo el hash del identificador de sesión.
- `TRUST_PROXY=1` se usa únicamente detrás del proxy controlado. No exponga directamente el contenedor Node con esa opción.
- Una instancia Node, sin clúster ni réplicas. Para escalar a varias sedes, migre persistencia y control de intentos a servicios compartidos.
- El límite de intentos de login vive en memoria del proceso y se reinicia al reiniciar Node.

### Variables opcionales
| Variable | Valor local | Función |
|---|---|---|
| `DATABASE` | `data/salud.db` | Archivo SQLite persistente |
| `HOST` | `127.0.0.1` | Interfaz de escucha; Docker usa `0.0.0.0` |
| `PORT` | `3000` | Puerto API y frontend compilado |
| `COOKIE_SECURE` | `0` | `1` en HTTPS |
| `TRUST_PROXY` | `0` | `1` solo detrás de Caddy controlado |
| `TZ` | Zona del sistema | Docker fija `America/Bogota` |

No se necesita una clave JWT: las sesiones se almacenan del lado del servidor, expiran a los treinta minutos y se invalidan al salir. No guarde contraseñas en archivos `.env` ni en argumentos de comandos.

## 5. Pruebas y evidencias
```sh
npm test
npm audit
```
Pruebas del dominio y API: concurrencia desde dos conexiones SQLite, cruces, duplicados, roles, CSRF, cierre atómico, reintentos, adendas, tarifa histórica, anulación y flujo completo.

Para repetir la prueba visual:
```sh
npx playwright install chromium
npm run build
npm run verify:browser
```
Usa una base temporal con datos ficticios y claves aleatorias no impresas. Captura pantallas, recorre la web real, prueba 100 solicitudes con concurrencia 20 y verifica respaldo/restauración. Resultados: `docs/verification.json`; pruebas: `docs/unit-tests.txt`. La carga usa pocos registros: no equivale a capacidad certificada de producción.

## 6. Respaldo y recuperación
```sh
npm run backup
```
Crea un archivo con fecha/hora mediante la API de respaldo de SQLite, consistente con WAL. Puede elegir un archivo nuevo con `npm run backup -- respaldo-nuevo.db`; no sobrescribe archivos existentes.

En Docker:
```sh
docker compose exec app npm run backup -- /srv/data/respaldo-nuevo.db
docker compose cp app:/srv/data/respaldo-nuevo.db ./respaldo-nuevo.db
```
Programe respaldo diario y traslado cifrado a un destino separado, con siete copias diarias. La planificación, el cifrado y el destino externo deben configurarse en el servidor; no están activos por incluir este código.

Restauración: detener la aplicación, preservar el volumen anterior y restaurar el respaldo en un volumen nuevo. Verificar permisos, `PRAGMA integrity_check`, conteos y recorrido funcional antes de volver a operar. Nunca mezclar un archivo restaurado con WAL antiguos ni sobrescribir la base en ejecución. Objetivos académicos: RPO 24 h y RTO 4 h; solo se ensayó restauración local, no el RTO del servidor externo.

## 7. Estructura
```text
client/src/main.jsx     Pantallas React y rutas por rol
client/src/api.js       Cliente HTTP, cookies y CSRF
client/src/style.css    Interfaz responsive
server/app.js           API Express y coordinación de casos de uso
server/security.js      Sesiones, hashes y middleware de permisos
server/domain.js        Agenda, atención, cobros, adendas y reglas
server/db.js            Esquema, consultas preparadas y transacciones
server/index.js         Inicio y cierre del servidor
scripts/init.js         Inicialización interactiva sin claves en texto plano
scripts/backup.js       Respaldo consistente
scripts/browser-check.js Verificación Chromium y recuperación
tests/                  Pruebas de Node.js
docs/                   PDF, Word, diagramas, capturas, esquema SQL y resultados
dist/                   Frontend compilado
```

## 8. Alcance y reglas
Se conservan CU01–CU11 y RF01–RF09 del caso. Citas de treinta minutos, validación de cruces por médico y paciente dentro de `BEGIN IMMEDIATE`; el horario mostrado no sustituye esa validación. La atención se cierra junto con el cobro en una transacción. La tarifa queda capturada en el primer borrador o cierre directo. No hay abonos. Un índice impide dos pagos vigentes del mismo cobro. Solo administración puede autorizar una anulación; el historial no se borra.

Recepción y administración no acceden a las notas clínicas. El médico solo consulta pacientes asignados. Las notas cerradas solo admiten adendas. No hay borrado físico desde la GUI; se retiran horarios o desactivan cuentas y médicos conservando trazabilidad. Los reportes usan fecha de cita, fecha UTC de cierre o fecha UTC de pago según su propósito.

Se excluyen telemedicina, aseguradoras, laboratorio, portal de pacientes, inventario, factura electrónica y pagos en línea. Es un proyecto académico con datos ficticios: antes de uso clínico real se necesita revisión normativa, seguridad, retención, cifrado de volúmenes, monitorización y carga representativa.

## 9. Entrega académica
`docs/Salud_Integral_React_Node_Evidencia_1.pdf` y `.docx` incluyen tres diagramas UML, mapa de navegación, capturas, matriz de trazabilidad y referencias. Complete portada y revise el formato exigido por la plataforma. Las figuras tienen editables DOT y versiones SVG/PNG; no se necesitan para arrancar la aplicación.

**Verificación pendiente de infraestructura:** Docker y HTTPS público deben comprobarse en el servidor de destino. La aplicación compilada sí se verifica localmente con Node y Chromium.
