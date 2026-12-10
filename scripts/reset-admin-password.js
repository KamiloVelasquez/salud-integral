import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { stdin, stdout } from "node:process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { openDatabase } from "../server/db.js";
import { hashPassword } from "../server/security.js";
import { log } from "../server/domain.js";

export async function resetAdminPassword(db, password) {
  const admin = await db.get(
    "SELECT id FROM users WHERE username=? COLLATE NOCASE AND role='admin' AND active=1",
    "admin",
  );
  if (!admin)
    throw new Error("No existe una cuenta de administrador activa llamada admin.");

  const hash = await hashPassword(password);
  await db.tx(async () => {
    const current = await db.get(
      "SELECT id FROM users WHERE id=? AND role='admin' AND active=1",
      admin.id,
    );
    if (!current)
      throw new Error("La cuenta de administrador ya no está activa.");
    const result = await db.run(
      "UPDATE users SET password=? WHERE id=? AND active=1",
      hash,
      admin.id,
    );
    if (result.changes !== 1)
      throw new Error("No se pudo actualizar la contraseña.");
    await db.run("DELETE FROM sessions WHERE user_id=?", admin.id);
    await db.run(
      "DELETE FROM password_reset_tokens WHERE user_id=?",
      admin.id,
    );
    await log(db, admin.id, "restablecer contraseña", "usuario", admin.id);
  });
}

async function main() {
  if (!stdin.isTTY)
    throw new Error("Ejecute este comando en una terminal interactiva.");
  const url = process.env.TURSO_DATABASE_URL || "",
    token = process.env.TURSO_AUTH_TOKEN || "";
  if (!url || url.startsWith("file:") || !token)
    throw new Error(
      "Configure TURSO_DATABASE_URL y TURSO_AUTH_TOKEN para una base Turso remota.",
    );

  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!hidden) stdout.write(chunk, encoding);
      callback();
    },
  });
  const rl = createInterface({ input: stdin, output, terminal: true });
  let db;
  try {
    stdout.write(
      "Se cambiará la contraseña del usuario admin en la base remota y se cerrarán sus sesiones.\n",
    );
    stdout.write("Escriba RESTABLECER para continuar: ");
    const confirmation = await rl.question("");
    if (confirmation !== "RESTABLECER") {
      stdout.write("Restablecimiento cancelado.\n");
      return;
    }

    db = openDatabase();
    const admin = await db.get(
      "SELECT id FROM users WHERE username=? COLLATE NOCASE AND role='admin' AND active=1",
      "admin",
    );
    if (!admin)
      throw new Error("No existe una cuenta de administrador activa llamada admin.");

    const password = await ask("Nueva contraseña (12–128 caracteres): ", true);
    const repeated = await ask("Repita la contraseña: ", true);
    if (password !== repeated)
      throw new Error("Las contraseñas no coinciden.");

    await resetAdminPassword(db, password);
    stdout.write(
      "Contraseña actualizada. Las sesiones anteriores fueron cerradas.\n",
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    rl.close();
    await db?.close();
  }

  async function ask(label, secret = false) {
    stdout.write(label);
    hidden = secret;
    try {
      return await rl.question("");
    } finally {
      hidden = false;
      stdout.write("\n");
    }
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
