# posthell recipes

Copy-paste setups for running your social posting from an AI agent or a cron job.
Every recipe uses the `posthell` CLI (see README.md) and respects the same safety
line: your agent posts to non-X networks only when you enable Publishing on its key,
and X always waits for your approval.

## Before you start

1. Create an API key in posthell Settings, "Agent access". Copy it once.
2. To let an agent publish (not just draft), flip that key to **Publishing**. Leave it
   draft-only if you want to approve everything first.
3. Set it in your environment:

```bash
export PH_API_KEY=ph_your_key_here
```

Check it works:

```bash
posthell accounts     # lists your connected networks
```

---

## Recipe 1: Build-in-public heartbeat (agent-driven)

Give an agent (Claude Code, OpenClaw, or any tool that runs shell commands) a daily
heartbeat that turns your notes into a post and ships it to your non-X networks. Point
it at a notes file you jot into during the day.

Agent instructions (put this in the agent's prompt or a scheduled task):

```
Once a day, read notes.md. If there is a new line since yesterday, run:
  posthell shape "<the newest note>"
Pick the angle that sounds most like me, then:
  posthell publish "<chosen angle>" -p linkedin,threads,bluesky
Report back which networks went live. Do not post to X; if X matters, draft it.
```

Because the agent calls `posthell publish`, this only sends to non-X networks, and only
if the key has Publishing on. X is never touched. It is unlimited and costs no credits.

## Recipe 2: Scheduled post with no agent (pure cron)

If you already wrote the text, you do not need an agent at all. A plain cron job posts
it. This is the most reproducible "set it and forget it" setup.

```bash
# crontab -e  ->  post the contents of ~/today.txt to LinkedIn + Threads at 9am daily
0 9 * * *  PH_API_KEY=ph_... /usr/local/bin/posthell publish "$(cat ~/today.txt)" -p linkedin,threads
```

Schedule for a specific time instead of now with `-s`:

```bash
posthell publish "Weekly update: shipped the new billing flow." -p linkedin -s 2026-07-09T15:00:00Z
```

## Recipe 3: Publish everywhere, draft X for approval

Ask for every network. The non-X networks publish for real; X comes back as a separate
draft you approve in the dashboard (X posts cost money, so an agent never sends them).

```bash
posthell publish "Dark mode is live in the app today." -p linkedin,threads,bluesky,x
# -> published: linkedin, threads, bluesky
# -> xDraftedForApproval: ["x (@you)"]   (approve it at posthell.com/dashboard)
```

## Recipe 4: Weekly growth check

Have your agent (or a weekly cron) read where you are growing and post a recap.

```bash
posthell growth
# -> { "totalGrowth7d": 84, "networks": [...], "read": "linkedin is growing fastest ..." }
```

Agent version:

```
Every Monday, run `posthell growth`. Write a one-line recap of the week's follower
change and publish it with:
  posthell publish "<recap>" -p linkedin
```

## Recipe 5: Draft-only mode (human approves everything)

Leave the key on draft-only (Publishing off). The agent queues drafts and you approve
each one in the dashboard. Nothing goes out on its own.

```bash
posthell draft "Thinking out loud about pricing changes." -p linkedin,threads
# -> queued as a draft; approve or edit it in posthell before it publishes
```

---

## Safety notes

- **X is never auto-published.** `posthell publish` sends only to non-X networks; any X
  target is saved as a draft for you to approve. This is enforced by the server.
- **Publishing is opt-in and revocable.** A key can publish only after you flip it to
  Publishing, and you can set it back to draft-only or revoke it anytime.
- **Only X is metered.** Every other network is unlimited and free to serve.
- **Rate limits** (per key): shape 6/min, draft 12/min, publish 6/min, reads 30/min.

Full docs: https://www.posthell.com/mcp
