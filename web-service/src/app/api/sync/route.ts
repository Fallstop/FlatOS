import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { syncTransactions, triggerManualRefresh, canTriggerManualRefresh, getLastSyncTime } from "@/lib/sync";

export async function POST(request: Request) {
    const session = await auth();

    // Require a user that still exists in the DB (session.user.id is only set
    // when the whitelist row is present) — a removed flatmate's JWT stays
    // valid for up to 30 days otherwise.
    if (!session?.user?.id) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const action = body?.action;

    try {
        if (action === "sync") {
            // Sync transactions from Akahu cache
            const result = await syncTransactions();
            revalidatePath("/transactions");
            revalidatePath("/balances");
            revalidatePath("/weekly");
            revalidatePath("/expenses");
            revalidatePath("/");
            return NextResponse.json(result, { status: result.errors.length > 0 ? 500 : 200 });
        }

        if (action === "refresh") {
            // Only admin can trigger manual refresh (rate limited)
            if (session.user.role !== "admin") {
                return NextResponse.json({ error: "Only admins can trigger manual refresh" }, { status: 403 });
            }

            const result = await triggerManualRefresh();
            const status = result.success ? 200 : result.message.startsWith("Rate limited") ? 429 : 500;
            return NextResponse.json(result, { status });
        }

        return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    } catch (error) {
        console.error("[api/sync] POST error:", error);
        return NextResponse.json({ error: "Sync operation failed" }, { status: 500 });
    }
}

export async function GET() {
    const session = await auth();

    if (!session?.user?.id) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const lastSyncTime = await getLastSyncTime();
        const { canRefresh, nextRefreshAt } = await canTriggerManualRefresh();

        return NextResponse.json({
            lastSyncTime,
            canRefresh,
            nextRefreshAt,
        });
    } catch (error) {
        console.error("[api/sync] GET error:", error);
        return NextResponse.json({ error: "Failed to read sync status" }, { status: 500 });
    }
}
