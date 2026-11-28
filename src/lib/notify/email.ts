// Turns a queued notification into an email (subject, plain text and HTML).
// Pure (no server code), and relative imports with .ts extensions so the tests
// can run it in plain Node. Everything a member typed (chat text, notes,
// names, defects) is escaped before it goes into the HTML.
import { LONDON_TZ, formatDayHeading, formatTime, londonDateKey } from "../datetime.ts";
import { formatHoursTenths, formatMoney } from "../costs.ts";
import { monthLabel } from "../statement-pdf-input.ts";
import { describePeriod, reasonLabel } from "../downtime.ts";

export type QueuedNotification = {
  id: string;
  recipient_email: string;
  event: string;
  payload: Record<string, unknown>;
  group_name: string;
  group_slug: string;
};

export type RenderedEmail = { subject: string; text: string; html: string };

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const str = (value: unknown, fallback = ""): string =>
  typeof value === "string" && value.trim() !== "" ? value : fallback;

// "Sat 10 Oct, 09:00–13:00", or across days "Sat 10 Oct 09:00 – Mon 12 Oct 19:00".
export function describeWhen(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "";
  const startDay = formatDayHeading(start);
  if (londonDateKey(start) === londonDateKey(end)) {
    return `${startDay}, ${formatTime(startsAt)}–${formatTime(endsAt)}`;
  }
  return `${startDay} ${formatTime(startsAt)} – ${formatDayHeading(end)} ${formatTime(endsAt)}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const dateOnly = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", // a plain calendar date with no time of day
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

// "Sat 17 Oct 2026", in the same style as the rest of the app (no comma).
function formatDateOnly(iso: string): string {
  const parts = Object.fromEntries(
    dateOnly.formatToParts(new Date(`${iso}T00:00:00Z`)).map((part) => [part.type, part.value]),
  );
  return `${parts.weekday} ${parts.day} ${parts.month} ${parts.year}`;
}

// One line of an aircraft reminder. `short` is for the subject line when it
// is the only item.
function describeReminderItem(raw: unknown): { line: string; short: string } | null {
  if (typeof raw !== "object" || raw === null) return null;
  const item = raw as Record<string, unknown>;
  const name = str(item.item);
  if (!name) return null;

  if (item.kind === "date" && typeof item.days === "number" && typeof item.due === "string") {
    const days = item.days;
    const date = formatDateOnly(item.due);
    const phrase =
      days < 0 ? `overdue by ${plural(-days, "day")}` : days === 0 ? "due today" : `due in ${plural(days, "day")}`;
    return { line: `${name}: ${phrase} (${date})`, short: `${name} ${phrase}` };
  }
  if (item.kind === "hours" && typeof item.hours === "number") {
    const limit = typeof item.limit === "number" ? item.limit.toFixed(1) : null;
    if (item.hours <= 0) {
      return {
        line: `${name}: limit reached${limit ? ` (the check was due at ${limit} h)` : ""}`,
        short: "Next check: hours limit reached",
      };
    }
    return {
      line: `${name}: ${item.hours.toFixed(1)} hours left${limit ? ` (check at ${limit} h)` : ""}`,
      short: `${item.hours.toFixed(1)} hours to the next check`,
    };
  }
  return null;
}

type Content = {
  subject: string;
  headline: string;
  lines: string[];
  // A quoted block: a chat message, a note, a defect.
  quote?: { label?: string; text: string; tone?: "plain" | "warning" };
  link: { label: string; path: string };
};

function content(n: QueuedNotification): Content {
  const p = n.payload;
  const slug = encodeURIComponent(n.group_slug);
  const startsAt = str(p.starts_at);
  const endsAt = str(p.ends_at);
  const when = startsAt && endsAt ? describeWhen(startsAt, endsAt) : "";
  const date = startsAt ? londonDateKey(new Date(startsAt)) : "";
  const calendar = `/${slug}/calendar?view=list${date ? `&start=${date}` : ""}`;
  const note = str(p.note);

  switch (n.event) {
    case "booking_created": {
      const who = str(p.who, "A member");
      return {
        subject: `New booking: ${who}, ${when}`,
        headline: `${who} booked the aircraft`,
        lines: [when],
        quote: note ? { label: "Note", text: note } : undefined,
        link: { label: "Open the calendar", path: calendar },
      };
    }
    case "booking_cancelled": {
      const who = str(p.who, "A member");
      const by = str(p.cancelled_by);
      return {
        subject: `Booking cancelled: ${who}, ${when}`,
        headline: by
          ? `${who}'s booking was cancelled by ${by}`
          : `${who} cancelled a booking`,
        lines: [when],
        quote: note ? { label: "Note", text: note } : undefined,
        link: { label: "Open the calendar", path: calendar },
      };
    }
    case "booking_unavailable": {
      // Sent to each member whose booking(s) were cancelled because an admin marked the aircraft unavailable.
      const bookings = (Array.isArray(p.bookings) ? p.bookings : []).filter(
        (b): b is Record<string, unknown> => typeof b === "object" && b !== null && typeof (b as Record<string, unknown>).starts_at === "string" && typeof (b as Record<string, unknown>).ends_at === "string",
      );
      const reason = reasonLabel(p.reason);
      const period = str(p.period_start) && str(p.period_end) ? describePeriod(str(p.period_start), str(p.period_end)) : "";
      const by = str(p.cancelled_by);
      const first = bookings[0];
      const firstWhen = first ? describeWhen(str(first.starts_at), str(first.ends_at)) : "";
      const count = bookings.length;
      return {
        subject:
          count > 1
            ? `${count} bookings cancelled: aircraft unavailable (${reason})`
            : `Booking cancelled: aircraft unavailable (${reason})${firstWhen ? `, ${firstWhen}` : ""}`,
        headline:
          count > 1
            ? "Your bookings were cancelled because the aircraft is unavailable"
            : "Your booking was cancelled because the aircraft is unavailable",
        lines: [
          ...bookings.map((b) => `Cancelled: ${describeWhen(str(b.starts_at), str(b.ends_at))}${str(b.note) ? ` (${str(b.note)})` : ""}`),
          `Unavailable: ${period ? `${period}, ` : ""}${reason}`,
          by ? `Cancelled by ${by}.` : "",
        ].filter(Boolean),
        quote: note ? { label: "Note", text: note, tone: "warning" } : undefined,
        link: { label: "Open the calendar", path: first ? `/${slug}/calendar?view=list&start=${londonDateKey(new Date(str(first.starts_at)))}` : `/${slug}/calendar?view=list` },
      };
    }
    case "chat_message": {
      const who = str(p.who, "A member");
      return {
        subject: `${who} posted in ${n.group_name}`,
        headline: `${who} posted in the chat`,
        lines: [],
        quote: { text: str(p.message) },
        link: { label: "Open the chat", path: `/${slug}/chat` },
      };
    }
    case "flight_logged":
    case "defect_reported": {
      const captain = str(p.captain, "A member");
      const loggedBy = str(p.logged_by);
      const route = `${str(p.from, "?")} → ${str(p.to, "?")}`;
      const day = str(p.brakes_off) ? formatDayHeading(new Date(str(p.brakes_off))) : "";
      const hours = typeof p.flight_deci === "number" ? `${p.flight_deci.toFixed(1)} h flight time` : "";
      const details = [route, captain, day, hours].filter(Boolean).join(" · ");
      const entered = loggedBy ? `Entered by ${loggedBy}.` : "";
      if (n.event === "defect_reported") {
        return {
          subject: `Defect reported: ${route}`,
          headline: "A defect was reported",
          lines: [details, entered].filter(Boolean),
          quote: { label: "Defect", text: str(p.defects), tone: "warning" },
          link: { label: "Open the tech log", path: `/${slug}/tech-log` },
        };
      }
      return {
        subject: `Flight logged: ${route}, ${captain}`,
        headline: `${captain} flew ${route}`,
        lines: [[day, hours].filter(Boolean).join(" · "), entered].filter(Boolean),
        link: { label: "Open the tech log", path: `/${slug}/tech-log` },
      };
    }
    case "booking_reminder": {
      return {
        subject: `Reminder: you're booked tomorrow, ${when}`,
        headline: "You're booked tomorrow",
        lines: [when],
        quote: note ? { label: "Note", text: note } : undefined,
        link: { label: "Open the calendar", path: calendar },
      };
    }
    case "aircraft_reminder": {
      const described = (Array.isArray(p.items) ? p.items : [])
        .map(describeReminderItem)
        .filter((x): x is { line: string; short: string } => x !== null);
      if (described.length > 0) {
        const registration = str(p.registration, n.group_name);
        const count = described.length;
        return {
          subject:
            count === 1
              ? `Aircraft reminder: ${described[0].short}`
              : `Aircraft reminder: ${count} items need attention`,
          headline: `${registration}: ${count === 1 ? "1 item needs" : `${count} items need`} attention`,
          lines: described.map((x) => x.line),
          link: { label: "Open the aircraft page", path: `/${slug}/aircraft` },
        };
      }
      break;
    }
    case "personal_reminder": {
      // A person's own dates (Account, Reminders): only ever sent to that person.
      const described = (Array.isArray(p.items) ? p.items : [])
        .map((raw) => {
          if (typeof raw !== "object" || raw === null) return null;
          const item = raw as Record<string, unknown>;
          const name = str(item.item);
          if (!name || typeof item.days !== "number" || typeof item.due !== "string") return null;
          const date = formatDateOnly(item.due);
          const warning = str(item.warning);
          if (item.days < 0) {
            return { line: `${name} has expired (${date})${warning ? `: ${warning}` : ""}`, short: `${name} has expired` };
          }
          const when = item.days === 0 ? "today" : `in ${plural(item.days, "day")}`;
          return { line: `${name} expires ${when} (${date})`, short: `${name} expires ${when}` };
        })
        .filter((x): x is { line: string; short: string } => x !== null);
      if (described.length > 0) {
        return {
          subject: described.length === 1 ? `Reminder: ${described[0].short}` : `Reminder: ${described.length} of your dates need attention`,
          headline: described.length === 1 ? "One of your dates needs attention" : `${described.length} of your dates need attention`,
          lines: described.map((x) => x.line),
          link: { label: "Open your reminders", path: `/${slug}/account?tab=reminders` },
        };
      }
      break;
    }
    case "statement_ready": {
      // The payload is this member's own part of the saved statement.
      const members = Array.isArray(p.members) ? (p.members as Record<string, unknown>[]) : [];
      const me = members[0];
      const monthKey = str(p.month).slice(0, 7);
      if (me && /^\d{4}-\d{2}$/.test(monthKey) && typeof me.total_pence === "number") {
        const label = monthLabel(monthKey);
        const total = me.total_pence;
        const updated = p.updated === true;
        const preview = p.preview === true;
        const closedInfo = (typeof p.closed === "object" && p.closed !== null ? p.closed : {}) as Record<string, unknown>;
        const by = str(closedInfo.closed_by_name);
        const note = str(closedInfo.note);
        const headline = total < 0 ? `Credit due: ${formatMoney(-total)}` : `Total: ${formatMoney(total)}`;
        const parts = [
          `Fixed share ${formatMoney(Number(me.fixed_pence) || 0)}`,
          `flying ${formatMoney(Number(me.hourly_pence) || 0)} (${formatHoursTenths(Number(me.hours_tenths) || 0)} h)`,
        ];
        if (Number(me.credit_pence) > 0) parts.push(`expenses you paid -${formatMoney(Number(me.credit_pence))}`);
        return {
          subject: `${preview ? "Preview: " : ""}Your ${label} statement${updated ? " (updated)" : ""}: ${total < 0 ? `credit due ${formatMoney(-total)}` : formatMoney(total)}`,
          headline: preview
            ? `Preview of your ${label} statement`
            : updated
              ? `Your ${label} statement was updated`
              : `Your ${label} statement is ready`,
          lines: [
            ...(preview ? ["This preview was sent only to you. Nothing has been emailed to members."] : []),
            headline,
            parts.join(", "),
            by ? `Closed by ${by}. The PDF is attached.` : "The PDF is attached.",
          ],
          quote: note ? { label: "Note", text: note } : undefined,
          link: { label: "Open your statement", path: `/${slug}/costs?month=${monthKey}` },
        };
      }
      break;
    }
    default:
      break;
  }
  // An unknown event, or one with nothing usable in it.
  return {
    subject: `Update from ${n.group_name}`,
    headline: `Something happened in ${n.group_name}`,
    lines: [],
    link: { label: "Open Blocktime", path: `/${slug}` },
  };
}

export function renderNotification(n: QueuedNotification, siteUrl: string): RenderedEmail {
  const base = siteUrl.replace(/\/+$/, "");
  const c = content(n);
  const url = `${base}${c.link.path}`;
  const settingsUrl = `${base}/${encodeURIComponent(n.group_slug)}/account?tab=notifications`;
  // An email about your own cancelled booking cannot be switched off, so it does not offer to.
  const mandatory = n.event === "booking_unavailable";
  // Personal reminders are about the person's own dates and are switched off on their Reminders tab.
  const personal = n.event === "personal_reminder";
  const reason = mandatory
    ? `You are getting this because a booking of yours in ${n.group_name} was cancelled. This email cannot be switched off.`
    : personal
      ? "You are getting this because of the dates you keep under Account, Reminders in Blocktime. Only you get it."
      : `You are getting this because you are a member of ${n.group_name} on Blocktime.`;
  const choiceUrl = personal ? `${base}/${encodeURIComponent(n.group_slug)}/account?tab=reminders` : settingsUrl;
  const choiceLabel = personal ? "Switch these reminder emails off" : "Choose which emails you get";

  const text = [
    c.headline,
    ...c.lines,
    c.quote ? `${c.quote.label ? `${c.quote.label}: ` : ""}${c.quote.text}` : "",
    "",
    `${c.link.label}: ${url}`,
    "",
    "--",
    reason,
    ...(mandatory ? [] : [`${choiceLabel}: ${choiceUrl}`]),
  ]
    .filter((line, i, all) => !(line === "" && (all[i - 1] === "" || i === 0)))
    .join("\n");

  const quoteBg = c.quote?.tone === "warning" ? "#fbf1e1" : "#f1f2ee";
  const quoteBorder = c.quote?.tone === "warning" ? "#b97327" : "#b9bcb1";
  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:0;background:#f4f5f0;">
<div style="max-width:520px;margin:0 auto;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#172026;">
  <p style="margin:0 0 20px;font-family:Menlo,Consolas,monospace;font-size:13px;color:#4f5a54;">blocktime &middot; ${escapeHtml(n.group_name)}</p>
  <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;font-weight:700;">${escapeHtml(c.headline)}</h1>
  ${c.lines.map((line) => `<p style="margin:0 0 8px;font-size:16px;line-height:1.5;">${escapeHtml(line)}</p>`).join("\n  ")}
  ${
    c.quote
      ? `<div style="margin:16px 0;padding:12px 14px;background:${quoteBg};border-left:4px solid ${quoteBorder};font-size:16px;line-height:1.5;white-space:pre-wrap;">${
          c.quote.label ? `<strong>${escapeHtml(c.quote.label)}:</strong> ` : ""
        }${escapeHtml(c.quote.text)}</div>`
      : ""
  }
  <p style="margin:24px 0;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;background:#172026;color:#f4f5f0;text-decoration:none;border-radius:999px;font-weight:600;font-size:15px;">${escapeHtml(c.link.label)}</a></p>
  <hr style="border:none;border-top:1px solid #d9dbd2;margin:28px 0 16px;">
  <p style="margin:0 0 6px;font-size:13px;line-height:1.5;color:#4f5a54;">${escapeHtml(reason)}</p>
  ${mandatory ? "" : `<p style="margin:0;font-size:13px;line-height:1.5;color:#4f5a54;"><a href="${escapeHtml(choiceUrl)}" style="color:#1f5673;">${escapeHtml(choiceLabel)}</a></p>`}
</div>
</body>
</html>`;

  return { subject: c.subject.replace(/\s+/g, " ").trim(), text, html };
}

// Used by "Send me a test email" under Account.
export function renderTestEmail(groupName: string, siteUrl: string): RenderedEmail {
  const base = siteUrl.replace(/\/+$/, "");
  return renderNotification(
    {
      id: "test",
      recipient_email: "",
      event: "chat_message",
      payload: {
        who: "Blocktime",
        message: "This is a test email. If you can read this, notifications reach you.",
      },
      group_name: groupName,
      group_slug: "",
    },
    base,
  );
}

// Exported for tests.
export { LONDON_TZ };
