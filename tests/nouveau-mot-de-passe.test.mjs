// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { scryptSync } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { adminSql, studentSql } from "../scripts/nouveau-mot-de-passe.mjs";

test("mot de passe perdu : le SQL ne vise qu'un compte et ne contient jamais le mot de passe", async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec("create role anon; create role authenticated;");
  await db.exec(readFileSync("supabase/admin_users.sql", "utf8"));
  await db.exec(`insert into lexora_admin_users(username,password_hash,password_salt,role) values ('redac','x','x','editor'),('chef','x','x','admin');
    create schema auth; create table auth.users(email text, encrypted_password text, updated_at timestamptz);
    insert into auth.users values ('a@ecole.test','x'),('b@ecole.test','x');`);
  const password = "essai-d'un-mot-é1";
  const admin = adminSql(password), student = await studentSql("A@ecole.test", password);
  assert.ok(!admin.includes("essai") && !student.includes("essai"));

  assert.deepEqual((await db.query(admin)).rows, [{ identifiant_admin: "chef" }]);
  const rows = (await db.query("select * from lexora_admin_users order by username")).rows;
  assert.equal(rows[0].password_hash, scryptSync(password, rows[0].password_salt, 64).toString("hex"));
  assert.equal(rows[0].session_version, 1);
  assert.equal(rows[1].password_hash, "x");

  assert.deepEqual((await db.query(student)).rows, [{ compte_modifie: "a@ecole.test" }]);
  const users = (await db.query("select email, encrypted_password = crypt($1, encrypted_password) as ok, encrypted_password like '$2a$10$%' as bcrypt from auth.users where email like 'a%'", [password])).rows;
  assert.deepEqual(users, [{ email: "a@ecole.test", ok: true, bcrypt: true }]);
  assert.equal((await db.query("select encrypted_password p from auth.users where email like 'b%'")).rows[0].p, "x");
  await db.close();
});
