// Email reminders for personal dates (migration 0036): 30 days before, 7 days before and once after a date has
// passed; one email per person per day listing every item that reached a stage; each stage once; a new date starts
// a new countdown; the person's switch; their first group for the link; nobody in a group, no email; the secret
// is required; nobody reads the memory of what was sent. Run with: npm run test:db
import { createHarness } from "./harness.mjs";

const h = createHarness();
const { db, U, rpc, q, check, result } = h;

await h.setup();
await h.migrate();
await h.addUsers("alice", "bob", "cara", "dan");
console.log("all migrations applied");

const G1 = "11111111-1111-1111-1111-111111111111";
const G2 = "22222222-2222-2222-2222-222222222222";
await db.exec(`insert into public.groups (id, slug, name, aircraft_registration) values ('${G1}','one','One','G-ONE'), ('${G2}','two','Two','G-TWO');`);
// Alice is in two groups (Two first, so that is her "first group"); Bob in one; Cara left her only group; Dan in none.
await db.query(`insert into public.group_members (group_id,user_id,role,display_name,created_at,removed_at) values
  ($2,$3,'member','Alice','2025-01-01',null), ($1,$3,'admin','Alice','2025-06-01',null), ($1,$4,'member','Bob','2025-02-01',null), ($1,$5,'member','Cara','2025-02-01',now())`,
  [G1, G2, U.alice, U.bob, U.cara]);
const TOKEN = "t".repeat(48);
await db.query("insert into public.notification_worker (token_hash) values (encode(sha256(convert_to($1, 'UTF8')), 'hex'))", [TOKEN]);

const run = async (day, token = TOKEN) => rpc(null, "queue_personal_reminders", token, `${day}T16:00:00Z`);
const mail = async () => {
  await db.exec("reset role");
  return (await db.query("select u.email, o.group_id, o.event, o.payload from public.notification_outbox o join auth.users u on u.id = o.recipient_user_id where o.event = 'personal_reminder' order by u.email")).rows;
};
const wipe = async () => { await db.exec("reset role"); await db.exec("delete from public.notification_outbox"); };
const items = (m) => m.payload.items.map((i) => `${i.item}:${i.stage}`);
const setDate = async (user, label, due) => {
  await db.exec("reset role");
  await db.query("update public.personal_reminders set due_date = $3 where user_id = $1 and label = $2", [U[user], label, due]);
};

// Everyone opens the Reminders page once (the three starter items).
for (const u of ["alice", "bob", "cara", "dan"]) await rpc(u, "ensure_personal_reminders");

// ----------------------------------------------------------------------------------------- the secret
check("without the sender's secret nothing is queued", [result(await run("2026-12-01", null)), result(await run("2026-12-01", "w".repeat(48)))], ["not_allowed", "not_allowed"]);
check("a signed-in member cannot run it", (await q("bob", "select public.queue_personal_reminders($1, now()) as r", ["w".repeat(48)]))[0]?.r?.result ?? "refused", "not_allowed");

// --------------------------------------------------------------------------------- the three stages
// Today is 2026-12-01. Bob: medical on 2026-12-31 (30 days), SEP on 2026-12-05 (4 days), IMC expired 2026-11-20.
await setDate("bob", "Medical", "2026-12-31");
await setDate("bob", "SEP/MEP Rating", "2026-12-05");
await setDate("bob", "IR/IMC Rating", "2026-11-20");
let r = await run("2026-12-01");
let m = await mail();
check("one email for Bob listing every item that reached a stage, soonest first", [r.personal_reminders, m.length, items(m[0])], [1, 1, ["IR/IMC Rating:expired", "SEP/MEP Rating:7", "Medical:30"]]);
check("...the IMC one carries its own warning, and the days are given", [m[0].payload.items[0].warning, m[0].payload.items.map((i) => i.days)], ["EXPIRED - DO NOT FLY IMC!", [-11, 4, 30]]);
check("...it is the 'personal_reminder' email in Bob's group", [m[0].event, m[0].group_id], ["personal_reminder", G1]);
await wipe();
check("the next day nothing is sent again", [(await run("2026-12-02")).personal_reminders, (await mail()).length], [0, 0]);
// 2026-12-24: the medical is 7 days away now.
check("the medical reaches 7 days, and the SEP/MEP date (5 Dec) has passed: one email with both", [(await run("2026-12-24")).personal_reminders, items((await mail())[0])], [1, ["SEP/MEP Rating:expired", "Medical:7"]]);
await wipe();
check("the day after it expires: expired, once", [(await run("2027-01-01")).personal_reminders, items((await mail())[0])], [1, ["Medical:expired"]]);
await wipe();
check("...and never again", [(await run("2027-01-02")).personal_reminders, (await run("2027-01-20")).personal_reminders], [0, 0]);

// A renewal: a new date starts a new countdown.
await setDate("bob", "Medical", "2027-12-31");
check("a renewed date is far away: nothing", (await run("2027-01-03")).personal_reminders, 0);
check("a year later the new date's 30-day reminder comes", [(await run("2027-12-01")).personal_reminders, items((await mail())[0])], [1, ["Medical:30"]]);
await wipe();

// A date entered late (already inside 7 days): the 30-day stage is skipped, not sent late.
await setDate("bob", "SEP/MEP Rating", "2027-12-06");
check("a date entered 5 days ahead gets the 7-day reminder only", [(await run("2027-12-01")).personal_reminders, items((await mail())[0])], [1, ["SEP/MEP Rating:7"]]);
await wipe();

// A long-expired date someone keeps on the list does not email.
await setDate("bob", "IR/IMC Rating", "2027-06-01");
check("a date that passed more than 30 days ago is not emailed", (await run("2027-12-02")).personal_reminders, 0);

// Their own items count too.
await db.exec("reset role");
await db.query("insert into public.personal_reminders (user_id, label, due_date) values ($1, 'First aid course', '2027-12-20')", [U.bob]);
check("an item the person added is reminded like the starters", [(await run("2027-12-03")).personal_reminders, items((await mail())[0])], [1, ["First aid course:30"]]);
await wipe();

// ------------------------------------------------------------------------------ several groups, none, left
await setDate("alice", "Medical", "2026-12-10");
await setDate("cara", "Medical", "2026-12-10");
await setDate("dan", "Medical", "2026-12-10");
r = await run("2026-12-03");
m = await mail();
check("someone in two groups gets ONE email, linked to their first group", [m.filter((x) => x.email.startsWith("alice")).length, m.find((x) => x.email.startsWith("alice")).group_id], [1, G2]);
check("someone who left their only group, or is in none, gets no email", [m.some((x) => x.email.startsWith("cara")), m.some((x) => x.email.startsWith("dan"))], [false, false]);
await wipe();
// Cara joins a group later: she was never "reminded", so she still gets it.
await db.exec("reset role");
await db.query("insert into public.group_members (group_id,user_id,role,display_name) values ($1,$2,'member','Cara')", [G2, U.cara]);
check("...once she is in a group again, she gets it (nothing was marked as sent)", [(await run("2026-12-04")).personal_reminders, (await mail()).map((x) => x.email)], [1, ["cara@example.test"]]);
await wipe();

// ------------------------------------------------------------------------------------------- the switch
check("a person switches the emails off", result(await rpc("alice", "set_personal_reminder_emails", false)), "ok");
await setDate("alice", "SEP/MEP Rating", "2026-12-08");
check("...and gets none", [(await run("2026-12-05")).personal_reminders, (await mail()).length], [0, 0]);
check("they see their own switch, nobody else's", [(await q("alice", "select emails from public.personal_reminder_settings"))[0]?.emails, (await q("bob", "select count(*)::int n from public.personal_reminder_settings"))[0].n], [false, 0]);
check("switching back on works", [result(await rpc("alice", "set_personal_reminder_emails", true)), (await run("2026-12-06")).personal_reminders], ["ok", 1]);
await wipe();
check("anonymous cannot set a switch", (await rpc(null, "set_personal_reminder_emails", false)).thrown?.includes("permission denied") ?? false, true);
check("nobody writes the switch table directly", (await q("bob", "insert into public.personal_reminder_settings (user_id, emails) values ($1, false)", [U.alice])).thrown !== undefined, true);

// ------------------------------------------------------------------------------- the memory is internal
{
  const read = await q("bob", "select * from public.personal_reminder_log");
  check("nobody reads the memory of what was sent through the app", Array.isArray(read) ? read.length : "refused", Array.isArray(read) && read.length === 0 ? 0 : "refused");
}

// ------------------------------------------------------------------------------- the account goes, so does it
await db.exec("reset role");
await db.query("delete from auth.users where id = $1", [U.dan]);
check("deleting an account deletes its switch and memory", Number((await db.query("select (select count(*) from public.personal_reminder_settings where user_id = $1) + (select count(*) from public.personal_reminder_log where user_id = $1) as n", [U.dan])).rows[0].n), 0);

h.finish();
