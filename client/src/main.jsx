import React, { useState, useEffect, createContext, useContext } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Routes,
  Route,
  Link,
  Navigate,
  useParams,
  useNavigate,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import { api, post } from "./api";
import "./style.css";
const Auth = createContext(null),
  Notice = createContext(null);
const money = (n) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(n);
const today = () => new Date().toLocaleDateString("en-CA");
function useResource(url) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [version, setVersion] = useState(0);
  useEffect(() => {
    let current = true;
    const ac = new AbortController();
    setLoading(true);
    setError("");
    api(url, { signal: ac.signal })
      .then((d) => {
        if (current) setData(d);
      })
      .catch((e) => {
        if (current && e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
      ac.abort();
    };
  }, [url, version]);
  return { data, error, loading, reload: () => setVersion((v) => v + 1) };
}
function useTask() {
  const notify = useContext(Notice);
  const [busy, setBusy] = useState(false);
  return {
    busy,
    run: async (fn, message = "Operación realizada correctamente.") => {
      if (busy) return;
      setBusy(true);
      notify(null);
      try {
        await fn();
        if (message) notify({ type: "success", text: message });
      } catch (e) {
        notify({
          type: "error",
          text:
            e.message ||
            "Error de conexión. Sus datos permanecen en el formulario.",
        });
      } finally {
        setBusy(false);
      }
    },
  };
}
function Field({
  label,
  name,
  form,
  set,
  type = "text",
  required = true,
  ...props
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type={type}
        required={required}
        value={form[name] ?? ""}
        onChange={(e) => set({ ...form, [name]: e.target.value })}
        {...props}
      />
    </label>
  );
}
function Select({
  label,
  name,
  form,
  set,
  options,
  required = true,
  disabled = false,
}) {
  return (
    <label>
      {label}
      <select
        aria-label={label}
        name={name}
        value={form[name] ?? ""}
        onChange={(e) => set({ ...form, [name]: e.target.value })}
        required={required}
        disabled={disabled}
      >
        <option value="">Seleccione…</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
function Form({ children, onSubmit, busy = false, confirm }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!confirm || window.confirm(confirm)) onSubmit();
      }}
    >
      <fieldset disabled={busy}>{children}</fieldset>
    </form>
  );
}
function Status({ resource }) {
  if (resource.loading)
    return (
      <div role="status" className="notice loading">
        Cargando información…
      </div>
    );
  if (resource.error)
    return (
      <div role="alert" className="notice error">
        {resource.error} <button onClick={resource.reload}>Reintentar</button>
      </div>
    );
  return null;
}
function Empty({ children = "Sin resultados para esta selección." }) {
  return <p className="empty">{children}</p>;
}
function Guard({ roles, children }) {
  const { user } = useContext(Auth);
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role))
    return (
      <>
        <h1>Acceso denegado</h1>
        <section>
          <p>Su rol no permite consultar esta información.</p>
          <Link to="/">Volver al inicio</Link>
        </section>
      </>
    );
  return children;
}
function Login() {
  const auth = useContext(Auth),
    navigate = useNavigate(),
    { busy, run } = useTask();
  const [form, set] = useState({ username: "", password: "" });
  if (auth.user) return <Navigate to="/" replace />;
  return (
    <>
      <h1>Acceso al consultorio</h1>
      <section className="login">
        <h2>Bienvenido</h2>
        <p>Ingrese con la cuenta asignada por administración.</p>
        <Form
          busy={busy}
          onSubmit={() =>
            run(async () => {
              try {
                const d = await post("/login", form);
                auth.setUser(d.user);
                navigate("/");
              } finally {
                set((f) => ({ ...f, password: "" }));
              }
            }, "")
          }
        >
          <Field
            label="Usuario"
            name="username"
            form={form}
            set={set}
            autoComplete="username"
          />
          <Field
            label="Contraseña"
            name="password"
            type="password"
            form={form}
            set={set}
            autoComplete="current-password"
          />
          <button>{busy ? "Ingresando…" : "Iniciar sesión"}</button>
        </Form>
        <p className="login-links">
          <Link to="/forgot-password">¿Olvidó su contraseña?</Link>
        </p>
        <p className="login-links">
          ¿No tiene cuenta? <Link to="/register">Registrarse</Link>
        </p>
      </section>
    </>
  );
}
function RegistrationRequest() {
  const { busy, run } = useTask();
  const [form, set] = useState({ username: "", email: "" });
  const [sent, setSent] = useState(false);
  return (
    <>
      <h1>Solicitar una cuenta</h1>
      <section className="login">
        <h2>Registrarse</h2>
        <p>
          Administración revisará la solicitud y asignará el rol. No se crea
          una cuenta automáticamente.
        </p>
        <Form
          busy={busy}
          onSubmit={() =>
            run(async () => {
              await post("/registration-requests", form);
              setSent(true);
            }, "")
          }
        >
          <Field
            label="Usuario deseado"
            name="username"
            form={form}
            set={set}
            minLength={3}
            maxLength={80}
            pattern="[A-Za-z0-9._-]{3,80}"
            autoComplete="username"
          />
          <Field
            label="Correo electrónico"
            name="email"
            type="email"
            form={form}
            set={set}
            maxLength={254}
            autoComplete="email"
          />
          <button>{busy ? "Enviando…" : "Enviar solicitud"}</button>
        </Form>
        {sent && (
          <p role="status" className="notice success">
            Solicitud recibida. Administración la revisará y se comunicará por
            correo si es aprobada.
          </p>
        )}
        <p className="login-links">
          <Link to="/login">Volver al inicio de sesión</Link>
        </p>
      </section>
    </>
  );
}
function ForgotPassword() {
  const { busy, run } = useTask();
  const [form, set] = useState({ email: "" });
  const [sent, setSent] = useState(false);
  return (
    <>
      <h1>Recuperar contraseña</h1>
      <section className="login">
        <h2>Solicitar enlace</h2>
        <p>Ingrese el correo asociado a su cuenta.</p>
        <Form
          busy={busy}
          onSubmit={() =>
            run(async () => {
              await post("/password-reset/request", form);
              setSent(true);
            }, "")
          }
        >
          <Field
            label="Correo electrónico"
            name="email"
            type="email"
            form={form}
            set={set}
            autoComplete="email"
            maxLength={254}
          />
          <button>{busy ? "Enviando…" : "Enviar enlace"}</button>
        </Form>
        {sent && (
          <p role="status" className="notice success">
            Si el correo está asociado a una cuenta activa, recibirás
            instrucciones para restablecer la contraseña.
          </p>
        )}
        <p className="login-links">
          <Link to="/login">Volver al inicio de sesión</Link>
        </p>
      </section>
    </>
  );
}
function ResetPassword() {
  const [searchParams] = useSearchParams(),
    { busy, run } = useTask();
  const token = searchParams.get("token") || "";
  const [form, set] = useState({ password: "", confirm: "" });
  const [done, setDone] = useState(false);
  if (!token)
    return (
      <>
        <h1>Enlace inválido</h1>
        <section className="login">
          <p>Solicite un enlace nuevo para recuperar su contraseña.</p>
          <Link to="/forgot-password">Solicitar enlace</Link>
        </section>
      </>
    );
  if (done)
    return (
      <>
        <h1>Contraseña actualizada</h1>
        <section className="login">
          <p role="status" className="notice success">
            Ya puede iniciar sesión con su nueva contraseña.
          </p>
          <Link to="/login">Ir a iniciar sesión</Link>
        </section>
      </>
    );
  return (
    <>
      <h1>Crear contraseña nueva</h1>
      <section className="login">
        <Form
          busy={busy}
          onSubmit={() =>
            run(async () => {
              if (form.password !== form.confirm)
                throw new Error("Las contraseñas no coinciden.");
              await post("/password-reset/complete", {
                token,
                password: form.password,
              });
              setDone(true);
              set({ password: "", confirm: "" });
            }, "")
          }
        >
          <Field
            label="Nueva contraseña (mínimo 12 caracteres)"
            name="password"
            type="password"
            form={form}
            set={set}
            minLength={12}
            maxLength={128}
            autoComplete="new-password"
          />
          <Field
            label="Confirmar contraseña"
            name="confirm"
            type="password"
            form={form}
            set={set}
            minLength={12}
            maxLength={128}
            autoComplete="new-password"
          />
          <button>{busy ? "Guardando…" : "Restablecer contraseña"}</button>
        </Form>
      </section>
    </>
  );
}
function Home() {
  const { user } = useContext(Auth);
  const cards =
    user.role === "recepcion"
      ? [
          [
            "/patients",
            "01 · Pacientes",
            "Busque y actualice los datos administrativos.",
          ],
          [
            "/agenda",
            "02 · Agenda",
            "Asigne citas y registre la llegada del paciente.",
          ],
          [
            "/billing",
            "03 · Cobros",
            "Registre pagos completos y consulte comprobantes.",
          ],
        ]
      : user.role === "medico"
        ? [
            [
              "/agenda",
              "Mi agenda",
              "Consulte sus pacientes, antecedentes y atenciones.",
            ],
          ]
        : [
            [
              "/settings",
              "Equipo y horarios",
              "Usuarios, médicos, especialidades, tarifas y disponibilidad.",
            ],
            [
              "/reports",
              "Reportes",
              "Citas, atenciones e ingresos registrados.",
            ],
            [
              "/audit",
              "Trazabilidad",
              "Operaciones por autor, sin notas clínicas.",
            ],
          ];
  return (
    <>
      <h1>Panel de trabajo</h1>
      <p className="lead">
        Una atención organizada, desde la llegada hasta el comprobante.
      </p>
      <div className="grid">
        {cards.map(([url, title, description]) => (
          <Link className="card" to={url} key={url}>
            <h2>{title}</h2>
            <p>{description}</p>
          </Link>
        ))}
      </div>
      <section>
        <h2>Su espacio de trabajo</h2>
        <p>
          El menú y los permisos corresponden a su rol. Los datos de
          demostración son ficticios.
        </p>
      </section>
    </>
  );
}
const patientBlank = {
  doc_type: "",
  document: "",
  name: "",
  birth: "",
  phone: "",
  email: "",
};
function Patients() {
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [form, set] = useState(patientBlank);
  const r = useResource("/patients?q=" + encodeURIComponent(query)),
    { busy, run } = useTask();
  return (
    <>
      <h1>Pacientes</h1>
      <Form onSubmit={() => setQuery(search)}>
        <div className="filters">
          <label>
            Buscar por nombre o documento
            <input value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <button>Buscar</button>
        </div>
      </Form>
      <section>
        <h2>{form.id ? "Actualizar paciente" : "Registrar paciente"}</h2>
        <Form
          busy={busy}
          onSubmit={() =>
            run(async () => {
              await post("/patients", form);
              set(patientBlank);
              r.reload();
            })
          }
        >
          <div className="grid">
            <Field
              label="Tipo de documento"
              name="doc_type"
              form={form}
              set={set}
              maxLength={20}
            />
            <Field
              label="Número de documento"
              name="document"
              form={form}
              set={set}
              maxLength={40}
            />
            <Field
              label="Nombre completo"
              name="name"
              form={form}
              set={set}
              maxLength={150}
            />
            <Field
              label="Fecha de nacimiento"
              name="birth"
              type="date"
              form={form}
              set={set}
              max={today()}
            />
            <Field
              label="Teléfono"
              name="phone"
              type="tel"
              form={form}
              set={set}
              maxLength={30}
            />
            <Field
              label="Correo opcional"
              name="email"
              type="email"
              form={form}
              set={set}
              required={false}
            />
          </div>
          <button>Guardar paciente</button>
          <button
            type="button"
            className="secondary"
            onClick={() => set(patientBlank)}
          >
            Cancelar edición
          </button>
        </Form>
      </section>
      <section>
        <h2>Pacientes registrados</h2>
        <Status resource={r} />
        {r.data?.length ? (
          <table>
            <thead>
              <tr>
                <th scope="col">Documento</th>
                <th scope="col">Nombre</th>
                <th scope="col">Teléfono</th>
                <th scope="col">Acción</th>
              </tr>
            </thead>
            <tbody>
              {r.data.map((p) => (
                <tr key={p.id}>
                  <td>
                    {p.doc_type} {p.document}
                  </td>
                  <td>{p.name}</td>
                  <td>{p.phone}</td>
                  <td>
                    <button
                      className="secondary"
                      onClick={() => {
                        set(p);
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                    >
                      Editar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          !r.loading && <Empty />
        )}
      </section>
    </>
  );
}
const appointmentBlank = {
  patient_id: "",
  doctor_id: "",
  starts: "",
  reason: "",
};
function Agenda() {
  const { user } = useContext(Auth);
  const [filter, setFilter] = useState({ day: today(), doctor: "" }),
    [form, set] = useState(appointmentBlank),
    [history, setHistory] = useState(null);
  const r = useResource("/agenda?" + new URLSearchParams(filter)),
    { busy, run } = useTask();
  const d = r.data;
  return (
    <>
      <h1>{user.role === "medico" ? "Mi agenda" : "Agenda y recepción"}</h1>
      <div className="filters">
        <Field
          label="Fecha"
          name="day"
          type="date"
          form={filter}
          set={setFilter}
        />
        {user.role === "recepcion" && (
          <Select
            label="Médico (vacío: todos)"
            name="doctor"
            form={filter}
            set={setFilter}
            options={(d?.doctors || []).map((x) => ({
              value: x.id,
              label: x.name,
            }))}
            required={false}
          />
        )}
      </div>
      <Status resource={r} />
      {d && (
        <>
          <section>
            <h2>Disponibilidad del día</h2>
            {d.intervals.length ? (
              d.intervals.map((v) => (
                <p key={v.id}>
                  {v.doctor} · {v.start}–{v.end} ·{" "}
                  {v.blocked ? "Bloqueado" : "Horario de atención"}
                </p>
              ))
            ) : (
              <Empty>Sin horarios publicados.</Empty>
            )}
            {user.role === "recepcion" && (
              <details>
                <summary>Ver turnos disponibles</summary>
                <p>
                  Seleccione un turno. Los cruces del paciente se validan al
                  confirmar.
                </p>
                {d.slots.length ? (
                  d.slots.map((s) => (
                    <button
                      key={s.doctor_id + s.starts}
                      className="secondary"
                      onClick={() =>
                        set({
                          ...form,
                          doctor_id: String(s.doctor_id),
                          starts: s.starts,
                        })
                      }
                    >
                      {s.doctor} · {s.starts.slice(11)}
                    </button>
                  ))
                ) : (
                  <Empty>No quedan turnos disponibles.</Empty>
                )}
              </details>
            )}
          </section>
          {user.role === "recepcion" && (
            <section>
              <h2>
                {form.id ? "Reprogramar cita #" + form.id : "Asignar cita"}
              </h2>
              <Form
                busy={busy}
                confirm="¿Confirmar la cita con estos datos?"
                onSubmit={() =>
                  run(async () => {
                    await post("/appointments", form);
                    set(appointmentBlank);
                    r.reload();
                  })
                }
              >
                <div className="grid">
                  <Select
                    label="Paciente"
                    name="patient_id"
                    form={form}
                    set={set}
                    disabled={!!form.id}
                    options={d.patients.map((p) => ({
                      value: p.id,
                      label: p.name + " · " + p.document,
                    }))}
                  />
                  <Select
                    label="Médico"
                    name="doctor_id"
                    form={form}
                    set={set}
                    disabled={!!form.id}
                    options={d.doctors.map((p) => ({
                      value: p.id,
                      label: p.name + " · " + p.specialty,
                    }))}
                  />
                  <Field
                    label="Fecha y hora"
                    name="starts"
                    type="datetime-local"
                    form={form}
                    set={set}
                    step="1800"
                  />
                  <Field
                    label="Motivo de cita"
                    name="reason"
                    form={form}
                    set={set}
                    maxLength={500}
                  />
                </div>
                <button>Confirmar cita</button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => set(appointmentBlank)}
                >
                  Cancelar edición
                </button>
              </Form>
            </section>
          )}
          <section>
            <h2>Citas</h2>
            {d.appointments.length ? (
              <table>
                <thead>
                  <tr>
                    <th scope="col">N.º / hora</th>
                    <th scope="col">Paciente</th>
                    <th scope="col">Médico</th>
                    <th scope="col">Estado</th>
                    <th scope="col">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {d.appointments.map((a) => (
                    <tr key={a.id}>
                      <td>
                        #{a.id} · {a.starts.slice(11)}
                      </td>
                      <td>{a.patient}</td>
                      <td>{a.doctor}</td>
                      <td>
                        <span className="badge">{a.status}</span>
                      </td>
                      <td>
                        {user.role === "medico" &&
                        !["cancelada", "no asistió"].includes(a.status) ? (
                          <Link to={"/clinical/" + a.id}>Abrir atención</Link>
                        ) : (
                          user.role === "recepcion" && (
                            <>
                              {["programada", "confirmada"].includes(
                                a.status,
                              ) && (
                                <button
                                  className="secondary"
                                  onClick={() => {
                                    set({
                                      ...a,
                                      patient_id: String(a.patient_id),
                                      doctor_id: String(a.doctor_id),
                                    });
                                    window.scrollTo({
                                      top: 0,
                                      behavior: "smooth",
                                    });
                                  }}
                                >
                                  Reprogramar
                                </button>
                              )}
                              {(d.transitions[a.status] || [])
                                .filter(
                                  (s) =>
                                    !["en atención", "atendida"].includes(s),
                                )
                                .map((s) => (
                                  <button
                                    key={s}
                                    disabled={busy}
                                    className="secondary"
                                    onClick={() => {
                                      if (
                                        window.confirm(
                                          "¿Cambiar la cita a " + s + "?",
                                        )
                                      )
                                        run(async () => {
                                          await post(
                                            "/appointments/" + a.id + "/state",
                                            { state: s },
                                          );
                                          r.reload();
                                        });
                                    }}
                                  >
                                    {s === "en espera"
                                      ? "Registrar llegada"
                                      : s}
                                  </button>
                                ))}
                              <button
                                className="secondary"
                                onClick={() =>
                                  run(
                                    async () =>
                                      setHistory(
                                        await api(
                                          "/appointments/" + a.id + "/history",
                                        ),
                                      ),
                                    "",
                                  )
                                }
                              >
                                Historial
                              </button>
                            </>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty>No hay citas para esta selección.</Empty>
            )}
          </section>
          {history && (
            <section>
              <h2>Historial de reprogramaciones</h2>
              {history.length ? (
                history.map((h) => (
                  <p key={h.id}>
                    {h.old_start} → {h.new_start} · {h.username} · {h.created}{" "}
                    UTC
                  </p>
                ))
              ) : (
                <Empty>No hay reprogramaciones.</Empty>
              )}
              <button onClick={() => setHistory(null)}>Cerrar historial</button>
            </section>
          )}
        </>
      )}
    </>
  );
}
const clinicalLabels = [
  ["reason", "Motivo"],
  ["history", "Antecedentes"],
  ["findings", "Hallazgos"],
  ["assessment", "Valoración"],
  ["instructions", "Indicaciones"],
];
function Clinical() {
  const { id } = useParams(),
    r = useResource("/clinical/" + id),
    [form, set] = useState({}),
    [body, setBody] = useState("");
  const { busy, run } = useTask();
  useEffect(() => {
    if (r.data) set(r.data.encounter || {});
  }, [r.data]);
  const d = r.data;
  return (
    <>
      <h1>Atención clínica</h1>
      <Status resource={r} />
      {d && (
        <>
          <p className="lead">
            {d.appointment.patient} · Cita #{id} · {d.appointment.status}
          </p>
          <section>
            <h2>
              {d.encounter?.closed
                ? "Atención cerrada"
                : "Registro de atención"}
            </h2>
            {d.encounter?.closed && (
              <p>
                Cierre: {d.encounter.closed} UTC · Autor #{d.encounter.author}
              </p>
            )}
            <Form
              busy={busy}
              onSubmit={() =>
                run(async () => {
                  await post("/clinical/" + id, { ...form, close: false });
                  r.reload();
                })
              }
            >
              {clinicalLabels.map(([key, label]) => (
                <label key={key}>
                  {label}
                  <textarea
                    name={key}
                    rows="3"
                    maxLength={10000}
                    value={form[key] || ""}
                    readOnly={!!d.encounter?.closed}
                    onChange={(e) => set({ ...form, [key]: e.target.value })}
                  />
                </label>
              ))}
              {!d.encounter?.closed && (
                <>
                  <button>Guardar borrador / iniciar atención</button>
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          "¿Cerrar la atención? Las correcciones posteriores serán adendas.",
                        )
                      )
                        run(async () => {
                          await post("/clinical/" + id, {
                            ...form,
                            close: true,
                          });
                          r.reload();
                        });
                    }}
                  >
                    Cerrar y generar cobro
                  </button>
                </>
              )}
            </Form>
            {d.encounter?.closed && (
              <>
                <h3>Agregar adenda</h3>
                <Form
                  busy={busy}
                  onSubmit={() =>
                    run(async () => {
                      await post("/clinical/" + id + "/addenda", { body });
                      setBody("");
                      r.reload();
                    })
                  }
                >
                  <label>
                    Corrección o ampliación
                    <textarea
                      name="body"
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      required
                      maxLength={10000}
                    />
                  </label>
                  <button>Guardar adenda</button>
                </Form>
              </>
            )}
          </section>
          <section>
            <h2>Antecedentes de atenciones cerradas</h2>
            {d.history.length ? (
              d.history.map((e) => (
                <details key={e.id}>
                  <summary>
                    {e.starts} · Atención #{e.id} · Autor #{e.author}
                  </summary>
                  {clinicalLabels.map(([key, label]) => (
                    <p key={key}>
                      <strong>{label}:</strong> {e[key]}
                    </p>
                  ))}
                  {d.addenda
                    .filter((a) => a.encounter_id === e.id)
                    .map((a) => (
                      <p key={a.id}>
                        <strong>
                          Adenda · {a.username} · {a.created} UTC:
                        </strong>{" "}
                        {a.body}
                      </p>
                    ))}
                </details>
              ))
            ) : (
              <Empty>Sin atenciones previas cerradas.</Empty>
            )}
          </section>
        </>
      )}
    </>
  );
}
function Billing() {
  const { user } = useContext(Auth),
    r = useResource("/billing"),
    { busy, run } = useTask(),
    [methods, setMethods] = useState({}),
    [reasons, setReasons] = useState({});
  return (
    <>
      <h1>Cobros y pagos</h1>
      <Status resource={r} />
      {r.data && (
        <>
          <section>
            <h2>Cobros por atención</h2>
            {r.data.charges.length ? (
              <table>
                <thead>
                  <tr>
                    <th scope="col">Cobro / atención</th>
                    <th scope="col">Paciente</th>
                    <th scope="col">Importe</th>
                    <th scope="col">Estado</th>
                    <th scope="col">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {r.data.charges.map((c) => (
                    <tr key={c.id}>
                      <td>
                        #{c.id} / #{c.encounter_id}
                      </td>
                      <td>{c.patient}</td>
                      <td>{money(c.amount)}</td>
                      <td>{c.paid ? "Pagado" : "Pendiente"}</td>
                      <td>
                        {!c.paid && user.role === "recepcion" && (
                          <Form
                            busy={busy}
                            confirm="¿Registrar el pago completo?"
                            onSubmit={() =>
                              run(async () => {
                                await post("/charges/" + c.id + "/pay", {
                                  method: methods[c.id] || "Efectivo",
                                });
                                r.reload();
                              })
                            }
                          >
                            <label>
                              Medio de pago
                              <select
                                value={methods[c.id] || "Efectivo"}
                                onChange={(e) =>
                                  setMethods({
                                    ...methods,
                                    [c.id]: e.target.value,
                                  })
                                }
                              >
                                {["Efectivo", "Tarjeta", "Transferencia"].map(
                                  (m) => (
                                    <option key={m}>{m}</option>
                                  ),
                                )}
                              </select>
                            </label>
                            <button>Registrar pago</button>
                          </Form>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty>Sin cobros. Se generan al cerrar una atención.</Empty>
            )}
          </section>
          <section>
            <h2>Comprobantes</h2>
            {r.data.payments.length ? (
              r.data.payments.map((p) => (
                <article key={p.id}>
                  <Link to={"/receipt/" + p.reference}>{p.reference}</Link> ·{" "}
                  {p.created} UTC · {p.voided ? "Anulado" : "Vigente"}
                  {user.role === "admin" && !p.voided && (
                    <Form
                      busy={busy}
                      confirm="¿Autorizar la anulación? El historial se conservará."
                      onSubmit={() =>
                        run(async () => {
                          await post("/payments/" + p.id + "/void", {
                            reason: reasons[p.id] || "",
                          });
                          r.reload();
                        })
                      }
                    >
                      <label>
                        Motivo de anulación
                        <input
                          required
                          maxLength={500}
                          value={reasons[p.id] || ""}
                          onChange={(e) =>
                            setReasons({ ...reasons, [p.id]: e.target.value })
                          }
                        />
                      </label>
                      <button>Autorizar anulación</button>
                    </Form>
                  )}
                </article>
              ))
            ) : (
              <Empty>Sin pagos registrados.</Empty>
            )}
          </section>
        </>
      )}
    </>
  );
}
function Receipt() {
  const { reference } = useParams(),
    r = useResource("/receipts/" + reference),
    p = r.data;
  return (
    <>
      <h1>Comprobante interno</h1>
      <Status resource={r} />
      {p && (
        <section>
          <h2>Salud Integral · {p.reference}</h2>
          <p>Comprobante interno, no es factura electrónica.</p>
          <p>
            Cobro #{p.charge_id} · {p.created} UTC
          </p>
          <p>
            Importe: {money(p.amount)} · {p.method}
          </p>
          <p>Registrado por usuario #{p.author}</p>
          <p>Estado: {p.voided ? "ANULADO" : "PAGADO"}</p>
          {p.voided && (
            <p>
              Anulación: {p.voided} · {p.void_reason}
            </p>
          )}
          <button onClick={() => window.print()}>Imprimir / guardar PDF</button>
        </section>
      )}
    </>
  );
}
const blankUser = {
    username: "",
    email: "",
    password: "",
    role: "recepcion",
  },
  blankAdminReset = { user_id: "", password: "" },
  blankDoctor = { user_id: "", name: "", specialty: "", fee: "" },
  blankAvailability = {
    doctor_id: "",
    day: today(),
    start: "08:00",
    end: "17:00",
    blocked: false,
  };
function Settings() {
  const r = useResource("/settings"),
    requests = useResource("/registration-requests"),
    { busy, run } = useTask(),
    [user, setUser] = useState(blankUser),
    [emails, setEmails] = useState({}),
    [adminReset, setAdminReset] = useState(blankAdminReset),
    [approvals, setApprovals] = useState({}),
    [doctor, setDoctor] = useState(blankDoctor),
    [availability, setAvailability] = useState(blankAvailability);
  const { user: currentUser } = useContext(Auth);
  return (
    <>
      <h1>Administración</h1>
      <Status resource={r} />
      {r.data && (
        <>
          <section>
            <h2>Usuarios</h2>
            <Form
              busy={busy}
              onSubmit={() =>
                run(async () => {
                  try {
                    await post("/users", user);
                    setUser(blankUser);
                    r.reload();
                  } finally {
                    setUser((u) => ({ ...u, password: "" }));
                  }
                })
              }
            >
              <div className="grid">
                <Field
                  label="Usuario"
                  name="username"
                  form={user}
                  set={setUser}
                  autoComplete="off"
                />
                <Field
                  label="Correo de recuperación"
                  name="email"
                  type="email"
                  form={user}
                  set={setUser}
                  autoComplete="email"
                  maxLength={254}
                />
                <Field
                  label="Contraseña (mínimo 12 caracteres)"
                  name="password"
                  type="password"
                  form={user}
                  set={setUser}
                  minLength={12}
                  maxLength={128}
                  autoComplete="new-password"
                />
                <Select
                  label="Rol"
                  name="role"
                  form={user}
                  set={setUser}
                  options={[
                    { value: "recepcion", label: "Recepción" },
                    { value: "medico", label: "Médico" },
                    { value: "admin", label: "Administradora" },
                  ]}
                />
              </div>
              <button>Crear usuario</button>
            </Form>
            <table>
              <thead>
                <tr>
                  <th scope="col">Usuario</th>
                  <th scope="col">Correo de recuperación</th>
                  <th scope="col">Rol</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {r.data.users.map((u) => (
                  <tr key={u.id}>
                    <td>{u.username}</td>
                    <td>
                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          run(async () => {
                            await post("/users/" + u.id + "/email", {
                              email: emails[u.id] ?? u.email ?? "",
                            });
                            r.reload();
                          });
                        }}
                      >
                        <input
                          aria-label={"Correo de recuperación para " + u.username}
                          type="email"
                          autoComplete="email"
                          maxLength={254}
                          required
                          value={emails[u.id] ?? u.email ?? ""}
                          onChange={(event) =>
                            setEmails((current) => ({
                              ...current,
                              [u.id]: event.target.value,
                            }))
                          }
                        />
                        <button disabled={busy}>Guardar correo</button>
                      </form>
                    </td>
                    <td>{u.role}</td>
                    <td>{u.active ? "Activo" : "Inactivo"}</td>
                    <td>
                      <button
                        disabled={busy}
                        className="secondary"
                        onClick={() =>
                          run(async () => {
                            await post("/users/" + u.id + "/toggle");
                            r.reload();
                          })
                        }
                      >
                        Activar / desactivar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {r.data.users.some((u) => u.id !== currentUser.id) && (
              <section>
                <h3>Restablecer contraseña de una cuenta</h3>
                <p>
                  La persona deberá iniciar sesión con la nueva contraseña. Se
                  cerrarán sus sesiones activas.
                </p>
                <Form
                  busy={busy}
                  onSubmit={() =>
                    run(async () => {
                      await post(
                        "/users/" + adminReset.user_id + "/password",
                        { password: adminReset.password },
                      );
                      setAdminReset((current) => ({
                        ...current,
                        password: "",
                      }));
                    })
                  }
                >
                  <div className="grid">
                    <Select
                      label="Cuenta"
                      name="user_id"
                      form={adminReset}
                      set={setAdminReset}
                      options={r.data.users
                        .filter((u) => u.id !== currentUser.id)
                        .map((u) => ({
                          value: u.id,
                          label: `${u.username} · ${u.role}`,
                        }))}
                    />
                    <Field
                      label="Nueva contraseña (mínimo 12 caracteres)"
                      name="password"
                      type="password"
                      form={adminReset}
                      set={setAdminReset}
                      minLength={12}
                      maxLength={128}
                      autoComplete="new-password"
                    />
                  </div>
                  <button>Restablecer contraseña</button>
                </Form>
              </section>
            )}
          </section>
          <section>
            <h2>Solicitudes de cuenta</h2>
            <p>
              Al aprobar, asigne solo un rol autorizado y entregue la
              contraseña inicial por un canal seguro.
            </p>
            <Status resource={requests} />
            {requests.data?.length ? (
              requests.data.map((request) => {
                const form = approvals[request.id] || {
                  role: "recepcion",
                  password: "",
                };
                const setForm = (next) =>
                  setApprovals((current) => ({
                    ...current,
                    [request.id]: next,
                  }));
                return (
                  <article key={request.id}>
                    <h3>{request.username}</h3>
                    <p>
                      {request.email} · Solicitud: {request.created}
                    </p>
                    <Form
                      busy={busy}
                      onSubmit={() =>
                        run(async () => {
                          await post(
                            "/registration-requests/" +
                              request.id +
                              "/approve",
                            { role: form.role, password: form.password },
                          );
                          setApprovals((current) => {
                            const next = { ...current };
                            delete next[request.id];
                            return next;
                          });
                          requests.reload();
                          r.reload();
                        })
                      }
                    >
                      <div className="grid">
                        <Select
                          label="Rol asignado"
                          name="role"
                          form={form}
                          set={setForm}
                          options={[
                            { value: "recepcion", label: "Recepción" },
                            { value: "medico", label: "Médico" },
                          ]}
                        />
                        <Field
                          label="Contraseña inicial (mínimo 12 caracteres)"
                          name="password"
                          type="password"
                          form={form}
                          set={setForm}
                          minLength={12}
                          maxLength={128}
                          autoComplete="new-password"
                        />
                      </div>
                      <button>Aprobar y crear cuenta</button>
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await post(
                              "/registration-requests/" +
                                request.id +
                                "/reject",
                            );
                            requests.reload();
                          })
                        }
                      >
                        Rechazar solicitud
                      </button>
                    </Form>
                  </article>
                );
              })
            ) : (
              requests.data && <Empty>Sin solicitudes pendientes.</Empty>
            )}
          </section>
          <section>
            <h2>Médicos, especialidades y tarifas</h2>
            <Form
              busy={busy}
              onSubmit={() =>
                run(async () => {
                  await post("/doctors", doctor);
                  setDoctor(blankDoctor);
                  r.reload();
                })
              }
            >
              <div className="grid">
                <Select
                  label="Usuario médico"
                  name="user_id"
                  form={doctor}
                  set={setDoctor}
                  options={r.data.users
                    .filter((u) => u.role === "medico")
                    .map((u) => ({ value: u.id, label: u.username }))}
                />
                <Field
                  label="Nombre del médico"
                  name="name"
                  form={doctor}
                  set={setDoctor}
                />
                <Field
                  label="Especialidad"
                  name="specialty"
                  form={doctor}
                  set={setDoctor}
                />
                <Field
                  label="Tarifa COP"
                  name="fee"
                  type="number"
                  min="1"
                  step="1"
                  form={doctor}
                  set={setDoctor}
                />
              </div>
              <button>Guardar médico</button>
              <button
                type="button"
                className="secondary"
                onClick={() => setDoctor(blankDoctor)}
              >
                Cancelar edición
              </button>
            </Form>
            {r.data.doctors.map((d) => (
              <article key={d.id}>
                {d.name} · {d.specialty} · {money(d.fee)} ·{" "}
                {d.active ? "Activo" : "Inactivo"}{" "}
                <button className="secondary" onClick={() => setDoctor(d)}>
                  Editar médico
                </button>
                <button
                  disabled={busy}
                  className="secondary"
                  onClick={() =>
                    run(async () => {
                      await post("/doctors/" + d.id + "/toggle");
                      r.reload();
                    })
                  }
                >
                  Activar / desactivar
                </button>
              </article>
            ))}
          </section>
          <section>
            <h2>Horarios y bloqueos por fecha</h2>
            <Form
              busy={busy}
              onSubmit={() =>
                run(async () => {
                  await post("/availability", availability);
                  r.reload();
                })
              }
            >
              <div className="grid">
                <Select
                  label="Médico del horario"
                  name="doctor_id"
                  form={availability}
                  set={setAvailability}
                  options={r.data.doctors.map((d) => ({
                    value: d.id,
                    label: d.name,
                  }))}
                />
                <Field
                  label="Fecha del horario"
                  name="day"
                  type="date"
                  form={availability}
                  set={setAvailability}
                />
                <Field
                  label="Desde"
                  name="start"
                  type="time"
                  form={availability}
                  set={setAvailability}
                />
                <Field
                  label="Hasta"
                  name="end"
                  type="time"
                  form={availability}
                  set={setAvailability}
                />
                <label>
                  Tipo
                  <select
                    value={availability.blocked ? "1" : "0"}
                    onChange={(e) =>
                      setAvailability({
                        ...availability,
                        blocked: e.target.value === "1",
                      })
                    }
                  >
                    <option value="0">Disponible</option>
                    <option value="1">Bloqueado</option>
                  </select>
                </label>
              </div>
              <button>Agregar intervalo</button>
            </Form>
            {r.data.availability.map((v) => (
              <article key={v.id}>
                {v.doctor} · {v.day} · {v.start}–{v.end} ·{" "}
                {v.blocked ? "Bloqueo" : "Disponible"} ·{" "}
                {!v.active ? (
                  "Retirado"
                ) : (
                  <button
                    disabled={busy}
                    className="secondary"
                    onClick={() => {
                      if (window.confirm("¿Retirar este intervalo?"))
                        run(async () => {
                          await post("/availability/" + v.id + "/deactivate");
                          r.reload();
                        });
                    }}
                  >
                    Retirar intervalo
                  </button>
                )}
              </article>
            ))}
          </section>
        </>
      )}
    </>
  );
}
function Reports() {
  const [filter, set] = useState({
    start: today().slice(0, 8) + "01",
    end: today(),
    doctor: "",
    state: "",
  });
  const r = useResource("/reports?" + new URLSearchParams(filter));
  return (
    <>
      <h1>Reportes administrativos</h1>
      <div className="filters">
        <Field label="Desde" name="start" type="date" form={filter} set={set} />
        <Field label="Hasta" name="end" type="date" form={filter} set={set} />
        <Select
          label="Médico (vacío: todos)"
          name="doctor"
          form={filter}
          set={set}
          required={false}
          options={(r.data?.doctors || []).map((d) => ({
            value: d.id,
            label: d.name,
          }))}
        />
        <Select
          label="Estado de cita (vacío: todos)"
          name="state"
          form={filter}
          set={set}
          required={false}
          options={[
            "programada",
            "confirmada",
            "en espera",
            "en atención",
            "atendida",
            "cancelada",
            "no asistió",
          ].map((s) => ({ value: s, label: s }))}
        />
      </div>
      <Status resource={r} />
      {r.data && (
        <div className="grid">
          <section>
            <h2>Citas por estado</h2>
            {r.data.appointments.length ? (
              r.data.appointments.map((x) => (
                <p key={x.status}>
                  {x.status} <strong>{x.total}</strong>
                </p>
              ))
            ) : (
              <Empty />
            )}
          </section>
          <section>
            <h2>Atenciones por médico</h2>
            {r.data.encounters.length ? (
              r.data.encounters.map((x) => (
                <p key={x.name}>
                  {x.name} <strong>{x.total}</strong>
                </p>
              ))
            ) : (
              <Empty />
            )}
          </section>
          <section>
            <h2>Ingresos cobrados</h2>
            {r.data.income.length ? (
              r.data.income.map((x) => (
                <p key={x.method}>
                  {x.method} <strong>{money(x.total)}</strong> · {x.quantity}{" "}
                  pagos
                </p>
              ))
            ) : (
              <Empty />
            )}
          </section>
        </div>
      )}
      <p>
        Citas: fecha de cita. Atenciones: fecha de cierre UTC. Ingresos: fecha
        de pago UTC, sin pagos anulados. El filtro de estado afecta solo el
        reporte de citas.
      </p>
    </>
  );
}
function Audit() {
  const [q, set] = useState(""),
    [query, setQuery] = useState(""),
    r = useResource("/audit?q=" + encodeURIComponent(query));
  return (
    <>
      <h1>Auditoría</h1>
      <Form onSubmit={() => setQuery(q)}>
        <div className="filters">
          <label>
            Filtrar por usuario o acción
            <input value={q} onChange={(e) => set(e.target.value)} />
          </label>
          <button>Buscar</button>
        </div>
      </Form>
      <Status resource={r} />
      <section>
        <p>Últimos 500 eventos. Esta bitácora no contiene notas clínicas.</p>
        {r.data?.length ? (
          <table>
            <thead>
              <tr>
                <th scope="col">Fecha UTC</th>
                <th scope="col">Autor</th>
                <th scope="col">Acción</th>
                <th scope="col">Registro</th>
              </tr>
            </thead>
            <tbody>
              {r.data.map((a) => (
                <tr key={a.id}>
                  <td>{a.created}</td>
                  <td>{a.username}</td>
                  <td>{a.action}</td>
                  <td>
                    {a.entity} #{a.record_id}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          !r.loading && <Empty />
        )}
      </section>
    </>
  );
}
function Shell() {
  const [user, setUser] = useState(null),
    [ready, setReady] = useState(false),
    [notice, setNotice] = useState(null);
  const navigate = useNavigate(),
    location = useLocation();
  useEffect(() => {
    api("/session")
      .then((d) => {
        setUser(d.user);
        setReady(true);
      })
      .catch((e) => setNotice({ type: "error", text: e.message }));
  }, []);
  useEffect(() => {
    setNotice(null);
  }, [location.pathname]);
  if (!ready)
    return (
      <main>
        <h1>Salud Integral</h1>
        <p role="status">Conectando con el servidor…</p>
        {notice && (
          <p role="alert">
            {notice.text}{" "}
            <button onClick={() => window.location.reload()}>Reintentar</button>
          </p>
        )}
      </main>
    );
  return (
    <Auth.Provider value={{ user, setUser }}>
      <Notice.Provider value={setNotice}>
        <header>
          <Link className="brand" to="/">
            ✚ Salud Integral
          </Link>
          <span>Gestión del consultorio</span>
          {user && (
            <>
              <span>
                {user.username} · {user.role}
              </span>
              <button
                className="secondary"
                onClick={async () => {
                  try {
                    await post("/logout");
                    setUser(null);
                    await api("/session");
                    navigate("/login");
                  } catch (e) {
                    setNotice({ type: "error", text: e.message });
                  }
                }}
              >
                Salir
              </button>
            </>
          )}
        </header>
        {user && (
          <nav>
            <Link to="/">Inicio</Link>
            {user.role === "recepcion" && <Link to="/patients">Pacientes</Link>}
            {["medico", "recepcion"].includes(user.role) && (
              <Link to="/agenda">Agenda</Link>
            )}
            {["admin", "recepcion"].includes(user.role) && (
              <Link to="/billing">Cobros</Link>
            )}
            {user.role === "admin" && (
              <>
                <Link to="/settings">Administración</Link>
                <Link to="/reports">Reportes</Link>
                <Link to="/audit">Auditoría</Link>
              </>
            )}
          </nav>
        )}
        <main>
          <p className="eyebrow">CONSULTORIO · SALUD INTEGRAL</p>
          {notice && (
            <div role="alert" className={"notice " + notice.type}>
              {notice.text}
              <button
                className="dismiss"
                aria-label="Cerrar aviso"
                onClick={() => setNotice(null)}
              >
                ×
              </button>
            </div>
          )}
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route
              path="/register"
              element={<RegistrationRequest />}
            />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route
              path="/"
              element={
                <Guard roles={["admin", "recepcion", "medico"]}>
                  <Home />
                </Guard>
              }
            />
            <Route
              path="/patients"
              element={
                <Guard roles={["recepcion"]}>
                  <Patients />
                </Guard>
              }
            />
            <Route
              path="/agenda"
              element={
                <Guard roles={["recepcion", "medico"]}>
                  <Agenda />
                </Guard>
              }
            />
            <Route
              path="/clinical/:id"
              element={
                <Guard roles={["medico"]}>
                  <Clinical />
                </Guard>
              }
            />
            <Route
              path="/billing"
              element={
                <Guard roles={["recepcion", "admin"]}>
                  <Billing />
                </Guard>
              }
            />
            <Route
              path="/receipt/:reference"
              element={
                <Guard roles={["recepcion", "admin"]}>
                  <Receipt />
                </Guard>
              }
            />
            <Route
              path="/settings"
              element={
                <Guard roles={["admin"]}>
                  <Settings />
                </Guard>
              }
            />
            <Route
              path="/reports"
              element={
                <Guard roles={["admin"]}>
                  <Reports />
                </Guard>
              }
            />
            <Route
              path="/audit"
              element={
                <Guard roles={["admin"]}>
                  <Audit />
                </Guard>
              }
            />
            <Route
              path="*"
              element={
                <>
                  <h1>Página no encontrada</h1>
                  <Link to="/">Volver al inicio</Link>
                </>
              }
            />
          </Routes>
        </main>
        <footer>
          Salud Integral · Citas de 30 minutos · Demostración con datos
          ficticios
        </footer>
      </Notice.Provider>
    </Auth.Provider>
  );
}
createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <Shell />
  </BrowserRouter>,
);
