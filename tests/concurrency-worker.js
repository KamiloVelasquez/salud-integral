import { workerData, parentPort } from "node:worker_threads";
import { openDatabase } from "../server/db.js";
import { book } from "../server/domain.js";
const db = openDatabase(workerData.database);
try {
  book(db, 2, workerData.data);
  parentPort.postMessage({ ok: true });
} catch (e) {
  parentPort.postMessage({ ok: false, status: e.status });
} finally {
  db.close();
}
