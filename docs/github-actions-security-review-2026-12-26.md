# SAGA GitHub Actions least-privilege review

**Reviewed:** 2026-12-26  
**Source:** nine workflow files on `main`; no secret values or repository settings were read.

## Results

- Six read-only CI workflows already declare `permissions: contents: read`: class messenger, dependency security, learning workspace regression, Live Quiz PostgreSQL integration, LMS backend validation, and secret scan.
- `google-chat-integration.yml` did not declare permissions and therefore relied on the repository's default GITHUB_TOKEN grant. This change sets an explicit `contents: read`.
- `security-remediation-validation.yml` is now manual-only, gated by a required typed confirmation and the dedicated remediation branch, with `contents: read`, checkout credential persistence disabled and a fail-closed lockfile consistency check. It no longer writes to the repository.
- `rebuild-activities-lockfile.yml` was a one-off push-triggered recovery automation on `feat/class-workspace-activities-beta-20261127`. It had `contents: write`, fetched a tarball from a Vercel sandbox URL, verified a fixed SHA-256 and lockfile checksum, then committed the recovered files and removed its own workflow. The branch's associated PR #116 is closed and the branch is 810 commits behind current `main`. The workflow is removed as obsolete; the branch itself and its source files are untouched.

## Secret and provider handling

- Current test workflows use local disposable PostgreSQL and CI-only placeholder `AUTH_SECRET` values. No Neon token, R2 access key, Google OAuth secret, SMTP credential, or Production database URL is required by the ordinary validation jobs.
- Secret scan uses a pinned Gitleaks install and checkout with `persist-credentials: false`.
- All third-party actions in the reviewed nine-workflow security branch use immutable full 40-character commit SHAs. The previous floating checkout/setup-node/setup-python tags in the Google Chat integration workflow are now pinned.
- No workflow was manually dispatched or rerun in this review. No repository secret, branch protection, GitHub Actions setting, Neon resource, Vercel configuration, or deployment was changed.

## Validation

The PR's standard GitHub Actions checks will validate the workflow syntax and repository state. The removed recovery workflow does not contain an active release/deployment job. Its old feature branch remains available for separate archival review.


## 2026-12-29 follow-up — permissions, action pinning and secret exposure

A source-only review of all nine workflows on Draft PR #416 found explicit top-level permissions throughout. Eight workflows already had `contents: read`; the remaining remediation validator has now also been reduced to read-only permission. Its former push trigger and self-committing lockfile behavior were removed. It is available only through a manual dispatch with required `RUN_SAGA_SECURITY_VALIDATION` confirmation and an exact branch guard for `security/dec-2026-hardening`. The lockfile check fails if package.json and the committed lockfile are inconsistent; CI does not push changes.

The Google Chat integration workflow's floating action references were pinned to immutable full SHAs: checkout v4, setup-node v4.4.0 and setup-python v7.1.0. Checkout credential persistence is disabled. Workflow source contains CI-local PostgreSQL and placeholder AUTH_SECRET values; no `secrets.*` references were found in these nine files. This does not prove repository/org secret settings, ruleset bypasses or external provider integration settings.

No GitHub Actions workflow was dispatched, rerun or executed. No CircleCI workflow or integration was used.
