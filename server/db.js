import { createClient } from "@libsql/client";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const schema = `
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,password TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','recepcion','medico')),active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),email TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS password_reset_tokens(user_id INTEGER PRIMARY KEY REFERENCES users(id),token_hash TEXT UNIQUE NOT NULL,expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS password_reset_expiry ON password_reset_tokens(expires);
CREATE TABLE IF NOT EXISTS registration_requests(id INTEGER PRIMARY KEY,username TEXT NOT NULL COLLATE NOCASE,email TEXT NOT NULL COLLATE NOCASE,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(username),UNIQUE(email));
CREATE TABLE IF NOT EXISTS patients(id INTEGER PRIMARY KEY,doc_type TEXT NOT NULL,document TEXT NOT NULL,name TEXT NOT NULL,birth TEXT NOT NULL,phone TEXT NOT NULL,email TEXT NOT NULL DEFAULT '',UNIQUE(doc_type,document));
CREATE TABLE IF NOT EXISTS doctors(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),name TEXT NOT NULL,specialty TEXT NOT NULL,fee INTEGER NOT NULL CHECK(fee>0),active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)));
CREATE TABLE IF NOT EXISTS availability(id INTEGER PRIMARY KEY,doctor_id INTEGER NOT NULL REFERENCES doctors(id),day TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,blocked INTEGER NOT NULL DEFAULT 0 CHECK(blocked IN(0,1)),active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)));
CREATE TABLE IF NOT EXISTS appointments(id INTEGER PRIMARY KEY,patient_id INTEGER NOT NULL REFERENCES patients(id),doctor_id INTEGER NOT NULL REFERENCES doctors(id),starts TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'programada' CHECK(status IN('programada','confirmada','en espera','en atención','atendida','cancelada','no asistió')));
CREATE TABLE IF NOT EXISTS reschedules(id INTEGER PRIMARY KEY,appointment_id INTEGER NOT NULL REFERENCES appointments(id),old_start TEXT NOT NULL,new_start TEXT NOT NULL,author INTEGER NOT NULL REFERENCES users(id),created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS encounters(id INTEGER PRIMARY KEY,appointment_id INTEGER NOT NULL UNIQUE REFERENCES appointments(id),author INTEGER NOT NULL REFERENCES users(id),reason TEXT DEFAULT '',history TEXT DEFAULT '',findings TEXT DEFAULT '',assessment TEXT DEFAULT '',instructions TEXT DEFAULT '',closed TEXT,fee INTEGER NOT NULL CHECK(fee>0));
CREATE TABLE IF NOT EXISTS addenda(id INTEGER PRIMARY KEY,encounter_id INTEGER NOT NULL REFERENCES encounters(id),author INTEGER NOT NULL REFERENCES users(id),body TEXT NOT NULL,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS charges(id INTEGER PRIMARY KEY,encounter_id INTEGER NOT NULL UNIQUE REFERENCES encounters(id),amount INTEGER NOT NULL CHECK(amount>0),paid INTEGER NOT NULL DEFAULT 0 CHECK(paid IN(0,1)));
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY,charge_id INTEGER NOT NULL REFERENCES charges(id),amount INTEGER NOT NULL CHECK(amount>0),method TEXT NOT NULL,reference TEXT UNIQUE NOT NULL,author INTEGER NOT NULL REFERENCES users(id),created TEXT DEFAULT CURRENT_TIMESTAMP,voided TEXT,void_reason TEXT,void_author INTEGER REFERENCES users(id));
CREATE UNIQUE INDEX IF NOT EXISTS one_live_payment ON payments(charge_id) WHERE voided IS NULL;
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor INTEGER NOT NULL REFERENCES users(id),action TEXT NOT NULL,entity TEXT NOT NULL,record_id INTEGER NOT NULL,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS agenda_date ON appointments(starts,doctor_id,patient_id);
`;

const transactions = new AsyncLocalStorage();

function normalizeFileUrl(url) {
  if (url === "file::memory:") return url;
  const filename = url.startsWith("file://")
    ? fileURLToPath(url)
    : url.slice("file:".length);
  const absolute = isAbsolute(filename) ? filename : resolve(filename);
  mkdirSync(dirname(absolute), { recursive: true });
  return pathToFileURL(absolute).href;
}

function databaseUrl(database) {
  if (database) {
    if (database.startsWith("file:")) return normalizeFileUrl(database);
    const absolute = isAbsolute(database) ? database : resolve(database);
    mkdirSync(dirname(absolute), { recursive: true });
    return pathToFileURL(absolute).href;
  }
  const url = process.env.TURSO_DATABASE_URL;
  const token = process.env.TURSO_AUTH_TOKEN;
  if (!url || (!token && !url.startsWith("file:"))) {
    throw new Error(
      "Database configuration is missing. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN (or use TURSO_DATABASE_URL=file:./data/salud.db locally).",
    );
  }
  if (process.env.NODE_ENV === "production" && url.startsWith("file:")) {
    throw new Error(
      "A local file database cannot be used in production. Configure TURSO_DATABASE_URL and TURSO_AUTH_TOKEN for Turso.",
    );
  }
  return url.startsWith("file:") ? normalizeFileUrl(url) : url;
}

export function openDatabase(database) {
  const url = databaseUrl(database);
  const authToken = url.startsWith("file:")
    ? undefined
    : process.env.TURSO_AUTH_TOKEN;
  const client = createClient({ url, ...(authToken ? { authToken } : {}) });
  const ready = (async () => {
    const statements = schema
      .split(/;\s*(?:\r?\n|$)/)
      .filter((s) => s.trim());
    for (const statement of statements) {
      await client.execute(statement);
      if (statement.trimStart().startsWith("CREATE TABLE IF NOT EXISTS users(")) {
        const columns = await client.execute("PRAGMA table_info(users)");
        if (!columns.rows.some((column) => column.name === "email"))
          await client.execute(
            "ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''",
          );
      }
    }
    await client.execute(
      "CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users(email COLLATE NOCASE) WHERE email<>''",
    );
    await client.execute("PRAGMA foreign_keys=ON");
  })();
  const executor = () => transactions.getStore() || client;
  return {
    ready,
    async all(sql, ...args) {
      await ready;
      const result = await executor().execute({ sql, args });
      return result.rows;
    },
    async get(sql, ...args) {
      const rows = await this.all(sql, ...args);
      return rows[0];
    },
    async run(sql, ...args) {
      await ready;
      const result = await executor().execute({ sql, args });
      return {
        changes: Number(result.rowsAffected),
        lastInsertRowid: Number(result.lastInsertRowid),
      };
    },
    async tx(fn) {
      await ready;
      const tx = await client.transaction("write");
      try {
        const result = await transactions.run(tx, fn);
        await tx.commit();
        return result;
      } catch (error) {
        await tx.rollback();
        throw error;
      }
    },
    close() {
      client.close();
    },
  };
}
