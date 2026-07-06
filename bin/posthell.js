#!/usr/bin/env node
// posthell CLI - a thin proxy over the posthell MCP server (/api/mcp).
//
// WHY A CLI: agents (Claude Code, OpenClaw, Cursor) drive a CLI with far fewer
// tokens than hand-composing JSON-RPC, and it fails less. This binary speaks the
// exact same MCP endpoint an MCP client would, with the exact same per-key auth and
// safety gates - it adds NO new server surface and NO new permissions.
//
// SAFETY (inherited from the server, not re-implemented here):
//   - `draft` never publishes; the user approves in the dashboard.
//   - `publish` only works if the user enabled publishing for this key, and only
//     sends to NON-X networks. X is always saved as a draft for human approval
//     (X posts cost money). None of that is decided here - the server enforces it.
//
// Auth:   PH_API_KEY  (a ph_... key from posthell Settings -> Agent access)
// Target: PH_API_URL  (default https://www.posthell.com/api/mcp)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8"));

const API_URL = process.env.PH_API_URL || "https://www.posthell.com/api/mcp";
const API_KEY = process.env.PH_API_KEY || process.env.POSTHELL_API_KEY || "";

// A clean, user-facing failure (message printed to stderr, exit 1) vs an unexpected
// crash (full stack). Keeps agent-facing output tidy and parseable.
class CliError extends Error {}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  const alias = { c: "content", p: "platforms", s: "schedule", t: "schedule", n: "limit" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { positional.push(...argv.slice(i + 1)); break; }
    let key = null;
    if (a.startsWith("--")) key = a.slice(2);
    else if (a.startsWith("-") && a.length === 2) key = alias[a[1]] || a[1];
    if (key !== null) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) flags[key] = true;
      else { flags[key] = next; i++; }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

// Both the MCP JSON body response (enableJsonResponse) and, defensively, an SSE
// stream carry one JSON-RPC message. Extract it either way.
function parseRpcBody(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed);
  const dataLine = trimmed.split("\n").reverse().find((l) => l.startsWith("data:"));
  if (dataLine) return JSON.parse(dataLine.slice(5).trim());
  throw new CliError("Unexpected response from the posthell server.");
}

async function rpc(method, params) {
  if (!API_KEY) {
    throw new CliError(
      "No API key. Set PH_API_KEY to a key from posthell Settings -> Agent access:\n" +
      "  export PH_API_KEY=ph_your_key_here"
    );
  }
  let res;
  try {
    res = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "Authorization": `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  } catch (err) {
    throw new CliError(`Could not reach posthell at ${API_URL} (${err.message}).`);
  }
  if (res.status === 401) {
    throw new CliError("Invalid or revoked API key. Create a new one in posthell Settings -> Agent access.");
  }
  const raw = await res.text();
  const msg = parseRpcBody(raw);
  if (msg.error) throw new CliError(msg.error.message || "The posthell server rejected the request.");
  return msg.result;
}

// Call an MCP tool and return its parsed JSON payload. Tool-level failures (isError)
// surface as CliError with the server's own human-readable message.
async function callTool(name, args) {
  const result = await rpc("tools/call", { name, arguments: args });
  const text = result?.content?.[0]?.text ?? "";
  if (result?.isError) {
    if (/tool .* not found/i.test(text) && name === "publish_post") {
      throw new CliError(
        "Publishing isn't enabled for this key. In posthell Settings -> Agent access, flip the key to \"Publishing\", then retry. Until then use `posthell draft`."
      );
    }
    throw new CliError(text || `${name} failed.`);
  }
  try { return JSON.parse(text); } catch { return text; }
}

function out(data) {
  process.stdout.write((typeof data === "string" ? data : JSON.stringify(data, null, 2)) + "\n");
}

function csv(v) {
  if (v === undefined || v === true) return undefined;
  return String(v).split(",").map((s) => s.trim()).filter(Boolean);
}

function bodyFrom(positional, flags) {
  // Text can come from the flag (-c/--content) or the trailing positional args.
  const fromPositional = positional.slice(1).join(" ").trim();
  const fromFlag = typeof flags.content === "string" ? flags.content.trim() : "";
  return fromFlag || fromPositional;
}

const HELP = `posthell ${pkg.version} - social posting for AI agents

Usage: posthell <command> [text] [options]

Commands
  shape <notes>          Turn rough notes into 2-3 post angles (uses your AI quota)
  draft <text>           Queue a DRAFT for you to approve (never publishes)
  publish <text>         Publish to your non-X networks (needs publishing enabled for
                         the key). X is always saved as a draft for your approval.
  posts                  List your recent posts and drafts
  growth                 Follower growth per network, and where posting matters most
  accounts               List your connected networks
  help, version

Options
  -c, --content <text>   Post text (or pass it as the trailing argument)
  -p, --platforms <list> Comma-separated platforms, e.g. linkedin,threads,bluesky
  -s, --schedule <iso>   ISO 8601 time to schedule for (default: now, for publish)
      --status <status>  Filter posts: draft|scheduled|posted|failed|partly_posted
  -n, --limit <n>        Max posts to list (default 15)

Setup
  export PH_API_KEY=ph_...        # from posthell Settings -> Agent access
  export PH_API_URL=...           # optional, defaults to ${API_URL}

Examples
  posthell shape "shipped dark mode today, 3 users asked for it"
  posthell draft "Dark mode is live." -p linkedin,threads
  posthell publish "Dark mode is live." -p linkedin -s 2026-07-08T15:00:00Z
  posthell posts --status draft
  posthell growth
`;

async function run() {
  const argv = process.argv.slice(2);
  const { positional, flags } = parseArgs(argv);
  const command = positional[0];

  if (!command || command === "help" || flags.help) { out(HELP); return; }
  if (command === "version" || flags.version) { out(pkg.version); return; }

  switch (command) {
    case "shape": {
      const notes = bodyFrom(positional, flags);
      if (!notes) throw new CliError("Give me some notes: posthell shape \"what you did today\"");
      out(await callTool("shape_post", { notes }));
      return;
    }
    case "draft": {
      const body = bodyFrom(positional, flags);
      if (!body) throw new CliError("Give me the post text: posthell draft \"your post\"");
      const args = { body };
      const platforms = csv(flags.platforms);
      if (platforms) args.platforms = platforms;
      if (typeof flags.schedule === "string") args.proposedTime = flags.schedule;
      out(await callTool("create_draft", args));
      return;
    }
    case "publish": {
      const body = bodyFrom(positional, flags);
      if (!body) throw new CliError("Give me the post text: posthell publish \"your post\"");
      const args = { body };
      const platforms = csv(flags.platforms);
      if (platforms) args.platforms = platforms;
      if (typeof flags.schedule === "string") args.scheduledTime = flags.schedule;
      out(await callTool("publish_post", args));
      return;
    }
    case "posts": {
      const args = {};
      if (typeof flags.status === "string") args.status = flags.status;
      if (flags.limit && flags.limit !== true) args.limit = Number(flags.limit);
      out(await callTool("list_posts", args));
      return;
    }
    case "growth": {
      out(await callTool("get_growth", {}));
      return;
    }
    case "accounts": {
      // No dedicated tool - get_growth already returns the connected networks.
      const g = await callTool("get_growth", {});
      out({ accounts: g?.networks || [], note: g?.note });
      return;
    }
    default:
      throw new CliError(`Unknown command "${command}". Run \`posthell help\`.`);
  }
}

run().catch((err) => {
  if (err instanceof CliError) {
    process.stderr.write(`error: ${err.message}\n`);
    process.exit(1);
  }
  process.stderr.write(`error: ${err?.stack || err?.message || err}\n`);
  process.exit(1);
});
