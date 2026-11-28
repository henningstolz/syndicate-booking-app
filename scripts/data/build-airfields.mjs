// Builds the airfield list behind the tech log's From / To suggestions and the airfield names shown on the tech
// log and the monthly PDF, from OurAirports' public-domain data (https://ourairports.com/data/).
//
//   1. Download airports.csv from https://github.com/davidmegginson/ourairports-data (about 13 MB).
//   2. node scripts/data/build-airfields.mjs path/to/airports.csv
//
// It keeps the airfields in Europe (OurAirports' continent "EU", which includes the UK and Ireland) that are
// airports of any size, still open, with a four-letter ICAO code, and writes the same compact list twice:
// src/data/airfields-eu.json for the server (names on the tech log and the PDF) and public/airfields-eu.json for
// the phone (the suggestions, downloaded once and kept). Airfields rarely change: running this once a year is plenty.
import { readFileSync, writeFileSync } from "node:fs";

const TYPES = { large_airport: 3, medium_airport: 2, small_airport: 1 };
const CODE = /^[A-Z]{4}$/;

// RFC 4180 CSV: fields may be quoted, quotes doubled inside, commas and line breaks inside quotes.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// From OurAirports rows (with their header row) to [code, name, town, country] rows, one per code, sorted.
export function buildAirfields(rows) {
  const [header, ...data] = rows;
  const col = Object.fromEntries(header.map((name, i) => [name, i]));
  const best = new Map();
  for (const r of data) {
    if (r[col.continent] !== "EU") continue;
    const size = TYPES[r[col.type]];
    if (!size) continue;
    const code = [r[col.icao_code], r[col.gps_code], r[col.ident]].map((v) => (v ?? "").trim().toUpperCase()).find((v) => CODE.test(v));
    if (!code) continue;
    const name = (r[col.name] ?? "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    const entry = { size, row: [code, name, (r[col.municipality] ?? "").replace(/\s+/g, " ").trim(), (r[col.iso_country] ?? "").trim()] };
    const seen = best.get(code);
    if (!seen || entry.size > seen.size) best.set(code, entry);
  }
  return [...best.values()].map((e) => e.row).sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

if (process.argv[1] && process.argv[1].endsWith("build-airfields.mjs")) {
  const source = process.argv[2];
  if (!source) {
    console.error("Usage: node scripts/data/build-airfields.mjs path/to/airports.csv");
    process.exit(1);
  }
  const airfields = buildAirfields(parseCsv(readFileSync(source, "utf8")));
  const out = JSON.stringify({
    source: "OurAirports (https://ourairports.com/data/), public domain",
    built: new Date().toISOString().slice(0, 10),
    fields: ["code", "name", "town", "country"],
    airfields,
  });
  for (const path of ["src/data/airfields-eu.json", "public/airfields-eu.json"]) writeFileSync(path, out);
  console.log(`${airfields.length} airfields written (${(out.length / 1024).toFixed(0)} KB)`);
}
