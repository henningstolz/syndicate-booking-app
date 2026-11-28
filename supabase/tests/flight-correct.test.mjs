// Correcting a tech log entry (migration 0034): the original is voided ("Corrected") and the corrected entry is
// saved, linked to it, in one step. Checks who may correct (admins; the member who logged or captained the entry
// or any earlier version), that every check of a new entry applies and a refused correction changes nothing,
// that totals and the hours to the next check follow, that the corrected entry keeps the check limit of the first
// logging, that a correction does not email "flight logged" again (a new defect is still emailed), and that a
// group with corrected entries can still be deleted. Run with: npm run test:db
import { createHarness } from "./harness.mjs";

const h = createHarness();
const { db, U, rpc, check, result } = h;

await h.setup();
await h.migrate();
await h.addUsers("alice", "bob", "cara", "dan", "eve");
console.log("all migrations applied");

const G1 = "11111111-1111-1111-1111-111111111111"; // alice admin; bob, cara, dan members
const G2 = "22222222-2222-2222-2222-222222222222"; // eve admin
await db.exec(`insert into public.groups (id, slug, name, aircraft_registration) values ('${G1}','one','One','G-ONE'), ('${G2}','two','Two','G-TWO');`);
await db.query(`insert into public.group_members (group_id,user_id,role,display_name) values ($1,$2,'admin','Alice'), ($1,$3,'member','Bob'), ($1,$4,'member','Cara'), ($1,$5,'member','Dan'), ($6,$7,'admin','Eve')`,
  [G1, U.alice, U.bob, U.cara, U.dan, G2, U.eve]);
// Cara wants every email, so a "flight logged" email would show.
await db.query(`insert into public.notification_preferences (group_id, user_id, event, enabled) values ($1,$2,'flight_logged',true), ($1,$2,'defect_reported',true)`, [G1, U.cara]);
check("airframe hours set: 5000.0 now, next check at 5050.0", result(await rpc("alice", "set_airframe_hours", G1, 5000, 5050)), "ok");

const T = (day, hh, mm = 0) => new Date(Date.UTC(2026, 5, day, hh, mm)).toISOString(); // June 2026
const flight = (day, h0, minutes = 90) => [T(day, h0), T(day, h0, 10), T(day, h0, minutes - 10), T(day, h0, minutes)];
const args = (times, o = {}) => ["eglm", "egtk", "PV", o.captain === undefined ? null : o.captain, o.captain === undefined ? "Guest" : null, 20, 20, 6, ...times, o.defects ?? null, o.utc ?? false];
const add = async (user, times, o = {}) => (await rpc(user, "add_flight_entry", G1, ...args(times, o))).id;
const correct = (user, id, times, o = {}) => rpc(user, "correct_flight_entry", id, ...args(times, o));
const row = async (id) => { await db.exec("reset role"); return (await db.query("select flight_date::text d, voided_at is not null as voided, void_reason, voided_by, corrects_id, created_by, check_limit_hours::text lim, defects from public.flight_entries where id = $1", [id])).rows[0]; };
const totals = async () => { await db.exec("reset role"); return (await db.query("select airframe_total_hours::text t, hours_to_next_check::text c from public.groups where id = $1", [G1])).rows[0]; };
const outbox = async (event) => { await db.exec("reset role"); return (await db.query("select count(*)::int n from public.notification_outbox where event = $1", [event])).rows[0].n; };

// Bob logs a flight on the wrong day (the 2nd instead of the 3rd), with himself as captain.
const wrong = await add("bob", flight(2, 9), { captain: U.bob });
check("(setup) Bob's flight is logged", typeof wrong, "string");
check("(setup) it counts: 5000.0 + 1.2", await totals(), { t: "5001.2", c: "48.8" });
await db.exec("reset role");
await db.exec("delete from public.notification_outbox");

// -------------------------------------------------------------------------------- who may correct
check("a member who neither logged nor captained it cannot", result(await correct("cara", wrong, flight(3, 9), { captain: U.bob })), "not_allowed");
check("an admin of another group cannot", result(await correct("eve", wrong, flight(3, 9), { captain: U.bob })), "not_allowed");
check("anonymous cannot", (await rpc(null, "correct_flight_entry", wrong, ...args(flight(3, 9)))).thrown?.includes("permission denied") ?? false, true);
check("an unknown entry is not found", result(await correct("alice", "99999999-9999-9999-9999-999999999999", flight(3, 9))), "not_found");
check("nothing changed", [(await row(wrong)).voided, await totals()], [false, { t: "5001.2", c: "48.8" }]);

// --------------------------------------------------------------- a refused correction changes nothing
check("a correction with its times out of order is refused", result(await correct("bob", wrong, [T(3, 10), T(3, 9), T(3, 11), T(3, 12)], { captain: U.bob })), "times_order");
check("a correction in the future is refused", result(await correct("bob", wrong, [T(29, 9).replace("2026", "2099"), T(29, 10).replace("2026", "2099"), T(29, 11).replace("2026", "2099"), T(29, 12).replace("2026", "2099")], { captain: U.bob })), "in_future");
check("a correction without fuel is refused", result(await rpc("bob", "correct_flight_entry", wrong, "eglm", "egtk", "PV", U.bob, null, null, 20, 6, ...flight(3, 9), null, false)), "fuel_invalid");
await db.exec("reset role");
check("...and after all those the original is NOT voided and no entry was added", [(await row(wrong)).voided, (await db.query("select count(*)::int n from public.flight_entries where group_id = $1", [G1])).rows[0].n, await totals()], [false, 1, { t: "5001.2", c: "48.8" }]);

// The check limit changes after the flight was logged (a check was done): the correction keeps the old limit.
check("(the next check moves to 5100.0)", result(await rpc("alice", "set_airframe_hours", G1, 5001.2, 5100)), "ok");

// ------------------------------------------------------------------------------- Bob corrects his entry
let r = await correct("bob", wrong, flight(3, 9), { captain: U.bob });
check("the member who logged it corrects it", r.result, "ok");
const fixed = r.id;
const old1 = await row(wrong);
const new1 = await row(fixed);
check("the original is voided as 'Corrected', by Bob, and stays in the log", [old1.voided, old1.void_reason, old1.voided_by], [true, "Corrected", U.bob]);
check("the corrected entry has the right date, is linked to the original and was entered by Bob", [new1.d, new1.corrects_id, new1.created_by, new1.voided], ["2026-06-03", wrong, U.bob, false]);
check("it keeps the check limit of when the flight was first logged (5050.0, not 5100.0)", [old1.lim, new1.lim], ["5050.0", "5050.0"]);
check("the totals count the flight once", (await totals()).t, "5001.2");
check("no 'flight logged' email for a correction", await outbox("flight_logged"), 0);

// The same times again (only the date was wrong before): the void frees them.
const sameTimes = await add("bob", flight(10, 9), { captain: U.bob });
r = await correct("bob", sameTimes, flight(10, 9), { captain: U.bob, defects: null });
check("a correction may keep the same times (the voided original does not block them)", r.result, "ok");

// ------------------------------------------------------------------------------ the captain and admins
const byAlice = await add("alice", flight(5, 14), { captain: U.cara }); // Alice logged it, Cara was captain
r = await correct("cara", byAlice, flight(5, 15), { captain: U.cara });
check("the captain may correct an entry someone else logged", r.result, "ok");
const byAliceFixed = r.id;
r = await correct("alice", byAliceFixed, flight(5, 16), { captain: U.cara });
check("an admin may correct anyone's entry (here the correction itself)", r.result, "ok");
const twice = r.id;
r = await correct("alice", byAlice, flight(5, 17), { captain: U.cara });
check("an entry already corrected cannot be corrected again (correct its latest version)", r.result, "already_voided");
r = await correct("dan", twice, flight(5, 18), { captain: U.cara });
check("someone who never logged or captained any version still cannot", r.result, "not_allowed");
// Bob logged an entry, Alice (admin) corrected it and made herself captain: Bob may still correct the latest version.
const bobs = await add("bob", flight(7, 9), { captain: U.bob });
const adminFix = (await correct("alice", bobs, flight(7, 10), { captain: U.alice })).id;
check("the member who logged the first version may still correct a later version", result(await correct("bob", adminFix, flight(7, 11), { captain: U.alice })), "ok");
await db.exec("reset role");
check("an entry is corrected at most once (database rule)", await db.query("update public.flight_entries set corrects_id = $1 where id = $2", [wrong, twice]).then(() => false, (e) => String(e.message).includes("flight_entries_corrects_once")), true);

// ------------------------------------------------------------------------------------- defects
await db.exec("delete from public.notification_outbox");
const withDefect = await add("bob", flight(12, 9), { captain: U.bob, defects: "Left brake soft" });
await db.exec("reset role");
await db.exec("delete from public.notification_outbox");
r = await correct("bob", withDefect, flight(12, 10), { captain: U.bob, defects: "Left brake soft" });
check("correcting the time of an entry with the same defect emails nobody", [r.result, await outbox("defect_reported"), await outbox("flight_logged")], ["ok", 0, 0]);
r = await correct("bob", r.id, flight(12, 10), { captain: U.bob, defects: "Left brake soft; nav light out" });
check("a correction that adds to the defect emails the defect, not 'flight logged'", [r.result, await outbox("defect_reported") > 0, await outbox("flight_logged")], ["ok", true, 0]);

// ------------------------------------------------------------------------------------ the totals
await db.exec("reset role");
const counted = (await db.query("select coalesce(sum(flight_deci), 0)::text s from public.flight_entries where group_id = $1 and voided_at is null", [G1])).rows[0].s;
check("the airframe total is the baseline plus the entries that count (corrected originals do not)", Number((await totals()).t), Math.round((5001.2 - 1.2 + Number(counted)) * 10) / 10);

// ----------------------------------------------------------------------------- deleting the group
await db.exec(`delete from public.groups where id = '${G1}'`).then(() => null, (e) => console.log("delete failed", e.message));
check("a group with chains of corrected entries can still be deleted", (await db.query("select count(*)::int n from public.flight_entries where group_id = $1", [G1])).rows[0].n, 0);

h.finish();
