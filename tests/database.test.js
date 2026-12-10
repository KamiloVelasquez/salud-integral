import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { openDatabase } from "../server/db.js";

test("database config fails fast when Turso variables are missing", () => {
  const saved = {
    url: process.env.TURSO_DATABASE_URL,
    token: process.env.TURSO_AUTH_TOKEN,
    nodeEnv: process.env.NODE_ENV,
  };
  delete process.env.TURSO_DATABASE_URL;
  delete process.env.TURSO_AUTH_TOKEN;
  process.env.NODE_ENV = "production";
  try {
    assert.throws(
      () => openDatabase(),
      /TURSO_DATABASE_URL and TURSO_AUTH_TOKEN/,
    );
    process.env.TURSO_DATABASE_URL = "file:./data/test.db";
    assert.throws(() => openDatabase(), /cannot be used in production/);
  } finally {
    if (saved.url === undefined) delete process.env.TURSO_DATABASE_URL;
    else process.env.TURSO_DATABASE_URL = saved.url;
    if (saved.token === undefined) delete process.env.TURSO_AUTH_TOKEN;
    else process.env.TURSO_AUTH_TOKEN = saved.token;
    if (saved.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = saved.nodeEnv;
  }
});

test("libSQL in-memory database supports async queries and transactions", async () => {
  const db = openDatabase("file::memory:");
  try {
    await db.ready;
    await db.tx(async () => {
      await db.run(
        "INSERT INTO users(username,password,role) VALUES(?,?,?)",
        "test",
        "hash",
        "admin",
      );
    });
    assert.equal((await db.get("SELECT username FROM users")).username, "test");
  } finally {
    db.close();
  }
});

test("existing database gains the recovery email column on startup", async () => {
  const directory = mkdtempSync(join(tmpdir(), "salud-integral-migration-")),
    file = join(directory, "legacy.db"),
    legacy = new DatabaseSync(file);
  legacy.exec(
    "CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,password TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','recepcion','medico')),active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)))",
  );
  legacy
    .prepare("INSERT INTO users(username,password,role) VALUES(?,?,?)")
    .run("legacy-admin", "hash", "admin");
  legacy.close();
  try {
    const moduleUrl = pathToFileURL(resolve("server/db.js")).href;
    const output = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { openDatabase } from ${JSON.stringify(moduleUrl)};
const db = openDatabase(${JSON.stringify(file)});
try {
  await db.ready;
  const columns = await db.all("PRAGMA table_info(users)");
  const user = await db.get("SELECT email FROM users WHERE id=1");
  console.log(JSON.stringify({ hasEmail: columns.some((column) => column.name === "email"), email: user.email }));
} finally {
  db.close();
}`,
      ],
      { encoding: "utf8" },
    );
    assert.deepEqual(JSON.parse(output.trim()), { hasEmail: true, email: "" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
