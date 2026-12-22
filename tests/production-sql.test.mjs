// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { asRole, createBankDb } from "./pg-helper.mjs";
import { buildProductionSql } from "../scripts/build-production-sql.mjs";

const read = (name) => readFileSync(new URL(`../supabase/${name}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const strip = (sql) => sql.replace(/create extension if not exists\s+"?pgcrypto"?;/gi, "");

test("production_a_executer.sql : synchronisé, rejouable, et débloque le coach IA et la sauvegarde", async () => {
  const sql = read("production_a_executer.sql");
  assert.equal(sql, buildProductionSql(), "relancez node scripts/build-production-sql.mjs");

  const db = await createBankDb({ seed: true });
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb, last_sign_in_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    insert into auth.users values ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
  `);
  await db.exec(strip(read("admin_users.sql")));
  const before = (await db.query("select count(*)::int n from public.questions")).rows[0].n;
  await db.exec(strip(sql));
  await db.exec(strip(sql));
  assert.equal((await db.query("select count(*)::int n from public.questions")).rows[0].n, before);

  // Réservation IA : l'appel exact du serveur (server/quota.mjs).
  const reserve = await asRole(db, "service_role", () => db.query(
    `select public.ai_reserve_explain(p_actor => 'user:x', p_daily_limit => 10, p_per_minute => 3, p_window_seconds => 60,
       p_estimated_usd => 0.004, p_month => '2026-12', p_limit_usd => 10, p_suspend_usd => 8) as r`));
  assert.equal(reserve.rows[0].r.ok, true);

  // Sauvegarde des réponses : chacun ne voit que les siennes.
  const cols = (await db.query("select column_name from information_schema.columns where table_schema='public' and table_name='user_review_cards'")).rows.map((r) => r.column_name);
  assert.ok(cols.includes("question_id"));
  await db.exec("select set_config('test.uid', '00000000-0000-4000-8000-000000000001', false)");
  await asRole(db, "authenticated", () => db.exec(
    "insert into public.user_review_cards (user_id, question_id, part, box, due, mastered, lapses, updated_at) values ('00000000-0000-4000-8000-000000000001', 'q1', 5, 1, now(), false, 0, now())"));
  const count = async () => (await asRole(db, "authenticated", () => db.query("select count(*)::int n from public.user_review_cards"))).rows[0].n;
  assert.equal(await count(), 1);
  await db.exec("select set_config('test.uid', '00000000-0000-4000-8000-000000000002', false)");
  assert.equal(await count(), 0);

  const listening = await asRole(db, "anon", () => db.query("select public.listening_pick(p_part => 2, p_limit => 3, p_difficulty => null, p_category => null, p_exclude => '{}') as r"));
  assert.ok(listening.rows[0].r.items.length > 0);
});
