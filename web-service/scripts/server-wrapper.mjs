// Production server wrapper.
// Intercepts the HTTP server that Next.js standalone server.js creates,
// injects print server routes and WebSocket support on the same port.

import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";

const MAX_PRINT_BODY_BYTES = 64 * 1024; // 64 KB

function safeEqual(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || !b) return false;
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

function getPrinterToken() {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) return null;
    return createHash("sha256").update(`printer:${cronSecret}`).digest("hex").slice(0, 32);
}

// Track connected printer clients
const printerClients = new Set();

// Monkey-patch http.createServer to wrap the Next.js request handler
const originalCreateServer = http.createServer;
http.createServer = function (...args) {
    const hasOptions = typeof args[0] !== "function";
    const options = hasOptions ? args[0] : undefined;
    const nextHandler = hasOptions ? args[1] : args[0];

    const wrappedHandler = (req, res) => {
        let pathname = req.url || "/";
        try {
            pathname = new URL(pathname, "http://localhost").pathname;
        } catch {
            // Keep raw pathname fallback
        }

        // Handle print server HTTP routes before Next.js
        if (pathname === "/print/status" && req.method === "GET") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ clients: printerClients.size }));
            return;
        }

        if (pathname === "/print/send" && req.method === "POST") {
            const authHeader = req.headers.authorization || "";
            const cronSecret = process.env.CRON_SECRET;
            if (!cronSecret || !safeEqual(authHeader, `Bearer ${cronSecret}`)) {
                res.writeHead(401, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ error: "Unauthorized" }));
                return;
            }

            let body = "";
            let bytes = 0;
            let tooLarge = false;
            req.on("data", (chunk) => {
                bytes += chunk.length;
                if (bytes > MAX_PRINT_BODY_BYTES) {
                    tooLarge = true;
                    res.writeHead(413, { "Content-Type": "application/json" });
                    res.end(JSON.stringify({ error: "Payload too large" }));
                    req.destroy();
                    return;
                }
                body += chunk;
            });
            req.on("end", () => {
                if (tooLarge) return;
                try {
                    const { text } = JSON.parse(body);
                    if (typeof text !== "string" || text.length === 0) {
                        res.writeHead(400, { "Content-Type": "application/json" });
                        res.end(JSON.stringify({ error: "Missing 'text' string field" }));
                        return;
                    }

                    let sent = 0;
                    for (const client of printerClients) {
                        if (client.readyState === WebSocket.OPEN) {
                            try {
                                client.send(text);
                                sent++;
                            } catch (sendErr) {
                                console.error("[print-server] Send failed:", sendErr.message);
                            }
                        }
                    }

                    console.log(`[print-server] Broadcast to ${sent}/${printerClients.size} clients (${text.length} chars)`);
                    res.writeHead(200, { "Content-Type": "application/json" });
                    res.end(JSON.stringify({ success: true, sent, total: printerClients.size }));
                } catch {
                    res.writeHead(400, { "Content-Type": "application/json" });
                    res.end(JSON.stringify({ error: "Invalid JSON body" }));
                }
            });
            return;
        }

        // Everything else goes to Next.js
        nextHandler(req, res);
    };

    // Create the real server with our wrapped handler
    const server = hasOptions
        ? originalCreateServer.call(this, options, wrappedHandler)
        : originalCreateServer.call(this, wrappedHandler);

    // Restore original createServer (only need to patch once)
    http.createServer = originalCreateServer;

    // Attach WebSocket server with token auth via verifyClient
    const wss = new WebSocketServer({
        server,
        path: "/print/ws",
        verifyClient: ({ req }, done) => {
            try {
                const url = new URL(req.url || "/", "http://localhost");
                const token = url.searchParams.get("token") || "";
                const printerToken = getPrinterToken();
                if (!printerToken || !safeEqual(token, printerToken)) {
                    done(false, 401, "Unauthorized");
                    return;
                }
                done(true);
            } catch {
                done(false, 400, "Bad Request");
            }
        },
    });

    wss.on("connection", (ws, req) => {
        const addr = req.socket.remoteAddress;
        ws.isAlive = true;
        printerClients.add(ws);
        console.log(`[print-server] Printer connected from ${addr} (${printerClients.size} total)`);

        ws.on("pong", () => { ws.isAlive = true; });

        ws.on("close", () => {
            printerClients.delete(ws);
            console.log(`[print-server] Printer disconnected (${printerClients.size} remaining)`);
        });

        ws.on("error", (err) => {
            console.error(`[print-server] Client error:`, err.message);
            printerClients.delete(ws);
        });
    });

    // Ping all printer clients every 30s, terminate unresponsive ones
    const pingInterval = setInterval(() => {
        for (const ws of printerClients) {
            if (ws.isAlive === false) {
                console.log("[print-server] Terminating unresponsive client");
                printerClients.delete(ws);
                ws.terminate();
                continue;
            }
            ws.isAlive = false;
            ws.ping();
        }
    }, 30_000);

    wss.on("close", () => clearInterval(pingInterval));

    const shutdown = () => {
        clearInterval(pingInterval);
        wss.close();
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 5_000).unref();
    };
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);

    console.log("[print-server] WebSocket attached to Next.js server at /print/ws");

    return server;
};

// Now load the standalone server.js — it will call http.createServer() which we've patched
await import("../server.js");
