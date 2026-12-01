import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { randomBytes } from "node:crypto";
import { createApp } from "../server/app.js";
import * as D from "../server/domain.js";
import { seed, client } from "./fixtures.js";
let folder, db, app, server, base, password, day, starts;
beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "clinic-node-"));
  ({ app, db } = createApp({ database: join(folder, "test.db") }));
  password = randomBytes(20).toString("hex");
  ({ day, starts } = await seed(db, password));
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = "http://127.0.0.1:" + server.address().port;
});
afterEach(async () => {
  await new Promise((r) => server.close(r));
  db.close();
  rmSync(folder, { recursive: true, force: true });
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
function closed() {
  const id = D.book(db, 2, data());
  D.changeState(db, 2, id, "en espera");
  D.saveEncounter(db, 3, id, fields, true);
  return id;
}
test("E01: dos conexiones simultáneas confirman solo una cita", async () => {
  const run = (patient) =>
    new Promise((resolve, reject) => {
      const w = new Worker(
        new URL("./concurrency-worker.js", import.meta.url),
        {
          workerData: {
            database: join(folder, "test.db"),
            data: { ...data(), patient_id: patient },
          },
        },
      );
      w.once("message", resolve);
      w.once("error", reject);
    });
  const result = await Promise.all([run(1), run(2)]);
  assert.equal(result.filter((x) => x.ok).length, 1);
  assert.equal(result.filter((x) => x.status === 409).length, 1);
  assert.equal(db.get("SELECT count(*) n FROM appointments").n, 1);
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
  assert.equal(db.get("SELECT count(*) n FROM patients").n, 2);
});
test("E03: recepción y administración no reciben notas clínicas", async () => {
  closed();
  for (const role of ["recepcion", "admin"]) {
    const c = await client(base, role, password);
    const r = await c.request("/clinical/1");
    assert.equal(r.status, 403);
    assert.ok(!JSON.stringify(r.data).includes(fields.reason));
  }
});
test("E04: cierre repetido es idempotente y no modifica nota", () => {
  const id = closed();
  D.saveEncounter(
    db,
    3,
    id,
    { ...fields, reason: "Cambio no autorizado" },
    true,
  );
  assert.equal(db.get("SELECT count(*) n FROM charges").n, 1);
  assert.equal(db.get("SELECT reason FROM encounters").reason, fields.reason);
  assert.throws(() => D.saveEncounter(db, 3, id, fields, false), /cerrada/);
});
test("Cierre fallido revierte nota, estado y cobro", () => {
  const id = D.book(db, 2, data());
  D.changeState(db, 2, id, "en espera");
  db.raw.exec(
    "CREATE TRIGGER fail_charge BEFORE INSERT ON charges BEGIN SELECT RAISE(ABORT,'test failure'); END",
  );
  assert.throws(() => D.saveEncounter(db, 3, id, fields, true));
  assert.equal(db.get("SELECT status FROM appointments").status, "en espera");
  assert.equal(db.get("SELECT count(*) n FROM encounters").n, 0);
});
test("E05: segundo pago rechazado", () => {
  closed();
  D.pay(db, 2, 1, "Efectivo");
  assert.throws(() => D.pay(db, 2, 1, "Tarjeta"), /ya está pagado/);
  assert.equal(db.get("SELECT count(*) n FROM payments").n, 1);
});
test("Paciente no puede cruzar citas entre médicos", () => {
  db.run(
    "INSERT INTO users(username,password,role) VALUES('otro','hash ficticio','medico')",
  );
  db.run(
    "INSERT INTO doctors(user_id,name,specialty,fee) VALUES(4,'Otro médico','General',80000)",
  );
  db.run(
    "INSERT INTO availability(doctor_id,day,start,end) VALUES(2,?,?,?)",
    day,
    "08:00",
    "17:00",
  );
  D.book(db, 2, data());
  assert.throws(() => D.book(db, 2, { ...data(), doctor_id: 2 }), /Conflicto/);
});
test("Fuera de horario y bloqueos se rechazan", () => {
  assert.throws(
    () => D.book(db, 2, { ...data(), starts: day + "T07:00" }),
    /fuera/,
  );
  db.run(
    "INSERT INTO availability(doctor_id,day,start,end,blocked) VALUES(1,?,?,?,1)",
    day,
    "09:00",
    "10:00",
  );
  assert.throws(() => D.book(db, 2, data()), /bloqueado/);
});
test("Reprogramación preserva fecha original y autor", () => {
  const id = D.book(db, 2, data());
  D.book(db, 2, { ...data(), id, starts: day + "T10:00" }, id);
  const r = db.get("SELECT * FROM reschedules");
  assert.equal(r.old_start, starts);
  assert.equal(r.author, 2);
});
test("Cancelación libera turno y no permite iniciar atención", () => {
  const id = D.book(db, 2, data());
  assert.throws(() => D.changeState(db, 2, id, "no asistió"), /antes/);
  D.changeState(db, 2, id, "cancelada");
  assert.throws(() => D.saveEncounter(db, 3, id, fields, true), /espera/);
  D.book(db, 2, data());
});
test("Solo médico asignado puede registrar atención", () => {
  const id = D.book(db, 2, data());
  D.changeState(db, 2, id, "en espera");
  assert.throws(() => D.saveEncounter(db, 1, id, fields, true), /asignada/);
});
test("Tarifa capturada en borrador no cambia después", () => {
  const id = D.book(db, 2, data());
  D.changeState(db, 2, id, "en espera");
  D.saveEncounter(db, 3, id, fields, false);
  db.run("UPDATE doctors SET fee=150000 WHERE id=1");
  D.saveEncounter(db, 3, id, fields, true);
  assert.equal(db.get("SELECT amount FROM charges").amount, 80000);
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
    !db
      .get("SELECT token_hash FROM sessions WHERE user_id=2")
      .token_hash.includes(c.cookie.split("=")[1]),
  );
});
test("Usuario desactivado pierde acceso", async () => {
  const c = await client(base, "recepcion", password);
  db.run("UPDATE users SET active=0 WHERE id=2");
  assert.equal((await c.request("/patients")).status, 401);
});
test("Anulación solo administradora; historial permanece", async () => {
  closed();
  D.pay(db, 2, 1, "Efectivo");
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
  D.pay(db, 2, 1, "Tarjeta");
  assert.equal(db.get("SELECT count(*) n FROM payments").n, 2);
  assert.equal(
    db.get("SELECT count(*) n FROM payments WHERE voided IS NULL").n,
    1,
  );
});
test("Adenda conserva autor sin copiar notas a auditoría", () => {
  const id = closed();
  D.addendum(db, 3, id, "CONTENIDO CLINICO PRIVADO");
  assert.equal(db.get("SELECT author FROM addenda").author, 3);
  assert.ok(
    !JSON.stringify(db.all("SELECT * FROM audit")).includes(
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
test("Intervalo ocupado no se puede bloquear o retirar", async () => {
  D.book(db, 2, data());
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
  D.book(db, 2, data());
  const r = await client(base, "recepcion", password);
  const a = await r.request("/agenda?day=" + day);
  assert.equal(a.status, 200);
  assert.ok(a.data.slots.length);
  assert.ok(!a.data.slots.some((s) => s.starts === starts));
});

test('React compilado se sirve al abrir una ruta profunda', async () => {
 const response = await fetch(base + '/login');
 assert.equal(response.status, 200);
 assert.ok(response.headers.get('content-type').includes('text/html'));
 const html = await response.text();
 const asset = html.match(/src="([^"]+\.js)"/)[1];
 const js = await fetch(base + asset);
 assert.equal(js.status, 200);
 assert.ok(js.headers.get('content-type').includes('javascript'));
});
