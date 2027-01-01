# Git workflow

> Source of truth for branches, reviews, releases and deploys in this repo. For people and agents.
> Change any value. Keep the headings and the `- key: value` lines.

## Summary

- Model: GitHub flow, with three release tracks: plugin (`pnpm release-plugin`, merged to `main`), protocol (`protocol-v*`), desktop app (`app-v*`)
- Default branch: `main`
- Ship it means: merged to `main`, the local plugin checkout pulled and tested against `internal`, then a plugin release made with `pnpm release-plugin <x.y.z>` merged; plus a protocol release when `packages/protocol` changed, and a desktop app release when `packages/app` changed
- Ship it ends at: `plugin installs`

## Branches

| Branch | Protected | Purpose | Deploys to |
|---|---|---|---|
| `main` | no | The released plugin: for Claude Code whatever `plugin.json` version is on `main`, for Codex what is in `released-for-codex/` there | `plugin installs`, only with a release: `pnpm release-plugin` changes both |

## Working branches

- Branch from: `main`
- Name: `adamlinscott/<issue>-<short-description>` or `adamlinscott/<short-description>`; release PRs `adamlinscott/protocol-<x.y.z>` or `release/plugin-<x.y.z>`
- Types: none in branch names
- Delete after merge: yes

## Commits

- Format: Conventional Commits with scopes `protocol`, `mod`, `app`; `release:` for releases, e.g. `feat(protocol): … (isoplan-app/isoplan-app#449) (#213)`
- Signed: no

## Pull requests

- Required into: `main`
- Approvals: 0
- Reviewers: none required
- Required checks: `pnpm build`, `pnpm typecheck` and `pnpm test`, run locally; `packages/mod/dist` rebuilt and committed with every change to `src/`
- Keep current with base: rebase
- Merge method: squash
- Merged by: author

## Environments

| Environment | Deploys from | Trigger | Approval | Verify |
|---|---|---|---|---|
| `local plugin` | `main` | by hand after each merge: fast-forward `C:\Users\adamr\Projects\Isoplan\isoplan-plugin` (the plugin loads from it) and stop Isoplan's background processes. Codex there follows `main` once its marketplace is added with `--sparse` (README, Release) | none | tested against `internal`; `/reload-plugins` in open sessions |
| `plugin installs` | `main` | merge of a branch that `pnpm release-plugin <x.y.z>` ran on | none | an install shows the new version after `updateCheckHours`, in Claude Code and in Codex |
| `npm-publish` | `protocol-v*` tag | release published (`.github/workflows/publish-protocol.yml`) | required reviewer adamlinscott | `npm view @isoplan/protocol version` shows it |
| `desktop app` | `app-v*` tag | release published (`.github/workflows/app-release.yml`; Windows on windows-latest, macOS on the self-hosted MacBook) | none | the release has `isoplan-app-<platform>-<arch>.json` manifests attached |

## Releases

- Trigger: plugin: a PR with what `pnpm release-plugin <x.y.z>` changes, run on a branch that has all of `main`, and again after a rebase (it sets the version, rebuilds `dist` and writes `released-for-codex/`; never bump by hand); protocol: bump `packages/protocol/package.json` on `main`, then `gh release create protocol-v<x.y.z> --target main`; desktop app: bump `packages/app/package.json` and `packages/mod/app-release.json`, then `gh release create app-v<x.y.z>`
- Versioning: semver per package; plugin and app: minor for a new capability a person can use, patch for fixes and additions inside an existing feature; protocol: minor for new or changed messages, patch for fixes
- Changelog: GitHub release notes for protocol and app; none for the plugin
- Approval: the npm-publish gate for protocol; a plugin bump only after the change was tested against `internal`

## Hotfixes

- Branch from: `main`
- Route: same as any change, with a patch bump

## Rollback

- How: release a new, higher version with the earlier code (npm versions can't be reused)

## Agents

- May push to protected branches: no
- May merge pull requests: yes
- May deploy: yes; may approve the npm-publish gate only within a protocol release the user asked for ("ship it" counts)

## Notes

- The plugin's version is only in `plugin.json`, never in a `marketplace.json`
- `released-for-codex/` changes only in a release PR; in any other `pnpm test` fails
- Version numbers are set only in the act of releasing, never in feature PRs
