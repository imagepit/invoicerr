# Issue 36 verification

These screenshots and API results came from the local Docker Desktop stack with PostgreSQL, Redis and Mailpit. All company, supplier and operator data are synthetic. Session addresses are redacted. The API key name identifies the test import job. No authentication headers or key material are included.

## Document changes

- [Received invoice](received-invoice.png) and [expense](expense.png) show the operator's correction followed by a key-authenticated change. The second change has no reason.
- [Received invoice deletion](received-invoice-delete.png) and [expense deletion](expense-delete.png) show the blank-reason refusal.
- [History API responses](documents.json) include counts before and after resaving the same data, the two actor types, the HTTP 400 refusals and the company history after deletion. Paths are relative to `/api/`. Company history is filtered to the document under test.

## Protected and expired archives

- [Company deletion](company-retained.png) and [instance reset](instance-retained.png) show the disabled controls and the latest deadline. Two deleted documents have six archive entries.
- [Blocked requests](blocked.json) include HTTP 409 results and database counts before and after each request. The Mailpit count excludes the requested confirmation code.
- For [company deletion](expired-company.json) and [instance reset](expired-instance.json) in a fresh company, the test set the local archive deadlines to the previous day. Both actions succeeded and removed history. Only the successful company deletion sent an export.
- [Pending erasure protection](pending.json) shows the refusal when the only protected object belongs to a previously deleted company. An already erased object with a later deadline was excluded.
- [MCP correction and company data reset](mcp.json) shows that an API key used through MCP is named as the actor, the claimant stays unchanged, and a company reset removes only the active company's history.
- [PostgreSQL migration results](migration.txt) include the same company, expense and archive before and after the upgrade from d3426293a, and the migration and history counts for an empty database.
