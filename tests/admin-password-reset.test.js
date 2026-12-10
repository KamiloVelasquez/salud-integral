import { test } from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../server/db.js";
import { hashPassword, verifyPassword } from "../server/security.js";
import { resetAdminPassword } from "../scripts/reset-admin-password.js";

test("admin password reset updates hash, invalidates sessions, and audits", async () => {
  const db = openDatabase("file::memory:");
  try {
    await db.run(
      "INSERT INTO users(username,password,role,email) VALUES(?,?,?,?)",
      "admin",
      await hashPassword("Previous-Admin-Password"),
      "admin",
      "admin@example.test",
    );
    const admin = await db.get("SELECT id FROM users WHERE username='admin'");
    await db.run(
      "INSERT INTO sessions(token_hash,user_id,expires) VALUES(?,?,?)",
      "session-hash",
      admin.id,
      Date.now() + 60_000,
    );
    await db.run(
      "INSERT INTO password_reset_tokens(user_id,token_hash,expires) VALUES(?,?,?)",
      admin.id,
      "reset-hash",
      Date.now() + 60_000,
    );

    await resetAdminPassword(db, "New-Admin-Password-123");

    const user = await db.get("SELECT password FROM users WHERE id=?", admin.id);
    assert.equal(
      await verifyPassword("New-Admin-Password-123", user.password),
      true,
    );
    assert.equal(
      await verifyPassword("Previous-Admin-Password", user.password),
      false,
    );
    assert.equal(
      await db.get("SELECT token_hash FROM sessions WHERE user_id=?", admin.id),
      undefined,
    );
    assert.equal(
      await db.get(
        "SELECT user_id FROM password_reset_tokens WHERE user_id=?",
        admin.id,
      ),
      undefined,
    );
    assert.equal(
      (
        await db.get(
          "SELECT action FROM audit WHERE actor=? ORDER BY id DESC LIMIT 1",
          admin.id,
        )
      ).action,
      "restablecer contraseña",
    );
  } finally {
    db.close();
  }
});

test("admin password reset refuses when active admin account is missing", async () => {
  const db = openDatabase("file::memory:");
  try {
    await assert.rejects(
      resetAdminPassword(db, "New-Admin-Password-123"),
      /No existe una cuenta de administrador activa llamada admin/,
    );
  } finally {
    db.close();
  }
});
