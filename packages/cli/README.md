# sanitarium-cli

Probes one HTTP endpoint from your own machine. It sends a baseline request, then nine adversarial payloads (one per category), and classifies each response by status code. Part of [Sanitarium Chaos](https://github.com/Muntasir-Zin-Alabadin/Sanitarium-Chaos). No runtime dependencies; needs Node 22 or newer.

```sh
npx sanitarium-cli examine http://localhost:3000/your-endpoint --body '{"example":"payload"}'
npx sanitarium-cli replay
```

npx downloads the runner the first time you use it. The installed command name is `sanitarium`.

## Morgue file

Payloads that crash the endpoint (status 500 or above) are saved to `.sanitarium-morgue.json` in the folder you run the command from. `replay` re-sends each saved payload and reports `FIXED`, `STILL CRASHING` or `UNREACHABLE`. Headers are not saved. Options: `--morgue <path>`, `--base-url <url>` (send saved paths to another origin).

## Local only

Requests go from your machine to the URL you give. No Sanitarium server is involved and nothing is uploaded.

## PowerShell quoting

PowerShell strips inner double quotes from arguments. Escape them with a backslash:

```powershell
npx sanitarium-cli examine http://localhost:3000/login --body '{\"email\":\"a@b.c\"}'
```

## Exit codes

- `0`: success (for `replay`, every saved payload is fixed, or the morgue is empty or missing)
- `1`: `replay` found a payload that is still crashing or unreachable
- `2`: usage error (bad or missing arguments)

License: MIT
