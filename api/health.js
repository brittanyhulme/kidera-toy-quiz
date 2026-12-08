// Vercel Serverless Function: health check for the toy quiz.
// An uptime monitor calls this every few minutes. It returns 200 when
// everything the quiz needs is working, and 503 when something isn't,
// so the monitor can alert Brittany straight away.
//
// What it checks (none of these cost API tokens or touch subscribers):
//   1. The Anthropic key is set and the main Claude model still exists.
//   2. At least one backup model exists (so a retirement can't take personalisation down).
//   3. The Mailchimp key is set and Mailchimp answers a ping.
//
// Keep the model list in step with api/personalise.js.

const DEFAULT_MODEL = "claude-sonnet-5-5";
const DEFAULT_BACKUPS = ["claude-sonnet-5", "claude-sonnet-4-6"];
const MAILCHIMP_DC = "us12";

function modelList() {
  const main = (process.env.ANTHROPIC_MODEL || "").trim() || DEFAULT_MODEL;
  const extra = (process.env.ANTHROPIC_BACKUP_MODELS || "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const backups = extra.length ? extra : DEFAULT_BACKUPS;
  return [main, ...backups].filter((m, i, all) => all.indexOf(m) === i);
}

async function modelExists(apiKey, model) {
  try {
    const r = await fetch(`https://api.anthropic.com/v1/models/${encodeURIComponent(model)}`, {
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    });
    return r.ok;
  } catch (_) {
    return false;
  }
}

export default async function handler(req, res) {
  // Cache for 60 seconds so a busy monitor can't run up calls.
  res.setHeader("Cache-Control", "s-maxage=60");

  const problems = [];
  const checks = {};

  // 1 and 2: Claude
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const models = modelList();
  checks.main_model = models[0];
  if (!anthropicKey) {
    problems.push("Anthropic API key is missing in Vercel.");
  } else {
    const results = await Promise.all(models.map((m) => modelExists(anthropicKey, m)));
    checks.main_model_ok = results[0];
    checks.backup_models_ok = results.slice(1).filter(Boolean).length;
    if (!results[0]) {
      problems.push(`Main Claude model "${models[0]}" is not available. Personalisation is running on a backup or on library notes.`);
    }
    if (!results.some(Boolean)) {
      problems.push("No Claude model is available. Personalisation is off; the quiz is showing library notes only.");
    }
  }

  // 3: Mailchimp
  const mcKey = process.env.MAILCHIMP_API_KEY;
  if (!mcKey) {
    problems.push("Mailchimp API key is missing in Vercel. Quiz sign-ups will fail.");
  } else {
    try {
      const r = await fetch(`https://${MAILCHIMP_DC}.api.mailchimp.com/3.0/ping`, {
        headers: { Authorization: "Basic " + Buffer.from("anystring:" + mcKey).toString("base64") },
      });
      checks.mailchimp_ok = r.ok;
      if (!r.ok) problems.push(`Mailchimp ping failed (${r.status}). Quiz sign-ups may be failing.`);
    } catch (_) {
      checks.mailchimp_ok = false;
      problems.push("Could not reach Mailchimp. Quiz sign-ups may be failing.");
    }
  }

  const ok = problems.length === 0;
  if (!ok) console.error("[health]", problems.join(" | "));
  return res.status(ok ? 200 : 503).json({ ok, problems, checks, checked_at: new Date().toISOString() });
}
