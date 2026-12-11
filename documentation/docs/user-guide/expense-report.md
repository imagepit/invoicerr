---
sidebar_position: 5.6
---

# Export an expense report

1. Open **Expenses** and select **Export expense report**.
2. If you are an owner or admin, select a claimant from the company member list.
   Members export their own expenses.
3. Choose the start and end dates. The previous calendar month is selected by default.
4. To limit the report to one category, select it under **Category**. Archived
   categories are available for past expenses.
5. Select **Download PDF**.

The report shows the company, claimant, period, and date issued. When you download
the PDF from the app, the date issued comes from your browser. API requests that
omit `generatedOn` use the current UTC date.

Japanese reports show the claimant's surname, a space, and then their given name.
The report lists expenses in date order and includes the date, category, description, departure
and arrival, route, trip type, amount, and receipt number. Notes appear below
their expense. The totals are grouped by currency. The approval section has
spaces for the claimant and approver to date and sign or stamp.

Receipts follow the expense table. Each starts with a divider that shows the
matching row number, date, and category. PDF receipts keep all their pages.
JPEG and PNG receipts each occupy one page.

A report can include up to 200 expenses and 50 MiB of receipts. Shorten the date
range if you reach either limit. A report with no matching expenses, an
unreadable attachment, or an unsupported receipt format such as WebP or XML
returns an error.
