import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
export const schema = `
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA busy_timeout=10000;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,password TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','recepcion','medico')),active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)));
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id INTEGER REFERENCES users(id),expires INTEGER NOT NULL);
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
export function openDatabase(file) {
  if (file !== ":memory:")
    mkdirSync(dirname(resolve(file)), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec(schema);
  return {
    raw,
    all: (sql, ...args) => raw.prepare(sql).all(...args),
    get: (sql, ...args) => raw.prepare(sql).get(...args),
    run: (sql, ...args) => raw.prepare(sql).run(...args),
    tx(fn) {
      raw.exec("BEGIN IMMEDIATE");
      try {
        const result = fn();
        raw.exec("COMMIT");
        return result;
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
    close: () => raw.close(),
  };
}
