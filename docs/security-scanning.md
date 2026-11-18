# Secret scanning

gitleaks scans for secrets in CI and in a pre-commit hook (Req 1.5, 23.5). Both use the root `.gitleaks.toml`. gitleaks v8.19 or newer is required (CI pins v8.30.1).

## Install gitleaks locally

| Platform         | Command                            |
| ---------------- | ---------------------------------- |
| Windows (winget) | `winget install Gitleaks.Gitleaks` |
| Windows (scoop)  | `scoop install gitleaks`           |
| macOS / Linux    | `brew install gitleaks`            |

You can also download a release archive from <https://github.com/gitleaks/gitleaks/releases> and put the binary on `PATH`. Never commit the binary.

Check with `gitleaks version`.

## Enable the pre-commit hook

The hook lives in `.githooks/pre-commit` (POSIX sh). After `git init` or a clone, run once:

```sh
pnpm hooks:install   # runs: git config core.hooksPath .githooks
```

On Windows, Git for Windows runs the hook with its bundled `sh`, so commits from PowerShell, cmd or an IDE are scanned too. On macOS and Linux the file must be executable. When adding it to git for the first time, record the mode with `git add --chmod=+x .githooks/pre-commit`.

The hook scans staged changes only. It runs `gitleaks git --pre-commit --staged` on v8.19+ and falls back to `gitleaks protect --staged` on older v8 releases. Findings are redacted in the output. If gitleaks is missing, the commit is refused.

### How the hook finds gitleaks

The hook uses the first match in this order:

1. The `GITLEAKS_BIN` environment variable, if it points to an executable file.
2. `git config sanitarium.gitleaksPath`, if it points to an existing file.
3. `gitleaks` on `PATH`.
4. Well-known install locations: `%LOCALAPPDATA%\Programs\gitleaks\gitleaks.exe`, `~/AppData/Local/Programs/gitleaks/gitleaks.exe`, `~/scoop/shims/gitleaks.exe`, `C:\ProgramData\chocolatey\bin\gitleaks.exe`, `/opt/homebrew/bin/gitleaks`, `/usr/local/bin/gitleaks`, `~/go/bin/gitleaks`.

If none matches, the hook lists every location it checked.

A terminal or IDE that was already running when you changed `PATH` keeps the old `PATH` until you restart it, so the hook may not find a fresh install through step 3. To avoid that, point the hook at the binary for this clone:

```sh
git config sanitarium.gitleaksPath "C:/Users/<you>/AppData/Local/Programs/gitleaks/gitleaks.exe"
```

## Manual scans

```sh
gitleaks dir . --config .gitleaks.toml --redact        # working tree, no git needed
gitleaks git . --config .gitleaks.toml --redact        # full git history (what CI runs)
```

## CI

The `secret-scan` job in `.github/workflows/ci.yml` checks out the full history (`fetch-depth: 0`), downloads the pinned gitleaks Linux binary, verifies its SHA-256, and runs `gitleaks git`. It uses the CLI instead of `gitleaks/gitleaks-action` because that action requires a license key for organization-owned repositories. To upgrade, change `GITLEAKS_VERSION` and `GITLEAKS_SHA256` together (take the hash from the release's `gitleaks_<version>_checksums.txt`).

## Rules

`.gitleaks.toml` keeps all built-in gitleaks rules (`[extend] useDefault = true`) and adds:

| Rule id                               | Detects                                                                                                                  | Allowed                                                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `sanitarium-gemini-api-key`           | Gemini / Google API keys: `AIza` followed by 35 key characters                                                           | Nothing                                                                                                                                     |
| `sanitarium-url-embedded-credentials` | Any URL with credentials before the host (`scheme://USER:PASSWORD@host` with real values), such as Postgres or Neon URLs | The placeholder `USER:PASSWORD@` (as in `.env.example`) and `postgres:postgres@` on `localhost` or `127.0.0.1` (CI and local test database) |
| `sanitarium-session-token-shape`      | A standalone 43-character base64url string (Session_Token shape) with entropy of at least 4.0                            | The designated fixture `apps/backend/test/fixtures/session-tokens.fixture.ts` and `pnpm-lock.yaml`                                          |

The designated fixture file does not exist yet. A later task creates it for Session_Token tests. Put every literal test token there and nowhere else. Prefer generating tokens at test time.

Paths that are never committed (`node_modules`, `.pnpm-store`, `.next`, `out`, `dist`, `coverage`, `test-results`, `playwright-report`, `*.tsbuildinfo`) are allowlisted so local `gitleaks dir` scans stay clean.

## Handling a finding

1. Do not bypass the hook.
2. If the value is a real secret, remove it, rotate it at the provider, and load it from env instead.
3. If it is a false positive, narrow the rule or add a specific allowlist entry in `.gitleaks.toml` and explain it in this file. Do not use broad path allowlists.
