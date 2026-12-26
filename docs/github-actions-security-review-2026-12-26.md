# SAGA GitHub Actions least-privilege review

**Reviewed:** 2026-12-26  
**Source:** nine workflow files on `main`; no secret values or repository settings were read.

## Results

- Six read-only CI workflows already declare `permissions: contents: read`: class messenger, dependency security, learning workspace regression, Live Quiz PostgreSQL integration, LMS backend validation, and secret scan.
- `google-chat-integration.yml` did not declare permissions and therefore relied on the repository's default GITHUB_TOKEN grant. This change sets an explicit `contents: read`.
- `security-remediation-validation.yml` declares `contents: write` because it commits a generated lockfile back to the dedicated `security/dec-2026-hardening` branch. It is isolated to that exact branch and uses a disposable PostgreSQL service; no Production credential is injected. Keep this write permission confined to the remediation workflow.
- `rebuild-activities-lockfile.yml` was a one-off push-triggered recovery automation on `feat/class-workspace-activities-beta-20261127`. It had `contents: write`, fetched a tarball from a Vercel sandbox URL, verified a fixed SHA-256 and lockfile checksum, then committed the recovered files and removed its own workflow. The branch's associated PR #116 is closed and the branch is 810 commits behind current `main`. The workflow is removed as obsolete; the branch itself and its source files are untouched.

## Secret and provider handling

- Current test workflows use local disposable PostgreSQL and CI-only placeholder `AUTH_SECRET` values. No Neon token, R2 access key, Google OAuth secret, SMTP credential, or Production database URL is required by the ordinary validation jobs.
- Secret scan uses a pinned Gitleaks install and checkout with `persist-credentials: false`.
- Workflows using floating major tags remain a supply-chain improvement opportunity: pin `actions/checkout@v4`, `actions/setup-node@v4`, and `actions/setup-python@v5` references to reviewed commit SHAs in a separately validated pass. Existing SHA-pinned workflow actions should remain unchanged.
- No workflow was manually dispatched or rerun in this review. No repository secret, branch protection, GitHub Actions setting, Neon resource, Vercel configuration, or deployment was changed.

## Validation

The PR's standard GitHub Actions checks will validate the workflow syntax and repository state. The removed recovery workflow does not contain an active release/deployment job. Its old feature branch remains available for separate archival review.
