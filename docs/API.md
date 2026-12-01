# API REST y permisos
El frontend y la API comparten origen. Las respuestas usan JSON. No se habilita CORS público.

## Sesión
1. `GET /api/session` crea o consulta la sesión y devuelve `{user, csrf}`.
2. `POST /api/login` recibe usuario/contraseña; devuelve nueva sesión y nuevo CSRF. La cookie es HttpOnly.
3. En todas las mutaciones: `Content-Type: application/json` y cabecera `X-CSRF-Token` con el valor recibido; el navegador incluye la cookie.
4. `POST /api/logout` elimina la sesión.

No se transmiten roles elegidos por el usuario para autorizar una acción: el servidor consulta la cuenta activa.

| Ruta | Método | Rol | Propósito |
|---|---|---|---|
| /api/patients?q= | GET / POST | Recepción | Buscar / crear / actualizar pacientes |
| /api/agenda?day=&doctor= | GET | Recepción / médico | Agenda filtrada y turnos disponibles; médico ve solo su agenda |
| /api/appointments | POST | Recepción | Crear o reprogramar; `id` indica reprogramación |
| /api/appointments/:id/state | POST | Recepción | Confirmación, llegada, cancelación o inasistencia |
| /api/appointments/:id/history | GET | Recepción / admin | Fechas anteriores y autor de reprogramaciones |
| /api/clinical/:id | GET / POST | Médico asignado | Consulta / borrador / cierre; `id` es el de la cita |
| /api/clinical/:id/addenda | POST | Médico asignado | Adenda a atención cerrada |
| /api/billing | GET | Recepción / admin | Cobros y pagos sin contenido clínico |
| /api/charges/:id/pay | POST | Recepción | Pago completo: medio Efectivo, Tarjeta o Transferencia |
| /api/payments/:id/void | POST | Admin | Anular con motivo, conservando historial |
| /api/receipts/:reference | GET | Recepción / admin | Comprobante interno |
| /api/settings | GET | Admin | Configuración administrativa |
| /api/users | POST | Admin | Crear cuenta y rol |
| /api/users/:id/toggle | POST | Admin | Activar/desactivar; no admite desactivarse a sí mismo |
| /api/doctors | POST | Admin | Guardar médico, especialidad y tarifa |
| /api/doctors/:id/toggle | POST | Admin | Activar/desactivar médico |
| /api/availability | POST | Admin | Agregar horario o bloqueo por fecha |
| /api/availability/:id/deactivate | POST | Admin | Retirar intervalo sin borrarlo; protege citas activas |
| /api/reports?start=&end=&doctor=&state= | GET | Admin | Citas, atenciones e ingresos; estado solo filtra citas |
| /api/audit?q= | GET | Admin | Últimos 500 eventos, por acción o usuario |

## Ejemplo de cita (datos ficticios)
```json
{"patient_id":1,"doctor_id":1,"starts":"2030-05-15T09:00","reason":"Control"}
```
La fecha debe pertenecer a un horario publicado. La duración es siempre treinta minutos.

## Respuestas y consistencia
- `400`: campos inválidos o regla de estado incumplida.
- `401`: sesión o autenticación requerida.
- `403`: permiso, origen o CSRF no permitido.
- `404`: registro inexistente.
- `409`: duplicidad, conflicto de horario, pago previo o registro cerrado.
- `429`: límite de intentos de login.
- `500`: fallo interno con mensaje genérico; no expone consultas ni contenido clínico.

El cierre de atención es idempotente: un reintento de cierre devuelve el identificador original. Cita, cierre, cobro y auditoría se confirman con transacciones `BEGIN IMMEDIATE`. Los endpoints no aceptan un importe libre para reducir un pago: cobran el importe histórico completo. El uso de SQLite síncrono es deliberado para una instancia pequeña, no un diseño distribuido.
