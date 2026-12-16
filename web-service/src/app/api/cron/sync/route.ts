import { NextResponse } from "next/server";
import { syncTransactions, triggerManualRefresh } from "@/lib/sync";
import { rematchAllExpenseTransactions } from "@/lib/expense-matching";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";

// This endpoint should be called by a cron job every ~1.5 hours
// (the bundled scripts/cron-scheduler.mjs does this automatically).
// The endpoint is protected by a secret token.
// Optional query params:
//   ?full=true     -> full-history Akahu backfill (migrates _migrated IDs)
//   ?rematch=true  -> also re-run expense rule categorization

async function handleCronSync(request: Request) {
    const expectedToken = process.env.CRON_SECRET;

    if (!expectedToken) {
        console.error("CRON_SECRET not configured");
        return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
    }

    if (!isAuthorizedCronRequest(request, expectedToken)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const url = new URL(request.url);
        const fullHistory = url.searchParams.get("full") === "true" || url.searchParams.get("full") === "1";
        const rematchExpenses = url.searchParams.get("rematch") === "true" || url.searchParams.get("rematch") === "1";

        // Sync first: Akahu's refreshAll only ENQUEUES a bank refresh (it takes
        // seconds to minutes to complete), so syncing immediately after a
        // refresh reads the pre-refresh cache anyway. Syncing first and then
        // requesting a refresh means each cron run ingests the data the
        // previous run's refresh produced — data is at most one cycle old,
        // and no refresh is wasted.
        const syncResult = await syncTransactions({ fullHistory });
        const expenseRematch = rematchExpenses ? await rematchAllExpenseTransactions() : undefined;
        const refreshResult = await triggerManualRefresh();

        const hasSyncErrors = syncResult.errors.length > 0;
        return NextResponse.json(
            {
                refresh: refreshResult,
                sync: syncResult,
                ...(expenseRematch ? { expenseRematch } : {}),
                timestamp: new Date().toISOString(),
            },
            { status: hasSyncErrors ? 500 : 200 }
        );
    } catch (error) {
        console.error("Cron sync failed:", error);
        return NextResponse.json({ error: "Sync failed" }, { status: 500 });
    }
}

// Accept both GET and POST: the bundled scheduler uses GET, and the README's
// external-cron example uses POST.
export { handleCronSync as GET, handleCronSync as POST };
