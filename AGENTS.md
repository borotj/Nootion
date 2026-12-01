# Downstream engineering map

This is an independent AGPL-3.0 fork of [Nootion](https://github.com/btronquo/Nootion).
Read [downstream governance](docs/downstream/GOVERNANCE.md) and the owning issue before changing anything.
For delivery work, read [release policy](docs/downstream/RELEASE.md); for MCP, read
[architecture](docs/ARCHITECTURE.md), [MCP](docs/MCP.md), [API](docs/API.md) and
[the extension decision](docs/downstream/adr/0001-native-mcp.md).

- Resolve relevant refs to immutable commits; check concurrent branches, issues and PRs.
- Issue -> spec -> plan -> short-lived branch -> behavioral tests -> implementation -> PR -> exact-SHA CI -> review -> authorized merge -> evidence.
- Use English for new engineering artifacts, synthetic fixtures and Conventional Commits.
- Keep permanent regression tests compact and purpose-bound; benchmarks and one-time acceptance workloads must be opt-in. Measure and justify CI duration changes against the upstream reference and budget in downstream governance.
- Never publish private data or credentials, weaken checks, bypass token/space permissions or push directly to integration/release branches.
- Publish only under the owner-approved release policy; do not deploy without explicit authority. No unsolicited upstream PRs.
- Record exact tested SHA, CI links, limitations and next steps on the owning issue. Stop on unresolved security or authorization blockers.
