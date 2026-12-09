# Handoff: Salem874/ring fork (homebridge-ring)

Current state only. Overwrite this file; do not append history.
Written 2026-12-09 before a system reboot. Tracker: https://github.com/Salem874/ring/issues

## What this is
Fork of dgreif/ring (pnpm monorepo: `packages/ring-client-api`, `packages/homebridge-ring`).
Goal: fix homebridge-ring startup failures (Ring "Refresh token is not valid") and add
small reliability, logging and settings-page improvements, as one branch per item so
each can go upstream as its own PR. Rules: AGENTS.md; use pnpm; checks are
`pnpm run lint`, `pnpm test`, `pnpm run build` (run `pnpm run build` once in a fresh worktree first).

## Findings (why the user's token fails)
- Published 14.3.0 passes an npm-undici Agent to Node's built-in fetch. On undici older than
  7.27.1 the reply body is not decompressed, so the token is saved with no refresh token
  and Ring answers 401 invalid_grant. PROVEN on Node 26.14.0 locally. Node 24 working is
  INFERRED (not tested; only Node 26 is installed).
- 15.0.0-beta.0 (npm tag `beta`, published from upstream `main` in changeset pre mode; there is
  no upstream beta branch) fixes the cause (undici.fetch with its own Agent) and refuses to
  save a token with no refresh token. Two Reddit users confirm it works.
- Rotated-token-not-saved: upstream main only subscribes to token updates after device
  discovery; our fork subscribes immediately (PR #1, merged on fork).
- User advice given: install the beta (Plugins > Ring > Install Alpha/Beta) or use Node 24,
  then generate a new token. Not yet confirmed by the user that it worked.

## Branches (all on origin = Salem874/ring unless noted)
- Fork `main` (origin d0b3d09) has merged PRs #1 (token persistence), #3 (exit beta), #5 (startup retry + 2FA identity).
  Local `main` is at 420ee5a and differs from origin/main: check before using it.
- Token-save safeguards, stacked, pushed, Opus-reviewed, one serious fault fixed (symlink):
  `fix/token-save-check-and-log` (b9a08aa) > `fix/token-replace-all-matches` (76f8022) >
  `fix/token-atomic-config-write` (afe8827) > `fix/token-backup-copy` (d8bfd70). 150 homebridge-ring tests, 56 ring-client-api.
  Smaller review findings: fork issue #6.
- Settings-page UX: `feat/status-file` (local 0035f55) <- `feat/connection-banner` (2ddfffe),
  `feat/device-picker` (6b08d84): REBASED LOCALLY, NOT PUSHED. Fork still has the older
  versions (b59d460, 1df755d, 32792c5). Needs
  `git push --force-with-lease origin feat/status-file feat/connection-banner feat/device-picker`.
  The permission classifier denied that push twice; the owner approved it in a question.
  Run it by hand or add a permission rule. The status-file branch carries a review fix
  (a later setup failure must overwrite an old "token rejected" status).
- Other pushed item branches: feat/support-info (8d45fe2), feat/unknown-settings-notice (eb787e4),
  feat/settings-page-layout (fc7bb08), feat/device-type-help, feat/readme-quickstart-troubleshooting,
  feat/camera-overrides, feat/hidden-id-warning, feat/offline-camera-fault, feat/retry-connect-minutes,
  feat/schema-descriptions-and-parity-test, feat/token-flow-messages, fix/* (see `git branch -r`).
- Fork PR #4 (docs/fork-install, README install-from-fork section) is open. Never send it upstream.
- Upstream dgreif/ring: bundle PRs #1930 and #1931 exist. The owner deferred what to do about them and about itemised PRs. Nothing new goes upstream.

## Not done / next (in order)
1. Force-push the three rebased branches (above).
2. Docs fixes from the docs review (branch: change, owner has not yet said go):
   - device-type-help README: device types are NOT logged for already-added non-camera devices; reword.
   - readme-quickstart: step 2 button is hidden on a fresh install (sign-in form shows instead);
     put the "too many 2fa codes" row before "Failed to fetch oauth token"; step 4 should point
     to each camera's own setup code, not the main bridge PIN/QR.
   - Both docs branches edit README.md, so the second to merge will conflict.
3. Owner decision (question tool): retry after a failed config.json save still uses the old in-memory token; using the newest is safer but changes behaviour (see issue #6).
4. Optional small items: 429 wording, banner device count, device picker silently dropping non-text entries.
5. Loose ends with no branch: camera stream `deSerialize` guard; siren-fail test needs fix/restore-tile-on-failed-command; thermostat missing-setpoint test needs the skip-undefined branch.
6. Release is owner-gated: leaving changeset beta mode, version PR, publishing. Fork Actions did not run after PR #3. Nothing has been published.

## Cannot be tested here
Settings page UI (no browser), live Ring, Docker single-file mounts, Node 24, Windows file modes.
Any change to the settings page has logic tests only.

## Standing rules that bite here
Questions go through AskUserQuestion in plain English. gh: always pass `--repo`. Opus plans and reviews;
Sonnet/Haiku build. Preferences become settings with today's behaviour as the default. Report at commit
boundaries, keep going. Do not delete caches without reviewed candidates and owner approval.

## Disk
On 2026-12-09 the owner approved deleting `node_modules` in the 11 worktrees under `.claude/worktrees`
(about 5 GB freed; worktrees, branches and commits untouched). Before running tests in any of them:
`pnpm install && pnpm run build`. Other caches on the machine (uv, puppeteer, Homebrew, Edge, Codex)
are not from this project and were left alone.
