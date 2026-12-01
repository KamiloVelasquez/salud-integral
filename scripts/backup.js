import { backup } from "node:sqlite";
import { existsSync } from "node:fs";
import { openDatabase } from "../server/db.js";
const source = process.env.DATABASE || "data/salud.db";
if (!existsSync(source))
  throw new Error(
    "No existe la base de origen. Inicialice primero la aplicación.",
  );
const output =
  process.argv[2] ||
  "respaldo-" + new Date().toISOString().replaceAll(":", "-") + ".db";
if (existsSync(output))
  throw new Error(
    "El destino ya existe. Elija otro nombre; no se sobrescriben respaldos.",
  );
const db = openDatabase(source);
try {
  await backup(db.raw, output);
  console.log("Respaldo consistente completado:", output);
} finally {
  db.close();
}
