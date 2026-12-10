# Cambio solicitado

Fuente: proyecto Salud Integral entregado en esta conversación y caso PDF recibido.
Cambiar: Flask/Python/Jinja → API Node.js/Express y frontend React/Vite.
Conservar: nombre Salud Integral; CU01–CU11; RF01–RF09; RN01–RN09; tres roles; paciente sin portal; citas de 30 minutos; prevención de cruces concurrentes; atención/cobro atómicos; adendas; pagos completos; auditoría sin notas; entrega Word/PDF y diagramas.
La persistencia de la aplicación usa el cliente oficial asíncrono `@libsql/client` contra Turso/libSQL. El entorno de desarrollo y las pruebas también pueden usar una URL `file:` explícita; producción exige URL y token Turso. El SQLite anterior no se transfiere automáticamente; `scripts/import-sqlite.js` ofrece una importación única, solo-lectura en origen y limitada a 5.000 registros.
Vercel sirve el build estático y enruta `/api/*` a la función Node de Express. Las variables `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN` deben configurarse en el proyecto de destino.
La versión Flask/Python/Jinja se conserva sin modificación. La nueva entrega no requiere Python para ejecutar la aplicación.
