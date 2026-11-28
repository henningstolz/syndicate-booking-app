"use client";

import { useId, useState } from "react";
import { searchAirfields, shortName, type Airfield } from "@/lib/airfields";

// The airfield list (UK and Europe, from OurAirports), downloaded once when a From / To field is first used and
// then kept by the browser. The search runs on the phone: nothing typed is sent anywhere.
let listPromise: Promise<Airfield[]> | null = null;
function loadAirfields(): Promise<Airfield[]> {
  if (!listPromise) {
    listPromise = fetch("/airfields-eu.json")
      .then((r) => (r.ok ? r.json() : { airfields: [] }))
      .then((d: { airfields?: Airfield[] }) => d.airfields ?? [])
      .catch(() => {
        listPromise = null; // try again next time
        return [];
      });
  }
  return listPromise;
}

// A From / To field with suggestions: type a code ("EGLM") or a name ("white w") and pick the airfield; the
// field then holds its ICAO code. Anything else can still be typed (a private strip without a code).
export function AirfieldInput({
  label,
  name,
  value,
  onChange,
  inputClassName,
  labelClassName,
  align = "left",
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  inputClassName: string;
  labelClassName: string;
  align?: "left" | "right";
}) {
  const [list, setList] = useState<Airfield[] | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();

  const ensureList = () => {
    if (!list) loadAirfields().then(setList);
  };
  const matches = open && list ? searchAirfields(list, value) : [];
  const known = list?.find((a) => a[0] === value.trim().toUpperCase());

  const pick = (airfield: Airfield) => {
    onChange(airfield[0]);
    setOpen(false);
  };

  return (
    <div className="relative">
      <label className={labelClassName}>
        {label}
        <input
          type="text"
          name={name}
          required
          maxLength={40}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          placeholder="EGLM or a name"
          role="combobox"
          aria-expanded={matches.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          value={value}
          onFocus={() => {
            ensureList();
            setOpen(true);
          }}
          onChange={(e) => {
            ensureList();
            onChange(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (matches.length === 0) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => (i + 1) % matches.length);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => (i - 1 + matches.length) % matches.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              pick(matches[Math.min(active, matches.length - 1)]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          className={`${inputClassName} uppercase`}
        />
      </label>
      {known && !matches.length && (
        <p className="mt-0.5 truncate text-xs text-zinc-500">{shortName(known[1])}</p>
      )}
      {matches.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          className={`absolute z-20 mt-1 max-h-64 w-72 max-w-[calc(100vw-2rem)] overflow-auto rounded-lg border border-zinc-300 bg-white py-1 shadow-lg ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {matches.map((airfield, i) => (
            <li
              key={airfield[0]}
              role="option"
              aria-selected={i === active}
              // mousedown, not click: it must run before the field loses focus and closes the list
              onMouseDown={(e) => {
                e.preventDefault();
                pick(airfield);
              }}
              className={`cursor-pointer px-3 py-1.5 text-sm ${i === active ? "bg-zinc-100" : ""}`}
            >
              <span className="font-mono font-medium text-zinc-900">{airfield[0]}</span>{" "}
              <span className="text-zinc-800">{shortName(airfield[1])}</span>
              {airfield[2] && <span className="block truncate text-xs text-zinc-500">{airfield[2]}, {airfield[3]}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
