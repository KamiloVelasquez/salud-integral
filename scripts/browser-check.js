import { chromium } from "playwright";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { backup } from "node:sqlite";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";
import { openDatabase } from "../server/db.js";
import { seed, client } from "../tests/fixtures.js";
const dir = mkdtempSync(join(tmpdir(), "clinic-browser-")),
  out = resolve("docs/screens");
mkdirSync(out, { recursive: true });
const password = randomBytes(24).toString("hex");
const { app, db } = createApp({ database: join(dir, "demo.db") });
const { day } = await seed(db, password);
const server = app.listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const base = "http://127.0.0.1:" + server.address().port;
let browser, page;
const errors = [],
  checks = [];
try {
  browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    locale: "es-CO",
    timezoneId: "America/Bogota",
  });
  page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  async function shot(name) {
    await page.screenshot({ path: join(out, name + ".png"), fullPage: true });
  }
  async function login(role) {
    await page.goto(base + "/login");
    await page.getByLabel("Usuario", { exact: true }).fill(role);
    await page.getByLabel("Contraseña", { exact: true }).fill(password);
    await page
      .getByRole("button", { name: "Iniciar sesión", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "Panel de trabajo", exact: true })
      .waitFor();
  }
  async function logout() {
    await page.getByRole("button", { name: "Salir", exact: true }).click();
    await page
      .getByRole("button", { name: "Iniciar sesión", exact: true })
      .waitFor();
  }
  await page.goto(base + "/login");
  await page.getByRole("heading", { name: "Bienvenido" }).waitFor();
  await shot("01-acceso");
  await login("recepcion");
  await shot("02-recepcion");
  await page.getByRole("link", { name: "Pacientes", exact: true }).click();
  await page.getByRole("heading", { name: "Registrar paciente" }).waitFor();
  const patient = {
    "Tipo de documento": "DEMO",
    "Número de documento": "FICTICIO-003",
    "Nombre completo": "Paciente nuevo de demostración",
    "Fecha de nacimiento": "1991-01-01",
    Teléfono: "0000000000",
  };
  for (const [label, value] of Object.entries(patient))
    await page.getByLabel(label, { exact: true }).fill(value);
  await page
    .getByRole("button", { name: "Guardar paciente", exact: true })
    .click();
  await page
    .getByText("Paciente nuevo de demostración", { exact: true })
    .waitFor();
  await shot("03-pacientes");
  checks.push("Creación y listado de paciente");
  for (const [label, value] of Object.entries(patient))
    await page.getByLabel(label, { exact: true }).fill(value);
  await page
    .getByRole("button", { name: "Guardar paciente", exact: true })
    .click();
  await page
    .getByRole("alert")
    .filter({ hasText: "Registro duplicado" })
    .waitFor();
  assert.equal(
    await page.getByLabel("Nombre completo").inputValue(),
    patient["Nombre completo"],
  );
  await shot("04-duplicidad");
  checks.push("Duplicidad preserva datos del formulario");
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.getByLabel("Fecha", { exact: true }).fill(day);
  await page
    .getByText("Médico de demostración · 08:00–17:00", { exact: false })
    .waitFor();
  await page.getByLabel("Paciente", { exact: true }).selectOption("1");
  await page.getByLabel("Médico", { exact: true }).selectOption("1");
  await page.getByLabel("Fecha y hora").fill(day + "T09:00");
  await page.getByLabel("Motivo de cita").fill("Control ficticio");
  await page
    .getByRole("button", { name: "Confirmar cita", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Registrar llegada", exact: true })
    .waitFor();
  await shot("05-agenda");
  // Misma hora: el servidor devuelve conflicto y React conserva el formulario.
  await page.getByLabel("Paciente", { exact: true }).selectOption("2");
  await page.getByLabel("Médico", { exact: true }).selectOption("1");
  await page.getByLabel("Fecha y hora").fill(day + "T09:00");
  await page.getByLabel("Motivo de cita").fill("Intento de conflicto");
  await page
    .getByRole("button", { name: "Confirmar cita", exact: true })
    .click();
  await page
    .getByRole("alert")
    .filter({ hasText: "Conflicto de horario" })
    .waitFor();
  assert.equal(
    await page.getByLabel("Motivo de cita").inputValue(),
    "Intento de conflicto",
  );
  await shot("15-conflicto");
  await page
    .getByRole("button", { name: "Registrar llegada", exact: true })
    .click();
  await page.getByText("en espera", { exact: true }).waitFor();
  checks.push("Agenda, llegada y conflicto sin pérdida de formulario");
  await page.goto(base + "/clinical/1");
  await page.getByRole("heading", { name: "Acceso denegado" }).waitFor();
  await shot("06-acceso-denegado");
  await logout();
  await login("medico");
  await page.goto(base + "/agenda");
  await page.getByLabel("Fecha", { exact: true }).fill(day);
  await page.getByRole("link", { name: "Abrir atención", exact: true }).click();
  for (const label of [
    "Motivo",
    "Antecedentes",
    "Hallazgos",
    "Valoración",
    "Indicaciones",
  ])
    await page
      .getByLabel(label, { exact: true })
      .fill(label + " de demostración ficticia.");
  await page
    .getByRole("button", {
      name: "Guardar borrador / iniciar atención",
      exact: true,
    })
    .click();
  await page
    .getByRole("alert")
    .filter({ hasText: "Operación realizada" })
    .waitFor();
  await shot("07-atencion");
  await page
    .getByRole("button", { name: "Cerrar y generar cobro", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Atención cerrada", exact: true })
    .waitFor();
  await page
    .getByLabel("Corrección o ampliación")
    .fill("Adenda de prueba: el registro original permanece intacto.");
  await page
    .getByRole("button", { name: "Guardar adenda", exact: true })
    .click();
  await page
    .getByRole("alert")
    .filter({ hasText: "Operación realizada" })
    .waitFor();
  await shot("08-cierre-adenda");
  checks.push("Atención, borrador, cierre y adenda");
  await logout();
  await login("recepcion");
  await page.getByRole("link", { name: "Cobros", exact: true }).click();
  await page
    .getByRole("button", { name: "Registrar pago", exact: true })
    .waitFor();
  await shot("09-cobros");
  await page
    .getByRole("button", { name: "Registrar pago", exact: true })
    .click();
  await page.locator("article a").first().click();
  await page.getByRole("button", { name: "Imprimir / guardar PDF" }).waitFor();
  await shot("10-comprobante");
  checks.push("Pago completo y comprobante");
  await logout();
  await login("admin");
  await page.getByRole("link", { name: "Administración", exact: true }).click();
  await page.getByRole("heading", { name: "Usuarios", exact: true }).waitFor();
  await shot("11-administracion");
  await page.getByRole("link", { name: "Reportes", exact: true }).click();
  await page
    .getByRole("heading", { name: "Ingresos cobrados", exact: true })
    .waitFor();
  await page.getByText("Efectivo", { exact: false }).waitFor();
  await shot("12-reportes");
  await page.getByRole("link", { name: "Auditoría", exact: true }).click();
  await page
    .locator("thead th").filter({hasText: /fecha utc/i})
    .waitFor();
  await shot("13-auditoria");
  checks.push("Administración, reportes y auditoría sin notas");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/");
  await page.getByRole("heading", { name: "Panel de trabajo" }).waitFor();
  await shot("14-movil");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    "Desbordamiento móvil",
  );
  // Estado de carga real: retener respuesta a una consulta.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route("**/api/reports*", async (route) => {
    await new Promise((r) => setTimeout(r, 500));
    await route.continue();
  });
  await page.getByRole("link", { name: "Reportes", exact: true }).click();
  await page.getByRole("status").waitFor();
  await shot("16-carga");
  await page
    .getByRole("heading", { name: "Ingresos cobrados", exact: true })
    .waitFor();
  await page.unroute("**/api/reports*");
  await page.getByLabel("Desde", { exact: true }).fill("2000-01-01");
  await page.getByLabel("Hasta", { exact: true }).fill("2000-01-31");
  await page.getByText("Sin resultados para esta selección.").first().waitFor();
  await shot("17-sin-resultados");
  await browser.close();
  browser = null;
  const c = await client(base, "admin", password);
  const timings = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: 20 }, async () => {
      while (next++ < 100) {
        const t = performance.now();
        const r = await c.request("/reports");
        assert.equal(r.status, 200);
        timings.push((performance.now() - t) / 1000);
      }
    }),
  );
  await backup(db.raw, join(dir, "backup.db"));
  copyFileSync(join(dir, "backup.db"), join(dir, "restored.db"));
  const restored = openDatabase(join(dir, "restored.db"));
  assert.equal(restored.get("PRAGMA integrity_check").integrity_check, "ok");
  const counts = restored.get(
    "SELECT (SELECT count(*) FROM appointments) appointments,(SELECT count(*) FROM encounters) encounters,(SELECT count(*) FROM charges) charges,(SELECT count(*) FROM payments) payments",
  );
  assert.deepEqual(
    { ...counts },
    { appointments: 1, encounters: 1, charges: 1, payments: 1 },
  );
  restored.close();
  assert.deepEqual(errors, []);
  timings.sort((a, b) => a - b);
  const result = {
    checks,
    javascript_errors: errors,
    screenshots: 17,
    load: {
      requests: 100,
      concurrency: 20,
      p95_seconds: Math.round(timings[94] * 10000) / 10000,
      max_seconds: Math.round(timings.at(-1) * 10000) / 10000,
      dataset:
        "3 pacientes / 1 cita, atención, cobro y pago. Prueba local; no certificación de producción.",
    },
    restore: { integrity: "ok", counts },
    notes:
      "Aplicación compilada servida por Node. Docker y HTTPS externo no ejecutados.",
  };
  writeFileSync("docs/verification.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} catch (e) {
  if (page && !page.isClosed())
    await page.screenshot({
      path: join(tmpdir(), "salud-react-failed.png"),
      fullPage: true,
    });
  console.error("Errores JS:", errors);
  throw e;
} finally {
  if (browser) await browser.close();
  await new Promise((r) => server.close(r));
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
