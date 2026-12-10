import { scrypt, randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { check } from "./domain.js";
const derive = promisify(scrypt);
export const digest = (value) =>
  createHash("sha256").update(value).digest("hex");
export async function hashPassword(password) {
  check(
    typeof password === "string" &&
      password.length >= 12 &&
      password.length <= 128,
    "La contraseña debe tener entre 12 y 128 caracteres.",
  );
  const salt = randomBytes(16).toString("hex");
  const key = await derive(password, salt, 64);
  return salt + ":" + key.toString("hex");
}
export async function verifyPassword(password, stored) {
  if (typeof password !== "string" || password.length > 128) return false;
  const [salt, hash] = stored.split(":");
  const key = await derive(password, salt, 64);
  const target = Buffer.from(hash, "hex");
  return target.length === key.length && timingSafeEqual(target, key);
}
export function security(db, secure) {
  const ttl = 30 * 60;
  const cookieName = secure ? "__Host-clinic" : "clinic";
  const setCookie = (res, token) =>
    res.cookie(cookieName, token, {
      httpOnly: true,
      secure,
      sameSite: "strict",
      path: "/",
      maxAge: ttl * 1000,
    });
  async function create(res, user = null) {
    const token = randomBytes(32).toString("hex");
    await db.run(
      "INSERT INTO sessions(token_hash,user_id,expires) VALUES(?,?,?)",
      digest(token),
      user,
      Math.floor(Date.now() / 1000) + ttl,
    );
    setCookie(res, token);
    return token;
  }
  const middleware = async (req, res, next) => {
    const match = (req.headers.cookie || "")
      .split(";")
      .map((x) => x.trim().split("="))
      .find(([key]) => key === cookieName);
    const token = match?.[1] || "";
    const now = Math.floor(Date.now() / 1000);
    await db.run("DELETE FROM sessions WHERE expires<?", now);
    req.sessionToken = /^[a-f0-9]{64}$/.test(token) ? token : null;
    req.session = req.sessionToken
      ? await db.get(
          "SELECT * FROM sessions WHERE token_hash=? AND expires>?",
          digest(token),
          now,
        )
      : null;
    if (!req.session) {
      req.sessionToken = null;
    }
    req.user = req.session?.user_id
      ? await db.get(
          "SELECT id,username,role,active FROM users WHERE id=? AND active=1",
          req.session.user_id,
        )
      : null;
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      if (
        !req.sessionToken ||
        req.headers["x-csrf-token"] !== digest("csrf:" + req.sessionToken)
      )
        return res
          .status(403)
          .json({ error: "Sesión o formulario vencido. Recargue la página." });
      if (
        req.headers.origin &&
        req.headers.origin !== `${req.protocol}://${req.get("host")}`
      )
        return res.status(403).json({ error: "Origen no permitido." });
      if (!req.is("application/json"))
        return res.status(415).json({ error: "Se requiere JSON." });
    }
    next();
  };
  return {
    middleware,
    async info(req, res) {
      if (!req.sessionToken) req.sessionToken = await create(res);
      return {
        user: req.user || null,
        csrf: digest("csrf:" + req.sessionToken),
      };
    },
    async login(req, res, user) {
      if (req.sessionToken)
        await db.run(
          "DELETE FROM sessions WHERE token_hash=?",
          digest(req.sessionToken),
        );
      const token = await create(res, user.id);
      return {
        user: { id: user.id, username: user.username, role: user.role },
        csrf: digest("csrf:" + token),
      };
    },
    async logout(req, res) {
      if (req.sessionToken)
        await db.run(
          "DELETE FROM sessions WHERE token_hash=?",
          digest(req.sessionToken),
        );
      res.clearCookie(cookieName, {
        httpOnly: true,
        secure,
        sameSite: "strict",
        path: "/",
      });
    },
  };
}
export function roles(...allowed) {
  return (req, res, next) => {
    if (!req.user)
      return res.status(401).json({ error: "Inicie sesión para continuar." });
    if (!allowed.includes(req.user.role))
      return res.status(403).json({ error: "Acceso denegado para este rol." });
    next();
  };
}
