---
name: release
description: Cut a wotlk-data-mcp release end to end with the Release Please workflow, from the release PR to the staged npm package, then list the maintainer's remaining steps. Use when asked to release, publish, or ship a new version of this package; not for ordinary commits or PRs.
---

# Release

Releases run only from `main` through `.github/workflows/release-please.yml` (manual `workflow_dispatch`). The workflow ends with `npm stage publish`: the version is staged, not live, until a maintainer approves it with npm 2FA. You cannot approve it; that is always the user's step.

Asking for a release authorizes the steps below, including merging the Release Please PR. It does not authorize merging other PRs, editing workflows, force-pushing, deleting tags or releases, or `npm publish`/`npm stage approve`/`npm stage reject`. Stop and report instead.

## Preconditions

- `main` locally matches `origin/main`, the tree is clean, and CI on the `main` head passed (`gh run list -w ci.yml -b main -L 1`).
- There are releasable Conventional Commits (`feat`, `fix`, `perf`, or `!`) since the last `v*` tag. If not, report that nothing is releasable and stop.
- Mention open feature PRs or unmerged local branches (such as the current branch) that would be left out. Do not merge them; ask if the user wants to wait.

## Workflow

1. **Release PR.** `gh workflow run release-please.yml --ref main`, then `gh run watch <id> --exit-status`. Find the PR on branch `release-please--branches--main--components--wotlk-data-mcp`.
2. **Review the PR.** Check the version bump matches the commits (a `!` or `BREAKING CHANGE` means a major) and the changelog reads correctly. Release Please PRs get no CI, so check out the PR branch and run `vp check`. If only `CHANGELOG.md` formatting fails, run `vp fmt CHANGELOG.md`, commit `docs(changelog): format <version> notes`, and push to the PR branch. Any other failure: stop and report.
3. **Merge.** `gh pr merge <n> --squash` (matches history). Pull `main`.
4. **Database asset.** The `stage-npm` job requires a published GitHub release `database-<sha256>` whose `database` asset matches `data/manifest.json`. If the manifest changed since the last tag, `database.yml` runs on push to `main`; wait for it. If the release is missing, `gh workflow run database.yml --ref main` and watch it.
5. **Tag, pack, stage.** Dispatch `release-please.yml` on `main` again and watch it. Expect `release-please`, `pack`, and `stage-npm` to succeed and the `v<version>` GitHub release to exist.
6. **Verify.** `gh release view v<version>`; `npm stage list wotlk-data-mcp` (or read the stage id from the `stage-npm` log line `staged with id ...`).

## Failures

- `stage-npm` reports a missing database asset: run step 4, then `gh run rerun <id> --failed` once.
- Any other job failure: do not retry blindly. Read `gh run view <id> --log-failed`, report the cause, and stop. A tag created by a partly failed run stays; never delete it without the user's approval.
- A version that already exists or is already staged cannot be staged again; report it.

## Final report

Report the version, GitHub release URL, workflow run URLs, and stage id. Then list what the user must do next:

1. Review the staged package: `npm stage view <stage-id>` or `npm stage download <stage-id>`, or the **Staged Packages** tab on npmjs.com.
2. Approve with 2FA: `npm stage approve <stage-id>` or **Approve** on npmjs.com. Until then the version is not installable.
3. Confirm it is live: `npm view wotlk-data-mcp@<version> version dist.tarball`.
4. Anything left out or skipped (unmerged branches, failed or rerun jobs, manual fixes pushed to the release PR).
