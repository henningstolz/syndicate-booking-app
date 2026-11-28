// Plain unit tests for the pure helpers in src/lib. Run with: npm run test:unit
import assert from "node:assert/strict";
import { safeNextPath } from "./safe-next-path.ts";
import { pickGroupSlug } from "./pick-group.ts";
import { wallTimesToUtcIso, utcTimesToIso, formatTimeUtc, flightTime } from "./datetime.ts";
import {
  minutesToDeci, timeToMinutes, dayOffsets, flightDurations, formatDuration, formatDeci,
  formatMonthKey, monthKeysDescending,
} from "./flight-times.ts";
import { buildFlightLogPdf } from "./flight-log-pdf.ts";
import { buildStatementPdf } from "./statement-pdf.ts";
import { buildIcs, icsTime, icsText, foldLine } from "./ical.ts";
import { initialsOf } from "./initials.ts";
import { buildFeedbackEmail, describeDevice, FEEDBACK_CATEGORIES } from "./feedback-email.ts";
import { checkFile, contentTypeOf, storagePath, formatBytes, titleFromFileName, typeBadge, scaledSize, extensionOf, opensInBrowser, MAX_FILE_BYTES } from "./documents.ts";
import { runningTotals } from "./flight-totals.ts";
import { formatMoney, parsePounds, formatHoursTenths, computeStatement, shiftMonth, parseBillingBasis, basisHoursName, basisExplanation } from "./costs.ts";
import { statementPdfInput } from "./statement-pdf-input.ts";
import { scrubText, scrubUrl, scrubEvent, scrubBreadcrumb } from "./sentry-scrub.ts";
import { computeMode, ukDate, addDays, memberLimitReached, aircraftLimitReached } from "./entitlements/compute-mode.ts";
import { evaluateEntitlements } from "./entitlements/evaluate.ts";
import { PLAN_DEFINITIONS } from "./entitlements/plans.ts";
import { parseAdminGroups, summarise, wouldBeReadOnly, filterGroups, sortGroups } from "./platform-admin/groups.ts";
import { buildPlanChanges, currentValue, parseSettingValue } from "./platform-admin/plan-form.ts";
import { TERMS_VERSION, PRIVACY_VERSION, SUPPORT_EMAIL, legalDocsLive, hasAcceptedCurrent, acceptanceMetadata, acceptedAtSignUp } from "./legal.ts";
import { describePlan } from "./entitlements/describe.ts";
import { csvCell, toCsv } from "./export/csv.ts";
import { buildExportFiles, zipFiles } from "./export/build-export.ts";
import { fetchAll } from "./export/fetch-all.ts";
import { planItemChanges } from "./aircraft-items.ts";
import { searchAirfields, normalize, shortName, nameIndex } from "./airfields.ts";
import { parseCsv, buildAirfields } from "../../scripts/data/build-airfields.mjs";
import { readFileSync as readFileForAirfields } from "node:fs";
import { parseFeedScope, feedEvents, feedCalendarName, feedFileName } from "./calendar-feed.ts";
import { resolveDowntimeRange, downtimeDayKeys, describePeriod, splitPeriods, periodsToShow, parseDowntimeReason, reasonLabel } from "./downtime.ts";
import { formatReminderDate, daysBetween, describeReminder, reminderAlerts, planReminderChanges } from "./personal-reminders.ts";
import { statusEntries, STATUS_FIELDS } from "./aircraft-status.ts";
import { unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";

let count = 0;
const eq = (got, want, label) => { assert.deepEqual(got, want, label); count++; };

// --- safeNextPath: email links may only send people to paths on our own site
for (const [input, want] of [
  ["/reset-password", "/reset-password"], ["/join/abc-123", "/join/abc-123"],
  [null, "/login"], [undefined, "/login"], ["", "/login"],
  ["//evil.com", "/login"], ["@evil.com", "/login"], ["https://evil.com", "/login"],
  ["/\\evil.com", "/login"], ["evil.com", "/login"], ["/ok\nSet-Cookie: x", "/login"],
]) eq(safeNextPath(input), want, `safeNextPath(${JSON.stringify(input)})`);

// --- pickGroupSlug: which group to open at sign-in
eq(pickGroupSlug(["a", "b", "c"], "b"), "b", "remembered group");
eq(pickGroupSlug(["a", "b", "c"], "zzz"), "a", "unknown remembered -> oldest");
eq(pickGroupSlug(["a", "b"], null), "a", "nothing remembered");
eq(pickGroupSlug([], "x"), null, "in no group");

// --- the paper conversion table (minutes -> decimal hours)
for (const [m, d] of Object.entries({ 0: 0, 5: 0.1, 10: 0.2, 15: 0.3, 20: 0.3, 25: 0.4, 30: 0.5, 35: 0.6, 40: 0.7, 45: 0.8, 50: 0.8, 55: 0.9, 60: 1, 72: 1.2, 90: 1.5, 96: 1.6 }))
  eq(minutesToDeci(Number(m)), d, `${m} min`);

// --- times
eq(timeToMinutes("09:10"), 550, "09:10");
eq(timeToMinutes("00:00"), 0, "midnight");
eq(timeToMinutes("23:59"), 1439, "23:59");
for (const bad of ["24:00", "9:10", "09:60", "", "ab:cd", "09:10:00", null]) eq(timeToMinutes(bad ?? ""), null, `bad time ${bad}`);

eq(dayOffsets(["09:10", "09:18", "10:30", "10:40"]), [0, 0, 0, 0], "same day");
eq(dayOffsets(["23:30", "23:40", "00:10", "00:20"]), [0, 0, 1, 1], "past midnight");
eq(dayOffsets(["23:50", "00:05", "00:40", "00:50"]), [0, 1, 1, 1], "past midnight early");
eq(dayOffsets(["09:10", "", "10:30", "10:40"]), null, "missing time");

eq(flightDurations(["09:10", "09:18", "10:30", "10:40"]), { flightMinutes: 72, blockMinutes: 90, flightDeci: 1.2, blockDeci: 1.5 }, "typical flight");
eq(flightDurations(["23:30", "23:40", "00:10", "00:20"]), { flightMinutes: 30, blockMinutes: 50, flightDeci: 0.5, blockDeci: 0.8 }, "flight across midnight");
eq(flightDurations(["09:10", "09:18", "10:30"]), null, "needs four times");

eq(formatDuration(72), "1:12", "1:12");
eq(formatDuration(5), "0:05", "0:05");
eq(formatDuration(600), "10:00", "10:00");
eq(formatDeci(1.2), "1.2", "1.2");
eq(formatDeci(3), "3.0", "3.0");

// --- UK clock times -> stored instants (summer = BST = UTC+1, winter = UTC)
eq(wallTimesToUtcIso("2026-10-04", ["09:10", "09:18", "10:30", "10:40"], [0, 0, 0, 0]),
  ["2026-10-04T08:10:00.000Z", "2026-10-04T08:18:00.000Z", "2026-10-04T09:30:00.000Z", "2026-10-04T09:40:00.000Z"], "BST day");
eq(wallTimesToUtcIso("2026-01-14", ["09:10", "09:18", "10:30", "10:40"], [0, 0, 0, 0]),
  ["2026-01-14T09:10:00.000Z", "2026-01-14T09:18:00.000Z", "2026-01-14T10:30:00.000Z", "2026-01-14T10:40:00.000Z"], "GMT day");
eq(wallTimesToUtcIso("2026-10-04", ["23:30", "23:40", "00:10", "00:20"], [0, 0, 1, 1]),
  ["2026-10-04T22:30:00.000Z", "2026-10-04T22:40:00.000Z", "2026-10-04T23:10:00.000Z", "2026-10-04T23:20:00.000Z"], "past midnight (BST)");
// Clocks go back on Sunday 25 Oct 2026 (01:00 UTC): 00:30 BST is 23:30Z the day before, 02:10 GMT is 02:10Z.
eq(wallTimesToUtcIso("2026-10-24", ["23:30", "23:40", "00:10", "00:20"], [0, 0, 1, 1]),
  ["2026-10-24T22:30:00.000Z", "2026-10-24T22:40:00.000Z", "2026-10-24T23:10:00.000Z", "2026-10-24T23:20:00.000Z"], "night before the clocks go back");
// --- the same four times typed in UTC (a flight abroad): taken exactly as typed, no time zone involved
eq(utcTimesToIso("2026-06-12", ["09:00", "09:10", "11:35", "11:45"], [0, 0, 0, 0]),
  ["2026-06-12T09:00:00.000Z", "2026-06-12T09:10:00.000Z", "2026-06-12T11:35:00.000Z", "2026-06-12T11:45:00.000Z"], "UTC times in summer are stored as typed");
eq(utcTimesToIso("2026-06-12", ["09:00", "09:10", "11:35", "11:45"], [0, 0, 0, 0]), wallTimesToUtcIso("2026-06-12", ["10:00", "10:10", "12:35", "12:45"], [0, 0, 0, 0]), "a summer flight typed in UTC is the same as typed in UK time an hour later");
eq(utcTimesToIso("2026-01-14", ["09:10", "09:18", "10:30", "10:40"], [0, 0, 0, 0]), wallTimesToUtcIso("2026-01-14", ["09:10", "09:18", "10:30", "10:40"], [0, 0, 0, 0]), "in winter UTC and UK time are the same");
eq(utcTimesToIso("2026-12-31", ["23:30", "23:40", "00:10", "00:20"], [0, 0, 1, 1]),
  ["2026-12-31T23:30:00.000Z", "2026-12-31T23:40:00.000Z", "2027-01-01T00:10:00.000Z", "2027-01-01T00:20:00.000Z"], "UTC times past midnight, across the new year");
eq(utcTimesToIso("2026-10-24", ["23:30", "23:40", "01:10", "01:20"], [0, 0, 1, 1]),
  ["2026-10-24T23:30:00.000Z", "2026-10-24T23:40:00.000Z", "2026-10-25T01:10:00.000Z", "2026-10-25T01:20:00.000Z"], "UTC is not affected by the night the UK clocks go back");
eq([formatTimeUtc("2026-06-12T09:05:00Z"), flightTime("2026-06-12T09:05:00Z", true), flightTime("2026-06-12T09:05:00Z", false), flightTime("2026-01-12T09:05:00Z", false)], ["09:05", "09:05", "10:05", "09:05"], "a time is shown as it was typed: UTC for a UTC entry, UK local otherwise");
eq(wallTimesToUtcIso("2026-10-25", ["09:00", "09:05", "10:00", "10:10"], [0, 0, 0, 0]),
  ["2026-10-25T09:00:00.000Z", "2026-10-25T09:05:00.000Z", "2026-10-25T10:00:00.000Z", "2026-10-25T10:10:00.000Z"], "morning after clocks went back (GMT)");

// --- running airframe totals (PDF and list)
const f = (flightDeci, o = {}) => ({ flightDeci, voided: false, checkLimitHours: 5892.9, ...o });
eq(runningTotals([f(1.2), f(0.8)], 5870.4), [{ total: 5871.6, toCheck: 21.3 }, { total: 5872.4, toCheck: 20.5 }], "adds up from the baseline");
eq(runningTotals([f(1.2), f(1, { voided: true }), f(0.8)], 5870.4), [{ total: 5871.6, toCheck: 21.3 }, { total: null, toCheck: null }, { total: 5872.4, toCheck: 20.5 }], "a voided flight does not count");
eq(runningTotals([f(1.2), f(0.8)], null), [{ total: null, toCheck: null }, { total: null, toCheck: null }], "no baseline: nothing shown");
eq(runningTotals([f(1.2, { checkLimitHours: null })], 5870.4), [{ total: 5871.6, toCheck: null }], "no limit then: no hours to check");
eq(runningTotals([f(1.2, { checkLimitHours: 5892.9 }), f(1.2, { checkLimitHours: 5992.9 })], 5870.4), [{ total: 5871.6, toCheck: 21.3 }, { total: 5872.8, toCheck: 120.1 }], "each flight uses the limit remembered at its time");
eq(runningTotals([f(1.2, { checkLimitHours: 5871 })], 5870.4), [{ total: 5871.6, toCheck: -0.6 }], "past the limit goes negative");
eq(runningTotals([], 5870.4), [], "empty");
eq(runningTotals([f(0.1), f(0.1), f(0.1)], 100), [{ total: 100.1, toCheck: 5792.8 }, { total: 100.2, toCheck: 5792.7 }, { total: 100.3, toCheck: 5792.6 }], "no floating point drift");

// --- money
for (const [pence, text] of [[0, "£0.00"], [5, "£0.05"], [100, "£1.00"], [12345, "£123.45"], [100000, "£1,000.00"], [123456789, "£1,234,567.89"], [-250, "-£2.50"]])
  eq(formatMoney(pence), text, `formatMoney(${pence})`);
for (const [input, pence] of [["12", 1200], ["12.5", 1250], ["12.50", 1250], ["12,50", 1250], ["12,5", 1250], ["£1,234.50", 123450], ["1 234,50", 123450], ["1,234", 123400], ["0", 0], ["0.05", 5], ["  7.00 ", 700], ["£65", 6500]])
  eq(parsePounds(input), pence, `parsePounds(${JSON.stringify(input)})`);
for (const bad of ["", "  ", ".5", "-5", "abc", "12.345", "12.5.1", "1e3", "£", "12,50,5", "99999999999999999999", "1.2.3"])
  eq(parsePounds(bad), null, `parsePounds(${JSON.stringify(bad)}) is refused`);
eq([shiftMonth("2026-10", 1), shiftMonth("2026-12", 1), shiftMonth("2027-01", -1), shiftMonth("2026-10", -12), shiftMonth("2026-03", -3), shiftMonth("2026-10", 0)], ["2026-11", "2027-01", "2026-12", "2025-10", "2025-12", "2026-10"], "stepping through months, across new year");
eq(formatHoursTenths(125), "12.5", "hours in tenths");
eq(formatHoursTenths(0), "0.0", "zero hours");

// --- the monthly cost statement (the database does the real work; this is its twin)
const flightOf = (id, who, name, tenths, order = id) => ({ id, date: "2026-10-06", from: "A", to: "B", chargedTo: who, chargedName: name, tenths, order });
const expenseOf = (id, who, name, pence, date = "2026-10-03") => ({ id, date, description: "Fuel away", paidBy: who, paidByName: name, pence });
const inputOf = (o = {}) => ({
  month: "2026-10-01",
  rates: { feePence: 12000, hourlyPence: 6500, missing: false },
  ownRates: [],
  members: [{ userId: "a", name: "Alice" }, { userId: "b", name: "Bob" }, { userId: "c", name: "Cara" }],
  flights: [flightOf("f1", "b", "Bob", 15), flightOf("f2", "c", "Cara", 17)],
  expenses: [],
  viewer: { userId: "a", isAdmin: true },
  ...o,
});
const row = (s, id) => s.members.find((m) => m.user_id === id);
// The billing basis: which hours the statement bills (the caller supplies the chosen time per flight).
{
  eq([parseBillingBasis("flight"), parseBillingBasis("block"), parseBillingBasis(undefined), parseBillingBasis("junk"), parseBillingBasis(null)], ["flight", "block", "block", "block", "block"], "anything but 'flight' is block time");
  eq([basisHoursName("block"), basisHoursName("flight")], ["block hours", "flight hours"], "the hours are named after the basis");
  eq([basisExplanation("block").startsWith("Block time"), basisExplanation("flight").startsWith("Flight time")], [true, true], "...and explained");
  eq(computeStatement(inputOf()).billing_basis, "block", "a statement with no basis given is block time");
  const flight = computeStatement(inputOf({ billingBasis: "flight", flights: [flightOf("f1", "b", "Bob", 12), flightOf("f2", "c", "Cara", 14)] }));
  eq([flight.billing_basis, row(flight, "b").hours_tenths, row(flight, "b").hourly_pence, row(flight, "c").hourly_pence], ["flight", 12, 7800, 9100], "billing by flight time charges the (shorter) flight hours");
  const stmt = (basis, snapshotBasis) => ({ ...computeStatement(inputOf({ billingBasis: basis })), billing_basis: snapshotBasis, closed: null, payments: [], can_close: false, drift: [] });
  const ctx = { groupName: "G", registration: "G-X", month: "2026-10", thisMonth: "2026-11", printedAt: "x" };
  const pdfOf = (st) => statementPdfInput(st, st.members, ctx, false);
  eq(pdfOf(stmt("flight", "flight")).people[1].flyingLabel, "Flying: 1.5 flight hours at £65.00 an hour", "the statement says flight hours when billed by flight time");
  eq(pdfOf(stmt("block", "block")).people[1].flyingLabel, "Flying: 1.5 block hours at £65.00 an hour", "...and block hours otherwise");
  eq(pdfOf(stmt("block", undefined)).people[1].flyingLabel.includes("block hours"), true, "a statement saved before the choice existed is block time");
  eq([pdfOf(stmt("flight", "flight")).footnote.startsWith("Flight time runs from airborne to landed"), pdfOf(stmt("block", "block")).footnote.startsWith("Block time runs from brakes off")], [true, true], "the PDF footnote follows the basis");
}
{
  const s = computeStatement(inputOf());
  eq(s.members.map((m) => [m.name, m.fixed_pence, m.hourly_pence, m.credit_pence, m.total_pence]),
    [["Alice", 12000, 0, 0, 12000], ["Bob", 12000, 9750, 0, 21750], ["Cara", 12000, 11050, 0, 23050]], "the worked example: fixed share + hours x group rate");
  eq([s.hours_tenths, s.credits_pence], [32, 0], "month totals");
  eq(Object.keys(s).includes("fuel_pence") || Object.keys(s.members[0]).includes("fuel_pence"), false, "no leftover fuel fields");
  eq([s.closed, s.can_close, s.drift], [null, false, []], "the live calculation leaves closing to its caller");
  eq(s.flights.map((f) => [f.user_id, f.hours_tenths, f.pence]), [["b", 15, 9750], ["c", 17, 11050]], "flights with their charge");
  eq(s.members.map((m) => m.custom_rates), [false, false, false], "nobody has their own rates");
}
{
  const s = computeStatement(inputOf({ viewer: { userId: "b", isAdmin: false } }));
  eq([s.is_admin, s.members.map((m) => m.name), s.flights.map((f) => f.user_id)], [false, ["Bob"], ["b"]], "a member sees only their own statement and flights");
  eq(s.hours_tenths, 32, "...with the month's hours");
}
{
  // Own rates: Bob owns no share (no fixed costs) but pays more per hour; Cara only has a different fixed share.
  const s = computeStatement(inputOf({ ownRates: [{ userId: "b", feePence: 0, hourlyPence: 9000 }, { userId: "c", feePence: 5000, hourlyPence: null }] }));
  eq([row(s, "b").fixed_pence, row(s, "b").hourly_pence, row(s, "b").total_pence, row(s, "b").custom_rates], [0, 13500, 13500, true], "own rates: no fixed share (0), higher hourly rate");
  eq([row(s, "c").fixed_pence, row(s, "c").hourly_pence, row(s, "c").hourly_rate_pence, row(s, "c").custom_rates], [5000, 11050, 6500, true], "an empty part follows the group's rate");
  eq([row(s, "a").fixed_pence, row(s, "a").custom_rates], [12000, false], "everyone else on the group rate");
  eq(s.flights.map((f) => f.pence), [13500, 11050], "flights are charged at the pilot's own rate");
  const t = computeStatement(inputOf({ ownRates: [{ userId: "b", feePence: null, hourlyPence: null }] }));
  eq(row(t, "b").custom_rates, false, "an own-rate row with nothing set is not custom");
}
{
  // Expenses are credited to the member who paid.
  const s = computeStatement(inputOf({ expenses: [expenseOf("e1", "b", "Bob", 8000), expenseOf("e2", "b", "Bob", 1250, "2026-10-05")] }));
  eq([row(s, "b").credit_pence, row(s, "b").total_pence, s.credits_pence], [9250, 21750 - 9250, 9250], "expenses reduce the member's total");
  eq(s.expenses.map((e) => e.id), ["e1", "e2"], "expenses listed by date");
  const own = computeStatement(inputOf({ viewer: { userId: "c", isAdmin: false }, expenses: [expenseOf("e1", "b", "Bob", 8000)] }));
  eq([own.expenses.length, own.credits_pence], [0, 8000], "a member does not see others' expenses, but the month's total counts them");
}
{
  // Expenses bigger than the bill: the total goes negative (a credit to the member).
  const s = computeStatement(inputOf({ flights: [], expenses: [expenseOf("e1", "a", "Alice", 50000)] }));
  eq(row(s, "a").total_pence, 12000 - 50000, "a negative total means money owed to the member");
}
{
  const s = computeStatement(inputOf({ flights: [flightOf("f1", "x", "Visitor", 10), flightOf("f2", "b", "Bob", 10)], expenses: [expenseOf("e1", "y", "Gone", 500)] }));
  eq(s.members.map((m) => [m.name, m.is_member, m.fixed_pence, m.total_pence]), [["Alice", true, 12000, 12000], ["Bob", true, 12000, 18500], ["Gone", false, 0, -500], ["Cara", true, 12000, 12000], ["Visitor", false, 0, 6500]].sort((p, q) => (p[0] < q[0] ? -1 : 1)), "someone charged or paid who is not a member pays no fixed share");
}
{
  const s = computeStatement(inputOf({ rates: { feePence: 0, hourlyPence: 6505, missing: false }, flights: [flightOf("f1", "b", "Bob", 1), flightOf("f2", "b", "Bob", 2)] }));
  eq([s.flights.map((f) => f.pence), row(s, "b").hourly_pence], [[651, 1301], 1952], "each flight rounded half up to a penny; the member's total is their sum");
}
eq(computeStatement(inputOf({ rates: { feePence: 0, hourlyPence: 0, missing: true } })).rates, { fee_pence: 0, hourly_pence: 0, missing: true }, "missing rates are flagged");

// --- months for the PDF picker
eq(formatMonthKey("2026-10"), "October 2026", "month label");
eq(formatMonthKey("2027-01"), "January 2027", "January label");
eq(monthKeysDescending("2026-08", "2026-10"), ["2026-10", "2026-09", "2026-08"], "three months");
eq(monthKeysDescending("2025-11", "2026-02"), ["2026-02", "2026-01", "2025-12", "2025-11"], "across new year");
eq(monthKeysDescending("2026-10", "2026-10"), ["2026-10"], "single month");
eq(monthKeysDescending("2027-05", "2026-10"), ["2026-10"], "first after last falls back to last");
eq(monthKeysDescending("1900-01", "2026-10").length, 120, "capped");

// --- the PDF: A4 landscape, grows pages, survives characters the font lacks
const sample = (i, o = {}) => ({
  date: "04 Oct", from: "EGLM", to: "EGLM", category: "PV", captain: `Pilot ${i}`,
  fuelLeft: "24.0", fuelRight: "23.5", fuelTotal: "47.5", oil: "7",
  brakesOff: "09:10", airborne: "09:18", landed: "10:30", brakesOn: "10:40",
  defects: "", voided: false, ...o,
});
const pdfInput = (rows) => ({ groupName: "G-BBFD Syndicate", registration: "G-BBFD", aircraftType: "PA28R 200-II", monthLabel: "October 2026", printedAt: "6 Oct 2026, 14:05", rows });
const open = async (rows) => PDFDocument.load(await buildFlightLogPdf(pdfInput(rows)));
{
  // The airfield names under the table, and the note about UTC times.
  const withNames = await PDFDocument.load(await buildFlightLogPdf({ ...pdfInput([sample(1)]), airfields: ["EGLM White Waltham", "LFAT Le Touquet-Côte d'Opale"], hasUtcTimes: true }));
  eq(withNames.getPageCount(), 1, "the airfield names and the UTC note fit under a short log");
  const fullPage = Array.from({ length: 19 }, (_, i) => sample(i + 1));
  const plain = (await open(fullPage)).getPageCount();
  const manyNames = await PDFDocument.load(await buildFlightLogPdf({ ...pdfInput(fullPage), airfields: Array.from({ length: 400 }, (_, i) => `E${String(i).padStart(3, "0")} Some Long Airfield Name ${i}`) }));
  eq(manyNames.getPageCount() > plain, true, "a long list of names never overprints the table: it goes on a page of its own when the last one is full");
}
const onePage = await open([sample(1)]);
eq(onePage.getPageCount(), 1, "one flight -> one page");
eq([Math.round(onePage.getPage(0).getWidth()), Math.round(onePage.getPage(0).getHeight())], [842, 595], "A4 landscape");
eq((await open([])).getPageCount(), 1, "empty month -> one page");
const many = await open(Array.from({ length: 60 }, (_, i) => sample(i)));
eq(many.getPageCount() > 1, true, "60 flights -> several pages");
const odd = await open([sample(1, { captain: "Zoë Müller 😀 ł 漢字", defects: "tab\there → arrow … ellipsis \u0000 nul" , voided: true})]);
eq(odd.getPageCount(), 1, "characters the font lacks do not break the PDF");
const longNote = await open([sample(1, { defects: "word ".repeat(600) })]);
eq(longNote.getPageCount(), 1, "a very long defect note stays on one page");
const manyBreaks = await open([sample(1, { defects: "x\n".repeat(1000) }), sample(2)]);
eq(manyBreaks.getPageCount() <= 2, true, "a note of a thousand line breaks cannot run off the page");

// --- the cost statement PDF: A4 portrait, one statement per member, grows pages
const person = (name, flightCount = 3, o = {}) => ({
  name, notAMember: false, fixedLabel: "Fixed monthly share", fixed: "£120.00",
  flyingLabel: `Flying: ${flightCount} block hours at £65.00 an hour`, flying: `£${flightCount * 65}.00`,
  flights: Array.from({ length: flightCount }, (_, i) => ({ date: `Thu ${i + 1} Oct`, route: "EGLM to EGTK", hours: "1.0", charge: "£65.00" })),
  expenses: [], expensesTotal: "", totalLabel: "Total for October 2026", total: `£${120 + flightCount * 65}.00`, note: "", ...o,
});
const stmtInput = (people, o = {}) => ({ groupName: "G-BBFD Syndicate", registration: "G-BBFD", monthLabel: "October 2026", printedAt: "8 Oct 2026, 14:05", closed: true, status: "Final. Closed on 2 Nov 2026 by Alex.", people, ...o });
const stmtPages = async (input) => (await PDFDocument.load(await buildStatementPdf(input))).getPageCount();
{
  const one = await PDFDocument.load(await buildStatementPdf(stmtInput([person("Bob")])));
  eq([one.getPageCount(), Math.round(one.getPage(0).getWidth()), Math.round(one.getPage(0).getHeight())], [1, 595, 842], "a statement is one A4 portrait page");
  eq(await stmtPages(stmtInput([person("Bob", 120)])), 3, "a month with 120 flights runs onto more pages (120 lines of 12pt about 3 pages)");
  eq(await stmtPages(stmtInput([person("Alex"), person("Bob"), person("Cara")])), 3, "one page per member");
  const summary = { rows: [{ name: "Alex", hours: "6.7", fixed: "£120.00", flying: "£435.50", expenses: "£0.00", total: "£555.50" }], totals: { name: "To collect", hours: "6.7", fixed: "£120.00", flying: "£435.50", expenses: "£0.00", total: "£555.50" } };
  eq(await stmtPages(stmtInput([person("Alex"), person("Bob")], { summary })), 3, "the everyone download starts with a summary page");
  const many = { ...summary, rows: Array.from({ length: 90 }, (_, i) => ({ ...summary.rows[0], name: `Member ${i}` })) };
  eq((await stmtPages(stmtInput([], { summary: many }))) > 1, true, "a long summary table runs onto a second page");
  eq(await stmtPages(stmtInput([person("Zoë 🙂 Müller", 2, { expenses: [{ date: "Sat 3 Oct", description: "Fuel at Sywell — très cher ✈ " + "x".repeat(300), amount: "-£184.00" }], expensesTotal: "-£184.00", note: "Your own rates apply: £0.00 a month and £90.00 an hour." })], { closed: false, status: "Provisional: the month is still running, so these figures can still change." })), 1, "characters the font lacks and very long text do not break the statement");
  eq(await stmtPages(stmtInput([person("Bob", 0)])), 1, "a month with no flights is fine");
  eq(await stmtPages(stmtInput([person("Bob", 3, { payments: [{ date: "Sat 5 Sep", note: "Bank transfer", amount: "-£100.00" }, { date: "Sun 20 Sep", note: "", amount: "-£95.00" }], paymentsTotal: "-£195.00", balanceLabel: "Settled", balance: "£0.00" })])), 1, "a statement with payments received still fits");
  eq(await stmtPages(stmtInput([person("Bob", 120, { payments: [{ date: "Sat 5 Sep", note: "x", amount: "-£1.00" }], paymentsTotal: "-£1.00", balanceLabel: "Still to pay", balance: "£1.00" })])), 3, "...and a long one still paginates with payments at the end");
}

// --- the calendar subscription file (iCalendar)
const yes = (cond, label) => eq(Boolean(cond), true, label);
eq(icsTime("2026-10-10T07:00:00.000Z"), "20261010T070000Z", "times are written in UTC");
eq(icsTime("2026-10-10T08:00:00+01:00"), "20261010T070000Z", "a time with an offset is converted to UTC");
eq(icsText("Fly-out; lunch, then home\\ back\nline two"), "Fly-out\\; lunch\\, then home\\\\ back\\nline two", "semicolons, commas, backslashes and line breaks are escaped");
eq(foldLine("short"), "short", "a short line is left alone");
{
  const long = "SUMMARY:" + "a".repeat(200);
  const folded = foldLine(long);
  const lines = folded.split("\r\n");
  eq(lines.every((l) => new TextEncoder().encode(l).length <= 75), true, "folded lines are at most 75 octets");
  eq(lines.slice(1).every((l) => l.startsWith(" ")), true, "continuation lines start with a space");
  eq(lines.map((l, i) => (i ? l.slice(1) : l)).join(""), long, "unfolding gives the original");
  const accents = "DESCRIPTION:" + "é✈".repeat(60);
  const f2 = foldLine(accents).split("\r\n");
  eq(f2.map((l, i) => (i ? l.slice(1) : l)).join(""), accents, "folding never splits a multi-byte character");
  eq(f2.every((l) => new TextEncoder().encode(l).length <= 75), true, "...and still respects the byte limit");
}
{
  const ics = buildIcs({
    name: "Demo Flying Group bookings",
    events: [
      { uid: "booking-1@blocktime.group", start: "2026-10-10T07:00:00Z", end: "2026-10-10T11:00:00Z", summary: "G-DEMO: You", description: "Your booking\nNote: Fly-out lunch, then home", url: "https://blocktime.group/demo/calendar?view=list", stamp: "2026-10-01T09:00:00Z" },
      { uid: "booking-2@blocktime.group", start: "2026-10-12T07:00:00Z", end: "2026-10-12T09:00:00Z", summary: "G-DEMO: Sam", stamp: "2026-10-02T09:00:00Z" },
    ],
  });
  yes(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") && ics.endsWith("END:VCALENDAR\r\n"), "a calendar with the required wrapper, CRLF line ends");
  eq(ics.split("BEGIN:VEVENT").length - 1, 2, "one event per booking");
  yes(ics.includes("UID:booking-1@blocktime.group") && ics.includes("DTSTART:20261010T070000Z") && ics.includes("DTEND:20261010T110000Z") && ics.includes("SUMMARY:G-DEMO: You"), "uid, start, end and summary");
  yes(ics.includes("DESCRIPTION:Your booking\\nNote: Fly-out lunch\\, then home"), "the description is escaped");
  yes(ics.includes("X-WR-CALNAME:Demo Flying Group bookings") && ics.includes("REFRESH-INTERVAL;VALUE=DURATION:PT1H"), "a name and a hint to refresh hourly");
  yes(!ics.includes("\n\n") && ics.split("\r\n").every((l) => !l.includes("\n")), "no stray line breaks inside lines");
  eq(buildIcs({ name: "Empty", events: [] }).includes("BEGIN:VEVENT"), false, "no bookings is a valid, empty calendar");
}

// --- the initials in the round account button
eq([initialsOf("Alex Brown"), initialsOf("alex brown"), initialsOf("Alex"), initialsOf("  Mary Jane Watson  "), initialsOf("Émile Zola")], ["AB", "AB", "A", "MW", "ÉZ"], "first and last word, capitalised");
eq([initialsOf(null, "henning@example.com"), initialsOf("", "pilot@example.com"), initialsOf(undefined, undefined), initialsOf("   ", "")], ["H", "P", "?", "?"], "with no name the email's first letter, else a question mark");
eq(initialsOf("Zoë 🙂"), "Z🙂", "an emoji counts as one letter, not half a character");

// --- the document store's helpers
eq([extensionOf("Report.PDF"), extensionOf("photo.jpeg"), extensionOf("noext"), extensionOf("archive.tar.gz")], ["pdf", "jpeg", "", "gz"], "file extensions");
eq([contentTypeOf({ name: "a.pdf", type: "application/pdf" }), contentTypeOf({ name: "IMG_1.HEIC", type: "" }), contentTypeOf({ name: "x.docx", type: "" }), contentTypeOf({ name: "evil.exe", type: "application/x-msdownload" }), contentTypeOf({ name: "x.svg", type: "image/svg+xml" }), contentTypeOf({ name: "x.html", type: "text/html" })], ["application/pdf", "image/heic", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", null, null, null], "the type of a file: its own, from the extension when the phone gives none, and never programs, SVG or HTML");
eq([checkFile({ name: "a.pdf", type: "application/pdf", size: 1000 }), checkFile({ name: "a.pdf", type: "application/pdf", size: MAX_FILE_BYTES + 1 })?.includes("too large"), checkFile({ name: "a.pdf", type: "application/pdf", size: 0 }), checkFile({ name: "a.exe", type: "", size: 10 })?.includes("isn't allowed")], [null, true, "That file is empty.", true], "files are checked: size, empty, kind");
eq([checkFile({ name: "p.jpg", type: "image/jpeg", size: 15 * 1024 * 1024 }), checkFile({ name: "p.jpg", type: "image/jpeg", size: 50 * 1024 * 1024 })?.includes("too large")], [null, true], "a big phone photo is fine (it is shrunk), an enormous one is not");
eq([storagePath("g1", "abc", "image/jpeg"), storagePath("g1", "abc", "application/pdf"), storagePath("g1", "abc", "text/csv")], ["g1/abc.jpg", "g1/abc.pdf", "g1/abc.csv"], "the stored name is an id with a safe extension, one folder deep");
eq([formatBytes(900), formatBytes(2048), formatBytes(1536 * 1024), formatBytes(25 * 1024 * 1024)], ["900 B", "2 KB", "1.5 MB", "25 MB"], "sizes in plain words");
eq([titleFromFileName("cert_2026  final.pdf"), titleFromFileName("IMG_4812.JPG"), titleFromFileName("x".repeat(300) + ".pdf").length], ["cert 2026 final", "IMG 4812", 120], "a suggested title from the file name");
eq([typeBadge("application/pdf"), typeBadge("image/jpeg"), typeBadge("image/heic"), typeBadge("application/vnd.ms-excel"), typeBadge("text/csv")], ["PDF", "JPG", "IMG", "XLS", "CSV"], "type badges");
eq([scaledSize(4000, 3000), scaledSize(3000, 4000), scaledSize(1200, 800), scaledSize(2400, 2400)], [{ width: 2400, height: 1800 }, { width: 1800, height: 2400 }, { width: 1200, height: 800 }, { width: 2400, height: 2400 }], "photos are shrunk to at most 2400 pixels, same shape, never enlarged");
eq([opensInBrowser("application/pdf"), opensInBrowser("image/png"), opensInBrowser("image/heic"), opensInBrowser("text/csv")], [true, true, false, false], "what opens in the browser and what downloads");

// --- the feedback email
eq([describeDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1 | home-screen app"), describeDevice("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36"), describeDevice("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15"), describeDevice("")], ["iPhone, Safari, home-screen app", "Android, Chrome", "Mac, Safari", "unknown device, unknown browser"], "the device in plain words");
{
  const input = { category: "bug", message: "The  calendar<script>alert(1)</script>\nshows  the wrong day", name: "Alex", email: "alex@example.test", groupName: "G-BBFD Syndicate", groupSlug: "g-bbfd", page: "/g-bbfd/calendar", userAgent: "Mozilla/5.0 (iPhone) Safari/604", sentAt: new Date("2026-10-22T09:30:00Z") };
  const mail = buildFeedbackEmail(input, "https://blocktime.group/");
  eq(mail.subject, "[Blocktime] Bug: The calendar<script>alert(1)</script> shows the wrong day", "the subject says the type and starts with the message, on one line");
  yes(mail.text.includes("From: Alex <alex@example.test>") && mail.text.includes("Group: G-BBFD Syndicate (g-bbfd)") && mail.text.includes("Page: https://blocktime.group/g-bbfd/calendar") && mail.text.includes("Device: iPhone, Safari") && mail.text.includes("Sent: 2026-10-22 09:30 UTC"), "the text has who, group, page, device and time");
  yes(mail.text.startsWith("The  calendar<script>"), "the message comes first, as typed");
  yes(!mail.html.includes("<script>") && mail.html.includes("&lt;script&gt;"), "anything typed is escaped in the html");
  yes(!buildFeedbackEmail({ ...input, name: "A\nBcc: x@y.z", message: "m\nBcc: x@y.z" }, "https://blocktime.group").subject.includes("\n"), "a line break cannot add email headers through the subject");
  const long = buildFeedbackEmail({ ...input, message: "word ".repeat(100) }, "https://blocktime.group");
  yes(long.subject.length < 90 && long.subject.endsWith("..."), "a long message is shortened in the subject");
  eq(FEEDBACK_CATEGORIES.map((c) => c.key), ["bug", "idea", "other"], "the kinds of message");
  eq([buildFeedbackEmail({ ...input, category: "idea" }, "https://x.test").subject.startsWith("[Blocktime] Idea:"), buildFeedbackEmail({ ...input, category: "other" }, "https://x.test").subject.startsWith("[Blocktime] Feedback:")], [true, true], "ideas and other messages are labelled too");
}

// --- Sentry scrubber: error reports carry no people and no secret links
{
  const hex = "a".repeat(64);
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV";
  eq(scrubUrl(`https://blocktime.group/cal/${hex}.ics?x=1`), "https://blocktime.group/cal/[removed]", "the calendar link secret is removed");
  eq(scrubUrl("https://blocktime.group/join/3f2b8c1e-aaaa-bbbb-cccc-123456789abc"), "https://blocktime.group/join/[removed]", "the invitation id is removed");
  eq(scrubUrl("https://blocktime.group/g-bbfd/calendar?month=2026-10#top"), "https://blocktime.group/g-bbfd/calendar", "query string and fragment are dropped");
  eq(scrubUrl("https://abc.supabase.co/storage/v1/object/sign/documents/GROUP/file.pdf?token=zzz"), "https://abc.supabase.co/storage/v1/object/sign/[removed]", "signed file links are removed");
  eq(scrubText(`mail alex@example.test failed with ${jwt}`), "mail [email] failed with [token]", "emails and tokens in text");
  eq(scrubText(`key ${hex} and id 3f2b8c1e-aaaa-bbbb-cccc-123456789abc`), "key [token] and id [id]", "long hex and ids in text");
  eq(scrubText("Bearer abcdefghijklmnop1234"), "Bearer [token]", "bearer headers in text");
  eq(scrubText("failed ?token=abc123&x=1"), "failed ?token=[removed]&x=1", "secret parameters in text");
  const event = scrubEvent({
    user: { email: "a@b.test", ip_address: "1.2.3.4" }, server_name: "host", extra: { body: "secret" },
    request: { url: `https://blocktime.group/cal/${hex}.ics?x=1`, method: "GET", headers: { cookie: "sb=1" }, cookies: { sb: "1" }, data: { name: "Alex" }, query_string: "x=1" },
    message: "Problem for alex@example.test", transaction: `GET /cal/${hex}.ics`,
    exception: { values: [{ type: "Error", value: "bad row for alex@example.test", stacktrace: { frames: [{ filename: "app.js" }] } }] },
    breadcrumbs: [{ category: "ui.input", message: "typed" }, { category: "fetch", data: { url: `https://x.test/cal/${hex}.ics?a=b`, method: "GET" } }],
    contexts: { request: { x: 1 }, runtime: { name: "node" }, nextjs: { request_path: `/cal/${hex}.ics?email=alex%40example.test&token=abc` } }, tags: { who: "alex@example.test" },
  });
  eq([event.user, event.server_name, event.extra], [undefined, undefined, undefined], "no user, host name or extras");
  eq(event.request, { url: "https://blocktime.group/cal/[removed]", method: "GET" }, "the request keeps only a scrubbed address and the method");
  eq([event.message, event.transaction], ["Problem for [email]", "GET /cal/[removed]"], "message and transaction name are scrubbed");
  eq(event.exception.values[0].value, "bad row for [email]", "exception text is scrubbed");
  eq(event.exception.values[0].stacktrace.frames[0].filename, "app.js", "the stack trace is kept");
  eq(event.breadcrumbs, [{ category: "fetch", data: { url: "https://x.test/cal/[removed]", method: "GET" } }], "typing breadcrumbs dropped, addresses scrubbed");
  eq([event.contexts, event.tags], [{ runtime: { name: "node" }, nextjs: { request_path: "/cal/[removed]" } }, { who: "[email]" }], "request and user contexts dropped, the requested path scrubbed, tags scrubbed");
  eq(scrubBreadcrumb({ category: "ui.input" }), null, "input breadcrumbs are dropped");
  eq(JSON.stringify(event).includes(hex) || JSON.stringify(event).includes("example.test"), false, "no secret or email anywhere in the report");
}

// --- entitlements: may this group write right now? (the rules are in docs/entitlements.md)
{
  const now = new Date("2026-12-10T12:00:00Z");
  const on = { billingEnforcementEnabled: true, graceDays: 14 };
  const off = { billingEnforcementEnabled: false, graceDays: 14 };
  const base = { plan: "standard", billingStatus: "active", trialEndsAt: null, paidUntil: null, priceLockedUntil: null };
  const run = (changes, settings = on) => computeMode({ ...base, ...changes }, settings, now);
  const is = (changes, mode, reason, settings = on) => { const r = run(changes, settings); return [r.mode, r.reasons[0]]; };

  eq(ukDate(new Date("2026-06-30T23:30:00Z")), "2026-07-01", "a late evening in UTC is already the next day in the UK in summer");
  eq(ukDate(new Date("2026-12-31T23:30:00Z")), "2026-12-31", "...but not in winter");
  eq([addDays("2026-12-31", 1), addDays("2026-03-01", -1), addDays("2028-02-28", 1)], ["2027-01-01", "2026-02-28", "2028-02-29"], "adding days across month, year and leap day");

  eq(is({ billingStatus: "cancelled", paidUntil: "2020-01-01" }, "", "", off), ["full", "enforcement_off"], "with enforcement off nothing is ever blocked");
  eq(is({ plan: "complimentary", billingStatus: "cancelled" }), ["full", "complimentary"], "a complimentary group is never blocked");
  eq(is({ plan: "founding", billingStatus: "past_due", priceLockedUntil: "2026-12-10" }), ["full", "price_locked"], "a founding group is safe up to and including the last day of its price lock");
  eq(is({ plan: "founding", billingStatus: "past_due", priceLockedUntil: "2026-12-09" }), ["read_only", "payment_overdue"], "...but not after it");
  eq(is({ plan: "standard", billingStatus: "past_due", priceLockedUntil: "2027-12-31" }), ["read_only", "payment_overdue"], "a price lock only protects founding groups");
  eq(is({ billingStatus: "none" }), ["full", "not_billed"], "a group that is not billed is never blocked (the free beta)");
  eq(is({ billingStatus: "cancelled" }), ["read_only", "cancelled"], "a cancelled group is read-only");

  eq([is({ paidUntil: "2026-12-10" }), is({ paidUntil: "2026-12-09" })], [["full", "paid"], ["full", "paid_grace_period"]], "paid up to today is fine, and a day late is inside the grace period");
  eq([is({ paidUntil: "2026-11-26" }), is({ paidUntil: "2026-11-25" })], [["full", "paid_grace_period"], ["read_only", "payment_overdue"]], "the grace period is 14 days: the last day inside, the first day outside");
  eq(is({ paidUntil: "2026-11-25" }, "", "", { billingEnforcementEnabled: true, graceDays: 15 }), ["full", "paid_grace_period"], "a longer grace period from the settings is respected");
  eq(is({ paidUntil: "2026-12-09" }, "", "", { billingEnforcementEnabled: true, graceDays: 0 }), ["read_only", "payment_overdue"], "no grace period: the day after is out");
  eq([is({ paidUntil: "2026-11-25" }, "", "", { billingEnforcementEnabled: true, graceDays: -1 }), is({ paidUntil: "2026-11-25" }, "", "", { billingEnforcementEnabled: true, graceDays: 1.5 })], [["read_only", "payment_overdue"], ["read_only", "payment_overdue"]], "a nonsense grace period falls back to 14 days");

  eq([is({ billingStatus: "trial", trialEndsAt: "2026-12-31T00:00:00Z" }), is({ billingStatus: "trial", trialEndsAt: "2026-12-05T10:00:00Z" })], [["full", "trial"], ["full", "trial_grace_period"]], "a running trial, and one that just ended, are fine");
  eq([is({ billingStatus: "trial", trialEndsAt: "2026-11-26T10:00:00Z" }), is({ billingStatus: "trial", trialEndsAt: "2026-11-25T10:00:00Z" })], [["full", "trial_grace_period"], ["read_only", "trial_ended"]], "a trial that ended: the last day inside the grace period, the first day outside");
  eq(is({ billingStatus: "trial", trialEndsAt: "2026-11-01T10:00:00Z", paidUntil: "2027-01-31" }), ["full", "paid"], "a trial that ended but was paid for is fine");
  eq(is({ billingStatus: "trial" }), ["full", "trial_without_end_date"], "a trial with no end date is not guessed at");
  eq(is({ billingStatus: "trial", trialEndsAt: "2026-06-30T23:30:00Z" }, "", "", { billingEnforcementEnabled: true, graceDays: 0 }), ["read_only", "trial_ended"], "trial days are UK days");
  eq([is({ billingStatus: "active" }), is({ billingStatus: "active", paidUntil: "2026-01-01" })], [["full", "active_without_end_date"], ["read_only", "payment_overdue"]], "active with no end date is fine; with an old one it is overdue");
  eq([is({ billingStatus: "past_due" }), is({ billingStatus: "past_due", paidUntil: "2027-01-01" })], [["read_only", "payment_overdue"], ["full", "paid"]], "past due is read-only unless a paid-until date still covers it");
  eq([is({ paidUntil: "next week" }), is({ trialEndsAt: "soon" }), is({ priceLockedUntil: "2026-02-30" }), is({ paidUntil: "2026-1-5" })], Array(4).fill(["full", "unreadable_date"]), "a date that cannot be read never blocks");
  eq(run({ plan: "founding", billingStatus: "none" }).limits, { maxMembers: null, maxAircraft: null }, "every plan is unlimited until the numbers are decided");

  // Made-up limits, to test the helpers and that each plan gets its own.
  const defs = { founding: { name: "F", maxMembers: 5, maxAircraft: 1 }, standard: { name: "S", maxMembers: 10, maxAircraft: 2 }, complimentary: { name: "C", maxMembers: null, maxAircraft: null } };
  const lim = (plan) => computeMode({ ...base, plan }, on, now, defs).limits;
  eq([lim("founding"), lim("standard"), lim("complimentary")], [{ maxMembers: 5, maxAircraft: 1 }, { maxMembers: 10, maxAircraft: 2 }, { maxMembers: null, maxAircraft: null }], "each plan carries its own limits");
  eq([memberLimitReached(lim("founding"), 4), memberLimitReached(lim("founding"), 5), memberLimitReached(lim("complimentary"), 9999)], [false, true, false], "the member limit: room for the fifth, not the sixth; null is unlimited");
  eq([aircraftLimitReached(lim("founding"), 0), aircraftLimitReached(lim("founding"), 1), aircraftLimitReached(lim("complimentary"), 50)], [false, true, false], "the aircraft limit works the same way");

  // From the database's answer to a result. Anything odd allows the write.
  const answer = (plan, settings = { billing_enforcement_enabled: true, grace_period_days: 14 }) => ({ result: "ok", plan, settings });
  const overdue = { plan: "standard", billing_status: "active", trial_ends_at: null, paid_until: "2026-01-01", price_locked_until: null };
  const ev = (a) => { const r = evaluateEntitlements(a, now); return [r.mode, r.reasons[0]]; };
  eq(ev(answer(overdue)), ["read_only", "payment_overdue"], "the database's answer, with enforcement on, is evaluated");
  eq(ev(answer(overdue, { billing_enforcement_enabled: false })), ["full", "enforcement_off"], "...and with enforcement off, allowed");
  eq([ev(answer(overdue, {})), ev(answer(overdue, { billing_enforcement_enabled: "true" })), ev(answer(overdue, { billing_enforcement_enabled: 1 })), ev({ ...answer(overdue), settings: null })], Array(4).fill(["full", "enforcement_off"]), "enforcement is on only for a real true; missing settings mean off");
  eq(ev(answer(overdue, { billing_enforcement_enabled: true })), ["read_only", "payment_overdue"], "a missing grace period falls back to the default");
  eq([ev(null), ev(undefined), ev("x"), ev([]), ev({ result: "not_allowed" }), ev({ result: "ok" })].slice(0, 5), Array(5).fill(["full", "unavailable"]), "no answer, a wrong answer or a refusal allows the write");
  eq([ev(answer(null)), ev({ result: "ok", plan: undefined })], Array(2).fill(["full", "no_plan_row"]), "a group with no plan row is allowed everything");
  eq([ev(answer({ ...overdue, plan: "platinum" })), ev(answer({ ...overdue, billing_status: "paid" })), ev(answer("standard")), ev(answer([]))], Array(4).fill(["full", "unknown_plan"]), "an unknown plan or status allows the write");
  eq([ev(answer({ ...overdue, paid_until: 20260101 })), ev(answer({ ...overdue, trial_ends_at: {} }))], Array(2).fill(["full", "unreadable_date"]), "dates of the wrong kind allow the write");
  eq(PLAN_DEFINITIONS.founding.name, "Founding group", "the plan names live in one table");
}

// --- platform admin page: summary, search/sort/filter, and the plan form
{
  const now = new Date("2026-12-10T12:00:00Z");
  const mk = (id, name, over = {}) => ({
    group_id: id, slug: name.toLowerCase().replace(/ /g, "-"), name, created_at: "2026-10-01T09:00:00+00:00", aircraft_count: 1, member_count: 3,
    admins: [{ name: "Alice", email: "alice@example.test" }], last_activity: null, plan: "founding", billing_status: "none", cohort: "founding-2026",
    trial_ends_at: null, paid_until: null, price_locked_until: null, discount_percent: null, billing_reference: null,
    stripe_customer_id: null, stripe_subscription_id: null, plan_updated_at: null, ...over,
  });
  const groups = [
    mk("1", "Alpha Flyers"),
    mk("2", "Bravo Group", { plan: "standard", billing_status: "trial", trial_ends_at: "2026-12-20T00:00:00+00:00", member_count: 7, admins: [{ name: "Bob", email: "bob@example.test" }], last_activity: "2026-12-01T10:00:00+00:00" }),
    mk("3", "Charlie Club", { plan: "standard", billing_status: "active", paid_until: "2027-01-09", billing_reference: "INV-77", last_activity: "2026-12-09T10:00:00+00:00" }),
    mk("4", "Delta Wings", { plan: "complimentary", billing_status: "cancelled" }),
    mk("5", "Echo Team", { plan: "standard", billing_status: "past_due", paid_until: "2026-10-01", trial_ends_at: "2027-03-01T00:00:00+00:00" }),
    mk("6", "Foxtrot Air", { plan: null, billing_status: null }),
  ];
  const names = (list) => list.map((g) => g.name);

  const sum = summarise(groups, now);
  eq([sum.total, sum.byPlan], [6, { founding: 1, standard: 3, complimentary: 1, none: 1 }], "the summary counts groups by plan, and a group with no plan row separately");
  eq([sum.trialsEnding, sum.paidUntilExpiring], [1, 1], "trials ending and paid-until expiring in the next 30 days");
  eq(summarise([mk("a", "A", { billing_status: "trial", trial_ends_at: "2027-01-09T00:00:00+00:00", paid_until: "2027-01-10" })], now).trialsEnding, 1, "the 30th day counts");
  eq(summarise([mk("a", "A", { billing_status: "trial", trial_ends_at: "2027-01-10T00:00:00+00:00", paid_until: "2027-01-10" })], now).trialsEnding, 0, "the 31st does not");
  eq(summarise([mk("a", "A", { billing_status: "trial", trial_ends_at: "2026-12-09T00:00:00+00:00", paid_until: "2026-12-09" })], now), { total: 1, byPlan: { founding: 1, standard: 0, complimentary: 0, none: 0 }, trialsEnding: 0, paidUntilExpiring: 0 }, "dates already past are not 'expiring'");
  eq(summarise([mk("a", "A", { billing_status: "active", trial_ends_at: "2026-12-20T00:00:00+00:00" })], now).trialsEnding, 0, "only groups on a trial count as trials");

  eq(names(wouldBeReadOnly(groups, 14, now)), ["Echo Team"], "with enforcement on: complimentary is safe, past due with an old paid-until is read-only, the rest are fine");
  eq(names(wouldBeReadOnly([mk("x", "X", { plan: "standard", billing_status: "cancelled" })], 14, now)), ["X"], "a cancelled standard group would be read-only");
  eq(names(wouldBeReadOnly(groups, 400, now)), [], "a longer grace period can rescue overdue groups");

  eq(names(filterGroups(groups, { search: "", plan: "", status: "" })), names(groups), "no filter shows everything");
  eq(names(filterGroups(groups, { search: "BOB@", plan: "", status: "" })), ["Bravo Group"], "search finds a group admin's email, ignoring case");
  eq(names(filterGroups(groups, { search: "inv-77", plan: "", status: "" })), ["Charlie Club"], "...and a billing reference");
  eq(names(filterGroups(groups, { search: "", plan: "standard", status: "" })), ["Bravo Group", "Charlie Club", "Echo Team"], "filter by plan");
  eq(names(filterGroups(groups, { search: "", plan: "", status: "cancelled" })), ["Delta Wings"], "filter by status");
  eq(names(filterGroups(groups, { search: "club", plan: "standard", status: "active" })), ["Charlie Club"], "filters combine");
  eq(names(filterGroups(groups, { search: "", plan: "none", status: "" })), ["Foxtrot Air"], "a group without a plan row can be found");

  eq(names(sortGroups(groups, "name", "desc")).slice(0, 2), ["Foxtrot Air", "Echo Team"], "sort by name, descending");
  eq(names(sortGroups(groups, "members", "desc"))[0], "Bravo Group", "sort by members");
  eq(names(sortGroups(groups, "activity", "desc")), ["Charlie Club", "Bravo Group", "Alpha Flyers", "Delta Wings", "Echo Team", "Foxtrot Air"], "sort by last activity: newest first, groups with none last");
  eq(names(sortGroups(groups, "activity", "asc")).slice(0, 2), ["Bravo Group", "Charlie Club"], "...and missing values stay last when ascending too");
  eq(names(sortGroups(groups, "paid", "asc")).slice(0, 2), ["Echo Team", "Charlie Club"], "sort by paid-until");
  eq(names(groups), ["Alpha Flyers", "Bravo Group", "Charlie Club", "Delta Wings", "Echo Team", "Foxtrot Air"], "sorting does not change the original list");

  eq(parseAdminGroups(null), null, "an answer that is not ok is rejected");
  eq(parseAdminGroups({ result: "not_allowed" }), null, "a refusal is rejected");
  eq(parseAdminGroups({ result: "ok", groups: [{ nonsense: 1 }] }), null, "a row without an id is rejected");
  const parsed = parseAdminGroups({ result: "ok", groups: [{ group_id: "g", name: "N", plan: "platinum", billing_status: "paid", member_count: 2 }] });
  eq([parsed[0].plan, parsed[0].billing_status, parsed[0].member_count, parsed[0].admins], [null, null, 2, []], "unknown values become null instead of breaking the page");

  // The plan form: only what changed is sent.
  const g = mk("9", "Nine", { plan: "standard", billing_status: "trial", trial_ends_at: "2026-12-31T00:00:00+00:00", paid_until: "2027-01-31", discount_percent: 20, cohort: "beta", billing_reference: "INV-1" });
  const form = (over = {}) => ({ plan: "standard", billing_status: "trial", cohort: "beta", trial_ends_at: "2026-12-31", paid_until: "2027-01-31", price_locked_until: "", discount_percent: "20", billing_reference: "INV-1", stripe_customer_id: "", stripe_subscription_id: "", ...over });
  eq(["plan", "billing_status", "cohort", "trial_ends_at", "paid_until", "price_locked_until", "discount_percent", "billing_reference", "stripe_customer_id", "stripe_subscription_id"].map((f) => currentValue(g, f)), ["standard", "trial", "beta", "2026-12-31", "2027-01-31", "", "20", "INV-1", "", ""], "the form starts with the current values");
  eq(buildPlanChanges(form(), g), { ok: true, changes: {} }, "nothing changed means nothing to send");
  eq(buildPlanChanges(form({ plan: "complimentary", billing_status: "none" }), g), { ok: true, changes: { plan: "complimentary", billing_status: "none" } }, "only the changed fields are sent");
  eq(buildPlanChanges(form({ paid_until: "", discount_percent: "", billing_reference: "  ", cohort: "" }), g), { ok: true, changes: { paid_until: null, discount_percent: null, billing_reference: null, cohort: null } }, "an emptied field is cleared (null)");
  eq(buildPlanChanges(form({ trial_ends_at: "2027-02-01", price_locked_until: "2027-06-30", discount_percent: "100", billing_reference: " INV-2 " }), g), { ok: true, changes: { trial_ends_at: "2027-02-01", price_locked_until: "2027-06-30", discount_percent: 100, billing_reference: "INV-2" } }, "dates, whole numbers and trimmed text");
  eq(["plan", "billing_status", "paid_until", "trial_ends_at", "price_locked_until", "discount_percent", "cohort", "billing_reference"].map((f) => buildPlanChanges(form({ [f]: { plan: "gold", billing_status: "paid", paid_until: "next week", trial_ends_at: "2026-02-30", price_locked_until: "31/12/2026", discount_percent: "101", cohort: "x".repeat(41), billing_reference: "y".repeat(201) }[f] }), g)), [
    { ok: false, field: "plan" }, { ok: false, field: "billing_status" }, { ok: false, field: "paid_until" }, { ok: false, field: "trial_ends_at" },
    { ok: false, field: "price_locked_until" }, { ok: false, field: "discount_percent" }, { ok: false, field: "cohort" }, { ok: false, field: "billing_reference" },
  ], "a wrong value is refused and the field is named");
  eq([buildPlanChanges(form({ discount_percent: "12.5" }), g).ok, buildPlanChanges(form({ discount_percent: "-1" }), g).ok, buildPlanChanges(form({ plan: "" }), g).ok], [false, false, false], "a decimal, a negative number or an empty plan is refused");
  eq(buildPlanChanges({ ...form(), trial_ends_at: "2026-12-31" }, { ...g, trial_ends_at: "2026-06-30T23:30:00+00:00" }), { ok: true, changes: { trial_ends_at: "2026-12-31" } }, "the trial end is compared as a UK day");
  eq(buildPlanChanges({ ...form(), trial_ends_at: "2026-07-01" }, { ...g, trial_ends_at: "2026-06-30T23:30:00+00:00" }), { ok: true, changes: {} }, "...so 23:30 UTC in summer is already the next day and counts as unchanged");

  eq([parseSettingValue("default_plan_new_groups", "standard"), parseSettingValue("default_plan_new_groups", "gold")], [{ ok: true, value: "standard" }, { ok: false }], "setting: default plan");
  eq([parseSettingValue("default_cohort_new_groups", " beta-2027 "), parseSettingValue("default_cohort_new_groups", ""), parseSettingValue("default_cohort_new_groups", "x".repeat(41))], [{ ok: true, value: "beta-2027" }, { ok: false }, { ok: false }], "setting: default cohort");
  eq([parseSettingValue("paid_beta_cutoff", "2027-06-01"), parseSettingValue("paid_beta_cutoff", ""), parseSettingValue("paid_beta_cutoff", "soon"), parseSettingValue("paid_beta_cutoff", "2027-02-30")], [{ ok: true, value: "2027-06-01" }, { ok: true, value: null }, { ok: false }, { ok: false }], "setting: cut-off date, empty clears it");
  eq([parseSettingValue("grace_period_days", "30"), parseSettingValue("grace_period_days", "0"), parseSettingValue("grace_period_days", "366"), parseSettingValue("grace_period_days", "1.5"), parseSettingValue("grace_period_days", "")], [{ ok: true, value: 30 }, { ok: true, value: 0 }, { ok: false }, { ok: false }, { ok: false }], "setting: grace period");
  eq([parseSettingValue("billing_enforcement_enabled", "true"), parseSettingValue("nonsense", "1")], [{ ok: false }, { ok: false }], "enforcement is not set through the plain form; unknown settings are refused");
}

// --- phase D: legal switch and acceptance, plan card, CSV, export, paging
{
  eq(SUPPORT_EMAIL, "support@blocktime.group", "the support address");
  eq([legalDocsLive({}), legalDocsLive({ LEGAL_DOCS_LIVE: "0" }), legalDocsLive({ LEGAL_DOCS_LIVE: "true" }), legalDocsLive({ LEGAL_DOCS_LIVE: "1" })], [false, false, false, true], "the legal pages switch is on only for exactly 1");
  const both = [{ document: "terms", version: TERMS_VERSION }, { document: "privacy", version: PRIVACY_VERSION }];
  eq([hasAcceptedCurrent([]), hasAcceptedCurrent(both), hasAcceptedCurrent([both[0]]), hasAcceptedCurrent([both[1]])], [false, true, false, false], "both current documents must be accepted");
  eq(hasAcceptedCurrent([{ document: "terms", version: "old" }, both[1]]), false, "an old version of the terms means asking again");
  eq(hasAcceptedCurrent([...both, { document: "terms", version: "older" }]), true, "older acceptances alongside the current ones are fine");
  eq([acceptedAtSignUp(acceptanceMetadata()), acceptedAtSignUp({}), acceptedAtSignUp(null), acceptedAtSignUp("x"), acceptedAtSignUp({ accepted_terms: "old", accepted_privacy: PRIVACY_VERSION })], [true, false, false, false, false], "the sign-up tick counts only for the current versions");

  const plan = (over) => describePlan({ plan: "founding", billingStatus: "none", trialEndsAt: null, paidUntil: null, priceLockedUntil: null, ...over });
  eq(plan({}), { title: "Founding group", lines: ["Free during the beta."] }, "plan card: a founding group");
  eq(plan({ priceLockedUntil: "2027-06-30" }).lines, ["Free during the beta.", "Your founding price is locked until 30 Jun 2027."], "...with a price lock");
  eq(plan({ plan: "complimentary" }), { title: "Complimentary", lines: ["There is no charge for this group."] }, "plan card: complimentary");
  eq(plan({ plan: "standard" }), { title: "Standard", lines: ["No charge is being made at the moment."] }, "plan card: standard, nothing billed yet");
  eq(plan({ plan: "standard", billingStatus: "trial", trialEndsAt: "2026-12-31T00:00:00+00:00" }).lines, ["Trial until 31 Dec 2026."], "plan card: a trial");
  eq(plan({ plan: "standard", billingStatus: "active", paidUntil: "2027-01-31" }).lines, ["Paid until 31 Jan 2027."], "plan card: paid");
  eq(plan({ plan: "standard", billingStatus: "active" }).lines, ["Active."], "plan card: active without a date");
  eq([plan({ plan: "standard", billingStatus: "past_due" }).lines, plan({ plan: "standard", billingStatus: "cancelled" }).lines], [["A payment is overdue. Please contact support."], ["This plan has been cancelled. Please contact support."]], "plan card: overdue and cancelled");
  eq(plan({ plan: "standard", billingStatus: "trial", trialEndsAt: "garbage" }).lines, ["Trial."], "plan card: an unreadable date is left out, not shown");

  eq([csvCell("plain"), csvCell("a,b"), csvCell('say "hi"'), csvCell("line\nbreak"), csvCell(null), csvCell(undefined), csvCell(12.5), csvCell(-3), csvCell(true), csvCell(false)], ["plain", '"a,b"', '"say ""hi"""', '"line\nbreak"', "", "", "12.5", "-3", "yes", "no"], "CSV cells: quoting, empty values, numbers and yes/no");
  eq([csvCell("=SUM(A1)"), csvCell("+1"), csvCell("-1"), csvCell("@cmd"), csvCell("\tx"), csvCell("ok = fine")], ["'=SUM(A1)", "'+1", "'-1", "'@cmd", "'\tx", "ok = fine"], "text starting like a formula is neutralised");
  eq(toCsv(["a", "b"], [[1, "x"], [2, "y,z"]]), "\uFEFFa,b\r\n1,x\r\n2,\"y,z\"\r\n", "a CSV file: byte-order mark, header, Windows line endings");

  const data = {
    generatedAt: "2026-11-01T10:00:00Z",
    group: { name: "G-ONE Group", slug: "g-one", aircraft_registration: "G-ONE", aircraft_type: "PA-28", home_base: "EGLK", created_at: "2026-01-01T00:00:00Z", airframe_total_hours: 123.4, id: "secret-id-should-not-appear" },
    aircraftItems: [{ label: "Life raft", due_date: "2027-05-01" }, { label: "First aid kit", due_date: null }],
    billingBasis: [{ effective_month: "2026-10-01", basis: "flight", created_by: "u1", created_at: "t" }],
    downtime: [
      { starts_at: "2030-06-09T23:00:00Z", ends_at: "2030-06-12T23:00:00Z", reason: "annual", note: "Annual, with a \"quote\"", created_by: "u1", created_at: "t", removed_at: null, removed_by: null },
      { starts_at: "2030-07-01T00:00:00Z", ends_at: "2030-07-02T00:00:00Z", reason: "defect", note: null, created_by: "u2", created_at: "t", removed_at: "t2", removed_by: "u1" },
    ],
    members: [
      { user_id: "u1", display_name: "Alice", role: "admin", created_at: "2026-01-01", removed_at: null },
      { user_id: "u2", display_name: "=Bob", role: "member", created_at: "2026-02-01", removed_at: "2026-09-01" },
    ],
    bookings: [{ member_id: "u2", starts_at: "2026-10-01T09:00:00Z", ends_at: "2026-10-01T11:00:00Z", status: "cancelled", note: "trip, with \"quotes\"", created_at: "2026-09-01", cancelled_at: "2026-09-02", cancelled_by: "u1" }],
    flights: [{ flight_date: "2026-10-12", from_place: "EGLK", to_place: "EGHI", flight_category: "PV", captain_id: "u1", captain_name: null, fuel_left_usg: 20, fuel_right_usg: 20, oil_qt: 6, brakes_off: "x", airborne: "x", landed: "x", brakes_on: "x", block_minutes: 70, flight_minutes: 60, block_deci: 12, flight_deci: 10, defects: "none", created_by: "u1", created_at: "t", voided_at: "t2", voided_by: "u1", void_reason: "wrong date" },
      { flight_date: "2026-10-13", from_place: "A", to_place: "B", flight_category: "PV", captain_id: null, captain_name: "Guest Pilot", created_by: "gone", voided_at: null }],
    chat: [{ created_at: "t", author_id: "u2", message: "hello" }],
    rates: [{ effective_month: "2026-01-01", user_id: null, monthly_fee_pence: 5000, hourly_rate_pence: 12000, created_by: "u1", created_at: "t" }, { effective_month: "2026-02-01", user_id: "u2", monthly_fee_pence: 0, hourly_rate_pence: 10000, created_by: "u1", created_at: "t" }],
    expenses: [{ incurred_on: "2026-10-05", paid_by: "u2", description: "Fuel away", amount_pence: -1250, document_id: "d1", created_by: "u1", created_at: "t", voided_at: null }],
    payments: [{ month: "2026-09-01", user_id: "u2", amount_pence: 4000, paid_on: "2026-10-02", note: null, created_by: "u1", created_at: "t", voided_at: null }],
    closures: [{ month: "2026-09-01", closed_at: "t", closed_by: "u1", note: null, reopened_at: null, reopen_reason: null, snapshot: { members: [{ name: "Alice", flights: 2, hours_tenths: 15, fixed_pence: 5000, hourly_pence: 18000, credit_pence: 0, total_pence: 23000 }] } },
      { month: "2026-10-01", closed_at: "t", closed_by: "u1", note: null, reopened_at: null, reopen_reason: null, snapshot: { billing_basis: "flight", members: [{ name: "Alice", flights: 1, hours_tenths: 9, fixed_pence: 5000, hourly_pence: 10800, credit_pence: 0, total_pence: 15800 }] } }],
    documents: [{ title: "Insurance", category: "insurance", file_name: "ins.pdf", content_type: "application/pdf", size_bytes: 1000, uploaded_by: "u1", created_at: "t", storage_path: "SECRET/path.pdf" }],
  };
  const files = buildExportFiles(data);
  eq(Object.keys(files).sort(), ["README.txt", "aircraft.csv", "aircraft_unavailable.csv", "bookings.csv", "chat.csv", "costs_billing_basis.csv", "costs_closed_months.csv", "costs_expenses.csv", "costs_payments.csv", "costs_rates.csv", "costs_statements.csv", "documents.csv", "flight_log.csv", "members.csv"], "the export holds these files");
  eq(files["members.csv"].split("\r\n").slice(1, 3), ["Alice,admin,2026-01-01,", "'=Bob,member,2026-02-01,2026-09-01"], "members: names only, and a name that looks like a formula is neutralised");
  eq(files["bookings.csv"].split("\r\n")[1], "'=Bob,2026-10-01T09:00:00Z,2026-10-01T11:00:00Z,cancelled,\"trip, with \"\"quotes\"\"\",2026-09-01,2026-09-02,Alice", "bookings: cancelled ones are included, names resolved, notes quoted");
  const flightLines = files["flight_log.csv"].split("\r\n");
  eq([flightLines[1].split(",")[4], flightLines[1].includes(",yes,") , flightLines[1].endsWith("wrong date")], ["Alice", true, true], "flight log: captain by name, voided entries included with their reason");
  eq(flightLines[2].split(",")[4], "Guest Pilot", "...a guest captain keeps the typed name");
  eq(flightLines[2].includes("Former member"), true, "...someone no longer known is 'Former member', never a raw id");
  eq(files["costs_expenses.csv"].split("\r\n")[1], "2026-10-05,'=Bob,Fuel away,-1250,-12.5,yes,Alice,t,no,,,", "expenses: a negative amount stays a number, a receipt shows as yes");
  eq(files["costs_rates.csv"].split("\r\n").slice(1, 3).map((l) => l.split(",")[1]), ["Whole group", "'=Bob"], "rates: group-wide or by member");
  eq(files["costs_statements.csv"].split("\r\n")[1], "2026-09-01,closed,Alice,2,15,5000,18000,0,23000,230,block", "saved statements: one row per member, with the hours basis (block for one saved before the choice existed)");
  eq(files["costs_statements.csv"].split("\r\n")[2], "2026-10-01,closed,Alice,1,9,5000,10800,0,15800,158,flight", "a month closed under flight billing says so");
  eq(files["aircraft_unavailable.csv"].split("\r\n").slice(1, 3), ["2030-06-09T23:00:00Z,2030-06-12T23:00:00Z,annual,\"Annual, with a \"\"quote\"\"\",Alice,t,no,,", "2030-07-01T00:00:00Z,2030-07-02T00:00:00Z,defect,,'=Bob,t,yes,t2,Alice"], "the unavailable periods are in the export, removed ones marked, notes quoted, names resolved");
  eq(files["costs_billing_basis.csv"].split("\r\n").slice(1, 2), ["2026-10-01,flight,Alice,t"], "the billing basis choices are in the export");
  eq(files["aircraft.csv"].split("\r\n").slice(1, 4), ["Group name,G-ONE Group", "Group address name,g-one", "Registration,G-ONE"], "aircraft details with readable labels");
  eq(files["aircraft.csv"].split("\r\n").slice(-3, -1), ["Life raft due,2027-05-01", "First aid kit due,"], "the equipment list is in the aircraft file, a missing date left empty");
  eq(files["documents.csv"].split("\r\n")[1], "Insurance,insurance,ins.pdf,application/pdf,1000,Alice,t", "documents: a list only");
  const everything = Object.values(files).join("\n");
  eq(["secret-id-should-not-appear", "SECRET/path.pdf", "@example"].some((s) => everything.includes(s)), false, "no ids, storage paths or email addresses in the export");
  eq(files["README.txt"].includes("not in this export"), true, "the README says the files are not included");

  const zip = zipFiles(files, new Date("2026-11-01T10:00:00Z"));
  const unzipped = unzipSync(zip);
  eq(Object.keys(unzipped).sort(), Object.keys(files).sort(), "the ZIP contains every file");
  eq(Buffer.from(unzipped["members.csv"]).toString("utf8") === files["members.csv"] && Buffer.from(unzipped["bookings.csv"]).toString("utf8") === files["bookings.csv"] && unzipped["members.csv"][0] === 0xef, true, "...and each file unpacks to exactly what was put in, including the byte-order mark");

  const pages = [];
  const fakePage = (rows) => (from, to) => { pages.push([from, to]); return Promise.resolve({ data: rows.slice(from, to + 1), error: null }); };
  eq((await fetchAll(fakePage(Array.from({ length: 2500 }, (_, i) => i)))).length, 2500, "paging collects more than 1000 rows");
  eq(pages, [[0, 999], [1000, 1999], [2000, 2999]], "...in pages of 1000");
  pages.length = 0;
  eq([(await fetchAll(fakePage(Array.from({ length: 1000 }, (_, i) => i)))).length, pages.length], [1000, 2], "exactly one full page needs a second, empty request");
  eq((await fetchAll(fakePage([]))).length, 0, "no rows is fine");
  let failed = "";
  try { await fetchAll(() => Promise.resolve({ data: null, error: { message: "boom" } })); } catch (e) { failed = e.message; }
  eq(failed, "boom", "a database error stops the export instead of giving a partial file");
}

// The equipment list: what an admin submits is checked and turned into changes.
{
  const base = { origLabels: [], origDues: [], deletedIds: [], maxItems: 30, maxLabel: 60 };
  const plan = (o) => planItemChanges({ ...base, ...o });
  eq(plan({ ids: ["a", "b"], labels: ["Life raft", "First aid kit"], dues: ["2027-01-01", ""], origLabels: ["Life raft", "First aid kit"], origDues: ["2027-01-01", ""] }),
    { changes: [] }, "nothing changed: nothing to save");
  eq(plan({ ids: ["a", ""], labels: ["Life raft", "  Fire   blanket "], dues: ["2027-02-02", "2027-03-03"], origLabels: ["Life raft", ""], origDues: ["2027-01-01", ""], deletedIds: ["z"] }),
    { changes: [{ kind: "update", id: "a", label: "Life raft", due: "2027-02-02" }, { kind: "add", label: "Fire blanket", due: "2027-03-03" }, { kind: "delete", id: "z" }] },
    "a new date, a new item (name tidied) and a removal become three changes");
  eq(plan({ ids: ["a"], labels: ["Raft"], dues: [""], origLabels: ["Raft"], origDues: ["2027-01-01"] }),
    { changes: [{ kind: "update", id: "a", label: "Raft", due: null }] }, "clearing a date is a change to no date");
  yes("error" in plan({ ids: [""], labels: ["  "], dues: [""] }), "an empty name is refused");
  yes("error" in plan({ ids: [""], labels: ["x".repeat(61)], dues: [""] }), "a name over 60 characters is refused");
  yes("error" in plan({ ids: [""], labels: ["Raft"], dues: ["2027-13-45"] }), "an impossible date is refused");
  yes("error" in plan({ ids: [""], labels: ["Raft"], dues: ["tomorrow"] }), "a date in the wrong shape is refused");
  yes("error" in plan({ ids: ["", ""], labels: ["Life raft", "life RAFT"], dues: ["", ""] }), "two items with the same name (any capitals) are refused");
  yes("error" in plan({ ids: ["", ""], labels: ["A"], dues: [""] }), "lists of different lengths are refused");
  yes("error" in plan({ ids: Array(31).fill(""), labels: Array.from({ length: 31 }, (_, i) => `Item ${i}`), dues: Array(31).fill("") }), "more than 30 items are refused");
  eq(plan({ ids: ["a"], labels: ["Raft"], dues: [""], origLabels: ["Raft"], origDues: [""], deletedIds: ["", "q"] }), { changes: [{ kind: "delete", id: "q" }] }, "a blank removed id is ignored");

  const soon = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  const past = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  const group = Object.fromEntries(STATUS_FIELDS.map((f) => [f.column, null]));
  eq(statusEntries(group, [{ id: "1", label: "First aid kit", due_date: past }, { id: "2", label: "Life raft", due_date: soon }, { id: "3", label: "Flares", due_date: null }]).slice(-3),
    [{ label: "First aid kit", status: "overdue" }, { label: "Life raft", status: "soon" }, { label: "Flares", status: "unset" }],
    "the equipment items show up in the status list with their own status");
}

// The calendar links: the whole group's feed (as always) and the own-bookings feed.
{
  const booking = (id, who, mine, note = null) => ({ id, starts_at: "2026-12-01T09:00:00Z", ends_at: "2026-12-01T11:00:00Z", note, who, mine, created_at: "2026-11-01T10:00:00Z" });
  const all = { group_name: "Group One", group_slug: "one", registration: "G-ONE", bookings: [booking("b1", "Alice", false, "Lunch"), booking("b2", "Bob", true)] };
  const mine = { ...all, scope: "mine", bookings: [booking("b2", "Bob", true, "Trip")] };
  eq([parseFeedScope("mine"), parseFeedScope("all"), parseFeedScope(undefined), parseFeedScope("junk"), parseFeedScope(null)], ["mine", "all", "all", "all", "all"], "anything but 'mine' is the whole-group feed");
  eq([feedCalendarName(all), feedCalendarName(mine)], ["Group One bookings", "Group One: my bookings"], "the two calendars have different names");
  eq([feedFileName(all), feedFileName(mine), feedFileName({ ...all, registration: "G ON/E" })], ["blocktime-G-ONE.ics", "blocktime-G-ONE-mine.ics", "blocktime-G_ON_E.ics"], "file names differ and stay safe");
  const a = feedEvents(all, "https://blocktime.group");
  eq(a.map((e) => [e.uid, e.summary]), [["booking-b1@blocktime.group", "G-ONE: Alice"], ["booking-b2@blocktime.group", "G-ONE: You"]], "whole-group feed: same event ids and titles as before");
  eq(a[0].description, "Alice's booking of G-ONE\nNote: Lunch\nOpen in Blocktime: https://blocktime.group/one/calendar?view=list", "...with who booked, the note and a link");
  const m = feedEvents(mine, "https://blocktime.group");
  eq(m.map((e) => [e.uid, e.summary]), [["booking-b2-mine@blocktime.group", "G-ONE booking"]], "own-bookings feed: its own event ids, so two subscribed calendars never clash");
  eq(m[0].description.startsWith("Your booking of G-ONE\nNote: Trip"), true, "...described as the member's own booking");
  eq(feedEvents({ ...all, scope: undefined }, "x").map((e) => e.uid), a.map((e) => e.uid), "a feed from a database without kinds is the whole-group feed");
  eq(feedEvents({ ...mine, bookings: [] }, "x"), [], "an empty own-bookings feed has no events");
  const periods = [{ id: "d1", starts_at: "2026-12-12T00:00:00Z", ends_at: "2026-12-15T00:00:00Z", reason: "annual", note: "Annual inspection", created_at: "2026-11-01T10:00:00Z" }];
  const withDowntime = feedEvents({ ...all, downtime: periods }, "https://blocktime.group");
  eq(withDowntime.map((e) => e.uid), ["downtime-d1@blocktime.group", "booking-b1@blocktime.group", "booking-b2@blocktime.group"], "the whole-group feed lists the unavailable period (with its own event id) before the bookings");
  eq([withDowntime[0].summary, withDowntime[0].start, withDowntime[0].end], ["G-ONE: unavailable (Annual / permit)", "2026-12-12T00:00:00Z", "2026-12-15T00:00:00Z"], "...titled with the reason and with its start and end");
  yes(withDowntime[0].description.includes("Note: Annual inspection"), "...and carrying the admin's note");
  eq(feedEvents({ ...mine, downtime: periods }, "x").map((e) => e.uid), ["booking-b2-mine@blocktime.group"], "an own-bookings feed never lists unavailable periods");
}

// Personal reminders (Account, Reminders): the dates, the days remaining, the warnings, the dashboard note.
{
  const today = "2026-11-22";
  eq([formatReminderDate("2028-05-24"), formatReminderDate("2026-12-31"), formatReminderDate("2026-07-31"), formatReminderDate("2027-01-01")], ["Wednesday 24 May 2028", "Thursday 31 December 2026", "Friday 31 July 2026", "Friday 1 January 2027"], "dates read like the old system: weekday, day, month, year");
  eq([daysBetween("2026-11-22", "2026-11-22"), daysBetween("2026-11-22", "2026-11-23"), daysBetween("2026-12-31", "2027-01-01"), daysBetween("2026-11-22", "2026-11-21"), daysBetween("2028-02-28", "2028-03-01")], [0, 1, 1, -1, 2], "days between dates, across a new year and a leap day");
  const medical = describeReminder({ due_date: "2028-05-24", expired_text: null }, today);
  const sep = describeReminder({ due_date: "2026-12-31", expired_text: null }, today);
  const imc = describeReminder({ due_date: "2026-07-31", expired_text: "EXPIRED - DO NOT FLY IMC!" }, today);
  eq([medical.status, medical.dateText, medical.daysText, medical.warning], ["ok", "Wednesday 24 May 2028", "549 days remaining", ""], "the old system's medical example: 549 days remaining");
  eq([sep.status, sep.daysText], ["ok", "39 days remaining"], "...the SEP/MEP rating: 39 days remaining (still more than 30, so not yet amber)");
  eq([imc.status, imc.dateText, imc.daysText, imc.warning], ["expired", "Friday 31 July 2026", "", "EXPIRED - DO NOT FLY IMC!"], "...the IR/IMC rating: expired, with its own warning");
  eq(describeReminder({ due_date: "2026-07-31", expired_text: null }, today).warning, "EXPIRED", "an expired item without a special text says EXPIRED");
  eq(describeReminder({ due_date: null, expired_text: null }, today), { status: "unset", dateText: "Not set", daysText: "", warning: "" }, "no date: not set, no warning");
  const at = (key) => describeReminder({ due_date: key, expired_text: null }, today);
  eq([at("2026-12-22").status, at("2026-12-23").status, at("2026-11-23").daysText, at("2026-11-22").daysText, at("2026-11-22").status, at("2026-11-21").status], ["soon", "ok", "1 day remaining", "expires today", "soon", "expired"], "30 days is due soon, 31 is not; the date itself is still valid, the day after it is expired");

  const items = [
    { id: "a", label: "Medical", due_date: "2028-05-24", expired_text: null },
    { id: "b", label: "SEP/MEP Rating", due_date: "2026-12-31", expired_text: null },
    { id: "c", label: "IR/IMC Rating", due_date: "2026-07-31", expired_text: "EXPIRED - DO NOT FLY IMC!" },
    { id: "d", label: "First aid", due_date: "2026-11-22", expired_text: null },
    { id: "e", label: "Empty", due_date: null, expired_text: null },
  ];
  eq(reminderAlerts(items, today), [
    { label: "IR/IMC Rating", status: "expired", text: "IR/IMC Rating has expired" },
    { label: "First aid", status: "soon", text: "First aid expires today" },
  ], "the dashboard note lists only what is expired or due within 30 days, soonest first");
  eq(reminderAlerts([{ id: "x", label: "Rating", due_date: "2026-12-12", expired_text: null }], today), [{ label: "Rating", status: "soon", text: "Rating expires in 20 days" }], "...and says how many days are left");
  eq(reminderAlerts([items[0], items[4]], today), [], "nothing to note when all is well");

  const plan = (o) => planReminderChanges({ origLabels: [], origDues: [], deletedIds: [], ...o });
  eq(plan({ ids: ["a", ""], labels: ["Medical", " First  aid "], dues: ["2028-05-24", "2027-01-01"], origLabels: ["Medical", ""], origDues: ["2028-05-24", ""], deletedIds: ["z"] }),
    { changes: [{ kind: "add", label: "First aid", due: "2027-01-01" }, { kind: "delete", id: "z" }] }, "reminder changes: an addition and a removal, the unchanged one is left alone");
  eq(plan({ ids: [""], labels: [""], dues: [""] }), { error: "Every reminder needs a name." }, "an empty name: worded for reminders");
  eq(plan({ ids: ["", ""], labels: ["Medical", "medical"], dues: ["", ""] }), { error: 'Two items are called "medical". Give them different names.' }, "duplicate names are refused");
  eq(plan({ ids: Array(31).fill(""), labels: Array.from({ length: 31 }, (_, i) => `R${i}`), dues: Array(31).fill("") }), { error: "You can have at most 30 reminders." }, "more than 30: worded for a person");
  eq(planItemChanges({ ids: [""], labels: [""], dues: [""], origLabels: [], origDues: [], deletedIds: [], maxItems: 30, maxLabel: 60 }), { error: "Every equipment item needs a name." }, "the equipment list keeps its own wording");
}

// Aircraft downtime: the period an admin marks the aircraft unavailable.
{
  eq([parseDowntimeReason("annual"), parseDowntimeReason("holiday"), parseDowntimeReason(null)], ["annual", null, null], "only the four reasons are accepted");
  eq([reasonLabel("maintenance"), reasonLabel("annual"), reasonLabel("defect"), reasonLabel("other"), reasonLabel("junk"), reasonLabel(null)], ["Maintenance", "Annual / permit", "Defect", "Other", "Unavailable", "Unavailable"], "reasons read in plain words");

  eq(resolveDowntimeRange({ startDate: "2030-06-10", endDate: "2030-06-12" }), { startsAt: "2030-06-09T23:00:00.000Z", endsAt: "2030-06-12T23:00:00.000Z" }, "whole days in UK summer time: UK midnight to UK midnight, the last day included");
  eq(resolveDowntimeRange({ startDate: "2030-12-10", endDate: "2030-12-12" }), { startsAt: "2030-12-10T00:00:00.000Z", endsAt: "2030-12-13T00:00:00.000Z" }, "...and in winter time");
  eq(resolveDowntimeRange({ startDate: "2030-10-26", endDate: "2030-10-27" }), { startsAt: "2030-10-25T23:00:00.000Z", endsAt: "2030-10-28T00:00:00.000Z" }, "...across the night the clocks go back (49 hours)");
  eq(resolveDowntimeRange({ startDate: "2030-06-10", endDate: "2030-06-10", startTime: "08:00", endTime: "12:00" }), { startsAt: "2030-06-10T07:00:00.000Z", endsAt: "2030-06-10T11:00:00.000Z" }, "with times: part of a day");
  eq(resolveDowntimeRange({ startDate: "2030-06-10", endDate: "2030-06-12", startTime: "14:00" }), { startsAt: "2030-06-10T13:00:00.000Z", endsAt: "2030-06-12T23:00:00.000Z" }, "a start time alone: from then to the end of the last day");
  eq(resolveDowntimeRange({ startDate: "2030-06-10", endDate: "2030-06-12", endTime: "09:30" }), { startsAt: "2030-06-09T23:00:00.000Z", endsAt: "2030-06-12T08:30:00.000Z" }, "an end time alone: from the start of the first day to then");
  yes("error" in resolveDowntimeRange({ startDate: "2030-06-12", endDate: "2030-06-10" }), "an end date before the start is refused");
  yes("error" in resolveDowntimeRange({ startDate: "", endDate: "2030-06-10" }) && "error" in resolveDowntimeRange({ startDate: "2030-13-01", endDate: "2030-06-10" }) && "error" in resolveDowntimeRange({ startDate: "2030-02-30", endDate: "2030-03-02" }), "missing or impossible dates are refused");
  yes("error" in resolveDowntimeRange({ startDate: "2030-06-10", endDate: "2030-06-10", startTime: "25:00" }) && "error" in resolveDowntimeRange({ startDate: "2030-06-10", endDate: "2030-06-10", endTime: "9" }), "impossible times are refused");
  yes("error" in resolveDowntimeRange({ startDate: "2030-06-10", endDate: "2030-06-10", startTime: "12:00", endTime: "08:00" }), "a period that ends before it starts on the same day is refused");
  yes("error" in resolveDowntimeRange({ startDate: "2030-06-10", endDate: "2030-06-10", startTime: "12:00", endTime: "12:00" }), "...and an empty one");

  const whole = { startsAt: "2030-06-09T23:00:00.000Z", endsAt: "2030-06-12T23:00:00.000Z" };
  eq(downtimeDayKeys(whole.startsAt, whole.endsAt), ["2030-06-10", "2030-06-11", "2030-06-12"], "whole days: each day touched, and not the day after the midnight it ends at");
  eq(downtimeDayKeys("2030-06-10T08:00:00Z", "2030-06-15T11:00:00Z"), ["2030-06-10", "2030-06-11", "2030-06-12", "2030-06-13", "2030-06-14", "2030-06-15"], "a period with times: the days it touches");
  eq(downtimeDayKeys("2030-06-10T07:00:00Z", "2030-06-10T11:00:00Z"), ["2030-06-10"], "a part day touches one day");
  eq(describePeriod(whole.startsAt, whole.endsAt), "Mon 10 Jun – Wed 12 Jun", "whole days read as a range, the last day included");
  eq(describePeriod("2030-06-09T23:00:00.000Z", "2030-06-10T23:00:00.000Z"), "Mon 10 Jun", "one whole day reads as that day");
  eq(describePeriod("2030-06-10T07:00:00Z", "2030-06-10T11:00:00Z"), "Mon 10 Jun, 08:00–12:00", "a part day shows its times");
  eq(describePeriod("2030-06-10T07:00:00Z", "2030-06-12T11:00:00Z"), "Mon 10 Jun 08:00 – Wed 12 Jun 12:00", "a period across days with times shows them");

  const now = new Date("2030-06-11T12:00:00Z");
  const p = (id, from, to) => ({ id, starts_at: from, ends_at: to, reason: "annual", note: null });
  const periods = [p("past", "2030-06-01T00:00:00Z", "2030-06-03T00:00:00Z"), p("now", "2030-06-10T00:00:00Z", "2030-06-12T00:00:00Z"), p("soon", "2030-06-20T00:00:00Z", "2030-06-22T00:00:00Z"), p("later", "2030-09-01T00:00:00Z", "2030-09-03T00:00:00Z")];
  const split = splitPeriods(periods, now);
  eq([split.current.map((x) => x.id), split.upcoming.map((x) => x.id), split.earlier.map((x) => x.id)], [["now"], ["soon", "later"], ["past"]], "periods are split into on now, coming up and earlier");
  eq(periodsToShow(periods, now).map((x) => x.id), ["now", "soon"], "the dashboard shows what is on now or starts within two weeks, not what is over or far off");
  eq(periodsToShow(periods, now, 100).map((x) => x.id), ["now", "soon", "later"], "...the window can be widened");
}

// Airfields: the tech log's From / To suggestions and the names shown next to the codes.
{
  eq([normalize("Le Touquet-Côte d'Opale"), normalize("  WHITE   Waltham "), normalize("Zürich")], ["le touquet cote d opale", "white waltham", "zurich"], "names are compared without capitals, accents or punctuation");
  eq([shortName("White Waltham Airfield"), shortName("London Oxford Airport"), shortName("Dublin International Airport"), shortName("Popham Aerodrome"), shortName("Airfield")], ["White Waltham", "London Oxford", "Dublin", "Popham", "Airfield"], "names lose the word Airport / Airfield / Aerodrome, never all of themselves");

  const list = [
    ["EGLM", "White Waltham Airfield", "Maidenhead, Berkshire", "GB"],
    ["EGLL", "London Heathrow Airport", "London", "GB"],
    ["EGTK", "London Oxford Airport", "Kidlington, Oxfordshire", "GB"],
    ["LFAT", "Le Touquet-Côte d'Opale Airport", "Le Touquet-Paris-Plage", "FR"],
    ["EGHP", "Popham Airfield", "Winchester, Hampshire", "GB"],
    ["EGWA", "Whitehall Field", "Waltham Abbey", "GB"],
  ];
  const codes = (q) => searchAirfields(list, q).map((a) => a[0]);
  eq(codes("EGLM"), ["EGLM"], "the exact code finds the airfield");
  eq(codes("eglm"), ["EGLM"], "...in small letters too");
  eq(codes("EGL"), ["EGLL", "EGLM"], "the start of a code finds all that begin so");
  eq(codes("white w"), ["EGLM", "EGWA"], "the start of the name's words: 'white w' is White Waltham first (Whitehall Field in Waltham Abbey only matches by its town, so it comes after)");
  eq(codes("waltham"), ["EGLM", "EGWA"], "a word of the name first, then a word of the town");
  eq(codes("touq"), ["LFAT"], "Le Touquet from 'touq'");
  eq(codes("cote d"), ["LFAT"], "accents do not matter");
  eq(codes("london"), ["EGLL", "EGTK"], "several airfields, in code order");
  eq(codes("kidlington"), ["EGTK"], "the town finds the airfield too");
  eq([codes("e"), codes(""), codes("  ")], [[], [], []], "nothing for fewer than two characters");
  eq(codes("zzzz"), [], "nothing that does not match");
  eq(searchAirfields(list, "l", 8).length, 0, "one letter is not enough");
  eq(searchAirfields([...list, ...list.map((a, i) => [`EGX${String.fromCharCode(65 + i)}`, "Extra London Field", "", "GB"])], "london", 3).length, 3, "at most the number asked for");
  eq(nameIndex(list).get("LFAT"), "Le Touquet-Côte d'Opale", "names by code, short form");

  // The build script: OurAirports' CSV to the compact list.
  const csv = [
    'id,ident,type,name,latitude_deg,longitude_deg,elevation_ft,continent,iso_country,iso_region,municipality,scheduled_service,icao_code,iata_code,gps_code,local_code,home_link,wikipedia_link,keywords',
    '1,EGLM,small_airport,"White Waltham Airfield",0,0,0,EU,GB,GB-ENG,"Maidenhead, Berkshire",no,EGLM,,EGLM,,,,',
    '2,GB-0001,small_airport,Farm Strip,0,0,0,EU,GB,GB-ENG,Nowhere,no,,,,,,,',
    '3,EGXX,heliport,Some Heliport,0,0,0,EU,GB,GB-ENG,X,no,EGXX,,,,,,',
    '4,KJFK,large_airport,"John F Kennedy International Airport",0,0,0,NA,US,US-NY,New York,yes,KJFK,JFK,KJFK,,,,',
    '5,LFAT,medium_airport,"Le Touquet-Côte d\'Opale Airport",0,0,0,EU,FR,FR-HDF,"Le Touquet-Paris-Plage",no,LFAT,LTQ,LFAT,,,,',
    '6,EGCL,closed,Old Field,0,0,0,EU,GB,GB-ENG,Y,no,EGCL,,,,,,',
    '7,X1,small_airport,"Quoted ""Name"" Field",0,0,0,EU,DE,DE-BY,Town,no,,,EDQQ,,,,',
  ].join("\n");
  eq(buildAirfields(parseCsv(csv)), [
    ["EDQQ", 'Quoted "Name" Field', "Town", "DE"],
    ["EGLM", "White Waltham Airfield", "Maidenhead, Berkshire", "GB"],
    ["LFAT", "Le Touquet-Côte d'Opale Airport", "Le Touquet-Paris-Plage", "FR"],
  ], "only open European airports with a four-letter code, quoted names handled, the code from the GPS code if need be");

  // The list in the app.
  const data = JSON.parse(readFileForAirfields(new URL("../data/airfields-eu.json", import.meta.url), "utf8"));
  const publicCopy = readFileForAirfields(new URL("../../public/airfields-eu.json", import.meta.url), "utf8");
  const real = data.airfields;
  yes(real.length > 2000 && real.length < 10000, `the airfield list has a sensible size (${real.length})`);
  yes(real.every((a) => /^[A-Z]{4}$/.test(a[0]) && a[1].length > 0) && new Set(real.map((a) => a[0])).size === real.length, "every airfield has a unique four-letter code and a name");
  yes(real.every((a, i) => i === 0 || real[i - 1][0] < a[0]), "the list is in code order");
  eq(JSON.stringify(data), publicCopy, "the server's copy and the phone's copy are the same");
  eq(["EGLM", "EGTK", "EGKA", "EGHP", "LFAT", "EIDW"].map((c) => shortName(real.find((a) => a[0] === c)?.[1] ?? "?")), ["White Waltham", "London Oxford", "Brighton City", "Popham", "Le Touquet-Côte d'Opale", "Dublin"], "the airfields this group flies to are in it");
  eq(searchAirfields(real, "white w").map((a) => a[0])[0], "EGLM", "'white w' finds White Waltham in the real list");
  yes(publicCopy.length < 250_000, `the phone downloads a small file (${Math.round(publicCopy.length / 1024)} KB before compression)`);
}

console.log(`${count} unit checks passed`);
