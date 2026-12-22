# Branching and releases

The same process as `vscode-sqltools-mcp`.

## Branches

```mermaid
gitGraph
  commit id: "v0.2.0" tag: "v0.2.0"
  branch feature/scan-paging
  commit
  commit
  checkout main
  merge feature/scan-paging
  branch fix/binary-values
  commit
  checkout main
  merge fix/binary-values
  commit id: "v0.2.1" tag: "v0.2.1"
```

- **`main`** is the only long-lived branch. It must always build and pass CI.
- **Feature branches** (`feature/<topic>`, `fix/<topic>`) are short-lived. Each one is merged into `main` through a pull request once CI passes. Pull requests are **squash-merged** (one commit per PR, titled after the PR), and GitHub deletes the branch automatically after the merge. The repository allows only squash merges.
- There are no `dev` or `release` branches.
- **Every release comes from `main`**, fixes included. Older versions get no separate fixes, and the release workflow refuses a tag that isn't on `main`.

### Protection

GitHub rulesets (repository Settings → Rules) enforce this, for the owner too:

- **Protect main:** changes only through a squash-merged pull request whose CI checks pass (Node 22, Node 24 and DynamoDB Local); no deletion or force-push.
- **Keep release tags:** a `v*` tag can't be moved or deleted.
- **Only admins create release tags.**

The required checks are listed by job name, so renaming a job in `ci.yml` means updating the *Protect main* ruleset.

## Versions

- [Semantic versioning](https://semver.org).
- VS Code's pre-release convention: an **even minor** (`0.2.x`, `0.4.x`) is a stable release, and an **odd minor** (`0.3.x`, `0.5.x`) is a pre-release, published with `--pre-release`. Users who opt into pre-releases in the Marketplace get the odd versions.

## Releasing

1. Make sure `main` is green.
2. Bump the version in `package.json` (`npm version <version> --no-git-tag-version`), add its section to `CHANGELOG.md`, and merge that through a pull request.
3. Tag the merge commit on `main` with `v<version>`, for example `v0.2.0`, and push the tag:

   ```bash
   git switch main && git pull && git tag v0.2.0 && git push origin v0.2.0
   ```

4. The tag triggers the release workflow, which:
   - checks that the tag is on `main` and matches `package.json`
   - builds, type-checks, lints and runs the unit tests, and the integration tests against DynamoDB Local
   - publishes the extension to the **VS Code Marketplace** (`vsce publish`) and to **Open VSX** (`ovsx publish`), adding `--pre-release` for odd minors
   - creates a **GitHub Release** with the `.vsix` attached and the changelog section as notes

The workflow is `.github/workflows/release.yml`. It needs no secrets: both registries accept the workflow's GitHub OIDC token.

- **VS Code Marketplace:** trusted publishing, no token. The `ant2012` publisher has a policy (Manage → Trusted Publishing) for the repository `ant2012/sqltools-driver-dynamodb` and the workflow `release.yml`.
- **Open VSX:** trusted publishing, no token. The extension `ant2012.sqltools-driver-dynamodb` has a trusted publisher (Settings → Trusted Publishers) for the repository `ant2012/sqltools-driver-dynamodb` and the workflow `release.yml`. Open VSX accepts a trusted publisher only for an extension that exists, so its first version (0.2.1) was published by hand with an access token (`npx ovsx login ant2012`, then `npx ovsx publish dist/sqltools-driver-dynamodb-0.2.1.vsix`, then `npx ovsx logout ant2012` and delete the token). Open VSX never lets a version number be reused, even after the extension is deleted: 0.2.0 was deleted by mistake, which is why the first release is 0.2.1; the workflow skips a version that is already there (`--skip-duplicate`). Add the trusted publisher while the repository is public: for a private one Open VSX asks for a registration code on the first publish.
