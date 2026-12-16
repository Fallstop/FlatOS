import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sql } from "drizzle-orm";

export async function GET() {
    try {
        db.get(sql`SELECT 1`);
        return NextResponse.json({
            status: "ok",
            timestamp: new Date().toISOString(),
        });
    } catch (error) {
        console.error("Health check DB error:", error);
        return NextResponse.json(
            { status: "error", error: "Database unavailable" },
            { status: 503 }
        );
    }
}
