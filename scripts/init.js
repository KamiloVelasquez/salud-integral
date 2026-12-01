import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { stdin, stdout } from "node:process";
import { openDatabase } from "../server/db.js";
import { hashPassword } from "../server/security.js";
import { localStamp, log } from "../server/domain.js";
if (!stdin.isTTY)
  throw new Error(
    "Ejecute este comando en una terminal interactiva para ocultar las contraseñas.",
  );
let hidden = false;
const output = new Writable({
  write(chunk, encoding, callback) {
    if (!hidden) stdout.write(chunk, encoding);
    callback();
  },
});
const rl = createInterface({ input: stdin, output, terminal: true });
async function ask(label, secret = false) {
  stdout.write(label);
  hidden = secret;
  try {
    const value = await rl.question("");
    return secret ? value : value.trim();
  } finally {
    hidden = false;
    stdout.write("\n");
  }
}
const db = openDatabase(process.env.DATABASE || "data/salud.db");
try {
  const username = await ask("Nombre del administrador: ");
  if (!username) throw new Error("Nombre requerido.");
  const password = await ask("Contraseña (12–128 caracteres): ", true),
    hash = await hashPassword(password);
  const rows = [{ username, password: hash, role: "admin" }];
  if (process.argv.includes("--demo"))
    for (const [name, role] of [
      ["recepcion.demo", "recepcion"],
      ["medico.demo", "medico"],
    ])
      rows.push({
        username: name,
        role,
        password: await hashPassword(
          await ask("Contraseña para " + name + ": ", true),
        ),
      });
  db.tx(() => {
    let admin;
    for (const u of rows) {
      const id = Number(
        db.run(
          "INSERT INTO users(username,password,role) VALUES(?,?,?)",
          u.username,
          u.password,
          u.role,
        ).lastInsertRowid,
      );
      if (u.role === "admin") admin = id;
      if (u.role === "medico") {
        const doctor = Number(
          db.run(
            "INSERT INTO doctors(user_id,name,specialty,fee) VALUES(?,'Médico de demostración','Medicina general',80000)",
            id,
          ).lastInsertRowid,
        );
        for (let n = 1; n <= 14; n++) {
          const d = new Date();
          d.setDate(d.getDate() + n);
          db.run(
            "INSERT INTO availability(doctor_id,day,start,end) VALUES(?,?,?,?)",
            doctor,
            localStamp(d).slice(0, 10),
            "08:00",
            "17:00",
          );
        }
      }
    }
    if (rows.length > 1)
      db.run(
        "INSERT INTO patients(doc_type,document,name,birth,phone) VALUES('DEMO','FICTICIO-001','Paciente de demostración','1990-01-01','0000000000')",
      );
    log(db, admin, "inicialización", "usuario", admin);
  });
  console.log(
    "Inicialización terminada. Las contraseñas se almacenaron únicamente como hashes.",
  );
} catch (e) {
  console.error(
    e.code?.startsWith("ERR_SQLITE")
      ? "No se pudo inicializar: compruebe si las cuentas ya existen."
      : e.message,
  );
  process.exitCode = 1;
} finally {
  rl.close();
  db.close();
}
