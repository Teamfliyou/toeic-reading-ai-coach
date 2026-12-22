// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Mot de passe perdu : prépare le SQL qui en définit un nouveau, sans e-mail.
// Le mot de passe est transformé sur cet ordinateur ; seule son empreinte part dans le SQL.
//   node scripts/nouveau-mot-de-passe.mjs admin   (espace d'administration)
//   node scripts/nouveau-mot-de-passe.mjs eleve   (compte du site)
import { randomBytes, scryptSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";

const quote = (value) => `'${value.replaceAll("'", "''")}'`;

/** Même calcul que server/admin-users.mjs. Vise le plus ancien compte « admin » et affiche son identifiant. */
export function adminSql(password) {
  const salt = randomBytes(24).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `update public.lexora_admin_users
set password_salt = ${quote(salt)}, password_hash = ${quote(hash)}, active = true, session_version = session_version + 1
where id = (select id from public.lexora_admin_users where role = 'admin' order by active desc, created_at limit 1)
returning username as identifiant_admin;`;
}

/** Supabase Auth vérifie des empreintes bcrypt : pgcrypto (PGlite, en local) les calcule. */
export async function studentSql(email, password) {
  const { PGlite } = await import("@electric-sql/pglite");
  const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec("create extension pgcrypto");
  const { rows } = await db.query("select crypt($1, gen_salt('bf', 10)) as hash", [password]);
  await db.close();
  return `update auth.users
set encrypted_password = ${quote(rows[0].hash)}, updated_at = now()
where lower(email) = lower(${quote(email)})
returning email as compte_modifie;`;
}

async function main() {
  const kind = process.argv[2];
  if (kind !== "admin" && kind !== "eleve") throw Error("Précisez « admin » ou « eleve ».");
  let muted = false;
  const output = new Writable({ write(chunk, _enc, done) { if (!muted) process.stdout.write(chunk); done(); } });
  const rl = createInterface({ input: process.stdin, output, terminal: Boolean(process.stdin.isTTY), historySize: 0 });
  rl.on("SIGINT", () => { process.stdout.write("\nAnnulé.\n"); process.exit(1); });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (label, hidden = false) => {
    process.stdout.write(label);
    muted = hidden;
    const { value = "" } = await lines.next();
    muted = false;
    if (hidden) process.stdout.write("\n");
    return value;
  };
  try {
    const email = kind === "eleve" ? (await ask("Adresse e-mail du compte : ")).trim() : "";
    if (kind === "eleve" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error("Adresse e-mail invalide.");
    const min = kind === "admin" ? 12 : 8;
    console.log("Rien ne s'affiche pendant la saisie du mot de passe, c'est normal.");
    const password = await ask(`Nouveau mot de passe (${min} caractères minimum) : `, true);
    if (password.length < min || Buffer.byteLength(password) > 72) throw Error(`Il faut entre ${min} et 72 caractères. Relancez la commande.`);
    if (password !== await ask("Encore une fois : ", true)) throw Error("Les deux saisies sont différentes. Relancez la commande.");
    const sql = kind === "admin" ? adminSql(password) : await studentSql(email, password);
    const copied = process.platform === "win32" && spawnSync("clip.exe", { input: Buffer.from(sql, "utf16le") }).status === 0;
    console.log(copied ? "\nLe SQL est copié. Collez-le dans l'éditeur SQL de Supabase (Ctrl + V), puis cliquez sur Run." : `\n${sql}`);
  } finally { rl.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(`\n${error.message}`); process.exitCode = 1; });
}
