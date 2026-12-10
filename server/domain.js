import { randomUUID } from "node:crypto";
export class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export const check = (condition, message, status = 400) => {
  if (!condition) throw new AppError(message, status);
};
export function text(value, label, max = 300) {
  check(typeof value === "string", `${label}: valor requerido.`);
  const v = value.trim();
  check(
    v.length > 0 && v.length <= max,
    `${label}: complete el campo (máximo ${max} caracteres).`,
  );
  return v;
}
export function id(value) {
  const n = Number(value);
  check(Number.isSafeInteger(n) && n > 0, "Identificador inválido.");
  return n;
}
export function day(value) {
  const d = new Date(value + "T12:00:00Z");
  check(
    typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(d.getTime()) &&
      d.toISOString().slice(0, 10) === value,
    "Fecha inválida.",
  );
  return value;
}
export function clock(value) {
  check(
    typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value),
    "Hora inválida.",
  );
  return value;
}
export function localDay() {
  return localStamp(new Date()).slice(0, 10);
}
export function localStamp(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
export async function log(db, actor, action, entity, record) {
  await db.run(
    "INSERT INTO audit(actor,action,entity,record_id) VALUES(?,?,?,?)",
    actor,
    action,
    entity,
    record,
  );
}
export const transitions = {
  programada: ["confirmada", "en espera", "cancelada", "no asistió"],
  confirmada: ["en espera", "cancelada", "no asistió"],
  "en espera": ["en atención", "cancelada"],
  "en atención": ["atendida"],
};
const active = "status NOT IN ('cancelada','no asistió')";
export async function validateSlot(db, patient, doctor, starts, exclude = 0) {
  check(
    typeof starts === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(starts),
    "Fecha y hora inválidas.",
  );
  day(starts.slice(0, 10));
  clock(starts.slice(11));
  const t = new Date(starts),
    end = new Date(t.getTime() + 1800000);
  check(t > new Date(), "La cita debe ser futura.");
  check(
    [0, 30].includes(t.getMinutes()),
    "Seleccione intervalos de treinta minutos.",
  );
  check(
    localStamp(end).slice(0, 10) === starts.slice(0, 10),
    "La cita debe terminar el mismo día.",
  );
  check(
    await db.get("SELECT id FROM patients WHERE id=?", patient),
    "Paciente inexistente.",
    404,
  );
  check(
    await db.get(
      "SELECT d.id FROM doctors d JOIN users u ON u.id=d.user_id WHERE d.id=? AND d.active=1 AND u.active=1",
      doctor,
    ),
    "Médico no disponible.",
  );
  const intervals = await db.all(
    "SELECT * FROM availability WHERE doctor_id=? AND day=? AND active=1",
    doctor,
    starts.slice(0, 10),
  );
  const from = starts.slice(11),
    to = localStamp(end).slice(11);
  check(
    intervals.some((v) => !v.blocked && v.start <= from && v.end >= to),
    "Turno fuera del horario disponible.",
  );
  check(
    !intervals.some((v) => v.blocked && v.start < to && v.end > from),
    "Horario bloqueado.",
  );
  check(
    !(await db.get(
      `SELECT id FROM appointments WHERE id<>? AND ${active} AND (doctor_id=? OR patient_id=?) AND starts<? AND starts>?`,
      exclude,
      doctor,
      patient,
      localStamp(end),
      localStamp(new Date(t.getTime() - 1800000)),
    )),
    "Conflicto de horario: el médico o paciente ya tiene una cita. Seleccione otro turno.",
    409,
  );
}
export async function book(db, actor, data, existing = 0) {
  return db.tx(async () => {
    let patient = id(data.patient_id),
      doctor = id(data.doctor_id);
    const reason = text(data.reason, "Motivo", 500);
    const starts = data.starts;
    if (existing) {
      const a = await db.get("SELECT * FROM appointments WHERE id=?", existing);
      check(
        a && ["programada", "confirmada"].includes(a.status),
        "Solo se reprograman citas programadas o confirmadas.",
      );
      patient = a.patient_id;
      doctor = a.doctor_id;
      await validateSlot(db, patient, doctor, starts, existing);
      await db.run(
        "INSERT INTO reschedules(appointment_id,old_start,new_start,author) VALUES(?,?,?,?)",
        existing,
        a.starts,
        starts,
        actor,
      );
      await db.run(
        "UPDATE appointments SET starts=?,reason=? WHERE id=?",
        starts,
        reason,
        existing,
      );
    } else {
      await validateSlot(db, patient, doctor, starts);
      existing = Number(
        (
          await db.run(
            "INSERT INTO appointments(patient_id,doctor_id,starts,reason) VALUES(?,?,?,?)",
            patient,
            doctor,
            starts,
            reason,
          )
        ).lastInsertRowid,
      );
    }
    await log(
      db,
      actor,
      data.id ? "reprogramar" : "guardar cita",
      "cita",
      existing,
    );
    return existing;
  });
}
export async function changeState(db, actor, appointment, state) {
  return db.tx(async () => {
    const a = await db.get(
      "SELECT * FROM appointments WHERE id=?",
      appointment,
    );
    check(
      a &&
        transitions[a.status]?.includes(state) &&
        !["en atención", "atendida"].includes(state),
      "Transición no permitida.",
    );
    if (state === "no asistió")
      check(
        a.starts <= localStamp(new Date()),
        "No puede marcar inasistencia antes de la cita.",
      );
    await db.run(
      "UPDATE appointments SET status=? WHERE id=?",
      state,
      appointment,
    );
    await log(db, actor, state, "cita", appointment);
  });
}
export async function assigned(db, actor, appointment) {
  const a = await db.get(
    "SELECT a.*,d.fee,p.name patient FROM appointments a JOIN doctors d ON d.id=a.doctor_id JOIN patients p ON p.id=a.patient_id WHERE a.id=? AND d.user_id=?",
    appointment,
    actor,
  );
  check(a, "Atención no asignada a este médico.", 403);
  return a;
}
export async function saveEncounter(
  db,
  actor,
  appointment,
  data,
  close = false,
) {
  return db.tx(async () => {
    const a = await assigned(db, actor, appointment);
    const e = await db.get(
      "SELECT * FROM encounters WHERE appointment_id=?",
      appointment,
    );
    if (e?.closed) {
      if (close) return e.id;
      throw new AppError("Atención cerrada: utilice una adenda.", 409);
    }
    check(
      ["en espera", "en atención"].includes(a.status),
      "La cita debe estar en espera para iniciar atención.",
    );
    const values = [
      "reason",
      "history",
      "findings",
      "assessment",
      "instructions",
    ].map((k) => {
      const v = data[k] ?? "";
      check(
        typeof v === "string" && v.length <= 10000,
        "Campo clínico inválido (máximo 10.000 caracteres).",
      );
      if (close)
        check(v.trim().length, "Complete todos los campos antes de cerrar.");
      return v.trim();
    });
    const eid =
      e?.id ??
      Number(
        (
          await db.run(
            "INSERT INTO encounters(appointment_id,author,fee) VALUES(?,?,?)",
            appointment,
            actor,
            a.fee,
          )
        ).lastInsertRowid,
      );
    await db.run(
      "UPDATE encounters SET reason=?,history=?,findings=?,assessment=?,instructions=? WHERE id=?",
      ...values,
      eid,
    );
    await db.run(
      "UPDATE appointments SET status=? WHERE id=?",
      close ? "atendida" : "en atención",
      appointment,
    );
    if (close) {
      await db.run(
        "UPDATE encounters SET closed=CURRENT_TIMESTAMP WHERE id=?",
        eid,
      );
      await db.run(
        "INSERT INTO charges(encounter_id,amount) SELECT id,fee FROM encounters WHERE id=?",
        eid,
      );
    }
    await log(db, actor, close ? "cerrar" : "borrador", "atencion", eid);
    return eid;
  });
}
export async function addendum(db, actor, appointment, body) {
  return db.tx(async () => {
    await assigned(db, actor, appointment);
    const e = await db.get(
      "SELECT id FROM encounters WHERE appointment_id=? AND closed IS NOT NULL",
      appointment,
    );
    check(e, "Primero debe cerrar la atención.");
    await db.run(
      "INSERT INTO addenda(encounter_id,author,body) VALUES(?,?,?)",
      e.id,
      actor,
      text(body, "Adenda", 10000),
    );
    await log(db, actor, "adenda", "atencion", e.id);
  });
}
export async function pay(db, actor, charge, method) {
  return db.tx(async () => {
    check(
      ["Efectivo", "Tarjeta", "Transferencia"].includes(method),
      "Medio de pago inválido.",
    );
    const c = await db.get("SELECT * FROM charges WHERE id=?", charge);
    check(c, "Cobro no encontrado.", 404);
    check(!c.paid, "Este cobro ya está pagado. No se registró otro pago.", 409);
    const reference =
      "SI-" + randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();
    await db.run(
      "INSERT INTO payments(charge_id,amount,method,reference,author) VALUES(?,?,?,?,?)",
      charge,
      c.amount,
      method,
      reference,
      actor,
    );
    await db.run("UPDATE charges SET paid=1 WHERE id=?", charge);
    await log(db, actor, "pagar", "cobro", charge);
    return reference;
  });
}
export async function voidPayment(db, actor, payment, reason) {
  return db.tx(async () => {
    const p = await db.get(
      "SELECT * FROM payments WHERE id=? AND voided IS NULL",
      payment,
    );
    check(p, "Pago inexistente o ya anulado.", 409);
    await db.run(
      "UPDATE payments SET voided=CURRENT_TIMESTAMP,void_reason=?,void_author=? WHERE id=?",
      text(reason, "Motivo de anulación", 500),
      actor,
      payment,
    );
    await db.run("UPDATE charges SET paid=0 WHERE id=?", p.charge_id);
    await log(db, actor, "anular pago", "pago", payment);
  });
}
export async function freeSlots(db, date, doctor) {
  const intervals = await db.all(
    "SELECT v.*,d.name doctor FROM availability v JOIN doctors d ON d.id=v.doctor_id JOIN users u ON u.id=d.user_id WHERE v.day=? AND v.active=1 AND d.active=1 AND u.active=1" +
      (doctor ? " AND d.id=?" : ""),
    ...(doctor ? [date, doctor] : [date]),
  );
  const occupied = await db.all(
    `SELECT doctor_id,starts FROM appointments WHERE substr(starts,1,10)=? AND ${active}`,
    date,
  );
  const slots = [];
  for (const v of intervals) {
    if (v.blocked) continue;
    let cursor = new Date(date + "T" + v.start);
    const end = new Date(date + "T" + v.end);
    if (cursor.getMinutes() % 30)
      cursor.setMinutes(Math.ceil(cursor.getMinutes() / 30) * 30);
    for (
      ;
      cursor.getTime() + 1800000 <= end.getTime();
      cursor = new Date(cursor.getTime() + 1800000)
    ) {
      const starts = localStamp(cursor),
        finish = localStamp(new Date(cursor.getTime() + 1800000));
      const blocked = intervals.some(
        (b) =>
          b.doctor_id === v.doctor_id &&
          b.blocked &&
          b.start < finish.slice(11) &&
          b.end > starts.slice(11),
      );
      const taken = occupied.some(
        (o) =>
          o.doctor_id === v.doctor_id &&
          o.starts < finish &&
          new Date(o.starts).getTime() + 1800000 > cursor.getTime(),
      );
      if (
        cursor > new Date() &&
        !blocked &&
        !taken &&
        !slots.some((s) => s.doctor_id === v.doctor_id && s.starts === starts)
      )
        slots.push({ doctor_id: v.doctor_id, doctor: v.doctor, starts });
    }
  }
  return { intervals, slots };
}
