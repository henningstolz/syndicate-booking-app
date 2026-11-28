// Flight times typed in UTC (migration 0033). The same flight, typed in UK local time in one group and in UTC in
// another, must give exactly the same block and flight time, airframe total and hours to the next check. An entry
// remembers that it was typed in UTC; a call without the new option (the code from before) means UK local; and the
// month an entry counts in is still the UK date of brakes off. Run with: npm run test:db
import { createHarness } from "./harness.mjs";
import { utcTimesToIso, wallTimesToUtcIso } from "../../src/lib/datetime.ts";
import { dayOffsets } from "../../src/lib/flight-times.ts";

const h = createHarness();
const { db, U, rpc, check, result } = h;

await h.setup();
await h.migrate();
await h.addUsers("alice", "bob");
console.log("all migrations applied");

const GL = "11111111-1111-1111-1111-111111111111"; // entries typed in UK local time
const GU = "22222222-2222-2222-2222-222222222222"; // the same flights typed in UTC
await db.exec(`insert into public.groups (id, slug, name, aircraft_registration) values ('${GL}','local','Local','G-LOCL'), ('${GU}','utc','Utc','G-UTCC');`);
await db.query("insert into public.group_members (group_id,user_id,role,display_name) values ($1,$2,'admin','Alice'), ($3,$2,'admin','Alice')", [GL, U.alice, GU]);
// Both aircraft: 5000.0 hours now, next check at 5050.0.
for (const g of [GL, GU]) check(`airframe hours set (${g === GL ? "local" : "UTC"} group)`, result(await rpc("alice", "set_airframe_hours", g, 5000, 5050)), "ok");

const add = (group, times, utc) => {
  const args = [group, "eglk", "lfat", "PV", U.alice, null, 20, 20, 6, ...times, null];
  return utc === undefined ? rpc("alice", "add_flight_entry", ...args) : rpc("alice", "add_flight_entry", ...args, utc);
};
// What the app does with what was typed.
const local = (date, typed) => wallTimesToUtcIso(date, typed, dayOffsets(typed));
const utc = (date, typed) => utcTimesToIso(date, typed, dayOffsets(typed));

// 1. A summer flight to France: 10:10–12:45 UK (BST) = 09:10–11:45 UTC.
// 2. A winter flight: UK time equals UTC.
// 3. A flight across midnight UTC: 22:40–01:05 UTC = 23:40–02:05 UK (BST).
const flights = [
  { date: "2026-06-12", uk: ["10:00", "10:10", "12:35", "12:45"], utcDate: "2026-06-12", z: ["09:00", "09:10", "11:35", "11:45"] },
  { date: "2026-01-20", uk: ["09:00", "09:12", "10:30", "10:41"], utcDate: "2026-01-20", z: ["09:00", "09:12", "10:30", "10:41"] },
  { date: "2026-07-01", uk: ["23:40", "23:55", "01:50", "02:05"], utcDate: "2026-07-01", z: ["22:40", "22:55", "00:50", "01:05"] },
];
for (const [n, f] of flights.entries()) {
  const l = local(f.date, f.uk);
  const u = utc(f.utcDate, f.z);
  check(`flight ${n + 1}: the app turns the UK and the UTC typing into the same moments`, u, l);
  check(`flight ${n + 1}: saved typed in UK local time`, result(await add(GL, l, false)), "ok");
  check(`flight ${n + 1}: saved typed in UTC`, result(await add(GU, u, true)), "ok");
}

await db.exec("reset role");
const rows = async (g) => (await db.query("select flight_date::text d, block_minutes, flight_minutes, block_deci::text b, flight_deci::text f, times_utc from public.flight_entries where group_id = $1 order by brakes_off", [g])).rows;
const L = await rows(GL);
const Z = await rows(GU);
const sameParts = (r) => [r.d, r.block_minutes, r.flight_minutes, r.b, r.f];
check("each flight has the same block and flight time and the same date either way", L.map(sameParts), Z.map(sameParts));
check("...the UK-typed entries are marked UK local, the UTC-typed ones UTC", [L.map((r) => r.times_utc), Z.map((r) => r.times_utc)], [[false, false, false], [true, true, true]]);
check("the summer flight to France: 2:35 flight time (not an hour out)", [Z[1].flight_minutes, Z[1].f], [145, "2.4"]);
check("a flight that crosses midnight UTC counts in the month of its UK date of brakes off", Z[2].d, "2026-07-01");
const totals = async (g) => (await db.query("select airframe_total_hours::text t, hours_to_next_check::text c from public.groups where id = $1", [g])).rows[0];
check("the airframe total and the hours to the next check come out the same", await totals(GU), await totals(GL));
check("...and the deduction for the next check is the flight time flown", Number((await totals(GU)).c), Math.round((50 - Z.reduce((s, r) => s + Number(r.f), 0)) * 10) / 10);

// The code from before this migration (no option) means UK local.
const t = local("2026-02-03", ["08:00", "08:10", "09:00", "09:10"]);
check("a call without the option still works", result(await add(GL, t)), "ok");
await db.exec("reset role");
check("...and the entry counts as typed in UK local time", (await db.query("select times_utc from public.flight_entries where group_id = $1 and flight_date = '2026-02-03'", [GL])).rows[0].times_utc, false);

// The other rules hold in UTC too.
check("UTC times that go backwards are read as the next day and caught by the 16-hour limit, as for UK times", result(await add(GU, utc("2026-03-01", ["10:00", "09:00", "11:00", "11:10"]), true)), "too_long");
check("a UTC flight overlapping one already in the log is refused", result(await add(GU, utc("2026-06-12", ["09:30", "09:40", "10:00", "10:10"]), true)), "overlap");
check("a UTC flight in the future is refused", result(await add(GU, utc("2099-01-01", ["09:00", "09:10", "10:00", "10:10"]), true)), "in_future");
check("nobody else can add one", result(await rpc("bob", "add_flight_entry", GU, "a", "b", "PV", U.bob, null, 1, 1, 1, ...utc("2026-04-01", ["09:00", "09:10", "10:00", "10:10"]), null, true)), "not_allowed");

h.finish();
