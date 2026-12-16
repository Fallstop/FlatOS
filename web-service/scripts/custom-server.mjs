// Custom dev server wrapper that combines Next.js + WebSocket print server on a single port.

import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import next from "next";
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

const port = parseInt(process.env.PORT || "3000", 10);
const hostname = process.env.HOSTNAME || "0.0.0.0";
const dev = process.env.NODE_ENV !== "production";

// Initialize Next.js
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

// Track connected printer clients
const printerClients = new Set();

await app.prepare();

const server = createServer((req, res) => {
    let pathname = req.url || "/";
    try {
        pathname = new URL(pathname, `http://localhost:${port}`).pathname;
    } catch {
        // Fall through
    }

    // Handle print server HTTP routes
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
    handle(req, res);
});

// Let Next.js set up its HMR WebSocket handler on the server first
app.setupWebSocketHandler(server);

// WebSocket server for printer clients (noServer mode)
const wss = new WebSocketServer({ noServer: true });

// Prepend our own upgrade listener so /print/ws is handled by us,
// and everything else falls through to Next.js's listener registered above.
const listeners = server.listeners("upgrade");
server.removeAllListeners("upgrade");

server.on("upgrade", (req, socket, head) => {
    let urlObj;
    try {
        urlObj = new URL(req.url || "/", `http://localhost:${port}`);
    } catch {
        socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
        socket.destroy();
        return;
    }

    if (urlObj.pathname === "/print/ws") {
        const token = urlObj.searchParams.get("token") || "";
        const printerToken = getPrinterToken();
        if (!printerToken || !safeEqual(token, printerToken)) {
            socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
            socket.destroy();
            return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
            wss.emit("connection", ws, req);
        });
    } else {
        // Forward to Next.js HMR handler
        for (const listener of listeners) {
            listener.call(server, req, socket, head);
        }
    }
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

server.listen(port, hostname, () => {
    console.log(`[server] Ready on http://${hostname}:${port} (Next.js + Print WebSocket)`);
});
