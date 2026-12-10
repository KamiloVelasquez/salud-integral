import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createApp } from "../server/app.js";
import * as D from "../server/domain.js";
import { seed, client } from "./fixtures.js";
let db, app, server, base, password, day, starts;
const sentResetEmails = [];
beforeEach(async () => {
  sentResetEmails.length = 0;
  ({ app, db } = createApp({
    database: "file::memory:",
    publicBaseUrl: "https://salud.example",
    sendResetEmail: async (email) => sentResetEmails.push(email),
  }));
  password = randomBytes(20).toString("hex");
  ({ day, starts } = await seed(db, password));
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = "http://127.0.0.1:" + server.address().port;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  db.close();
});
const data = () => ({
  patient_id: 1,
  doctor_id: 1,
  starts,
  reason: "Control ficticio",
});
const fields = {
  reason: "Prueba clínica ficticia",
  history: "Sin antecedentes en la demo",
  findings: "Ejemplo",
  assessment: "Ejemplo",
  instructions: "Ejemplo",
};
async function closed() {
  const id = await D.book(db, 2, data());
  await D.changeState(db, 2, id, "en espera");
  await D.saveEncounter(db, 3, id, fields, true);
  return id;
}
test("E01: una reserva bloquea el mismo turno para el paciente", async () => {
  await D.book(db, 2, data());
  await assert.rejects(
    () => D.book(db, 2, { ...data(), patient_id: 2 }),
    (error) => error.status === 409,
  );
  assert.equal((await db.get("SELECT count(*) n FROM appointments")).n, 1);
});
test("E02: documento duplicado rechazado por API", async () => {
  const c = await client(base, "recepcion", password);
  const r = await c.request("/patients", {
    doc_type: "demo",
    document: "ficticio-001",
    name: "Duplicado",
    birth: "2000-01-01",
    phone: "000",
    email: "",
  });
  assert.equal(r.status, 409);
  assert.equal((await db.get("SELECT count(*) n FROM patients")).n, 2);
});
test("E03: recepción y administración no reciben notas clínicas", async () => {
  await closed();
  for (const role of ["recepcion", "admin"]) {
    const c = await client(base, role, password);
    const r = await c.request("/clinical/1");
    assert.equal(r.status, 403);
    assert.ok(!JSON.stringify(r.data).includes(fields.reason));
  }
});
test("E04: cierre repetido es idempotente y no modifica nota", async () => {
  const id = await closed();
  await D.saveEncounter(
    db,
    3,
    id,
    { ...fields, reason: "Cambio no autorizado" },
    true,
  );
  assert.equal((await db.get("SELECT count(*) n FROM charges")).n, 1);
  assert.equal(
    (await db.get("SELECT reason FROM encounters")).reason,
    fields.reason,
  );
  await assert.rejects(
    () => D.saveEncounter(db, 3, id, fields, false),
    /cerrada/,
  );
});
test("Cierre fallido revierte nota, estado y cobro", async () => {
  const id = await D.book(db, 2, data());
  await D.changeState(db, 2, id, "en espera");
  await db.run(
    "CREATE TRIGGER fail_charge BEFORE INSERT ON charges BEGIN SELECT RAISE(ABORT, 'test failure'); END",
  );
  await assert.rejects(() => D.saveEncounter(db, 3, id, fields, true));
  assert.equal(
    (await db.get("SELECT status FROM appointments")).status,
    "en espera",
  );
  assert.equal((await db.get("SELECT count(*) n FROM encounters")).n, 0);
});
test("E05: segundo pago rechazado", async () => {
  await closed();
  await D.pay(db, 2, 1, "Efectivo");
  await assert.rejects(() => D.pay(db, 2, 1, "Tarjeta"), /ya está pagado/);
  assert.equal((await db.get("SELECT count(*) n FROM payments")).n, 1);
});
test("Paciente no puede cruzar citas entre médicos", async () => {
  await db.run(
    "INSERT INTO users(username,password,role) VALUES('otro','hash ficticio','medico')",
  );
  await db.run(
    "INSERT INTO doctors(user_id,name,specialty,fee) VALUES(4,'Otro médico','General',80000)",
  );
  await db.run(
    "INSERT INTO availability(doctor_id,day,start,end) VALUES(2,?,?,?)",
    day,
    "08:00",
    "17:00",
  );
  await D.book(db, 2, data());
  await assert.rejects(
    () => D.book(db, 2, { ...data(), doctor_id: 2 }),
    /Conflicto/,
  );
});
test("Fuera de horario y bloqueos se rechazan", async () => {
  await assert.rejects(
    () => D.book(db, 2, { ...data(), starts: day + "T07:00" }),
    /fuera/,
  );
  await db.run(
    "INSERT INTO availability(doctor_id,day,start,end,blocked) VALUES(1,?,?,?,1)",
    day,
    "09:00",
    "10:00",
  );
  await assert.rejects(() => D.book(db, 2, data()), /bloqueado/);
});
test("Reprogramación preserva fecha original y autor", async () => {
  const id = await D.book(db, 2, data());
  await D.book(db, 2, { ...data(), id, starts: day + "T10:00" }, id);
  const r = await db.get("SELECT * FROM reschedules");
  assert.equal(r.old_start, starts);
  assert.equal(r.author, 2);
});
test("Cancelación libera turno y no permite iniciar atención", async () => {
  const id = await D.book(db, 2, data());
  await assert.rejects(() => D.changeState(db, 2, id, "no asistió"), /antes/);
  await D.changeState(db, 2, id, "cancelada");
  await assert.rejects(
    () => D.saveEncounter(db, 3, id, fields, true),
    /espera/,
  );
  await D.book(db, 2, data());
});
test("Solo médico asignado puede registrar atención", async () => {
  const id = await D.book(db, 2, data());
  await D.changeState(db, 2, id, "en espera");
  await assert.rejects(
    () => D.saveEncounter(db, 1, id, fields, true),
    /asignada/,
  );
});
test("Tarifa capturada en borrador no cambia después", async () => {
  const id = await D.book(db, 2, data());
  await D.changeState(db, 2, id, "en espera");
  await D.saveEncounter(db, 3, id, fields, false);
  await db.run("UPDATE doctors SET fee=150000 WHERE id=1");
  await D.saveEncounter(db, 3, id, fields, true);
  assert.equal((await db.get("SELECT amount FROM charges")).amount, 80000);
});
test("Permisos de rutas, hash de sesión y protección CSRF", async () => {
  const c = await client(base, "recepcion", password);
  assert.equal((await c.request("/settings")).status, 403);
  assert.equal(
    (
      await fetch(base + "/api/patients", {
        method: "POST",
        headers: { cookie: c.cookie, "Content-Type": "application/json" },
        body: "{}",
      })
    ).status,
    403,
  );
  assert.ok(
    !(
      await db.get("SELECT token_hash FROM sessions WHERE user_id=2")
    ).token_hash.includes(c.cookie.split("=")[1]),
  );
});
test("Usuario desactivado pierde acceso", async () => {
  const c = await client(base, "recepcion", password);
  await db.run("UPDATE users SET active=0 WHERE id=2");
  assert.equal((await c.request("/patients")).status, 401);
});
test("Anulación solo administradora; historial permanece", async () => {
  await closed();
  await D.pay(db, 2, 1, "Efectivo");
  const r = await client(base, "recepcion", password);
  assert.equal(
    (await r.request("/payments/1/void", { reason: "Error" })).status,
    403,
  );
  const a = await client(base, "admin", password);
  assert.equal(
    (await a.request("/payments/1/void", { reason: "Error de registro" }))
      .status,
    200,
  );
  await D.pay(db, 2, 1, "Tarjeta");
  assert.equal((await db.get("SELECT count(*) n FROM payments")).n, 2);
  assert.equal(
    (await db.get("SELECT count(*) n FROM payments WHERE voided IS NULL")).n,
    1,
  );
});
test("Adenda conserva autor sin copiar notas a auditoría", async () => {
  const id = await closed();
  await D.addendum(db, 3, id, "CONTENIDO CLINICO PRIVADO");
  assert.equal((await db.get("SELECT author FROM addenda")).author, 3);
  assert.ok(
    !JSON.stringify(await db.all("SELECT * FROM audit")).includes(
      "CONTENIDO CLINICO PRIVADO",
    ),
  );
});
test("Recorrido completo por API y comprobante", async () => {
  const r = await client(base, "recepcion", password);
  assert.equal((await r.request("/appointments", data())).status, 200);
  assert.equal(
    (await r.request("/appointments/1/state", { state: "en espera" })).status,
    200,
  );
  const m = await client(base, "medico", password);
  assert.equal(
    (await m.request("/clinical/1", { ...fields, close: true })).status,
    200,
  );
  const p = await r.request("/charges/1/pay", { method: "Efectivo" });
  assert.equal(p.status, 200);
  assert.equal((await r.request("/receipts/" + p.data.reference)).status, 200);
});
test("CRUD administrativo, horarios y reportes sin notas", async () => {
  const a = await client(base, "admin", password);
  assert.equal(
    (
      await a.request("/users", {
        username: "nuevo.medico",
        email: "nuevo.medico@example.test",
        role: "medico",
        password,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await a.request("/doctors", {
        user_id: 4,
        name: "Médico nuevo",
        specialty: "General",
        fee: 60000,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await a.request("/availability", {
        doctor_id: 2,
        day,
        start: "08:00",
        end: "12:00",
        blocked: false,
      })
    ).status,
    200,
  );
  assert.equal((await a.request("/settings")).data.doctors.length, 2);
  assert.equal((await a.request("/reports")).status, 200);
  assert.equal((await a.request("/audit")).status, 200);
});
test("Recuperación por correo usa token opaco de un solo uso e invalida sesiones", async () => {
  const email = "recepcion@example.test",
    newPassword = randomBytes(20).toString("hex");
  await db.run(
    "UPDATE users SET email=? WHERE username='recepcion'",
    email,
  );
  const requester = await client(base),
    unknown = await requester.request("/password-reset/request", {
      email: "missing@example.test",
    }),
    oldSession = await client(base, "recepcion", password),
    response = await requester.request("/password-reset/request", { email });
  assert.equal(response.status, 202);
  assert.deepEqual(response.data, unknown.data);
  assert.equal(sentResetEmails.length, 1);
  assert.equal(sentResetEmails[0].to, email);
  const token = new URL(sentResetEmails[0].link).searchParams.get("token");
  assert.match(token, /^[A-Za-z0-9_-]{40,60}$/);
  assert.notEqual(
    (await db.get("SELECT token_hash FROM password_reset_tokens")).token_hash,
    token,
  );

  const reset = await requester.request("/password-reset/complete", {
    token,
    password: newPassword,
  });
  assert.equal(reset.status, 200);
  assert.equal((await db.get("SELECT count(*) n FROM sessions WHERE user_id=2")).n, 0);
  assert.equal((await oldSession.request("/patients")).status, 401);
  const newSession = await client(base, "recepcion", newPassword);
  assert.equal((await newSession.request("/patients")).status, 200);
  assert.equal(
    (await requester.request("/password-reset/complete", {
      token,
      password: newPassword,
    })).status,
    400,
  );
});
test("Correo desconocido no envía nada y conserva respuesta genérica", async () => {
  const requester = await client(base),
    response = await requester.request("/password-reset/request", {
      email: "missing@example.test",
    });
  assert.equal(response.status, 202);
  assert.match(response.data.message, /Si el correo está asociado/);
  assert.equal(sentResetEmails.length, 0);
});
test("Recuperación por correo avisa si faltan variables del proveedor", async () => {
  const saved = Object.fromEntries(
    ["RESEND_API_KEY", "EMAIL_FROM", "PUBLIC_BASE_URL"].map((key) => [
      key,
      process.env[key],
    ]),
  );
  let temporaryDb, temporaryServer;
  for (const key of Object.keys(saved)) delete process.env[key];
  try {
    const temporary = createApp({ database: "file::memory:" });
    temporaryDb = temporary.db;
    temporaryServer = temporary.app.listen(0, "127.0.0.1");
    await new Promise((resolve) => temporaryServer.once("listening", resolve));
    const temporaryBase =
        "http://127.0.0.1:" + temporaryServer.address().port,
      requester = await client(temporaryBase),
      response = await requester.request("/password-reset/request", {
        email: "someone@example.test",
      });
    assert.equal(response.status, 503);
  } finally {
    if (temporaryServer)
      await new Promise((resolve) => temporaryServer.close(resolve));
    temporaryDb?.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
test("Administración restablece otra cuenta y revoca sus sesiones", async () => {
  const admin = await client(base, "admin", password),
    oldSession = await client(base, "recepcion", password),
    newPassword = randomBytes(20).toString("hex");
  const self = await admin.request("/users/1/password", {
    password: newPassword,
  });
  assert.equal(self.status, 400);
  const reset = await admin.request("/users/2/password", {
    password: newPassword,
  });
  assert.equal(reset.status, 200);
  assert.equal((await oldSession.request("/patients")).status, 401);
  const newSession = await client(base, "recepcion", newPassword);
  assert.equal((await newSession.request("/patients")).status, 200);
});
test("Registro público queda pendiente hasta aprobación con rol no administrativo", async () => {
  const requester = await client(base),
    payload = {
      username: "solicitud.demo",
      email: "solicitud@example.test",
    },
    request = await requester.request("/registration-requests", payload);
  assert.equal(request.status, 202);
  assert.equal(
    (await db.get("SELECT count(*) n FROM users WHERE username=?", payload.username))
      .n,
    0,
  );
  assert.equal(
    (
      await requester.request("/registration-requests", {
        ...payload,
        email: "otro@example.test",
      })
    ).status,
    202,
  );
  assert.equal((await db.get("SELECT count(*) n FROM registration_requests")).n, 1);

  const admin = await client(base, "admin", password),
    pending = await admin.request("/registration-requests");
  assert.equal(pending.status, 200);
  assert.equal(pending.data.length, 1);
  assert.equal(
    (await (await client(base, "recepcion", password)).request(
      "/registration-requests",
    )).status,
    403,
  );
  assert.equal(
    (
      await admin.request("/registration-requests/1/approve", {
        role: "admin",
        password,
      })
    ).status,
    400,
  );
  const initialPassword = randomBytes(20).toString("hex");
  assert.equal(
    (
      await admin.request("/registration-requests/1/approve", {
        role: "recepcion",
        password: initialPassword,
      })
    ).status,
    200,
  );
  const approved = await db.get(
    "SELECT role,email FROM users WHERE username=?",
    payload.username,
  );
  assert.deepEqual(approved, { role: "recepcion", email: payload.email });
  assert.equal((await db.get("SELECT count(*) n FROM registration_requests")).n, 0);
  const account = await client(base, payload.username, initialPassword);
  assert.equal((await account.request("/patients")).status, 200);
  assert.equal(
    (
      await requester.request("/registration-requests", {
        username: "solicitud.rechazada",
        email: "rechazada@example.test",
      })
    ).status,
    202,
  );
  const rejectedRequest = await admin.request("/registration-requests");
  assert.equal(rejectedRequest.data.length, 1);
  assert.equal(
    (
      await admin.request(
        `/registration-requests/${rejectedRequest.data[0].id}/reject`,
        {},
      )
    ).status,
    200,
  );
  assert.equal((await db.get("SELECT count(*) n FROM registration_requests")).n, 0);
});
test("Intervalo ocupado no se puede bloquear o retirar", async () => {
  await D.book(db, 2, data());
  const a = await client(base, "admin", password);
  assert.equal(
    (
      await a.request("/availability", {
        doctor_id: 1,
        day,
        start: "09:00",
        end: "10:00",
        blocked: true,
      })
    ).status,
    409,
  );
  assert.equal((await a.request("/availability/1/deactivate", {})).status, 409);
});
test("Consulta de disponibilidad excluye turno reservado", async () => {
  await D.book(db, 2, data());
  const r = await client(base, "recepcion", password);
  const a = await r.request("/agenda?day=" + day);
  assert.equal(a.status, 200);
  assert.ok(a.data.slots.length);
  assert.ok(!a.data.slots.some((s) => s.starts === starts));
});

test("React compilado se sirve al abrir una ruta profunda", async () => {
  const response = await fetch(base + "/login");
  assert.equal(response.status, 200);
  assert.ok(response.headers.get("content-type").includes("text/html"));
  const html = await response.text();
  const asset = html.match(/src="([^"]+\.js)"/)[1];
  const js = await fetch(base + asset);
  assert.equal(js.status, 200);
  assert.ok(js.headers.get("content-type").includes("javascript"));
});
