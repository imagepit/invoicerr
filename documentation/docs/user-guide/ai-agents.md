---
sidebar_position: 8
---

# AI Agents

Connect Invoicerr to an AI chat assistant (like [OpenWebUI](https://openwebui.com)) so you can create quotes, invoices, clients, and articles — or fetch a PDF copy of one — just by asking, without leaving the conversation.

## What you can ask it to do

- *"Create a client named Acme Corp, 12 Rue de la Paix, Paris."*
- *"Make a quote for Acme Corp with one line: Website redesign, 2 500€, 20% VAT."*
- *"Turn quote #Q-2026-0042 into an invoice."*
- *"Add an article to the catalog: Monthly hosting, 49€, VAT 20%."*
- *"Get me the PDF for invoice #INV-2026-0018."*

The assistant only sees the actions its API key is allowed to perform (see **Permissions** below) — if it can't do something, it simply won't offer to.

If you ask it to create a quote or invoice for a client that already exists, it looks them up first instead of creating a duplicate — and if it finds more than one client that could match, it will ask you which one you mean before doing anything.

## Setting it up

### 1. Create an API key with the right permissions

Go to **Settings → Integrations → API Keys**, create a new key, and pick the scopes you want the assistant to have from the **Scopes** list (each one is a raw `resource:action` token, not a friendly checkbox label):

- **`quotes:write`** / **`invoices:write`** / **`clients:write`** / **`articles:write`** — lets it add new records for you
- **`articles:read`** — lets it look up your existing catalog
- **`clients:read`** — lets it look up your existing clients before creating a new one (avoids duplicates)
- **`quotes:read`** / **`invoices:read`** — lets it read your existing quotes and invoices
- **`documents:send`** — lets it **send**, **validate** (number and lock), **cancel**, **share** (create a public PDF link) and **request a signature** on a document. Without it, a `quotes:write` / `invoices:write` key can save and edit drafts and turn a quote into a draft invoice, but every one of those five actions is refused with a message naming the missing scope. A new key never has it unless you tick it, and keys created before this scope existed don't have it either.

Grant only what you actually want an assistant acting on: you can always come back and adjust a key's permissions later. Copy the key somewhere safe — it's only shown once.

#### A draft-only key (recommended for AI agents)

To let an assistant prepare quotes and invoices while a person stays the only one who issues them, create a key with these scopes and **without** `documents:send`:

- `clients:read`, `articles:read` — look up existing clients and catalog items
- `quotes:read`, `quotes:write`, `invoices:read`, `invoices:write` — create and edit drafts, convert a quote into a draft invoice

With that key the assistant can draft a quote, convert it into an invoice draft, and tell you it's ready. It cannot send it, give it a number, cancel it, request a signature or create a public link — and it cannot set up a recurrence that would send later, either: a recurrence whose action sends, validates or shares, or one with **Send immediately** turned on, is refused when the key creates it or changes it. You then open the draft in Invoicerr, check it, and click **Send** (or **Validate**) yourself.

`documents:send` grants nothing on its own: a key with only that scope can't read or change any document. It always comes on top of the document type's own `:write` scope.

The approval threshold (**Settings → Company**) is a separate safeguard and still applies: it only stops a *Member* from sending above the threshold, and an API key acts with its owner's role — so a key created by an Owner or Admin is never stopped by it. `documents:send` is what keeps such a key from sending at all.

### 2. Connect it to OpenWebUI

1. In OpenWebUI, go to **Admin Settings → Integrations → External Tool Servers → +**
2. Set **Type** to **MCP (Streamable HTTP)** (it defaults to "OpenAPI" — change it)
3. **URL**: `https://<your-invoicerr-domain>/api/mcp`
4. **Auth**: **Bearer**, then paste your API key
5. Give it a name and save

Once connected, enable the tool server for a chat (the "+" next to the message box, or set it as a default for a model in **Workspace → Models**) and start asking.

### Or connect it to Claude Code

The MCP endpoint takes the key as a bearer token, so any MCP client that speaks Streamable HTTP works the same way. With [Claude Code](https://docs.anthropic.com/en/docs/claude-code):

```bash
claude mcp add --transport http invoicerr https://<your-invoicerr-domain>/api/mcp \
  --header "Authorization: Bearer $INVOICERR_API_KEY"
```

Keep the key in an environment variable (here `INVOICERR_API_KEY`) rather than typing it into the command, so it doesn't end up in your shell history. `claude mcp list` then shows `invoicerr` as connected, and the tools it offers depend on the key's scopes.

## Good to know

- Fetching a PDF link needs `documents:send`, because the link it creates is public. It gives you a direct link, valid for **30 days**, that you can open yourself even if the chat app doesn't show an inline preview — no login needed to open it, so don't share it with anyone you don't want seeing that document. You can revoke it early from the document's own "share link" dialog in the app.
- Anything the assistant creates shows up in Invoicerr exactly like anything created through the app itself — same numbering, same webhooks, same audit trail (`API key last used` in Settings).
