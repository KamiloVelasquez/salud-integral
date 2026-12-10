import express from "express";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { openDatabase } from "./db.js";
import {
  security,
  roles,
  hashPassword,
  verifyPassword,
  digest,
} from "./security.js";
import {
  isResetEmailConfigured,
  sendPasswordResetEmail as deliverPasswordResetEmail,
} from "./email.js";
import * as D from "./domain.js";
export function createApp({
  database,
  secure = false,
  trustProxy = false,
  dist = resolve("dist"),
  sendResetEmail = deliverPasswordResetEmail,
  publicBaseUrl = process.env.PUBLIC_BASE_URL,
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
  const attempts = new Map(),
    resetAttempts = new Map(),
    registrationAttempts = new Map();
  app.get("/api/session", async (req, res) =>
    res.json(await auth.info(req, res)),
  );
  app.post("/api/password-reset/request", async (req, res) => {
    D.check(
      sendResetEmail !== deliverPasswordResetEmail ||
        (isResetEmailConfigured() && publicBaseUrl),
      "La recuperación por correo no está configurada.",
      503,
    );
    const base = new URL(publicBaseUrl);
    D.check(
      ["https:", "http:"].includes(base.protocol) &&
        (process.env.NODE_ENV !== "production" || base.protocol === "https:"),
      "PUBLIC_BASE_URL debe usar HTTPS en producción.",
      500,
    );
    const email =
      typeof req.body?.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";
    D.check(
      email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
      "Correo inválido.",
    );
    const now = Date.now(),
      requests = (resetAttempts.get(req.ip) || []).filter(
        (time) => now - time < 15 * 60 * 1000,
      );
    D.check(requests.length < 5, "Intente más tarde.", 429);
    requests.push(now);
    resetAttempts.set(req.ip, requests);

    const user = await db.get(
      "SELECT id FROM users WHERE email=? COLLATE NOCASE AND active=1",
      email,
    );
    if (user) {
      const token = randomBytes(32).toString("base64url"),
        tokenHash = digest(token);
      await db.tx(async () => {
        await db.run(
          "DELETE FROM password_reset_tokens WHERE user_id=?",
          user.id,
        );
        await db.run(
          "INSERT INTO password_reset_tokens(user_id,token_hash,expires) VALUES(?,?,?)",
          user.id,
          tokenHash,
          now + 30 * 60 * 1000,
        );
      });
      const link = new URL("/reset-password", base);
      link.searchParams.set("token", token);
      try {
        await sendResetEmail({ to: email, link: link.toString() });
      } catch (error) {
        await db.run(
          "DELETE FROM password_reset_tokens WHERE user_id=? AND token_hash=?",
          user.id,
          tokenHash,
        );
        console.error(
          "Password reset email delivery failed:",
          error.message,
        );
      }
    }
    res.status(202).json({
      message:
        "Si el correo está asociado a una cuenta activa, recibirás instrucciones para restablecer la contraseña.",
    });
  });
  app.post("/api/password-reset/complete", async (req, res) => {
    const token =
      typeof req.body?.token === "string" ? req.body.token.trim() : "";
    D.check(/^[A-Za-z0-9_-]{40,60}$/.test(token), "Enlace inválido o vencido.");
    const tokenHash = digest(token),
      now = Date.now();
    const reset = await db.get(
      "SELECT user_id FROM password_reset_tokens WHERE token_hash=? AND expires>?",
      tokenHash,
      now,
    );
    D.check(reset, "Enlace inválido o vencido.");
    const hash = await hashPassword(req.body.password);
    await db.tx(async () => {
      const current = await db.get(
        "SELECT r.user_id FROM password_reset_tokens r JOIN users u ON u.id=r.user_id WHERE r.token_hash=? AND r.expires>? AND u.active=1",
        tokenHash,
        Date.now(),
      );
      D.check(current, "Enlace inválido o vencido.");
      const updated = await db.run(
        "UPDATE users SET password=? WHERE id=? AND active=1",
        hash,
        current.user_id,
      );
      D.check(updated.changes === 1, "Enlace inválido o vencido.");
      await db.run(
        "DELETE FROM sessions WHERE user_id=?",
        current.user_id,
      );
      await db.run(
        "DELETE FROM password_reset_tokens WHERE user_id=?",
        current.user_id,
      );
      await D.log(
        db,
        current.user_id,
        "recuperar contraseña",
        "usuario",
        current.user_id,
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/registration-requests", async (req, res) => {
    const username =
        typeof req.body?.username === "string" ? req.body.username.trim() : "",
      email =
        typeof req.body?.email === "string"
          ? req.body.email.trim().toLowerCase()
          : "";
    D.check(
      /^[A-Za-z0-9._-]{3,80}$/.test(username),
      "El usuario debe tener entre 3 y 80 caracteres: letras, números, punto, guion o guion bajo.",
    );
    D.check(
      email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
      "Correo inválido.",
    );
    const now = Date.now(),
      requests = (registrationAttempts.get(req.ip) || []).filter(
        (time) => now - time < 15 * 60 * 1000,
      );
    D.check(requests.length < 5, "Intente más tarde.", 429);
    requests.push(now);
    registrationAttempts.set(req.ip, requests);

    await db.tx(async () => {
      const existing = await db.get(
        "SELECT id FROM users WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE UNION ALL SELECT id FROM registration_requests WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE LIMIT 1",
        username,
        email,
        username,
        email,
      );
      if (!existing)
        await db.run(
          "INSERT INTO registration_requests(username,email) VALUES(?,?)",
          username,
          email,
        );
    });
    res.status(202).json({
      message:
        "Solicitud recibida. Administración la revisará y se comunicará por correo si es aprobada.",
    });
  });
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
    const u = await db.get(
      "SELECT * FROM users WHERE username=? AND active=1",
      name,
    );
    // Hash ficticio válido para no omitir el costo de verificación en usuarios inexistentes.
    const valid = await verifyPassword(
      req.body.password,
      u?.password ?? "0".repeat(32) + ":" + "0".repeat(128),
    );
    D.check(u && valid, "Usuario o contraseña incorrectos.", 401);
    attempts.delete(key);
    await D.log(db, u.id, "login", "usuario", u.id);
    res.json(await auth.login(req, res, u));
  });
  app.post("/api/logout", async (req, res) => {
    await auth.logout(req, res);
    res.json({ ok: true });
  });
  app.get("/api/patients", roles("recepcion"), async (req, res) => {
    const q = String(req.query.q || "").slice(0, 100);
    res.json(
      await db.all(
        "SELECT * FROM patients WHERE name LIKE ? OR document LIKE ? ORDER BY name",
        "%" + q + "%",
        "%" + q + "%",
      ),
    );
  });
  app.post("/api/patients", roles("recepcion"), async (req, res) => {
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
    const record = await db.tx(async () => {
      let record = b.id ? D.id(b.id) : 0;
      if (record) {
        D.check(
          await db.get("SELECT id FROM patients WHERE id=?", record),
          "Paciente no encontrado.",
          404,
        );
        await db.run(
          "UPDATE patients SET doc_type=?,document=?,name=?,birth=?,phone=?,email=? WHERE id=?",
          ...values,
          record,
        );
      } else
        record = Number(
          (
            await db.run(
              "INSERT INTO patients(doc_type,document,name,birth,phone,email) VALUES(?,?,?,?,?,?)",
              ...values,
            )
          ).lastInsertRowid,
        );
      await D.log(db, req.user.id, "guardar", "paciente", record);
      return record;
    });
    res.json({ id: record });
  });
  app.get("/api/agenda", roles("recepcion", "medico"), async (req, res) => {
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
        ? await db.get("SELECT id FROM doctors WHERE user_id=?", req.user.id)
        : null;
    const doctors = await db.all(
      "SELECT id,name,specialty FROM doctors WHERE active=1" +
        (req.user.role === "medico" ? " AND user_id=?" : ""),
      ...(req.user.role === "medico" ? [req.user.id] : []),
    );
    const availability =
      req.user.role === "medico" && !mine
        ? { intervals: [], slots: [] }
        : await D.freeSlots(db, day, mine?.id || doctor);
    res.json({
      appointments: await db.all(sql + " ORDER BY a.starts", ...args),
      doctors,
      patients:
        req.user.role === "recepcion"
          ? await db.all("SELECT id,name,document FROM patients ORDER BY name")
          : [],
      ...availability,
      transitions: D.transitions,
    });
  });
  app.post("/api/appointments", roles("recepcion"), async (req, res) =>
    res.json({
      id: await D.book(
        db,
        req.user.id,
        req.body,
        req.body.id ? D.id(req.body.id) : 0,
      ),
    }),
  );
  app.post(
    "/api/appointments/:id/state",
    roles("recepcion"),
    async (req, res) => {
      await D.changeState(db, req.user.id, D.id(req.params.id), req.body.state);
      res.json({ ok: true });
    },
  );
  app.get(
    "/api/appointments/:id/history",
    roles("recepcion", "admin"),
    async (req, res) =>
      res.json(
        await db.all(
          "SELECT r.*,u.username FROM reschedules r JOIN users u ON u.id=r.author WHERE appointment_id=? ORDER BY r.id",
          D.id(req.params.id),
        ),
      ),
  );
  app.get("/api/clinical/:id", roles("medico"), async (req, res) => {
    const appointment = await D.assigned(db, req.user.id, D.id(req.params.id));
    D.check(
      !["cancelada", "no asistió"].includes(appointment.status),
      "Esta cita no permite abrir atención.",
      403,
    );
    const history = await db.all(
      "SELECT e.*,a.starts FROM encounters e JOIN appointments a ON a.id=e.appointment_id WHERE a.patient_id=? AND e.closed IS NOT NULL ORDER BY a.starts DESC",
      appointment.patient_id,
    );
    const addenda = await db.all(
      "SELECT ad.*,u.username FROM addenda ad JOIN users u ON u.id=ad.author JOIN encounters e ON e.id=ad.encounter_id JOIN appointments a ON a.id=e.appointment_id WHERE a.patient_id=? ORDER BY ad.id",
      appointment.patient_id,
    );
    res.json({
      appointment,
      encounter:
        (await db.get(
          "SELECT * FROM encounters WHERE appointment_id=?",
          appointment.id,
        )) || null,
      history,
      addenda,
    });
  });
  app.post("/api/clinical/:id", roles("medico"), async (req, res) =>
    res.json({
      id: await D.saveEncounter(
        db,
        req.user.id,
        D.id(req.params.id),
        req.body,
        req.body.close === true,
      ),
    }),
  );
  app.post("/api/clinical/:id/addenda", roles("medico"), async (req, res) => {
    await D.addendum(db, req.user.id, D.id(req.params.id), req.body.body);
    res.json({ ok: true });
  });
  app.get("/api/billing", roles("recepcion", "admin"), async (req, res) =>
    res.json({
      charges: await db.all(
        "SELECT c.*,p.name patient FROM charges c JOIN encounters e ON e.id=c.encounter_id JOIN appointments a ON a.id=e.appointment_id JOIN patients p ON p.id=a.patient_id ORDER BY c.id DESC",
      ),
      payments: await db.all("SELECT * FROM payments ORDER BY id DESC"),
    }),
  );
  app.post("/api/charges/:id/pay", roles("recepcion"), async (req, res) =>
    res.json({
      reference: await D.pay(
        db,
        req.user.id,
        D.id(req.params.id),
        req.body.method,
      ),
    }),
  );
  app.post("/api/payments/:id/void", roles("admin"), async (req, res) => {
    await D.voidPayment(db, req.user.id, D.id(req.params.id), req.body.reason);
    res.json({ ok: true });
  });
  app.get(
    "/api/receipts/:reference",
    roles("recepcion", "admin"),
    async (req, res) => {
      const p = await db.get(
        "SELECT * FROM payments WHERE reference=?",
        req.params.reference,
      );
      D.check(p, "Comprobante no encontrado.", 404);
      res.json(p);
    },
  );
  app.get("/api/settings", roles("admin"), async (req, res) =>
    res.json({
      users: await db.all("SELECT id,username,email,role,active FROM users"),
      doctors: await db.all("SELECT * FROM doctors"),
      availability: await db.all(
        "SELECT v.*,d.name doctor FROM availability v JOIN doctors d ON d.id=v.doctor_id ORDER BY day DESC,start",
      ),
    }),
  );
  app.get("/api/registration-requests", roles("admin"), async (req, res) =>
    res.json(
      await db.all(
        "SELECT id,username,email,created FROM registration_requests ORDER BY id",
      ),
    ),
  );
  app.post(
    "/api/registration-requests/:id/approve",
    roles("admin"),
    async (req, res) => {
      const id = D.id(req.params.id),
        role = req.body?.role;
      D.check(
        ["recepcion", "medico"].includes(role),
        "Seleccione un rol permitido.",
      );
      const hash = await hashPassword(req.body?.password);
      const userId = await db.tx(async () => {
        const request = await db.get(
          "SELECT * FROM registration_requests WHERE id=?",
          id,
        );
        D.check(request, "Solicitud no encontrada.", 404);
        const existing = await db.get(
          "SELECT id FROM users WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE",
          request.username,
          request.email,
        );
        D.check(
          !existing,
          "El usuario o correo ya está asociado a una cuenta.",
          409,
        );
        const created = Number(
          (
            await db.run(
              "INSERT INTO users(username,password,role,email) VALUES(?,?,?,?)",
              request.username,
              hash,
              role,
              request.email,
            )
          ).lastInsertRowid,
        );
        await db.run("DELETE FROM registration_requests WHERE id=?", id);
        await D.log(
          db,
          req.user.id,
          "aprobar solicitud de cuenta",
          "usuario",
          created,
        );
        return created;
      });
      res.json({ id: userId });
    },
  );
  app.post(
    "/api/registration-requests/:id/reject",
    roles("admin"),
    async (req, res) => {
      const id = D.id(req.params.id);
      await db.tx(async () => {
        D.check(
          await db.get(
            "SELECT id FROM registration_requests WHERE id=?",
            id,
          ),
          "Solicitud no encontrada.",
          404,
        );
        await db.run("DELETE FROM registration_requests WHERE id=?", id);
        await D.log(
          db,
          req.user.id,
          "rechazar solicitud de cuenta",
          "solicitud",
          id,
        );
      });
      res.json({ ok: true });
    },
  );
  app.post("/api/users", roles("admin"), async (req, res) => {
    const b = req.body;
    D.check(["admin", "medico", "recepcion"].includes(b.role), "Rol inválido.");
    const name = D.text(b.username, "Usuario", 80),
      email =
        typeof b.email === "string" ? b.email.trim().toLowerCase() : "",
      hash = await hashPassword(b.password);
    D.check(
      email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
      "Correo inválido.",
    );
    const record = await db.tx(async () => {
      const id = Number(
        (
          await db.run(
            "INSERT INTO users(username,password,role,email) VALUES(?,?,?,?)",
            name,
            hash,
            b.role,
            email,
          )
        ).lastInsertRowid,
      );
      await D.log(db, req.user.id, "crear usuario", "usuario", id);
      return id;
    });
    res.json({ id: record });
  });
  app.post("/api/users/:id/email", roles("admin"), async (req, res) => {
    const id = D.id(req.params.id),
      email =
        typeof req.body.email === "string"
          ? req.body.email.trim().toLowerCase()
          : "";
    D.check(
      email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
      "Correo inválido.",
    );
    await db.tx(async () => {
      D.check(
        await db.get("SELECT id FROM users WHERE id=?", id),
        "Usuario no encontrado.",
        404,
      );
      await db.run("UPDATE users SET email=? WHERE id=?", email, id);
      await D.log(db, req.user.id, "actualizar correo", "usuario", id);
    });
    res.json({ ok: true });
  });
  app.post("/api/users/:id/password", roles("admin"), async (req, res) => {
    const id = D.id(req.params.id);
    D.check(
      id !== req.user.id,
      "Use la recuperación por correo para restablecer su propia contraseña.",
      400,
    );
    const hash = await hashPassword(req.body.password);
    await db.tx(async () => {
      D.check(
        await db.get("SELECT id FROM users WHERE id=?", id),
        "Usuario no encontrado.",
        404,
      );
      await db.run("UPDATE users SET password=? WHERE id=?", hash, id);
      await db.run("DELETE FROM sessions WHERE user_id=?", id);
      await db.run(
        "DELETE FROM password_reset_tokens WHERE user_id=?",
        id,
      );
      await D.log(db, req.user.id, "restablecer contraseña", "usuario", id);
    });
    res.json({ ok: true });
  });
  app.post("/api/users/:id/toggle", roles("admin"), async (req, res) => {
    const id = D.id(req.params.id);
    D.check(id !== req.user.id, "No puede desactivar su propia cuenta.");
    await db.tx(async () => {
      D.check(
        await db.get("SELECT id FROM users WHERE id=?", id),
        "Usuario no encontrado.",
        404,
      );
      await db.run("UPDATE users SET active=1-active WHERE id=?", id);
      await db.run("DELETE FROM sessions WHERE user_id=?", id);
      await D.log(db, req.user.id, "cambiar activación", "usuario", id);
    });
    res.json({ ok: true });
  });
  app.post("/api/doctors", roles("admin"), async (req, res) => {
    const b = req.body,
      uid = D.id(b.user_id),
      fee = D.id(b.fee),
      name = D.text(b.name, "Nombre", 150),
      specialty = D.text(b.specialty, "Especialidad", 100);
    D.check(fee <= 100000000, "Tarifa fuera de rango.");
    const record = await db.tx(async () => {
      D.check(
        await db.get("SELECT id FROM users WHERE id=? AND role='medico'", uid),
        "Seleccione una cuenta de médico.",
      );
      let record = b.id ? D.id(b.id) : 0;
      if (record) {
        D.check(
          await db.get("SELECT id FROM doctors WHERE id=?", record),
          "Médico no encontrado.",
          404,
        );
        const old = await db.get(
          "SELECT user_id FROM doctors WHERE id=?",
          record,
        );
        D.check(
          old.user_id === uid ||
            !(await db.get(
              "SELECT id FROM appointments WHERE doctor_id=?",
              record,
            )),
          "No puede reasignar la cuenta de un médico con citas.",
        );
        await db.run(
          "UPDATE doctors SET user_id=?,name=?,specialty=?,fee=? WHERE id=?",
          uid,
          name,
          specialty,
          fee,
          record,
        );
      } else
        record = Number(
          (
            await db.run(
              "INSERT INTO doctors(user_id,name,specialty,fee) VALUES(?,?,?,?)",
              uid,
              name,
              specialty,
              fee,
            )
          ).lastInsertRowid,
        );
      await D.log(db, req.user.id, "guardar médico", "medico", record);
      return record;
    });
    res.json({ id: record });
  });
  app.post("/api/doctors/:id/toggle", roles("admin"), async (req, res) => {
    const id = D.id(req.params.id);
    await db.tx(async () => {
      D.check(
        await db.get("SELECT id FROM doctors WHERE id=?", id),
        "Médico no encontrado.",
        404,
      );
      await db.run("UPDATE doctors SET active=1-active WHERE id=?", id);
      await D.log(db, req.user.id, "cambiar activación", "medico", id);
    });
    res.json({ ok: true });
  });
  app.post("/api/availability", roles("admin"), async (req, res) => {
    const b = req.body,
      doctor = D.id(b.doctor_id),
      day = D.day(b.day),
      start = D.clock(b.start),
      end = D.clock(b.end),
      blocked = b.blocked === true ? 1 : 0;
    D.check(start < end, "La hora final debe ser posterior al inicio.");
    await db.tx(async () => {
      D.check(
        await db.get("SELECT id FROM doctors WHERE id=?", doctor),
        "Médico no encontrado.",
        404,
      );
      if (blocked)
        D.check(
          !(await db.get(
            "SELECT id FROM appointments WHERE doctor_id=? AND status NOT IN ('cancelada','no asistió') AND starts<? AND datetime(starts,'+30 minutes')>datetime(?)",
            doctor,
            day + "T" + end,
            day + "T" + start,
          )),
          "Reprograme las citas activas antes de bloquear este horario.",
          409,
        );
      const id = Number(
        (
          await db.run(
            "INSERT INTO availability(doctor_id,day,start,end,blocked) VALUES(?,?,?,?,?)",
            doctor,
            day,
            start,
            end,
            blocked,
          )
        ).lastInsertRowid,
      );
      await D.log(db, req.user.id, "publicar horario", "disponibilidad", id);
    });
    res.json({ ok: true });
  });
  app.post(
    "/api/availability/:id/deactivate",
    roles("admin"),
    async (req, res) => {
      const id = D.id(req.params.id);
      await db.tx(async () => {
        const v = await db.get(
          "SELECT * FROM availability WHERE id=? AND active=1",
          id,
        );
        D.check(v, "Intervalo no encontrado.", 404);
        if (!v.blocked)
          D.check(
            !(await db.get(
              "SELECT id FROM appointments WHERE doctor_id=? AND status NOT IN ('cancelada','no asistió') AND starts<? AND datetime(starts,'+30 minutes')>datetime(?)",
              v.doctor_id,
              v.day + "T" + v.end,
              v.day + "T" + v.start,
            )),
            "Reprograme las citas de este intervalo antes de retirarlo.",
            409,
          );
        await db.run("UPDATE availability SET active=0 WHERE id=?", id);
        await D.log(db, req.user.id, "retirar horario", "disponibilidad", id);
      });
      res.json({ ok: true });
    },
  );
  app.get("/api/reports", roles("admin"), async (req, res) => {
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
      appointments: await db.all(
        "SELECT status,count(*) total FROM appointments WHERE substr(starts,1,10) BETWEEN ? AND ?" +
          (doctor ? " AND doctor_id=?" : "") +
          (state ? " AND status=?" : "") +
          " GROUP BY status",
        start,
        end,
        ...(doctor ? [doctor] : []),
        ...(state ? [state] : []),
      ),
      encounters: await db.all(
        "SELECT d.name,count(*) total FROM encounters e JOIN appointments a ON a.id=e.appointment_id JOIN doctors d ON d.id=a.doctor_id WHERE substr(e.closed,1,10) BETWEEN ? AND ?" +
          (doctor ? " AND d.id=?" : "") +
          " GROUP BY d.id",
        start,
        end,
        ...(doctor ? [doctor] : []),
      ),
      income: await db.all(
        "SELECT p.method,sum(p.amount) total,count(*) quantity FROM payments p JOIN charges c ON c.id=p.charge_id JOIN encounters e ON e.id=c.encounter_id JOIN appointments a ON a.id=e.appointment_id WHERE p.voided IS NULL AND substr(p.created,1,10) BETWEEN ? AND ?" +
          (doctor ? " AND a.doctor_id=?" : "") +
          " GROUP BY p.method",
        start,
        end,
        ...(doctor ? [doctor] : []),
      ),
      doctors: await db.all("SELECT id,name FROM doctors"),
    });
  });
  app.get("/api/audit", roles("admin"), async (req, res) => {
    const q = String(req.query.q || "").slice(0, 100);
    res.json(
      await db.all(
        "SELECT a.*,u.username FROM audit a JOIN users u ON u.id=a.actor WHERE a.action LIKE ? OR u.username LIKE ? ORDER BY a.id DESC LIMIT 500",
        "%" + q + "%",
        "%" + q + "%",
      ),
    );
  });
  app.use("/api", async (req, res) =>
    res.status(404).json({ error: "Recurso no encontrado." }),
  );
  if (existsSync(dist)) {
    app.use(express.static(dist, { index: false }));
    app.get("/{*path}", async (req, res) =>
      res.sendFile("index.html", { root: dist }),
    );
  }
  app.use((error, req, res, next) => {
    if (error instanceof D.AppError)
      return res.status(error.status).json({ error: error.message });
    if (
      /CONSTRAINT/i.test(error.code || "") ||
      (error.code === "ERR_SQLITE_ERROR" && /constraint/i.test(error.message))
    )
      return res.status(409).json({
        error:
          "Registro duplicado o relación inválida. Busque el registro existente.",
      });
    if (error.type === "entity.parse.failed")
      return res.status(400).json({ error: "JSON inválido." });
    if (error.type === "entity.too.large")
      return res.status(413).json({ error: "Formulario demasiado grande." });
    res.status(500).json({
      error:
        "No fue posible completar la operación. Su último borrador guardado permanece disponible.",
    });
  });
  return { app, db };
}
