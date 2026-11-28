import data from "@/data/airfields-eu.json";
import { nameIndex, type Airfield } from "@/lib/airfields";

// The airfield names for the tech log page and the monthly PDF, from the list bundled with the app (built from
// OurAirports by scripts/data/build-airfields.mjs). A code that is not in the list (a private strip, a typo, a
// field outside Europe) simply has no name.
const NAMES = nameIndex((data as unknown as { airfields: Airfield[] }).airfields);

export function airfieldName(code: string | null | undefined): string | null {
  if (!code) return null;
  return NAMES.get(code.trim().toUpperCase()) ?? null;
}
