---
title: "Japan e-invoicing in Invoicerr"
description: "Invoicerr ships Japan country data: policy, the registration number, consumption tax rates, corrections, retention and the reduced-rate legend. Which mechanisms are covered, and the primary sources behind them."
sidebar_label: "Japan (supported)"
keywords: [Japan e-invoicing, Qualified Invoice System, QIS, T-number, consumption tax, JP PINT]
---

# Japan e-invoicing in Invoicerr

:::tip[Invoicerr supports Japan]
Japan has a data file, `backend/src/modules/documents/countries/data/jp.json`, so the application
runs for a company established there: it can create quotes, invoices and credit notes, and record
received invoices. Support is per mechanism, not a single yes or no. Several facts below are honestly
`unverified`, and JP PINT (Peppol) is not supported. The [compliance
matrix page for Japan](../country-support/jp.md) is generated from the file on every docs build.
:::

Japan's **Qualified Invoice System** (適格請求書等保存方式, in force since 1 October 2023) decides
which invoices let a buyer deduct consumption tax: only an invoice from a registered issuer, carrying
its registration number (the T-number), qualifies. The particulars such an invoice must show are
listed in 消費税法 第五十七条の四. Every fact below was read on 4 December 2026 from
[e-Gov 法令検索](https://laws.e-gov.go.jp/) or from the National Tax Agency (国税庁), and each
one is quoted in the data file next to the value it supports.

## What Invoicerr implements

| Mechanism | What Japan gets | Primary source |
|---|---|---|
| `policy` | Quotes, invoices, credit notes and received invoices. An issued invoice is no longer editable: an error is corrected by a new document. Expenses come with a later change (imagepit/invoicerr#9); purchase orders and goods receipts are not offered yet. | [消費税法 第五十七条の四 第一項・第三項・第四項](https://laws.e-gov.go.jp/law/363AC0000000108) |
| `vatRates` | 10% standard rate, 8% reduced rate, 0% export exemption (輸出免税), 0% non-taxable (非課税). Out-of-scope transactions (不課税) are a line with no rate, not a 0% entry. | [国税庁 タックスアンサー No.6303](https://www.nta.go.jp/taxes/shiraberu/taxanswer/shohi/6303.htm); [消費税法 第六条・第七条・第二十九条](https://laws.e-gov.go.jp/law/363AC0000000108); [地方税法 第七十二条の八十三](https://laws.e-gov.go.jp/law/325AC0000000226) |
| `taxSystem` | Consumption tax is declared as a VAT-kind tax: it is levied at every stage, with a deduction of the tax paid on purchases. | [消費税法 第二十九条・第三十条](https://laws.e-gov.go.jp/law/363AC0000000108) |
| `identifiers` | The registration number, `T` followed by 13 digits (for example `T1234567890123`), and the 13-digit corporate number (法人番号). Both are optional: a business that is not a registered issuer still invoices, and Validate never refuses an invoice for a missing number. A filled number is printed in the seller block. | [国税庁 インボイスQ&A 問18](https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/pdf/qa/01-01.pdf) |
| `mentions` | One printed note, 「※は軽減税率対象」, the legend of the mark that identifies reduced-rate items. | [消費税法 第五十七条の四 第一項第三号](https://laws.e-gov.go.jp/law/363AC0000000108); [国税庁 インボイスQ&A 問73](https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/pdf/qa/01-01.pdf) |
| `correctionRoutes` | A credit note (適格返還請求書) is allowed, and a corrected invoice is required when an issued one contains an error. The other nine routes are `unverified`. | [消費税法 第五十七条の四 第三項・第四項](https://laws.e-gov.go.jp/law/363AC0000000108) |
| `retention` | Kept until 9 years after the issue date. The statute counts 7 years from two months after the end of the business year, and Invoicerr does not know a company's business year, so it uses a bound that is never shorter. | [法人税法施行規則 第五十九条](https://laws.e-gov.go.jp/law/340M50000040012); [消費税法施行令 第七十条の十三](https://laws.e-gov.go.jp/law/363CO0000000360) |
| `vatCurrency` | JPY is the national currency. No conversion is printed on an invoice in another currency. | `unverified` |
| `policy.numberFormats` | `QUOTE-{year}-{number:4}`, `INVOICE-{year}-{number:4}`, `CN-{year}-{number:4}`, one continuous counter each. Japanese law asks for no invoice number, so these formats are product choices. | `unverified` |

## What is not implemented

- **JP PINT and Peppol.** Japan's Peppol-based e-invoice specification is voluntary. No format
  provider in `backend/src/modules/documents/formats/` builds it, and no transport sends over the
  Peppol network.
- **The Japanese invoice layout.** The per-line reduced-rate mark, and the totals and tax amounts per
  rate that a qualified invoice must show, belong to the Japanese PDF layout (imagepit/invoicerr#4).
  Until then each invoice line shows its own rate. The PDF fonts carry no Japanese characters yet,
  so the 「※は軽減税率対象」 note prints as empty boxes; that also belongs to imagepit/invoicerr#4.
  The registration number's label is English ("Registration number (T-number)") so that the seller
  block stays readable until then.
- **Consumption-tax rounding.** The amounts follow the application's current rounding. Choosing the
  rounding rule per company is imagepit/invoicerr#3.
- **The 電子帳簿保存法 search requirements** for electronically exchanged invoices.
- **The temporary cut of the food rate** that 国税庁 announces for 1 April 2027 to 31 March 2029. The
  rate catalogue has no date axis, so that change needs a dated entry before it starts.
- **A ten-year retention for a business year with a tax loss carried forward**
  (法人税法施行規則 第二十六条の三). Invoicerr cannot detect that case.

## Want more of Japan supported?

Every `unverified` fact in `jp.json` states what would settle it. Check the [open compliance
issues](https://github.com/invoicerr-app/invoicerr/issues?q=is%3Aissue+label%3Acompliance) first. If
your point is not covered, [open
one](https://github.com/invoicerr-app/invoicerr/issues/new?template=country_rule.yml) and name the
section of the file it concerns.
