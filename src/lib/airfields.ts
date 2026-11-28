// Airfields for the tech log: the From / To suggestions and the names shown next to the codes. Pure and
// import-free, so tests can load it in plain Node. The list itself is built from OurAirports' public-domain data
// by scripts/data/build-airfields.mjs (UK and Europe, airfields with a four-letter ICAO code).

// [code, name, town, country]: ["EGLM", "White Waltham Airfield", "Maidenhead, Berkshire", "GB"]
export type Airfield = [string, string, string, string];

// Lower case, accents and punctuation removed: "Côte d'Opale" -> "cote d opale".
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// The name as people say it: "White Waltham Airfield" -> "White Waltham", "London Oxford Airport" -> "London Oxford".
export function shortName(name: string): string {
  const short = name.replace(/\s+(international\s+airport|airport|airfield|aerodrome|airstrip)$/i, "").trim();
  return short || name;
}

// Up to `limit` airfields for what was typed (two characters at least), best first: the exact code, then codes
// starting with it, then names whose words start with every word typed, then names containing it, then towns.
export function searchAirfields(list: Airfield[], query: string, limit = 8): Airfield[] {
  const q = normalize(query);
  if (q.length < 2) return [];
  const code = query.trim().toUpperCase();
  const words = q.split(" ");
  const startsWords = (text: string) => {
    const have = normalize(text).split(" ");
    return words.every((w) => have.some((h) => h.startsWith(w)));
  };

  const scored: { a: Airfield; score: number }[] = [];
  for (const a of list) {
    let score = -1;
    if (a[0] === code) score = 0;
    else if (a[0].startsWith(code) && /^[A-Z]{2,3}$/.test(code)) score = 1;
    else if (startsWords(a[1])) score = 2;
    else if (normalize(a[1]).includes(q)) score = 3;
    else if (startsWords(`${a[1]} ${a[2]}`)) score = 4;
    if (score >= 0) scored.push({ a, score });
  }
  return scored
    .sort((x, y) => x.score - y.score || (x.a[0] < y.a[0] ? -1 : x.a[0] > y.a[0] ? 1 : 0))
    .slice(0, limit)
    .map((s) => s.a);
}

// code -> short name, for showing names next to the codes in the log.
export function nameIndex(list: Airfield[]): Map<string, string> {
  return new Map(list.map((a) => [a[0], shortName(a[1])]));
}
