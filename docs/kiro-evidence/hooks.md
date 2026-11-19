# Kiro hooks

Date: 2026-11-19.

The three hooks in `.kiro/hooks/` use command actions instead of agent actions. Per the Kiro docs ([Hooks](https://kiro.dev/docs/hooks/), [Hook actions](https://kiro.dev/docs/hooks/actions/)), an agent action sends a prompt into the conversation on every matching save and costs an agent turn, while a command action runs a shell command in the project root, receives the event as JSON on STDIN, adds stdout to the agent's context on exit 0 and sends stderr to the agent as a hook error on a non-zero exit. File Save hooks fire when the agent saves or modifies a matching file, not when the user saves in the editor. All three hooks call `node scripts/hooks/on-save.mjs <kind>`, which prints one summary line on success and, on failure, only the failing command and the last 40 lines of its output with database URLs and secret environment values redacted.

| Hook file                     | Matcher (files)                                | Runs                                                                                                            | Timeout |
| ----------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------- |
| `backend-lint-and-tests.json` | `apps/backend/src/**/*.ts` except `generated/` | `eslint <file>`, then `jest --findRelatedTests <file> --passWithNoTests` ("No tests found" is reported as such) | 180 s   |
| `contracts-check.json`        | `packages/contracts/**` except `dist/`         | contracts `build`, contracts `test`, frontend `typecheck`                                                       | 180 s   |
| `prisma-schema-check.json`    | `schema.prisma`                                | `prisma validate`, `prisma format --check`                                                                      | 60 s    |

The script was tested by piping sample events on 2026-11-19. No hook run in a live agent session has been observed yet; the first one will be recorded here when it happens.
