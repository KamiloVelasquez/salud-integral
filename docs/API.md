# API REST y permisos

El frontend y la API comparten origen. Las respuestas usan JSON. No se habilita CORS público.

## Sesión

1. `GET /api/session` crea o consulta la sesión y devuelve `{user, csrf}`.
2. `POST /api/login` recibe usuario/contraseña; devuelve nueva sesión y nuevo CSRF. La cookie es HttpOnly.
3. En todas las mutaciones: `Content-Type: application/json` y cabecera `X-CSRF-Token` con el valor recibido; el navegador incluye la cookie.
4. `POST /api/logout` elimina la sesión.
5. La solicitud de recuperación responde igual exista o no una cuenta. El token se guarda como hash, vence en 30 minutos y solo puede usarse una vez.

No se transmiten roles elegidos por el usuario para autorizar una acción: el servidor consulta la cuenta activa.

| Ruta                                    | Método     | Rol                | Propósito                                                      |
| --------------------------------------- | ---------- | ------------------ | -------------------------------------------------------------- |
| /api/patients?q=                        | GET / POST | Recepción          | Buscar / crear / actualizar pacientes                          |
| /api/agenda?day=&doctor=                | GET        | Recepción / médico | Agenda filtrada y turnos disponibles; médico ve solo su agenda |
| /api/appointments                       | POST       | Recepción          | Crear o reprogramar; `id` indica reprogramación                |
| /api/appointments/:id/state             | POST       | Recepción          | Confirmación, llegada, cancelación o inasistencia              |
| /api/appointments/:id/history           | GET        | Recepción / admin  | Fechas anteriores y autor de reprogramaciones                  |
| /api/clinical/:id                       | GET / POST | Médico asignado    | Consulta / borrador / cierre; `id` es el de la cita            |
| /api/clinical/:id/addenda               | POST       | Médico asignado    | Adenda a atención cerrada                                      |
| /api/billing                            | GET        | Recepción / admin  | Cobros y pagos sin contenido clínico                           |
| /api/charges/:id/pay                    | POST       | Recepción          | Pago completo: medio Efectivo, Tarjeta o Transferencia         |
| /api/payments/:id/void                  | POST       | Admin              | Anular con motivo, conservando historial                       |
| /api/receipts/:reference                | GET        | Recepción / admin  | Comprobante interno                                            |
| /api/settings                           | GET        | Admin              | Configuración administrativa                                   |
| /api/password-reset/request             | POST       | Público            | Solicitar enlace por correo sin revelar si existe la cuenta     |
| /api/password-reset/complete            | POST       | Público            | Cambiar clave con token vigente; cierra sesiones anteriores    |
| /api/registration-requests              | POST       | Público            | Enviar una solicitud pendiente sin crear acceso                 |
| /api/registration-requests              | GET        | Admin              | Consultar solicitudes pendientes                               |
| /api/registration-requests/:id/approve  | POST       | Admin              | Crear cuenta asignando rol no administrativo                  |
| /api/registration-requests/:id/reject   | POST       | Admin              | Rechazar y eliminar una solicitud                              |
| /api/users                              | POST       | Admin              | Crear cuenta, correo de recuperación y rol                     |
| /api/users/:id/email                    | POST       | Admin              | Actualizar correo de recuperación                              |
| /api/users/:id/password                 | POST       | Admin              | Restablecer la clave de otra cuenta y cerrar sus sesiones      |
| /api/users/:id/toggle                   | POST       | Admin              | Activar/desactivar; no admite desactivarse a sí mismo          |
| /api/doctors                            | POST       | Admin              | Guardar médico, especialidad y tarifa                          |
| /api/doctors/:id/toggle                 | POST       | Admin              | Activar/desactivar médico                                      |
| /api/availability                       | POST       | Admin              | Agregar horario o bloqueo por fecha                            |
| /api/availability/:id/deactivate        | POST       | Admin              | Retirar intervalo sin borrarlo; protege citas activas          |
| /api/reports?start=&end=&doctor=&state= | GET        | Admin              | Citas, atenciones e ingresos; estado solo filtra citas         |
| /api/audit?q=                           | GET        | Admin              | Últimos 500 eventos, por acción o usuario                      |

## Ejemplo de cita (datos ficticios)

```json
{
  "patient_id": 1,
  "doctor_id": 1,
  "starts": "2030-05-15T09:00",
  "reason": "Control"
}
```

La fecha debe pertenecer a un horario publicado. La duración es siempre treinta minutos.

## Respuestas y consistencia

- `400`: campos inválidos o regla de estado incumplida.
- `401`: sesión o autenticación requerida.
- `403`: permiso, origen o CSRF no permitido.
- `404`: registro inexistente.
- `409`: duplicidad, conflicto de horario, pago previo o registro cerrado.
- `429`: límite de intentos de login o solicitudes de recuperación.
- `202`: solicitud de recuperación aceptada con respuesta genérica.
- `503`: recuperación por correo no configurada.
- `500`: fallo interno con mensaje genérico; no expone consultas ni contenido clínico.

El cierre de atención es idempotente: un reintento de cierre devuelve el identificador original. Cita, cierre, cobro y auditoría se confirman con transacciones asíncronas de escritura del cliente libSQL. Los endpoints no aceptan un importe libre para reducir un pago: cobran el importe histórico completo. La conexión Turso se reutiliza por instancia; las reglas de dominio y las restricciones relacionales se aplican en libSQL.

La recuperación por correo utiliza Resend. Configure `RESEND_API_KEY`, un `EMAIL_FROM` verificado y `PUBLIC_BASE_URL` con el origen HTTPS de la aplicación en producción. La recuperación de administración permite restablecer la clave de otros usuarios; no permite cambiar la propia desde ese formulario.

El registro público solo crea solicitudes pendientes. Al aprobar, administración asigna recepción o médico y define una contraseña inicial; el rol administrador no puede asignarse desde solicitudes. La contraseña debe entregarse por un canal seguro fuera de la aplicación.
