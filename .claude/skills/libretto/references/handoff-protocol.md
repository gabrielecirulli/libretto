# Handoff Protocol

Libretto commands that normally invoke an LLM (for example, `snapshot`) can instead delegate the LLM step to the parent coding agent that is already running. This keeps the parent agent's context free of PNGs and DOM bytes, and routes analysis through the user's coding-agent subscription.

The protocol has three parties:

- **Libretto CLI** — the producer. Captures the snapshot, writes files to disk, prints a `needs-analysis` JSON payload to stdout, and blocks.
- **Main agent** (you, Claude Code or Codex) — the orchestrator. Reads the payload, delegates to a bundled subagent, then runs the continuation command.
- **Subagent** — the worker. Runs in a fresh isolated context, reads the files off disk, and writes the structured JSON result.

## Payload shape

```json
{
  "status": "needs-analysis",
  "jobId": "j-abc123",
  "subagent": "libretto-snapshot-analyzer",
  "intent": "snapshot",
  "files": {
    "prompt": "/abs/.../prompt.md",
    "screenshot": "/abs/.../snap.png",
    "dom": null,
    "schema": "/abs/.../schema.json",
    "resultTarget": "/abs/.../result.json"
  },
  "continuation": {
    "command": "npx libretto analyze-complete",
    "args": ["--job-id", "j-abc123"]
  },
  "instructions": {
    "claude-code": "...",
    "codex": "...",
    "default": "..."
  }
}
```

`files.dom` is `null` when the DOM is embedded in the prompt markdown, which is the current default for snapshot jobs. `files.screenshot` is `null` for intents that do not take an image.

## File layout on disk

```
.libretto/sessions/<session>/analysis/<jobId>/
├── prompt.md      # objective + context + instructions + (sometimes) DOM
├── snap.png       # screenshot, PNG
├── dom.html       # condensed DOM when emitted separately
├── schema.json    # JSON Schema for the result
├── handoff.json   # the payload printed on stdout
├── result.json    # written by the subagent
└── complete       # sentinel written by `analyze-complete`
```

Libretto polls for the `complete` sentinel. Once it exists and `result.json` parses into the declared schema, the original analyzer call returns and the command prints the validated result.

## Agent-side contract

1. Read the `subagent` field to find the name of the bundled subagent to invoke (for example, `libretto-snapshot-analyzer`). These subagents are installed by `npx libretto setup` into `.claude/agents/` (Claude Code) and `.agents/agents/` / `.codex/agents/` (Codex).
2. Invoke the subagent and pass only the file paths from `files`. Do NOT inline PNG bytes, DOM, prompt text, or schema content into the invocation prompt; that defeats the handoff.
3. Wait for the subagent to return. It is contractually required to:
   - Read the files itself via its Read tool.
   - Write the result to `files.resultTarget` using its Write tool.
   - Return only a short summary line to you.
4. Run the continuation command exactly as printed (`command` + `args`). The command validates the result against the saved schema, prints a human-readable summary to stdout, and writes the `complete` sentinel so the producer unblocks.

If the subagent fails to produce `result.json`, or the shape does not match the schema, rerun the continuation with `--retry` before editing anything.

## Strategy selection

The producer picks its strategy from the first match of:

1. `LIBRETTO_ANALYZER` env var
2. `.libretto/config.json`'s `analyzer.strategy` field
3. Harness auto-detection (`CLAUDECODE=1`, `.claude/`, `.codex/`, etc.)
4. Provider API credentials → `api` (existing Vercel-AI path)

A user who wants to force one mode can run:

```bash
# Opt into handoff for one call
npx libretto snapshot --session s --objective "..." --context "..." --analyzer handoff

# Or pin it for all future calls
npx libretto ai configure handoff
```

## Debugging

- The raw payload is always persisted to `.libretto/sessions/<session>/analysis/<jobId>/handoff.json`. If stdout was lost, read that file.
- If Libretto reports a timeout, the subagent either did not run, failed silently, or never wrote `resultTarget`. Inspect the analysis directory.
- To keep scratch files around after a successful run (for post-mortem), pass `--analyzer handoff` and set `LIBRETTO_KEEP_ANALYSIS=1` (reserved; supported in later releases).
