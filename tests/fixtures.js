import { hashPassword } from "../server/security.js";
import { localStamp } from "../server/domain.js";
export async function seed(db, password) {
  const hash = await hashPassword(password);
  const future = new Date();
  future.setDate(future.getDate() + 2);
  const day = localStamp(future).slice(0, 10);
  await db.tx(async () => {
    for (const role of ["admin", "recepcion", "medico"])
      await db.run(
        "INSERT INTO users(username,password,role) VALUES(?,?,?)",
        role,
        hash,
        role,
      );
    await db.run(
      "INSERT INTO doctors(user_id,name,specialty,fee) VALUES(3,'Médico de demostración','Medicina general',80000)",
    );
    await db.run(
      "INSERT INTO patients(doc_type,document,name,birth,phone) VALUES('DEMO','FICTICIO-001','Paciente de demostración','1990-01-01','0000000000')",
    );
    await db.run(
      "INSERT INTO patients(doc_type,document,name,birth,phone) VALUES('DEMO','FICTICIO-002','Segundo paciente ficticio','1990-01-01','0000000000')",
    );
    await db.run(
      "INSERT INTO availability(doctor_id,day,start,end) VALUES(1,?,?,?)",
      day,
      "08:00",
      "17:00",
    );
  });
  return { day, starts: day + "T09:00" };
}
export async function client(base, username, password) {
  let cookie = "",
    csrf = "";
  async function request(
    path,
    body,
    method = body === undefined ? "GET" : "POST",
  ) {
    const r = await fetch(base + "/api" + path, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined
          ? { "Content-Type": "application/json", "X-CSRF-Token": csrf }
          : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const set = r.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const data = await r.json();
    if (data.csrf) csrf = data.csrf;
    return { status: r.status, data };
  }
  await request("/session");
  if (username) {
    const r = await request("/login", { username, password });
    if (r.status !== 200) throw new Error("Login fixture failed");
  }
  return {
    request,
    get cookie() {
      return cookie;
    },
    get csrf() {
      return csrf;
    },
  };
}
