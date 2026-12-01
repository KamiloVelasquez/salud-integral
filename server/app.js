import express from "express";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { openDatabase } from "./db.js";
import { security, roles, hashPassword, verifyPassword } from "./security.js";
import * as D from "./domain.js";
export function createApp({
  database = "data/salud.db",
  secure = false,
  trustProxy = false,
  dist = resolve("dist"),
} = {}) {
  const db = openDatabase(database),
    app = express();
  app.disable("x-powered-by");
  if (trustProxy) app.set("trust proxy", 1);
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'",
    });
    if (secure) res.set("Strict-Transport-Security", "max-age=31536000");
    next();
  });
  app.use("/api", express.json({ limit: "100kb" }), (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  const auth = security(db, secure);
  app.use("/api", auth.middleware);
  const attempts = new Map();
  app.get("/api/session", (req, res) => res.json(auth.info(req, res)));
  app.post("/api/login", async (req, res) => {
    const now = Date.now(),
      key = req.ip;
    for (const [ip, list] of attempts)
      if (!list.some((t) => now - t < 300000)) attempts.delete(ip);
    const list = (attempts.get(key) || []).filter((t) => now - t < 300000);
    D.check(
      list.length < 10,
      "Demasiados intentos. Espere cinco minutos.",
      429,
    );
    list.push(now);
    attempts.set(key, list);
    const name =
      typeof req.body.username === "string" ? req.body.username.trim() : "";
    const u = db.get("SELECT * FROM users WHERE username=? AND active=1", name);
    // Hash ficticio válido para no omitir el costo de verificación en usuarios inexistentes.
    const valid = await verifyPassword(
      req.body.password,
      u?.password ?? "0".repeat(32) + ":" + "0".repeat(128),
    );
    D.check(u && valid, "Usuario o contraseña incorrectos.", 401);
    attempts.delete(key);
    D.log(db, u.id, "login", "usuario", u.id);
    res.json(auth.login(req, res, u));
  });
  app.post("/api/logout", (req, res) => {
    auth.logout(req, res);
    res.json({ ok: true });
  });
  app.get("/api/patients", roles("recepcion"), (req, res) => {
    const q = String(req.query.q || "").slice(0, 100);
    res.json(
      db.all(
        "SELECT * FROM patients WHERE name LIKE ? OR document LIKE ? ORDER BY name",
        "%" + q + "%",
        "%" + q + "%",
      ),
    );
  });
  app.post("/api/patients", roles("recepcion"), (req, res) => {
    const b = req.body;
    const values = [
      D.text(b.doc_type, "Tipo de documento", 20).toUpperCase(),
      D.text(b.document, "Documento", 40).toUpperCase(),
      D.text(b.name, "Nombre", 150),
      D.day(b.birth),
      D.text(b.phone, "Teléfono", 30),
      typeof b.email === "string" ? b.email.trim() : "",
    ];
    D.check(
      values[3] <= D.localDay(),
      "La fecha de nacimiento no puede ser futura.",
    );
    D.check(
      !values[5] ||
        (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values[5]) &&
          values[5].length <= 150),
      "Correo inválido.",
    );
    const record = db.tx(() => {
      let record = b.id ? D.id(b.id) : 0;
      if (record) {
        D.check(
          db.get("SELECT id FROM patients WHERE id=?", record),
          "Paciente no encontrado.",
          404,
        );
        db.run(
          "UPDATE patients SET doc_type=?,document=?,name=?,birth=?,phone=?,email=? WHERE id=?",
          ...values,
          record,
        );
      } else
        record = Number(
          db.run(
            "INSERT INTO patients(doc_type,document,name,birth,phone,email) VALUES(?,?,?,?,?,?)",
            ...values,
          ).lastInsertRowid,
        );
      D.log(db, req.user.id, "guardar", "paciente", record);
      return record;
    });
    res.json({ id: record });
  });
  app.get("/api/agenda", roles("recepcion", "medico"), (req, res) => {
    const day = D.day(req.query.day || D.localDay()),
      doctor = req.query.doctor ? D.id(req.query.doctor) : 0;
    let sql =
      "SELECT a.*,p.name patient,d.name doctor FROM appointments a JOIN patients p ON p.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id WHERE substr(a.starts,1,10)=?";
    const args = [day];
    if (req.user.role === "medico") {
      sql += " AND d.user_id=?";
      args.push(req.user.id);
    } else if (doctor) {
      sql += " AND d.id=?";
      args.push(doctor);
    }
    const mine =
      req.user.role === "medico"
        ? db.get("SELECT id FROM doctors WHERE user_id=?", req.user.id)
        : null;
    const doctors = db.all(
      "SELECT id,name,specialty FROM doctors WHERE active=1" +
        (req.user.role === "medico" ? " AND user_id=?" : ""),
      ...(req.user.role === "medico" ? [req.user.id] : []),
    );
    const availability =
      req.user.role === "medico" && !mine
        ? { intervals: [], slots: [] }
        : D.freeSlots(db, day, mine?.id || doctor);
    res.json({
      appointments: db.all(sql + " ORDER BY a.starts", ...args),
      doctors,
      patients:
        req.user.role === "recepcion"
          ? db.all("SELECT id,name,document FROM patients ORDER BY name")
          : [],
      ...availability,
      transitions: D.transitions,
    });
  });
  app.post("/api/appointments", roles("recepcion"), (req, res) =>
    res.json({
      id: D.book(
        db,
        req.user.id,
        req.body,
        req.body.id ? D.id(req.body.id) : 0,
      ),
    }),
  );
  app.post("/api/appointments/:id/state", roles("recepcion"), (req, res) => {
    D.changeState(db, req.user.id, D.id(req.params.id), req.body.state);
    res.json({ ok: true });
  });
  app.get(
    "/api/appointments/:id/history",
    roles("recepcion", "admin"),
    (req, res) =>
      res.json(
        db.all(
          "SELECT r.*,u.username FROM reschedules r JOIN users u ON u.id=r.author WHERE appointment_id=? ORDER BY r.id",
          D.id(req.params.id),
        ),
      ),
  );
  app.get("/api/clinical/:id", roles("medico"), (req, res) => {
    const appointment = D.assigned(db, req.user.id, D.id(req.params.id));
    D.check(
      !["cancelada", "no asistió"].includes(appointment.status),
      "Esta cita no permite abrir atención.",
      403,
    );
    const history = db.all(
      "SELECT e.*,a.starts FROM encounters e JOIN appointments a ON a.id=e.appointment_id WHERE a.patient_id=? AND e.closed IS NOT NULL ORDER BY a.starts DESC",
      appointment.patient_id,
    );
    const addenda = db.all(
      "SELECT ad.*,u.username FROM addenda ad JOIN users u ON u.id=ad.author JOIN encounters e ON e.id=ad.encounter_id JOIN appointments a ON a.id=e.appointment_id WHERE a.patient_id=? ORDER BY ad.id",
      appointment.patient_id,
    );
    res.json({
      appointment,
      encounter:
        db.get(
          "SELECT * FROM encounters WHERE appointment_id=?",
          appointment.id,
        ) || null,
      history,
      addenda,
    });
  });
  app.post("/api/clinical/:id", roles("medico"), (req, res) =>
    res.json({
      id: D.saveEncounter(
        db,
        req.user.id,
        D.id(req.params.id),
        req.body,
        req.body.close === true,
      ),
    }),
  );
  app.post("/api/clinical/:id/addenda", roles("medico"), (req, res) => {
    D.addendum(db, req.user.id, D.id(req.params.id), req.body.body);
    res.json({ ok: true });
  });
  app.get("/api/billing", roles("recepcion", "admin"), (req, res) =>
    res.json({
      charges: db.all(
        "SELECT c.*,p.name patient FROM charges c JOIN encounters e ON e.id=c.encounter_id JOIN appointments a ON a.id=e.appointment_id JOIN patients p ON p.id=a.patient_id ORDER BY c.id DESC",
      ),
      payments: db.all("SELECT * FROM payments ORDER BY id DESC"),
    }),
  );
  app.post("/api/charges/:id/pay", roles("recepcion"), (req, res) =>
    res.json({
      reference: D.pay(db, req.user.id, D.id(req.params.id), req.body.method),
    }),
  );
  app.post("/api/payments/:id/void", roles("admin"), (req, res) => {
    D.voidPayment(db, req.user.id, D.id(req.params.id), req.body.reason);
    res.json({ ok: true });
  });
  app.get(
    "/api/receipts/:reference",
    roles("recepcion", "admin"),
    (req, res) => {
      const p = db.get(
        "SELECT * FROM payments WHERE reference=?",
        req.params.reference,
      );
      D.check(p, "Comprobante no encontrado.", 404);
      res.json(p);
    },
  );
  app.get("/api/settings", roles("admin"), (req, res) =>
    res.json({
      users: db.all("SELECT id,username,role,active FROM users"),
      doctors: db.all("SELECT * FROM doctors"),
      availability: db.all(
        "SELECT v.*,d.name doctor FROM availability v JOIN doctors d ON d.id=v.doctor_id ORDER BY day DESC,start",
      ),
    }),
  );
  app.post("/api/users", roles("admin"), async (req, res) => {
    const b = req.body;
    D.check(["admin", "medico", "recepcion"].includes(b.role), "Rol inválido.");
    const name = D.text(b.username, "Usuario", 80),
      hash = await hashPassword(b.password);
    const record = db.tx(() => {
      const id = Number(
        db.run(
          "INSERT INTO users(username,password,role) VALUES(?,?,?)",
          name,
          hash,
          b.role,
        ).lastInsertRowid,
      );
      D.log(db, req.user.id, "crear usuario", "usuario", id);
      return id;
    });
    res.json({ id: record });
  });
  app.post("/api/users/:id/toggle", roles("admin"), (req, res) => {
    const id = D.id(req.params.id);
    D.check(id !== req.user.id, "No puede desactivar su propia cuenta.");
    db.tx(() => {
      D.check(
        db.get("SELECT id FROM users WHERE id=?", id),
        "Usuario no encontrado.",
        404,
      );
      db.run("UPDATE users SET active=1-active WHERE id=?", id);
      db.run("DELETE FROM sessions WHERE user_id=?", id);
      D.log(db, req.user.id, "cambiar activación", "usuario", id);
    });
    res.json({ ok: true });
  });
  app.post("/api/doctors", roles("admin"), (req, res) => {
    const b = req.body,
      uid = D.id(b.user_id),
      fee = D.id(b.fee),
      name = D.text(b.name, "Nombre", 150),
      specialty = D.text(b.specialty, "Especialidad", 100);
    D.check(fee <= 100000000, "Tarifa fuera de rango.");
    const record = db.tx(() => {
      D.check(
        db.get("SELECT id FROM users WHERE id=? AND role='medico'", uid),
        "Seleccione una cuenta de médico.",
      );
      let record = b.id ? D.id(b.id) : 0;
      if (record) {
        D.check(
          db.get("SELECT id FROM doctors WHERE id=?", record),
          "Médico no encontrado.",
          404,
        );
        const old = db.get("SELECT user_id FROM doctors WHERE id=?", record);
        D.check(
          old.user_id === uid ||
            !db.get("SELECT id FROM appointments WHERE doctor_id=?", record),
          "No puede reasignar la cuenta de un médico con citas.",
        );
        db.run(
          "UPDATE doctors SET user_id=?,name=?,specialty=?,fee=? WHERE id=?",
          uid,
          name,
          specialty,
          fee,
          record,
        );
      } else
        record = Number(
          db.run(
            "INSERT INTO doctors(user_id,name,specialty,fee) VALUES(?,?,?,?)",
            uid,
            name,
            specialty,
            fee,
          ).lastInsertRowid,
        );
      D.log(db, req.user.id, "guardar médico", "medico", record);
      return record;
    });
    res.json({ id: record });
  });
  app.post("/api/doctors/:id/toggle", roles("admin"), (req, res) => {
    const id = D.id(req.params.id);
    db.tx(() => {
      D.check(
        db.get("SELECT id FROM doctors WHERE id=?", id),
        "Médico no encontrado.",
        404,
      );
      db.run("UPDATE doctors SET active=1-active WHERE id=?", id);
      D.log(db, req.user.id, "cambiar activación", "medico", id);
    });
    res.json({ ok: true });
  });
  app.post("/api/availability", roles("admin"), (req, res) => {
    const b = req.body,
      doctor = D.id(b.doctor_id),
      day = D.day(b.day),
      start = D.clock(b.start),
      end = D.clock(b.end),
      blocked = b.blocked === true ? 1 : 0;
    D.check(start < end, "La hora final debe ser posterior al inicio.");
    db.tx(() => {
      D.check(
        db.get("SELECT id FROM doctors WHERE id=?", doctor),
        "Médico no encontrado.",
        404,
      );
      if (blocked)
        D.check(
          !db.get(
            "SELECT id FROM appointments WHERE doctor_id=? AND status NOT IN ('cancelada','no asistió') AND starts<? AND datetime(starts,'+30 minutes')>datetime(?)",
            doctor,
            day + "T" + end,
            day + "T" + start,
          ),
          "Reprograme las citas activas antes de bloquear este horario.",
          409,
        );
      const id = Number(
        db.run(
          "INSERT INTO availability(doctor_id,day,start,end,blocked) VALUES(?,?,?,?,?)",
          doctor,
          day,
          start,
          end,
          blocked,
        ).lastInsertRowid,
      );
      D.log(db, req.user.id, "publicar horario", "disponibilidad", id);
    });
    res.json({ ok: true });
  });
  app.post("/api/availability/:id/deactivate", roles("admin"), (req, res) => {
    const id = D.id(req.params.id);
    db.tx(() => {
      const v = db.get(
        "SELECT * FROM availability WHERE id=? AND active=1",
        id,
      );
      D.check(v, "Intervalo no encontrado.", 404);
      if (!v.blocked)
        D.check(
          !db.get(
            "SELECT id FROM appointments WHERE doctor_id=? AND status NOT IN ('cancelada','no asistió') AND starts<? AND datetime(starts,'+30 minutes')>datetime(?)",
            v.doctor_id,
            v.day + "T" + v.end,
            v.day + "T" + v.start,
          ),
          "Reprograme las citas de este intervalo antes de retirarlo.",
          409,
        );
      db.run("UPDATE availability SET active=0 WHERE id=?", id);
      D.log(db, req.user.id, "retirar horario", "disponibilidad", id);
    });
    res.json({ ok: true });
  });
  app.get("/api/reports", roles("admin"), (req, res) => {
    const start = D.day(req.query.start || D.localDay().slice(0, 8) + "01"),
      end = D.day(req.query.end || D.localDay());
    D.check(start <= end, "Periodo inválido.");
    const doctor = req.query.doctor ? D.id(req.query.doctor) : 0,
      state = req.query.state || "";
    D.check(
      !state ||
        Object.keys(D.transitions)
          .concat(["atendida", "cancelada", "no asistió"])
          .includes(state),
      "Estado inválido.",
    );
    res.json({
      appointments: db.all(
        "SELECT status,count(*) total FROM appointments WHERE substr(starts,1,10) BETWEEN ? AND ?" +
          (doctor ? " AND doctor_id=?" : "") +
          (state ? " AND status=?" : "") +
          " GROUP BY status",
        start,
        end,
        ...(doctor ? [doctor] : []),
        ...(state ? [state] : []),
      ),
      encounters: db.all(
        "SELECT d.name,count(*) total FROM encounters e JOIN appointments a ON a.id=e.appointment_id JOIN doctors d ON d.id=a.doctor_id WHERE substr(e.closed,1,10) BETWEEN ? AND ?" +
          (doctor ? " AND d.id=?" : "") +
          " GROUP BY d.id",
        start,
        end,
        ...(doctor ? [doctor] : []),
      ),
      income: db.all(
        "SELECT p.method,sum(p.amount) total,count(*) quantity FROM payments p JOIN charges c ON c.id=p.charge_id JOIN encounters e ON e.id=c.encounter_id JOIN appointments a ON a.id=e.appointment_id WHERE p.voided IS NULL AND substr(p.created,1,10) BETWEEN ? AND ?" +
          (doctor ? " AND a.doctor_id=?" : "") +
          " GROUP BY p.method",
        start,
        end,
        ...(doctor ? [doctor] : []),
      ),
      doctors: db.all("SELECT id,name FROM doctors"),
    });
  });
  app.get("/api/audit", roles("admin"), (req, res) => {
    const q = String(req.query.q || "").slice(0, 100);
    res.json(
      db.all(
        "SELECT a.*,u.username FROM audit a JOIN users u ON u.id=a.actor WHERE a.action LIKE ? OR u.username LIKE ? ORDER BY a.id DESC LIMIT 500",
        "%" + q + "%",
        "%" + q + "%",
      ),
    );
  });
  app.use("/api", (req, res) =>
    res.status(404).json({ error: "Recurso no encontrado." }),
  );
  if (existsSync(dist)) {
    app.use(express.static(dist, { index: false }));
    app.get("/{*path}", (req, res) =>
      res.sendFile("index.html", { root: dist }),
    );
  }
  app.use((error, req, res, next) => {
    if (error instanceof D.AppError)
      return res.status(error.status).json({ error: error.message });
    if (error.code === "ERR_SQLITE_ERROR" && /constraint/i.test(error.message))
      return res
        .status(409)
        .json({
          error:
            "Registro duplicado o relación inválida. Busque el registro existente.",
        });
    if (error.type === "entity.parse.failed")
      return res.status(400).json({ error: "JSON inválido." });
    if (error.type === "entity.too.large")
      return res.status(413).json({ error: "Formulario demasiado grande." });
    res
      .status(500)
      .json({
        error:
          "No fue posible completar la operación. Su último borrador guardado permanece disponible.",
      });
  });
  return { app, db };
}
