import { formatInTimeZone } from "date-fns-tz";
import { getWeekStart, getWeekEnd, TIMEZONE } from "./constants";
import { getWeekPaymentStatus, type WeekPaymentStatus } from "./utils";

// Receipts must show dates on the flat's calendar regardless of server timezone
const fmt = (date: Date, pattern: string) => formatInTimeZone(date, TIMEZONE, pattern);

interface WeekSummaryEntry {
    userId: string;
    userName: string | null;
    amountDue: number;
    amountPaid: number;
    status: WeekPaymentStatus;
}

interface WeekFlatmateEntry {
    userId?: string;
    userName: string | null;
    amountDue: number;
    amountPaid: number;
}

export interface AllTimeBalanceEntry {
    userId?: string;
    userName: string | null;
    totalDue: number;
    totalPaid: number;
    balance: number; // positive = credit, negative = owes
}

function formatStatusText(status: string, paid: number, due: number): string {
    switch (status) {
        case "paid": return "PAID";
        case "overpaid": return `OVERPAID (+$${(paid - due).toFixed(2)})`;
        case "partial": return `PARTIAL (-$${(due - paid).toFixed(2)})`;
        case "unpaid": return "UNPAID";
        case "in-progress": return "DUE THURSDAY";
        default: return status.toUpperCase();
    }
}

function formatBalanceAmount(amount: number): string {
    const cents = Math.round(amount * 100);
    if (cents >= 0) {
        return `$${(cents / 100).toFixed(2)}`;
    }
    return `-$${(Math.abs(cents) / 100).toFixed(2)}`;
}

function sanitizeReceiptName(raw: string | null, maxLen = 36): string {
    const clean = (raw || "Unknown").replace(/[\r\n\t\x00-\x1f\x7f]/g, " ").trim() || "Unknown";
    return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function formatReceiptBody(
    weekStart: Date,
    weekEnd: Date,
    entries: Array<{
        userId?: string;
        userName: string | null;
        amountDue: number;
        amountPaid: number;
        status: string;
    }>,
    allTimeBalances?: AllTimeBalanceEntry[],
): string {
    const W = 48;
    const center = (s: string) => {
        const pad = Math.max(0, Math.floor((W - s.length) / 2));
        return " ".repeat(pad) + s;
    };
    const padRight = (label: string, value: string) => {
        const gap = Math.max(1, W - label.length - value.length);
        return label + " ".repeat(gap) + value;
    };

    // Look up all-time balances by userId — display names can be missing or
    // duplicated, which would print one flatmate's balance under another.
    const balanceByUserId = new Map<string, AllTimeBalanceEntry>();
    if (allTimeBalances) {
        for (const b of allTimeBalances) {
            if (b.userId) balanceByUserId.set(b.userId, b);
        }
    }

    const lines: string[] = [];

    lines.push("=".repeat(W));
    lines.push(center("FLAT WEEKLY BALANCE REPORT"));
    lines.push(center(`${fmt(weekStart, "EEE d MMM")} - ${fmt(weekEnd, "EEE d MMM yyyy")}`));
    lines.push("=".repeat(W));
    lines.push("");

    let totalDue = 0;
    let totalPaid = 0;

    for (const entry of entries) {
        const name = sanitizeReceiptName(entry.userName);
        const allTime = entry.userId ? balanceByUserId.get(entry.userId) : undefined;
        const hasWeekActivity = entry.amountDue > 0 || entry.amountPaid > 0;
        const hasAllTimeActivity = allTime && (allTime.totalDue > 0 || allTime.totalPaid > 0);

        if (!hasWeekActivity && !hasAllTimeActivity) continue;

        const isBehind = allTime && allTime.balance < -0.01;

        if (isBehind) {
            lines.push(padRight(`>>> ${name}`, "<<<"));
        } else {
            lines.push(name);
        }

        if (hasWeekActivity) {
            const status = formatStatusText(entry.status, entry.amountPaid, entry.amountDue);
            lines.push(padRight("  This Week:", status));
            lines.push(padRight("    Due:", `$${entry.amountDue.toFixed(2)}`));
            lines.push(padRight("    Paid:", `$${entry.amountPaid.toFixed(2)}`));
        }

        if (allTime) {
            lines.push(padRight("  All-Time:", formatBalanceAmount(allTime.balance)));
            if (isBehind) {
                lines.push(center("*** BEHIND ***"));
            }
        }

        lines.push("");

        totalDue += entry.amountDue;
        totalPaid += entry.amountPaid;
    }

    const balance = totalPaid - totalDue;

    lines.push("-".repeat(W));
    lines.push(padRight("Week Due:", `$${totalDue.toFixed(2)}`));
    lines.push(padRight("Week Paid:", `$${totalPaid.toFixed(2)}`));
    lines.push(padRight("Week Balance:", formatBalanceAmount(balance)));
    lines.push("=".repeat(W));
    lines.push(center(`Printed ${fmt(new Date(), "d MMM yyyy")}`));

    return lines.join("\n");
}

/**
 * Format the current week summary (from getCurrentWeekSummary) as a receipt.
 */
export function formatWeeklyReceipt(summary: WeekSummaryEntry[], allTimeBalances?: AllTimeBalanceEntry[]): string {
    const now = new Date();
    return formatReceiptBody(
        getWeekStart(now),
        getWeekEnd(now),
        summary,
        allTimeBalances,
    );
}

/**
 * Format an arbitrary week's flatmate data as a receipt.
 * Used from the weekly view to print any week.
 */
export function formatWeekViewReceipt(
    weekStart: Date,
    weekEnd: Date,
    flatmates: WeekFlatmateEntry[],
    allTimeBalances?: AllTimeBalanceEntry[],
    isInProgress = false,
): string {
    const entries = flatmates.map((f) => ({
        ...f,
        status: getWeekPaymentStatus({
            amountPaid: f.amountPaid,
            amountDue: f.amountDue,
            isInProgress,
        }),
    }));
    return formatReceiptBody(weekStart, weekEnd, entries, allTimeBalances);
}
