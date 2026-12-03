# sanitarium-cli

Probes one HTTP endpoint from your own machine. It sends a baseline request, then nine adversarial payloads (one per category), and classifies each response by status code. Part of [Sanitarium Chaos](https://github.com/Muntasir-Zin-Alabadin/Sanitarium-Chaos). No runtime dependencies; needs Node 22 or newer.

```sh
npx sanitarium-cli examine http://localhost:3000/your-endpoint --body '{"example":"payload"}'
npx sanitarium-cli replay
```

npx downloads the runner the first time you use it. The installed command name is `sanitarium`.

## Before you run it

- The endpoint must be running and reachable from your machine.
- The body you pass must be a valid request, because it is the baseline. If it fails, the report says `BASELINE FAILED`, prints a warning, exits 3 (when no crash was seen) and the other results are unreliable.
- Endpoints that create data (signup, create order) need unique values each run (for example a new email), otherwise the baseline fails with a duplicate error.
- Pass auth with `--header "Authorization: Bearer <test token>"`. Use a test token, never a production one. Headers are never saved to the morgue.
- It only fits JSON endpoints and tests one endpoint per run. It judges status codes only, so it cannot find authorization or business-logic bugs.
- PowerShell: escape the inner quotes of `--body`: `'{\"email\":\"a@b.com\"}'`.
- The morgue file is written to the folder you run it from. Commit it in the repo you want protected, not in this one.

## Morgue file

Payloads that crash the endpoint (status 500 or above) are saved to `.sanitarium-morgue.json` in the folder you run the command from. `replay` re-sends each saved payload and reports `FIXED`, `STILL CRASHING` or `UNREACHABLE`. Headers are not saved. Options: `--morgue <path>`, `--base-url <url>` (send saved paths to another origin).

## Safety

- URLs with a username or password in them are rejected. Use `--header` instead.
- Only the origin and path are shown and saved. The query string and fragment are dropped.
- The morgue file is untrusted input (size, entry count, URL scheme and method are checked). In CI prefer `--base-url`, so replays go only to the host you name.
- Redirects are not followed. A 3xx is recorded as a status.
- Errors print only a category, never the message or URL.

## Local only

Requests go from your machine to the URL you give. No Sanitarium server is involved and nothing is uploaded.

## PowerShell quoting

PowerShell strips inner double quotes from arguments. Escape them with a backslash:

```powershell
npx sanitarium-cli examine http://localhost:3000/login --body '{\"email\":\"a@b.c\"}'
```

## Exit codes

- `0`: success (for `replay`, every saved payload is fixed, or the morgue is empty or missing)
- `1`: `examine` observed a crash, or `replay` found a payload that is still crashing or unreachable
- `2`: usage error (bad or missing arguments)
- `3`: `examine` baseline failed and no crash was seen (results are unreliable)

License: MIT
