import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { openDatabase } from "../server/db.js";

const sourcePath = process.argv[2];
if (!sourcePath || !existsSync(sourcePath)) {
  throw new Error("Indique la ruta de un archivo SQLite existente.");
}

const tables = [
  "users",
  "patients",
  "doctors",
  "availability",
  "appointments",
  "reschedules",
  "encounters",
  "addenda",
  "charges",
  "payments",
  "sessions",
  "audit",
];
const db = openDatabase();
try {
  await db.ready;
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  let rows;
  try {
    rows = new Map(
      tables.map((table) => [
        table,
        source.prepare(`SELECT * FROM ${table}`).all(),
      ]),
    );
  } finally {
    source.close();
  }
  const total = [...rows.values()].reduce(
    (sum, records) => sum + records.length,
    0,
  );
  if (total > 5000) {
    throw new Error(
      `Importación detenida: ${total} registros exceden el límite seguro de 5.000. Use una migración por lotes revisada para esta base.`,
    );
  }
  const existing = await Promise.all(
    tables.map(async (table) => {
      const row = await db.get(`SELECT count(*) AS count FROM ${table}`);
      return Number(row.count);
    }),
  );
  if (existing.some(Boolean)) {
    throw new Error(
      "La base Turso de destino no está vacía; no se importó ningún registro.",
    );
  }
  await db.tx(async () => {
    for (const table of tables) {
      for (const row of rows.get(table)) {
        const columns = Object.keys(row);
        const placeholders = columns.map(() => "?").join(",");
        await db.run(
          `INSERT INTO ${table} (${columns.join(",")}) VALUES (${placeholders})`,
          ...columns.map((column) => row[column]),
        );
      }
    }
  });
  console.log(
    `Importación completa: ${total} registros en ${tables.length} tablas.`,
  );
} finally {
  db.close();
}
