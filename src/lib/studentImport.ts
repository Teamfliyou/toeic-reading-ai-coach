// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
// Lecture d'une liste d'élèves (Excel, CSV ou texte collé) et fichier des liens d'activation à distribuer.

import { detectDelimiter, parseCsv } from "./bank/csv.ts";
import { activationUrl } from "./activation.ts";
import { buildXlsx, readXlsx } from "./bank/xlsx.ts";

export const MAX_STUDENTS = 2000;
export const IMPORT_CHUNK = 25;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

export type StudentField = "firstName" | "lastName" | "email" | "group";
/** Indice de la colonne de chaque champ (-1 : absente du fichier). */
export type StudentMapping = Record<StudentField, number>;
export interface StudentTable {
  headers: string[];
  rows: { n: number; cells: string[] }[];
  mapping: StudentMapping;
}
export interface StudentRow {
  n: number;
  firstName: string;
  lastName: string;
  email: string;
  group: string;
  /** Vide si la ligne peut être importée. */
  problem: string;
}
export interface StudentResult {
  firstName: string;
  lastName: string;
  email: string;
  group: string;
  status: "created" | "linked" | "already" | "error";
  /** Jeton du lien d'activation, renvoyé une seule fois. */
  token?: string;
  message?: string;
}

export const FIELD_LABELS: Record<StudentField, string> = { firstName: "Prénom", lastName: "Nom", email: "Adresse e-mail", group: "Classe ou groupe" };
const PATTERNS: Record<StudentField, RegExp> = {
  email: /e-?mail|courriel/,
  firstName: /^(prenom|first ?name|given ?name)/,
  lastName: /^(nom|last ?name|surname|family ?name)\b/,
  group: /classe|groupe|\bgroup\b|\bclass\b|section|promo/,
};
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/_/g, " ").trim();
const isEmail = (text: string) => /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/.test(text);

function detectMapping(headers: string[]): StudentMapping {
  const names = headers.map(plain);
  const find = (field: StudentField) => names.findIndex((name) => PATTERNS[field].test(name));
  return { firstName: find("firstName"), lastName: find("lastName"), email: find("email"), group: find("group") };
}

/** Repère l'en-tête (même sous un titre) ; sans en-tête, retrouve au moins la colonne des e-mails. */
export function readTable(table: { n: number; cells: string[] }[]): StudentTable {
  const lines = table
    .map((line) => ({ n: line.n, cells: line.cells.map((c) => String(c ?? "").trim()) }))
    .filter((line) => line.cells.some(Boolean));
  if (!lines.length) throw new Error("La liste est vide.");
  const firstData = lines.findIndex((line) => line.cells.some(isEmail));
  if (firstData < 0) throw new Error("Aucune adresse e-mail trouvée : chaque élève doit en avoir une pour se connecter.");
  const before = lines.slice(0, firstData).map((line) => detectMapping(line.cells));
  let header = before.findIndex((m) => m.email >= 0);
  if (header < 0) header = before.findIndex((m) => m.firstName >= 0 || m.lastName >= 0);
  const rows = lines.slice(header >= 0 ? header + 1 : firstData);
  if (rows.length > MAX_STUDENTS) throw new Error(`Liste trop longue (${rows.length} lignes) : ${MAX_STUDENTS} élèves au maximum par fichier.`);
  const width = Math.max(...rows.map((line) => line.cells.length), header >= 0 ? lines[header].cells.length : 0);
  const headers = Array.from({ length: width }, (_, i) => (header >= 0 && lines[header].cells[i]) || `Colonne ${i + 1}`);
  const mapping = header >= 0 ? before[header] : { firstName: -1, lastName: -1, email: -1, group: -1 };
  if (mapping.email < 0) mapping.email = lines[firstData].cells.findIndex(isEmail);
  return { headers, rows, mapping };
}

/** Excel en français enregistre souvent ses CSV en Windows-1252 : les accents restent corrects. */
function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export function readStudentText(text: string): StudentTable {
  // Le séparateur est lu sur la première ligne d'élève : un titre au-dessus du tableau n'en contient pas.
  const sample = text.split(/\r?\n/).find((line) => line.includes("@")) ?? text;
  return readTable(parseCsv(text, detectDelimiter(sample)).map((cells, i) => ({ n: i + 1, cells })));
}

export function readStudentBytes(filename: string, bytes: Uint8Array): StudentTable {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error("Fichier trop volumineux : 5 Mo au maximum.");
  if (/\.xlsx$/i.test(filename)) return readTable(readXlsx(bytes).rows);
  if (/\.(csv|tsv|txt)$/i.test(filename)) return readStudentText(decodeText(bytes));
  throw new Error("Format non pris en charge : enregistrez la liste en .xlsx ou .csv.");
}

export function toStudents(table: StudentTable, mapping: StudentMapping): StudentRow[] {
  const seen = new Set<string>();
  return table.rows.map(({ n, cells }) => {
    const get = (field: StudentField) => (mapping[field] >= 0 ? cells[mapping[field]] ?? "" : "").replace(/\s+/g, " ").trim();
    const email = get("email").toLowerCase();
    let problem = "";
    if (!email) problem = "Adresse e-mail manquante";
    else if (!isEmail(email)) problem = "Adresse e-mail invalide";
    else if (seen.has(email)) problem = "Adresse déjà présente plus haut";
    seen.add(email);
    return { n, firstName: get("firstName"), lastName: get("lastName"), email, group: get("group"), problem };
  });
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function templateFile(): { bytes: Uint8Array; type: string } {
  const rows = [["Prénom", "Nom", "E-mail", "Classe"], ["Camille", "Martin", "camille.martin@exemple.fr", "Terminale A"], ["Yanis", "Bernard", "yanis.bernard@exemple.fr", "Terminale B"]];
  return { bytes: buildXlsx([{ name: "Élèves", rows, widths: [18, 18, 34, 18], boldHeader: true }]), type: XLSX_TYPE };
}

/** Liens personnels à distribuer ; les élèves sans nouveau lien n'y figurent pas. */
export function linksFile(results: Pick<StudentResult, "firstName" | "lastName" | "group" | "email" | "token">[], origin: string): { bytes: Uint8Array; type: string } {
  const rows = [
    ["Prénom", "Nom", "Classe", "Adresse e-mail", "Lien personnel pour choisir son mot de passe"],
    ...results.filter((r) => r.token).map((r) => [r.firstName, r.lastName, r.group, r.email, activationUrl(origin, r.token!)]),
  ];
  return { bytes: buildXlsx([{ name: "Liens d'activation", rows, widths: [18, 18, 18, 34, 90], boldHeader: true }]), type: XLSX_TYPE };
}
