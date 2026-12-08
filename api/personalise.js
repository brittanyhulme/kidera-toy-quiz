// Vercel Serverless Function
// Holds the Anthropic API key securely (server-side) and proxies the quiz's
// personalisation requests to Claude. The key is NEVER sent to the browser.
//
// Model choice:
//   ANTHROPIC_MODEL (Vercel env var) sets the main model. If it isn't set,
//   DEFAULT_MODEL below is used. To switch models, change the env var in
//   Vercel and redeploy. No code edit needed.
//   If the main model is retired or down, the next model in the list is tried.
//   If every model fails, the quiz falls back to Brittany's library notes.
//   api/health.js uses the same list (keep the two in step).
//
// Sonnet follows the quiz's hard rules (no mouthing, no health claims,
// only real product features) far more reliably than Haiku did, so the
// backups are Sonnet models only.

const DEFAULT_MODEL = "claude-sonnet-5-5";
const DEFAULT_BACKUPS = ["claude-sonnet-5", "claude-sonnet-4-6"];

function modelList() {
  const main = (process.env.ANTHROPIC_MODEL || "").trim() || DEFAULT_MODEL;
  const extra = (process.env.ANTHROPIC_BACKUP_MODELS || "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const backups = extra.length ? extra : DEFAULT_BACKUPS;
  return [main, ...backups].filter((m, i, all) => all.indexOf(m) === i);
}

// Errors worth trying the next model for: model not found or retired (404),
// a bad model name (400 mentioning the model), overloaded (529) or a server error.
function shouldTryNext(status, message) {
  if (status === 404 || status === 529 || status >= 500) return true;
  if (status === 400 && /model/i.test(message || "")) return true;
  return false;
}

export default async function handler(req, res) {
  // Only allow POST
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // ── Basic rate limiting (per-IP, in-memory) ──
  // Stops casual abuse. Resets when the function cold-starts, which is fine here.
  const ip = (req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  const now = Date.now();
  globalThis._rl = globalThis._rl || {};
  const last = globalThis._rl[ip] || 0;
  if (now - last < 2000) { // max 1 request per 2 seconds per IP
    return res.status(429).json({ error: "Too many requests, please slow down." });
  }
  globalThis._rl[ip] = now;

  try {
    const { messages, max_tokens } = req.body || {};
    if (!messages) {
      return res.status(400).json({ error: "Missing messages" });
    }

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      console.error("[personalise] ANTHROPIC_API_KEY is missing");
      return res.status(500).json({ error: "Server is missing its API key." });
    }

    const models = modelList();
    let lastStatus = 500;
    let lastMessage = "Upstream error";

    for (const model of models) {
      const anthropicRes = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: Math.min(max_tokens || 1400, 2000), // safety cap
          messages,
        }),
      });

      let data = null;
      try { data = await anthropicRes.json(); } catch (_) { data = null; }

      if (anthropicRes.ok) {
        if (model !== models[0]) {
          console.error(`[personalise] main model failed, served by backup ${model}`);
        }
        // Pass the response straight through so the quiz parses it exactly as before.
        return res.status(200).json(data);
      }

      lastStatus = anthropicRes.status;
      lastMessage = data?.error?.message || "Upstream error";
      console.error(`[personalise] ${model} failed: ${lastStatus} ${lastMessage}`);

      if (!shouldTryNext(lastStatus, lastMessage)) break;
    }

    return res.status(lastStatus).json({ error: lastMessage });
  } catch (err) {
    console.error("[personalise] unexpected error", err && err.message);
    return res.status(500).json({ error: "Something went wrong generating personalisation." });
  }
}
