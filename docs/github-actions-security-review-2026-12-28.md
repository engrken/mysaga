# SAGA GitHub Actions security review — 2026-12-28

**Scope:** workflow source inspection and CI policy tests on the SAGA security branch. This is not a repository ruleset, secret inventory or Production credential audit.

## Findings and changes

- Reviewed the nine workflows under `.github/workflows`. Each declares explicit top-level token permissions. No `pull_request_target` workflow was found.
- All action uses are pinned to immutable 40-character commit SHAs. The Google Chat integration workflow was the only remaining mutable-tag workflow; checkout, setup-node and setup-python are now pinned to verified release commits. Checkout uses `persist-credentials: false`.
- The sole `contents: write` exception is `security-remediation-validation.yml`, scoped to its dedicated `security/dec-2026-hardening` branch to publish a reviewed dependency lockfile. It does not expose production secrets.
- Normal PR validation workflows use least-privilege read permissions and do not consume production DB credentials, Vercel secrets or Cloudflare/R2 credentials.
- The account-session comprehensive validation workflow remains manual-only. It was not dispatched; the authorization and release approval boundary remains intact.
- Added `tests/workflow-security-contract.test.mjs` to `npm run test:release`. It checks explicit permissions, immutable action refs, no `pull_request_target`, and the single branch-scoped write exception. The full SAGA Learning Workspace regression passed this contract test on the validated head.

## Remaining work

This source review does not prove repository-wide Actions policy settings, branch protection/ruleset enforcement, organization-level secrets, runner isolation or token revocation posture. Verify those separately through authorized GitHub settings review. Do not grant write permissions to routine CI jobs.