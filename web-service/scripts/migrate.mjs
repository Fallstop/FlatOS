import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const dbPath = process.env.SQLITE_DB_PATH || "./data/sqlite.db";
const migrationsFolder = "./drizzle";

// Ensure directory exists
const dir = dirname(dbPath);
if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
}

console.log(`Running migrations on database: ${dbPath}`);

const sqlite = new Database(dbPath);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("busy_timeout = 5000");
const db = drizzle(sqlite);

function loadJournalMigrations() {
    const journalPath = join(migrationsFolder, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf-8"));
    return journal.entries.map((entry) => {
        const sqlContent = readFileSync(join(migrationsFolder, `${entry.tag}.sql`), "utf-8");
        const hash = createHash("sha256").update(sqlContent).digest("hex");
        return { tag: entry.tag, when: entry.when, hash };
    });
}

/**
 * Clean up legacy filename-based entries in __drizzle_migrations that an
 * earlier version of this script wrote with created_at = Date.now(). Those
 * future timestamps would otherwise cause Drizzle's migrator to silently skip
 * all subsequent migrations forever.
 */
function repairLegacyMigrationRows(journalEntries) {
    const migrationsTableExists = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='__drizzle_migrations'")
        .get();
    if (!migrationsTableExists) return;

    const tagSet = new Set(journalEntries.map((e) => e.tag));
    const rows = sqlite.prepare("SELECT id, hash, created_at FROM __drizzle_migrations").all();
    const deleteByHash = sqlite.prepare("DELETE FROM __drizzle_migrations WHERE hash = ?");
    const existingHashes = new Set(rows.map((r) => r.hash));
    const insertStmt = sqlite.prepare(
        "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)"
    );

    for (const row of rows) {
        if (tagSet.has(row.hash)) {
            const entry = journalEntries.find((e) => e.tag === row.hash);
            deleteByHash.run(row.hash);
            if (entry && !existingHashes.has(entry.hash)) {
                insertStmt.run(entry.hash, entry.when);
                existingHashes.add(entry.hash);
            }
            console.log(`  Repaired legacy migration tracking row: ${row.hash}`);
        }
    }
}

/**
 * Bootstrap __drizzle_migrations only for legacy databases that were created
 * with `drizzle-kit push` (tables exist, __drizzle_migrations does not).
 */
function initializeMigrationsForPushDatabase(journalEntries) {
    const migrationsTableExists = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='__drizzle_migrations'")
        .get();
    if (migrationsTableExists) {
        return false;
    }

    const userTableExists = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='user'")
        .get();
    if (!userTableExists) {
        return false; // Fresh database — let Drizzle migrate create everything
    }

    console.log("Database was created with 'drizzle-kit push' - initializing migration tracking...");

    sqlite.exec(`
        CREATE TABLE IF NOT EXISTS __drizzle_migrations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            hash TEXT NOT NULL,
            created_at numeric
        )
    `);

    const insertStmt = sqlite.prepare(
        "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)"
    );

    const hasLandlords = Boolean(
        sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='landlords'").get()
    );
    const hasExpenses = Boolean(
        sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='expense_categories'").get()
    );

    for (const entry of journalEntries) {
        // Only mark migrations whose schema is actually present
        if (entry.tag === "0004_thin_ultimatum" && !hasLandlords) continue;
        if (entry.tag === "0005_elite_gideon" && !hasExpenses) continue;
        insertStmt.run(entry.hash, entry.when);
        console.log(`  Marked as applied: ${entry.tag}`);
    }

    console.log("Migration tracking initialized.");
    return true;
}

/**
 * Ensure secondary performance indexes exist (idempotent).
 */
function ensureIndexes() {
    sqlite.exec(`
        CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions (date);
        CREATE INDEX IF NOT EXISTS idx_transactions_matched_user_id ON transactions (matched_user_id);
        CREATE INDEX IF NOT EXISTS idx_transactions_match_type ON transactions (match_type);
        CREATE INDEX IF NOT EXISTS idx_transactions_matched_landlord_id ON transactions (matched_landlord_id);
        CREATE INDEX IF NOT EXISTS idx_payment_schedules_user_id ON payment_schedules (user_id);
        CREATE INDEX IF NOT EXISTS idx_expense_transactions_category_id ON expense_transactions (category_id);
        CREATE INDEX IF NOT EXISTS idx_expense_matching_rules_category_id ON expense_matching_rules (category_id);
    `);
}

try {
    const journalEntries = loadJournalMigrations();

    // Clean up any stray empty landlords table on a fresh DB
    const txExists = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='transactions'")
        .get();
    if (!txExists) {
        const strayLandlords = sqlite
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='landlords'")
            .get();
        if (strayLandlords) {
            const rowCount = sqlite.prepare("SELECT COUNT(*) as count FROM landlords").get();
            if (rowCount.count === 0) {
                sqlite.exec("DROP TABLE landlords");
            }
        }
    }

    repairLegacyMigrationRows(journalEntries);
    initializeMigrationsForPushDatabase(journalEntries);

    migrate(db, { migrationsFolder });
    ensureIndexes();
    console.log("Migrations complete!");
} catch (error) {
    console.error("Migration failed:", error.message);
    throw error;
} finally {
    sqlite.close();
}
