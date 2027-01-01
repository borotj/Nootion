# Architecture decisions

These records explain durable downstream decisions, not every delivered feature. The [governance](../GOVERNANCE.md) and live [architecture](../../ARCHITECTURE.md), [MCP](../../MCP.md), [API](../../API.md), [security](../SECURITY-REVIEW.md) and [release policy](../RELEASE.md) remain the current contract authorities.

| Record | Decision | Status |
| --- | --- | --- |
| [0001](0001-native-mcp.md) | Extend native MCP registration | Implemented |
| [0002](0002-upstream-alignment.md) | Upstream alignment and MCP parity | Implemented |
| [0003](0003-restricted-delivery.md) | Native restricted candidate delivery and security | Implemented |
| [0004](0004-import-fidelity.md) | Non-destructive Notion import and explicit fidelity limits | Implemented |
| [0005](0005-bulk-receipts.md) | Native single-instance bulk receipts | Implemented |
| [0006](0006-collaborative-edits.md) | Bounded collaborative content mutations | Implemented |
| [0007](0007-deferred-and-public-authority.md) | Token limits and independent public-form approval | Implemented |
| [0008](0008-attachment-lifecycle.md) | Native attachment reference and retention lifecycle | Implemented |

**Implemented** means the decision is reflected in merged downstream code or governance. It does not assert a deployment, production clearance or owner acceptance of this index. Each record links to the source and distinguishes available acceptance evidence from implementation. Future architectural changes amend or supersede the relevant record while keeping historical evidence.
