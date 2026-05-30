const MAX_BODY_BYTES = 64 * 1024;
const MAX_TEXT_LENGTH = 2000;

module.exports = async function handler(req, res) {
    setCorsHeaders(req, res);

    if (req.method === "OPTIONS") {
        res.statusCode = 204;
        res.end();
        return;
    }

    if (req.method !== "POST") {
        res.statusCode = 405;
        res.setHeader("Allow", "POST, OPTIONS");
        res.json({ error: "Method not allowed" });
        return;
    }

    const supabaseUrl = normalizeSupabaseUrl(
        process.env.SUPABASE_URL ||
        process.env.SUPABASE_PROJECT_URL ||
        projectRefToUrl(process.env.SUPABASE_PROJECT_REF)
    );
    const supabaseKey =
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.SUPABASE_SECRET_KEY ||
        process.env.SUPABASE_API ||
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseKey) {
        res.statusCode = 500;
        res.json({
            error: "Supabase logging is not configured",
            requiredEnv: ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]
        });
        return;
    }

    try {
        const payload = await readJsonBody(req);
        const record = toResearchLogRecord(payload, req);

        const response = await fetch(`${supabaseUrl}/rest/v1/research_logs`, {
            method: "POST",
            headers: {
                "apikey": supabaseKey,
                "Authorization": `Bearer ${supabaseKey}`,
                "Content-Type": "application/json",
                "Prefer": "return=minimal"
            },
            body: JSON.stringify(record)
        });

        if (!response.ok) {
            const body = await response.text();
            console.error("Supabase insert failed", response.status, body);
            res.statusCode = 502;
            res.json({ error: "Could not save research log" });
            return;
        }

        res.statusCode = 204;
        res.end();
    } catch (error) {
        console.error("Research log error", error);
        res.statusCode = error.statusCode || 400;
        res.json({ error: error.publicMessage || "Invalid research log payload" });
    }
};

function setCorsHeaders(req, res) {
    const allowedOrigin = process.env.ALLOWED_ORIGIN || req.headers.origin || "*";
    res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

async function readJsonBody(req) {
    if (req.body && typeof req.body === "object") {
        return req.body;
    }

    if (typeof req.body === "string") {
        return parseJson(req.body);
    }

    const chunks = [];
    let totalBytes = 0;

    for await (const chunk of req) {
        totalBytes += chunk.length;
        if (totalBytes > MAX_BODY_BYTES) {
            const error = new Error("Payload too large");
            error.statusCode = 413;
            error.publicMessage = "Payload too large";
            throw error;
        }
        chunks.push(chunk);
    }

    return parseJson(Buffer.concat(chunks).toString("utf8"));
}

function parseJson(value) {
    try {
        return JSON.parse(value || "{}");
    } catch {
        const error = new Error("Invalid JSON");
        error.statusCode = 400;
        error.publicMessage = "Invalid JSON";
        throw error;
    }
}

function toResearchLogRecord(payload, req) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        const error = new Error("Payload must be an object");
        error.statusCode = 400;
        error.publicMessage = "Payload must be an object";
        throw error;
    }

    const eventType = cleanText(payload.type, 80);
    if (!eventType) {
        const error = new Error("Missing event type");
        error.statusCode = 400;
        error.publicMessage = "Missing event type";
        throw error;
    }

    const preciseLocation = jsonObjectOrNull(payload.preciseLocation);
    const details = jsonObjectOrNull(payload.details) || {};

    return {
        event_type: eventType,
        client_created_at: cleanDate(payload.createdAt),
        session_id: cleanText(payload.sessionId, 120),
        consent: cleanText(payload.consent, 40),
        precise_location: preciseLocation,
        user_latitude: cleanCoordinate(preciseLocation?.lat, -90, 90),
        user_longitude: cleanCoordinate(preciseLocation?.lon, -180, 180),
        location_accuracy_meters: cleanNumber(preciseLocation?.accuracyMeters, 0, 100000),
        user_address: cleanText(preciseLocation?.address, 2000),
        search_term: cleanText(details.search?.term, 500),
        details,
        user_agent: cleanText(req.headers["user-agent"], 512)
    };
}

function cleanText(value, maxLength) {
    if (typeof value !== "string") {
        return null;
    }

    const cleaned = value.replace(/\s+/g, " ").trim();
    if (!cleaned) {
        return null;
    }

    return cleaned.slice(0, Math.min(maxLength, MAX_TEXT_LENGTH));
}

function cleanDate(value) {
    if (typeof value !== "string") {
        return new Date().toISOString();
    }

    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function jsonObjectOrNull(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return null;
    }

    return value;
}

function cleanCoordinate(value, min, max) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < min || number > max) {
        return null;
    }

    return number;
}

function cleanNumber(value, min, max) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < min || number > max) {
        return null;
    }

    return number;
}

function normalizeSupabaseUrl(value) {
    if (!value) {
        return "";
    }

    return String(value).trim().replace(/\/+$/, "");
}

function projectRefToUrl(value) {
    if (!value) {
        return "";
    }

    return `https://${String(value).trim()}.supabase.co`;
}
