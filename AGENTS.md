# Engineering guide

This is an independent AGPL-3.0 fork of [Nootion](https://github.com/btronquo/Nootion). Read the owning issue and [governance](docs/downstream/GOVERNANCE.md). For delivery use [release policy](docs/downstream/RELEASE.md) and [security review](docs/downstream/SECURITY-REVIEW.md); for MCP/API use [architecture](docs/ARCHITECTURE.md), [MCP](docs/MCP.md) and [API](docs/API.md).

- **Verify assumptions.** Resolve relevant revisions to SHAs, check concurrent work and existing native behavior. State material assumptions or blockers; ask only when the missing decision matters.
- **Simplicity first.** Reuse native mechanisms. Add only what the issue requires; avoid speculative features, layers, gates or documentation.
- **Surgical changes.** Match existing style, touch only the required scope, remove superseded code and docs. Every changed line should serve the objective. Keep one current authority per contract; replace stale guidance, do not append history.
- **Verifiable goals.** Define acceptance checks, test the failure/behavior, make the smallest change and verify the exact revision. Scale the plan and tests to the risk. Stop at completion.
- **Public work.** Use concise English issues, PRs and Conventional Commits; link evidence, not progress journals. Use synthetic data. Never publish private information or credentials.
- **Boundaries.** No direct protected-branch pushes, weakened checks, permission bypass, unauthorized merges, releases or deployment. Independent review and explicit owner decisions remain required where specified. No unsolicited upstream PRs.

Adapted from [Karpathy-inspired coding guidance](https://github.com/multica-ai/andrej-karpathy-skills/blob/2c606141936f1eeef17fa3043a72095b4765b9c2/CLAUDE.md).
