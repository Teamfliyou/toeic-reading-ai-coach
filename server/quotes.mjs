// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Limites IA et devis : actions d'administration (réservées aux administrateurs).
//
// Un devis garde une copie de l'entreprise émettrice et du client : modifier les paramètres ne
// change jamais un devis déjà fait. Les totaux sont calculés à l'affichage (src/lib/quotes.ts).
import { tokenHash } from "./activation.mjs";
import { recordAudit } from "./audit.mjs";
import { BankError, rpc } from "./bank/db.mjs";
import { randomBytes } from "node:crypto";
import { db, describeLimits, optionalInt, parseLimitCents, saveLimits } from "./limits.mjs";
import { levelOf, levelText, readPricing, savePricing, serviceFee } from "./pricing.mjs";

const ACTIONS = new Set(["limits", "limits-save", "org-limits", "org-limits-save", "org-student-limit", "quotes", "quote-save", "quote-status", "quote-delete", "quote-settings-save", "quote-request-save", "quote-request-status", "quote-request-delete", "quote-request-accept", "quote-request-refuse", "quote-request-link", "pricing-save"]);
export const isBillingAction = (action) => ACTIONS.has(action);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;
const uuid = (value) => {
  if (typeof value !== "string" || !UUID.test(value)) throw new Error("Identifiant invalide.");
  return value;
};
const line = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const long = (value, max) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");
const integer = (value, label, min, max) => {
  const n = optionalInt(value, label, min, max);
  if (n === null) throw new Error(`${label} : valeur obligatoire.`);
  return n;
};
const percent = (value, label) => {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(`${label} : entre 0 et 100 %.`);
  return Math.round(n * 100) / 100;
};
const email = (value, label) => {
  const out = line(value, 255).toLowerCase();
  if (out && !EMAIL.test(out)) throw new Error(`${label} : adresse e-mail invalide.`);
  return out;
};
const date = (value, label) => {
  const valid = typeof value === "string" && /^20\d{2}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
  if (!valid) throw new Error(`${label} : date invalide.`);
  return value;
};

export function parseCompany(input) {
  const name = line(input?.name, 120);
  if (name.length < 2) throw new Error("Indiquez le nom de chaque entreprise.");
  return {
    name, legal: line(input?.legal, 160), address: long(input?.address, 400), siret: line(input?.siret, 40),
    vatNumber: line(input?.vatNumber, 40), email: email(input?.email, name), phone: line(input?.phone, 40),
    website: line(input?.website, 120), bank: long(input?.bank, 300),
  };
}

/** Proposées tant qu'aucune offre n'a été enregistrée. Plus de budget sans plus de demandes par jour ne servirait à rien. */
const DEFAULT_OFFERS = [{ name: "Essentiel", limitCents: 100, daily: 20 }, { name: "Standard", limitCents: 200, daily: 40 }, { name: "Intensif", limitCents: 500, daily: 100 }];
const DAILY = "Explications et questions par jour (1 à 500)";

function parseOffer(input) {
  const name = line(input?.name, 60);
  if (!name) throw new Error("Donnez un nom à chaque offre.");
  return {
    name, limitCents: integer(input?.limitCents, "Budget IA par élève (0 à 1 000 €)", 0, 100_000),
    feeCents: integer(input?.feeCents, "Frais de service", 0, 1_000_000), daily: integer(input?.daily, DAILY, 1, 500),
  };
}

export function parseQuoteSettings(input) {
  const list = Array.isArray(input?.companies) ? input.companies : [];
  if (list.length > 10) throw new Error("10 entreprises maximum.");
  const prefix = line(input?.prefix, 8).toUpperCase() || "D";
  if (!/^[A-Z0-9]+$/.test(prefix)) throw new Error("Préfixe : lettres et chiffres seulement.");
  const feeCents = integer(input?.feeCents ?? 0, "Frais de service", 0, 1_000_000);
  const offers = Array.isArray(input?.offers) ? input.offers : DEFAULT_OFFERS.map((o) => ({ ...o, feeCents }));
  if (offers.length > 12) throw new Error("12 offres maximum.");
  return {
    companies: list.map(parseCompany),
    offers: offers.map(parseOffer),
    prefix,
    feeCents,
    vatPct: percent(input?.vatPct ?? 20, "TVA"),
    vatNote: line(input?.vatNote ?? "TVA non applicable, art. 293 B du CGI", 200),
    validityDays: integer(input?.validityDays ?? 30, "Durée de validité", 1, 365),
    terms: long(input?.terms ?? "Paiement par virement à 30 jours à réception de la facture.", 2000),
  };
}

export const SCHEDULES = ["once", "quarter", "month"];
const scheduleOf = (value) => (SCHEDULES.includes(value) ? value : "once");
export const KINDS = ["", "school", "administration", "company", "other"];
/** Demande de devis : seul le nom du client est obligatoire (une demande notée au téléphone est souvent incomplète). */
export function parseQuoteRequest(input) {
  const client = line(input?.client, 120);
  if (client.length < 2) throw new Error("Indiquez le nom de l'école ou de l'entreprise.");
  return {
    client, contact: line(input?.contact, 120), email: email(input?.email, "E-mail"), phone: line(input?.phone, 40),
    students: optionalInt(input?.students, "Nombre d'élèves", 1, 100_000), months: optionalInt(input?.months, "Nombre de mois", 1, 60),
    message: long(input?.message, 2000),
    kind: KINDS.includes(input?.kind) ? input.kind : "",
    priceCents: optionalInt(input?.priceCents, "Prix par élève", 0, 1_000_000),
    schedule: scheduleOf(input?.schedule),
  };
}

export function parseQuote(input) {
  const client = { name: line(input?.client?.name, 120), contact: line(input?.client?.contact, 120), email: email(input?.client?.email, "Client"), address: long(input?.client?.address, 400) };
  if (client.name.length < 2) throw new Error("Indiquez le nom de l'école ou de l'entreprise cliente.");
  const extras = Array.isArray(input?.extras) ? input.extras : [];
  if (extras.length > 20) throw new Error("20 lignes supplémentaires maximum.");
  const quote = {
    company: parseCompany(input?.company), client,
    issuedOn: date(input?.issuedOn, "Date du devis"), validUntil: date(input?.validUntil, "Fin de validité"),
    students: integer(input?.students, "Nombre d'élèves", 1, 100_000),
    months: integer(input?.months, "Nombre de mois", 1, 60),
    limitCents: integer(input?.limitCents, "Budget IA par élève", 0, 100_000),
    feeCents: integer(input?.feeCents, "Frais de service", 0, 1_000_000),
    daily: optionalInt(input?.daily, DAILY, 1, 500),
    schedule: scheduleOf(input?.schedule), dueDays: optionalInt(input?.dueDays, "Délai de paiement (0 à 120 jours)", 0, 120) ?? 30,
    description: long(input?.description, 2000),
    extras: extras.map((e) => {
      const label = line(e?.label, 200);
      if (!label) throw new Error("Chaque ligne supplémentaire doit avoir un intitulé.");
      return { label, quantity: integer(e?.quantity, label, 1, 100_000), unitCents: integer(e?.unitCents, label, 0, 1_000_000_000) };
    }),
    discountPct: percent(input?.discountPct, "Remise"), vatPct: percent(input?.vatPct, "TVA"),
    vatNote: line(input?.vatNote, 200), terms: long(input?.terms, 2000),
  };
  if (quote.validUntil < quote.issuedOn) throw new Error("La fin de validité doit être après la date du devis.");
  return quote;
}

/** Demandes : même message clair que les devis si leur migration n'a pas encore été exécutée. */
export async function requestsDb(name, args) {
  try {
    return await rpc(name, args);
  } catch (error) {
    if (/^Migration manquante/.test(error.message)) throw new BankError("Migration manquante : exécutez supabase/production_a_executer.sql dans Supabase (SQL Editor).", { status: 503, expose: true });
    throw error;
  }
}

const plusDays = (days) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

/** Devis correspondant exactement à ce que l'école a vu dans la simulation. */
async function quoteFromRequest(requestId) {
  const r = await requestsDb("quote_request_get", { p_id: requestId });
  if (!r) throw new Error("Demande introuvable.");
  if (!r.email || !r.students || !r.months || r.priceCents === null) throw new Error("Cette demande est incomplète : faites le devis à la main.");
  const settings = await readSettings();
  const pricing = await readPricing();
  // Places en plus : mêmes conditions que le contrat en cours, sans nouveaux frais de service.
  const contract = r.purpose === "seats" ? (await requestsDb("org_contract", { p_org: r.organizationId }))?.quote : null;
  const level = contract ? { limitCents: contract.limitCents, feeCents: contract.feeCents, daily: contract.daily } : await levelOf(pricing, r.priceCents);
  return {
    prefix: settings.prefix,
    data: parseQuote({
      company: settings.companies[0] ?? { name: "Lernoviq" },
      client: { name: r.client, contact: r.contact, email: r.email },
      issuedOn: plusDays(0), validUntil: plusDays(settings.validityDays),
      students: r.students, months: r.months, limitCents: level.limitCents, feeCents: level.feeCents, daily: level.daily,
      schedule: r.schedule, dueDays: pricing.dueDays,
      description: contract ? "Places supplémentaires, aux mêmes conditions que le contrat en cours et jusqu'à sa fin." : levelText(level),
      extras: contract ? [] : serviceFee(pricing.orgCents, r.months), discountPct: r.discountPct, vatPct: settings.vatPct, vatNote: settings.vatNote, terms: settings.terms,
    }),
  };
}

/** Crée et propose le devis d'une demande. `hash` : empreinte du lien à transmettre, s'il y en a un. */
export async function acceptRequest(requestId, { hash = null, actor }) {
  const { data, prefix } = await quoteFromRequest(requestId);
  const saved = await requestsDb("quote_request_accept", { p_id: requestId, p_data: data, p_prefix: prefix, p_hash: hash, p_actor: actor });
  return { ...saved, students: data.students, months: data.months };
}

/** Une panne des demandes ne doit jamais empêcher d'ouvrir les devis. */
async function readRequests() {
  try {
    return { requests: await requestsDb("quote_request_list", {}), requestsError: "" };
  } catch (error) {
    return { requests: [], requestsError: error.message };
  }
}

export const readSettings = async () => parseQuoteSettings(await db("setting_read", { p_key: "quotes" }));

export async function handleBillingAction(action, { req, res, user, json, readBody }) {
  if (user.role !== "admin") return json(res, 403, { error: "Réservé aux administrateurs" });
  try {
    const body = (await readBody(req)) ?? {};
    const audit = (name, target, details) => recordAudit({ actor: user, action: name, target, details, req });
    if (action === "limits") return json(res, 200, await describeLimits());
    if (action === "limits-save") {
      const saved = await saveLimits(body, user.username);
      await audit("limits.settings", "site", { par_eleve: saved.defaultCents / 100, site: saved.siteCents === null ? null : saved.siteCents / 100 });
      return json(res, 200, await describeLimits());
    }
    if (action === "org-limits") {
      const limits = await db("org_limits", { p_org: uuid(body.organizationId) });
      if (!limits) throw new Error("Organisation introuvable.");
      return json(res, 200, limits);
    }
    if (action === "org-limits-save") {
      const cents = parseLimitCents(body.limitCents);
      const saved = await db("org_limits_save", {
        p_org: uuid(body.organizationId), p_cents: cents,
        p_daily: optionalInt(body.daily, "Demandes par jour (1 à 500)", 1, 500),
        p_course: optionalInt(body.course, "Mini-cours par jour (1 à 500)", 1, 500),
      });
      await audit("org.limits", saved.name, { par_eleve: cents === null ? null : cents / 100 });
      return json(res, 200, { ok: true });
    }
    if (action === "org-student-limit") {
      const cents = parseLimitCents(body.limitCents);
      const studentId = uuid(body.studentId);
      await db("org_student_limit_save", { p_org: uuid(body.organizationId), p_user: studentId, p_cents: cents });
      await audit("org.student_limit", studentId, { limite: cents === null ? null : cents / 100 });
      return json(res, 200, { ok: true });
    }
    if (action === "quotes") return json(res, 200, { quotes: await db("quote_list", {}), settings: await readSettings(), pricing: await readPricing(), ...(await readRequests()) });
    if (action === "quote-settings-save") {
      const settings = parseQuoteSettings(body);
      await db("setting_write", { p_key: "quotes", p_value: settings, p_actor: user.username });
      await audit("quote.settings", settings.companies.map((c) => c.name).join(", ").slice(0, 200) || "aucune entreprise");
      return json(res, 200, { settings });
    }
    if (action === "pricing-save") {
      const pricing = await savePricing(body, user.username);
      await audit("quote.pricing", "site", { particulier: pricing.soloCents / 100, inscriptions: pricing.soloOpen ? "ouvertes" : "fermées", frais_etablissement: pricing.orgCents / 100, ecole_min: pricing.minCents / 100, ecole_max: pricing.maxCents / 100 });
      return json(res, 200, { pricing });
    }
    if (action === "quote-request-accept") {
      const requestId = uuid(body.requestId);
      const token = randomBytes(32).toString("base64url");
      const { id, number, students, months } = await acceptRequest(requestId, { hash: tokenHash(token), actor: user.username });
      await audit("quote.request_accept", number, { eleves: students, mois: months });
      return json(res, 200, { id, number, token });
    }
    if (action === "quote-request-refuse") {
      const requestId = uuid(body.requestId);
      await requestsDb("quote_request_refuse", { p_id: requestId, p_reply: long(body.reply, 1000) });
      await audit("quote.request_refuse", requestId);
      return json(res, 200, { ok: true });
    }
    if (action === "quote-request-link") {
      const requestId = uuid(body.requestId);
      const token = randomBytes(32).toString("base64url");
      await requestsDb("quote_request_access", { p_id: requestId, p_hash: tokenHash(token) });
      await audit("quote.request_link", requestId);
      return json(res, 200, { token });
    }
    if (action === "quote-request-save") {
      const saved = await requestsDb("quote_request_add", { p_data: parseQuoteRequest(body), p_source: "admin", p_hash: null });
      await audit("quote.request_save", saved.id);
      return json(res, 200, saved);
    }
    if (action === "quote-request-status") {
      const requestId = uuid(body.requestId);
      if (!["new", "in_progress", "closed"].includes(body.status)) throw new Error("Statut invalide.");
      await requestsDb("quote_request_status", { p_id: requestId, p_status: body.status });
      await audit("quote.request_status", requestId, { statut: body.status });
      return json(res, 200, { ok: true });
    }
    if (action === "quote-request-delete") {
      const requestId = uuid(body.requestId);
      await requestsDb("quote_request_delete", { p_id: requestId });
      await audit("quote.request_delete", requestId);
      return json(res, 200, { ok: true });
    }
    if (action === "quote-save") {
      const requestId = body.requestId ? uuid(body.requestId) : null;
      const data = parseQuote(body.quote);
      const saved = await db("quote_save", {
        p_id: body.quoteId ? uuid(body.quoteId) : null, p_org: body.organizationId ? uuid(body.organizationId) : null,
        p_data: data, p_prefix: (await readSettings()).prefix, p_actor: user.username,
      });
      await audit("quote.save", saved.number, { eleves: data.students, mois: data.months, nouveau: !body.quoteId });
      // Le devis existe déjà : un échec du lien est signalé, sans faire recommencer (et doubler) le devis.
      let warning = "";
      if (requestId) await requestsDb("quote_request_link", { p_id: requestId, p_quote: saved.id }).catch(() => { warning = "Le devis est enregistré, mais la demande n'a pas pu être classée. Classez-la à la main."; });
      // « Proposer à l'école » : le devis modifié apparaît aussitôt sur sa page de suivi.
      let token;
      if (requestId && !warning && body.propose === true) {
        // Une école déjà cliente valide le devis depuis son espace : aucun lien à lui envoyer.
        if (!(await requestsDb("quote_request_get", { p_id: requestId }))?.organizationId) {
          token = randomBytes(32).toString("base64url");
          await requestsDb("quote_request_access", { p_id: requestId, p_hash: tokenHash(token) });
        }
        await db("quote_status", { p_id: saved.id, p_status: "sent" });
        await audit("quote.status", saved.number, { statut: "sent" });
      }
      return json(res, 200, { ...saved, warning, token });
    }
    const id = uuid(body.quoteId);
    if (action === "quote-status") {
      if (!["draft", "sent", "accepted", "refused"].includes(body.status)) throw new Error("Statut invalide.");
      const { number } = await db("quote_status", { p_id: id, p_status: body.status });
      await audit("quote.status", number, { statut: body.status });
      return json(res, 200, { ok: true });
    }
    const { number } = await db("quote_delete", { p_id: id });
    await audit("quote.delete", number);
    return json(res, 200, { ok: true });
  } catch (error) {
    return json(res, error?.status ?? 400, { error: error instanceof Error ? error.message : "Requête invalide." });
  }
}
