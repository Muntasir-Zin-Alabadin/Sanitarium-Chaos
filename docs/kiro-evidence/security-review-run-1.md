# Security review, run 1

- Date: 2026-12-03
- Agent: `.kiro/agents/security-review.md` (read-only; checks the `security.md` pre-merge checklist and the design section 9 threat model)
- Scope: auth, limiter, leases, redactor, CORS, prompts, executors and logging, plus the `packages/cli` runner.

## Result against the 13-item checklist

- PASS: items 1, 3, 4, 7, 8, 9, 10, 11.
- PARTIAL or unverified: items 2, 5, 6, 12, 13. A deny rule on `**/.env` blocked the repo-wide grep the agent used, so these could not be fully confirmed by search.

## Findings and what was done

| #   | Severity | Finding                                                                               | Outcome                                                                                                                                                                    |
| --- | -------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Medium   | CLI accepted URLs with credentials and echoed query strings in reports and the morgue | Fixed. `validateUrl` rejects userinfo. Reports and the morgue keep only origin and path, with the note "query string not saved or shown".                                  |
| 2   | Medium   | The morgue file is untrusted input (any URL, method or size)                          | Fixed. Entries are checked for http(s) without userinfo and for method GET, POST, PUT, PATCH or DELETE. The file is capped at 1 MB and 200 entries. Replays name the host. |
| 3   | Medium   | CLI followed redirects, so custom headers could reach another host                    | Fixed. Requests use `redirect: 'manual'`; a 3xx is recorded as a status.                                                                                                   |
| 4   | Low      | Fatal and transport errors printed messages that can contain URLs                     | Fixed. Only the error name or category is printed.                                                                                                                         |
| 5   | Low      | Autopsy prompt content and regex-based redaction                                      | Confirmed the Autopsy prompt sends a Sanitized_Copy per Req 15.1. Redaction is regex-based, which is acceptable because Demo_Lab data is synthetic. No change.             |
| 6   | Low      | Error logging could include Prisma `meta`, `query` or parameter text                  | Fixed. The pino `err` serializer logs only `name`, `code` and a message cut to 200 characters after the Redactor. The error filter logs through it. One unit test added.   |
| 7   | Low      | Residual risk noted by the agent                                                      | Accepted residual risk. No change.                                                                                                                                         |

## What it influenced

The review produced the CLI changes (credential-free URLs, origin and path only, untrusted morgue limits, no redirects, name-only errors) and the backend `err` serializer in `apps/backend/src/logging/logger.ts`.
