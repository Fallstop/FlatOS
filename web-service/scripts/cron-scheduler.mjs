// Simple cron scheduler that runs alongside the Next.js server
// Triggers transaction sync every 90 minutes
// Prints weekly receipt after the first successful sync on Friday after 8pm

const SYNC_INTERVAL_MS = 90 * 60 * 1000; // 90 minutes
const REQUEST_TIMEOUT_MS = 120 * 1000; // 2 minutes
const CRON_SECRET = process.env.CRON_SECRET;
const TIMEZONE = process.env.TIMEZONE || "Pacific/Auckland";
const BASE_URL = `http://localhost:${process.env.PORT || "3000"}`;

// Track whether we've already printed this week (resets each Friday)
let lastPrintedWeek = null;
let syncRunning = false;

function getLocalDate() {
    return new Date(new Date().toLocaleString("en-US", { timeZone: TIMEZONE }));
}

function getWeekKey(date) {
    return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

async function waitForServerReady(maxWaitMs = 120_000) {
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
        try {
            const res = await fetch(`${BASE_URL}/api/health`, {
                signal: AbortSignal.timeout(5_000),
            });
            if (res.ok) return true;
        } catch {
            // Server still booting
        }
        await new Promise((r) => setTimeout(r, 2_000));
    }
    return false;
}

async function tryWeeklyPrint() {
    const now = getLocalDate();
    const dayOfWeek = now.getDay(); // 0=Sun, 5=Fri
    const hour = now.getHours();

    // Only print on Friday after 8pm
    if (dayOfWeek !== 5 || hour < 20) {
        return;
    }

    const weekKey = getWeekKey(now);
    if (lastPrintedWeek === weekKey) {
        return; // Already printed this Friday
    }

    console.log(`[cron] Friday after 8pm — triggering weekly receipt print...`);

    try {
        const response = await fetch(`${BASE_URL}/api/cron/print-weekly`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${CRON_SECRET}`,
            },
            signal: AbortSignal.timeout(30_000),
        });

        if (response.ok) {
            const result = await response.json();
            console.log(`[cron] Weekly receipt printed:`, JSON.stringify(result));
            lastPrintedWeek = weekKey;
        } else {
            console.error(`[cron] Weekly print failed with status ${response.status}`);
        }
    } catch (error) {
        console.error(`[cron] Weekly print error:`, error.message);
    }
}

async function runSync() {
    if (!CRON_SECRET) {
        console.error("[cron] CRON_SECRET not set, skipping sync");
        return;
    }
    if (syncRunning) {
        console.warn("[cron] Previous sync still in progress, skipping tick");
        return;
    }

    syncRunning = true;
    let syncSucceeded = false;
    const timestamp = new Date().toISOString();
    console.log(`[cron] ${timestamp} - Running transaction sync...`);

    try {
        const response = await fetch(`${BASE_URL}/api/cron/sync`, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${CRON_SECRET}`,
            },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });

        if (response.ok) {
            const result = await response.json();
            console.log(`[cron] ${timestamp} - Sync complete:`, JSON.stringify(result));
            syncSucceeded = true;
        } else {
            const text = await response.text().catch(() => "");
            console.error(`[cron] ${timestamp} - Sync failed with status ${response.status}: ${text}`);
        }
    } catch (error) {
        console.error(`[cron] ${timestamp} - Sync error:`, error.message);
    } finally {
        syncRunning = false;
    }

    // Only print weekly receipt when bank data just synced cleanly
    if (syncSucceeded) {
        await tryWeeklyPrint();
    }
}

console.log("[cron] Scheduler started, waiting for server health check...");
waitForServerReady().then((ready) => {
    if (!ready) {
        console.warn("[cron] Health check timed out after 120s — starting schedule anyway");
    }
    console.log("[cron] Running initial sync...");
    runSync();

    console.log(`[cron] Scheduling sync every ${SYNC_INTERVAL_MS / 60000} minutes`);
    setInterval(runSync, SYNC_INTERVAL_MS);
});

process.on("SIGTERM", () => {
    console.log("[cron] Received SIGTERM, shutting down...");
    process.exit(0);
});
