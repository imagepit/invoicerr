import {
  SUGGESTED_UNIT_CODES,
  SUGGESTED_UNIT_LABELS,
  SuggestedUnitCode,
} from '../../formats/semantic/unit-code';
import { TaxSystemKind } from '../../tax/types';
import { RenderLanguage } from './supported-languages';

/**
 * The render layer's OWN chrome vocabulary — the handful of words `rendering/render-html.ts` prints
 * around the document's DATA (a status line, the totals section, a boolean's Yes/No, …), as opposed to
 * `DocumentTypeDescriptor.label`/`field.label`/`option.label`, which stay untranslated by design (see
 * `descriptors/types.ts`'s own comment: "plain data, not an i18n key — a plugin can name its type in
 * any language"). Translating THOSE would mean inventing a translation catalog for content a
 * third-party plugin author could write in any language to begin with, which is a different, larger
 * problem than this feature solves; this dictionary only ever covers strings this render layer itself
 * authored, in `render-html.ts` and nowhere else.
 *
 * This is a THIRD place, distinct from both:
 *  - the per-locale `translation.json` files under `frontend/src/locales` (`t()`), which only ever
 *    reach the SPA screen — no code path from a PDF/email render ever imports i18next or reads them;
 *  - the country-mandated wordings in `mentions/data/*.json` and each country's `localizedMentions`
 *    section in `countries/data/*.json`, which are statutory text selected by COUNTRY, never by this recipient
 *    language (see those files' own headers — this dictionary must never be reached for by anything
 *    that resolves a mention).
 *
 * `Record<RenderLanguage, PdfChromeStrings>`, not `Partial`: the compiler requires every field for
 * every one of the supported languages, so there is no "supported language, missing chrome string"
 * state — the missing-translation POLICY below only ever applies to content this dictionary does not
 * cover (an unsupported language entirely, handled by `resolveRecipientLanguage` before this module is
 * ever consulted; or a document type's own email defaults, see `email-defaults.ts`).
 */
export interface PdfChromeStrings {
  status: string;
  date: string;
  totals: string;
  net: string;
  /** "VAT {ratePercent}% on {base}" — a full phrase, not a template, so word order can differ per
   *  language (French/Italian/Portuguese put the preposition before the base amount, same as English;
   *  German instead reads "USt. 20% auf {base}" — same shape here, kept as one function rather than a
   *  `{rate}%/{on}/{base}` triple so a future language is never tempted to reorder three independent
   *  strings incorrectly). Callers pass ALREADY-ESCAPED values (see `render-html.ts`), so this
   *  function only ever arranges its own trusted words around them. */
  vatOn(ratePercent: string, base: string): string;
  /** "Sales tax {ratePercent}% on {base}", printed instead of `vatOn` when the seller's country levies
   *  a sales tax rather than a VAT (its country file's `taxSystem.kind`, see `withTaxWording` below).
   *  Same argument rules as `vatOn`. */
  salesTaxOn(ratePercent: string, base: string): string;
  /** The line-table column header printed instead of `lineColumnLabels.vatRate` in that same case. */
  salesTaxRate: string;
  /** Label of the payment-term line in the header ("Payment terms: Net 30"). */
  paymentTerms: string;
  /** A payment term of `days` calendar days after the issue date, `days` already formatted. */
  netDays(days: string): string;
  /** A payment term of zero days: the due date is the issue date. */
  dueOnReceipt: string;
  total: string;
  yes: string;
  no: string;
  /** Display text, in this language, of each stored value a field's `suggestedValues` offers. */
  suggestedValueLabels: Readonly<Record<string, string>>;
  draftNoNumberYet: string;
  /** Shown INSTEAD of `draftNoNumberYet` for a numbered document that has none - issue #471: a
   *  document issued before its type declared `numbering` at all (a legacy credit note) must never
   *  be numbered retroactively (see `numbering.onlyFrom`'s own header, backend
   *  `descriptors/types.ts`) - this is what `render-html.ts` prints for it instead, a distinct
   *  string from "draft, no number yet" since the two mean different things. */
  issuedWithoutNumber: string;
  scanToPaySepa: string;
  /** Heading of the "Payment methods" section — see `render-html.ts`'s own `paymentMethods` input and
   *  `descriptors/types.ts#usesPaymentMethods`. Each METHOD's own `label` (below the heading) stays
   *  untranslated, the same "plain data" convention every descriptor label already holds — only this
   *  section's heading is this render layer's OWN chrome. */
  paymentMethodsHeading: string;
  /** Heading of the "additional fields" section (custom fields) —
   *  see `render-html.ts`'s own `customFields` input. Each definition's own `label` stays untranslated
   *  (plain data, a company's own wording), only this section's heading is this render layer's OWN
   *  chrome. */
  customFieldsHeading: string;
  /** Issue #373 ("quotes with options") - the badge printed next to the accepted option's own
   *  heading, once a choice has been recorded (`render-html.ts`'s option-groups block). Never shown
   *  before an option is accepted, and never shown at all for a 0/1-option document. */
  acceptedOptionBadge: string;
  /** Issue #373 follow-up ("common lines") - the heading of the group listing every line nobody
   *  tagged with an `option` at all ("Setup fee"), on a quote with 2+ options - see
   *  `render-html.ts`'s own `optionGroups.groups[].isCommon`. Never shown for a 0/1-option document,
   *  or for one where every line IS tagged. */
  commonToAllOptionsHeading: string;
  /** Issue #373 follow-up ("no meaningless common total") - the gross-row LABEL a real option's own
   *  totals block uses INSTEAD of the plain `total` above, whenever a common (untagged) group exists
   *  alongside it: the figure is unchanged (still that option's own tagged lines PLUS the common
   *  ones, `computeQuoteOptionTotals`'s own merge), only the label says so, since the common group
   *  itself no longer prints any total of its own for a reader to trace the inclusion back to - see
   *  `render-html.ts#renderOptionGroupsField`'s own header. */
  totalIncludingCommonLines: string;
  /** Issue #507 - "Corrects invoice {number} of {date}", the header line of a LINKED credit note
   *  (`render-html.ts`'s own `correctedInvoice` input). A full phrase for the same word-order reason
   *  as `vatOn`; callers pass already-escaped values. */
  correctedDocumentTitle(title: string): string;
  correctionOfInvoice(number: string, date: string): string;
  correctsInvoice(number: string, date: string): string;
  /** Issue #517: "VAT in EUR" (a LABEL, no amount, same "label span / amount span" split
   *  `vatOn` above already uses), the row heading for the converted VAT figure printed under the
   *  ordinary totals block on an invoice whose seller country requires it (FR/PL/IT today,
   *  `documents/vat-currency/`), when the invoice's own currency is NOT already that country's
   *  national one. `currency` is the NATIONAL currency's own ISO code (EUR/PLN), never the
   *  invoice's own. */
  vatInNationalCurrency(currency: string): string;
  /** Issue #517: Italy only (`VatCurrencyRule.taxableAmountRequiredOnInvoice`), the row heading
   *  for the converted taxable (net) amount, printed alongside `vatInNationalCurrency` above for a
   *  seller whose country requires BOTH figures converted, never just the VAT one. */
  taxableInNationalCurrency(currency: string): string;
  /** Issue #517: "Exchange rate: {rate} ({date})", printed once under whichever of the two rows
   *  above are shown, naming the frozen rate and the date it was published for
   *  (`DocumentInstance.vatNationalCurrencyRateAsOf`), never the invoice's own issue date, since
   *  the two can differ (a weekend/holiday issue date resolves to the last published business day
   *  before/on it). */
  exchangeRate(rate: string, date: string): string;
  /** Label of a party identifier whose own country's catalog does not name it. */
  identifierLabels: Readonly<Record<string, string>>;
  /** Printed in place of a value the seller's country requires on this invoice. */
  identifierMissing: string;
  /** Column headers of the standard document line (`descriptors/document-lines.ts`), by subfield key.
   *  Read through `lineColumnHeader` below, never directly: only a column still carrying that file's
   *  own English label is translated (#797). */
  lineColumnLabels: Readonly<Record<LineColumnKey, string>>;
  /**
   * imagepit/invoicerr#4 — every member below is OPTIONAL and carried by Japanese ('ja') only. The six
   * languages this dictionary already had leave them unset, which is what keeps their PDFs
   * byte-for-byte what they were before Japanese existed: `render-html.ts` reads each one as "absent
   * means the pre-existing behaviour".
   */
  /** Formats a stored `YYYY-MM-DD…` date for this language ("2026年12月7日"). Absent prints the stored
   *  string unchanged, as every other language always has. Returns `null` for a value that is not a
   *  date, so the caller prints it unchanged too. */
  formatDate?(value: string): string | null;
  /**
   * Translations of descriptor labels — the document type's own title and its fields — keyed by
   * `<typeId>` (the title) or `<typeId>.<fieldKey>` (a field). Each entry carries the English label it
   * translates (`en`): the translation applies only while the descriptor still declares exactly that
   * label, the same guard `lineColumnHeader` holds, so a country overlay or a plugin that renamed a
   * field keeps its own wording. Read through `documentLabel` below, never directly.
   */
  documentLabels?: Readonly<Record<string, { en: string; text: string }>>;
  /** The honorific printed after the recipient's name: a company (`Client.type` COMPANY) or an
   *  individual (INDIVIDUAL). Absent prints the bare name. */
  recipientHonorifics?: { company: string; individual: string };
  /** Postal address printed as postal code, prefecture, then the city and street, the order Japanese
   *  addresses are written in. Absent keeps the street-first order. */
  addressOrder?: 'postalCodeFirst';
  /**
   * The mark printed after the description of a line taxed at a REDUCED rate (`vat-rates` category
   * `REDUCED`), and the legend printed once near the totals when at least one line carries it — the
   * form 消費税法 第五十七条の四 第一項第三号 and 国税庁 Q&A 問73 accept for stating that an item is a
   * reduced-rate supply. Japanese only, by owner decision (imagepit/invoicerr#4): any other language
   * already identifies those lines by the rate printed on each of them, so it prints neither.
   */
  reducedRateMark?: string;
  reducedRateNote?: string;
  /**
   * imagepit/invoicerr#4: the printed name of a document status (`draft`, `sent`…), keyed by status
   * id. Absent, or without an entry for a status, prints the status id as stored — what every language
   * but Japanese has always printed.
   */
  statusLabels?: Readonly<Record<string, string>>;
}

/** Subfield keys of the standard document line whose header this render layer translates. */
export type LineColumnKey =
  | 'description'
  | 'quantity'
  | 'unit'
  | 'unitPrice'
  | 'vatRate'
  | 'discountPercent'
  | 'date';

type StringTuple<N extends number, R extends string[] = []> = R['length'] extends N
  ? R
  : StringTuple<N, [...R, string]>;
type UnitLabelList = Readonly<StringTuple<(typeof SUGGESTED_UNIT_CODES)['length']>>;

/** Labels in `SUGGESTED_UNIT_CODES` order; the tuple type refuses a list with an entry missing or extra. */
const unitLabels = (labels: UnitLabelList): Record<SuggestedUnitCode, string> =>
  Object.fromEntries(SUGGESTED_UNIT_CODES.map((code, index) => [code, labels[index]])) as Record<
    SuggestedUnitCode,
    string
  >;

const EN: PdfChromeStrings = {
  status: 'Status',
  date: 'Date',
  totals: 'Totals',
  net: 'Net',
  vatOn: (ratePercent, base) => `VAT ${ratePercent}% on ${base}`,
  salesTaxOn: (ratePercent, base) => `Sales tax ${ratePercent}% on ${base}`,
  salesTaxRate: 'Sales tax rate',
  paymentTerms: 'Payment terms',
  netDays: (days) => `Net ${days}`,
  dueOnReceipt: 'Due on receipt',
  total: 'Total',
  yes: 'Yes',
  no: 'No',
  suggestedValueLabels: SUGGESTED_UNIT_LABELS,
  draftNoNumberYet: 'Draft — no number yet',
  issuedWithoutNumber: 'Issued without a number',
  scanToPaySepa: 'Scan to pay (SEPA)',
  paymentMethodsHeading: 'Payment methods',
  customFieldsHeading: 'Additional fields',
  acceptedOptionBadge: 'Accepted',
  commonToAllOptionsHeading: 'Common to all options',
  totalIncludingCommonLines: 'Total (including common lines)',
  correctedDocumentTitle: (title) => `Corrected ${title}`,
  correctionOfInvoice: (number, date) => `This replaces invoice ${number} dated ${date}`,
  correctsInvoice: (number, date) => `Corrects invoice ${number} of ${date}`,
  vatInNationalCurrency: (currency) => `VAT in ${currency}`,
  taxableInNationalCurrency: (currency) => `Taxable amount in ${currency}`,
  exchangeRate: (rate, date) => `Exchange rate: ${rate} (${date})`,
  identifierLabels: { VAT: 'VAT number', LEGAL_ID: 'Registration number' },
  identifierMissing: 'missing',
  lineColumnLabels: {
    description: 'Designation',
    quantity: 'Quantity',
    unit: 'Unit',
    unitPrice: 'Unit price',
    vatRate: 'VAT rate',
    discountPercent: 'Discount %',
    date: 'Work date',
  },
};

const FR: PdfChromeStrings = {
  status: 'Statut',
  date: 'Date',
  totals: 'Totaux',
  net: 'Net',
  vatOn: (ratePercent, base) => `TVA ${ratePercent}% sur ${base}`,
  salesTaxOn: (ratePercent, base) => `Taxe de vente ${ratePercent}% sur ${base}`,
  salesTaxRate: 'Taux de taxe de vente',
  paymentTerms: 'Conditions de paiement',
  netDays: (days) => `Net ${days} jours`,
  dueOnReceipt: 'Payable à réception',
  total: 'Total',
  yes: 'Oui',
  no: 'Non',
  suggestedValueLabels: unitLabels([
    'Pièce',
    'Unité',
    'Heure',
    'Jour',
    'Semaine',
    'Mois',
    'Année',
    'Kilogramme',
    'Gramme',
    'Litre',
    'Mètre',
    'Kilomètre',
    'Lot',
    'Boîte',
  ]),
  draftNoNumberYet: 'Brouillon — pas encore de numéro',
  issuedWithoutNumber: 'Émis sans numéro',
  scanToPaySepa: 'Scannez pour payer (SEPA)',
  paymentMethodsHeading: 'Moyens de paiement',
  customFieldsHeading: 'Champs supplémentaires',
  acceptedOptionBadge: 'Accepté',
  commonToAllOptionsHeading: 'Commun à toutes les options',
  totalIncludingCommonLines: 'Total (lignes communes incluses)',
  correctedDocumentTitle: (title) => `${title} rectificative`,
  correctionOfInvoice: (number, date) => `Remplace la facture ${number} du ${date}`,
  correctsInvoice: (number, date) => `Rectifie la facture ${number} du ${date}`,
  vatInNationalCurrency: (currency) => `TVA en ${currency}`,
  taxableInNationalCurrency: (currency) => `Base imposable en ${currency}`,
  exchangeRate: (rate, date) => `Taux de change : ${rate} (${date})`,
  identifierLabels: { VAT: 'N° de TVA', LEGAL_ID: "N° d'immatriculation" },
  identifierMissing: 'manquant',
  lineColumnLabels: {
    description: 'Désignation',
    quantity: 'Quantité',
    unit: 'Unité',
    unitPrice: 'Prix unitaire',
    vatRate: 'Taux de TVA',
    discountPercent: 'Remise %',
    date: "Date d'exécution",
  },
};

const IT: PdfChromeStrings = {
  status: 'Stato',
  date: 'Data',
  totals: 'Totali',
  net: 'Netto',
  vatOn: (ratePercent, base) => `IVA ${ratePercent}% su ${base}`,
  salesTaxOn: (ratePercent, base) => `Imposta sulle vendite ${ratePercent}% su ${base}`,
  salesTaxRate: 'Aliquota imposta sulle vendite',
  paymentTerms: 'Termini di pagamento',
  netDays: (days) => `${days} giorni netti`,
  dueOnReceipt: 'Pagamento alla ricezione',
  total: 'Totale',
  yes: 'Sì',
  no: 'No',
  suggestedValueLabels: unitLabels([
    'Pezzo',
    'Unità',
    'Ora',
    'Giorno',
    'Settimana',
    'Mese',
    'Anno',
    'Chilogrammo',
    'Grammo',
    'Litro',
    'Metro',
    'Chilometro',
    'Set',
    'Scatola',
  ]),
  draftNoNumberYet: 'Bozza — numero non ancora assegnato',
  issuedWithoutNumber: 'Emesso senza numero',
  scanToPaySepa: 'Scansiona per pagare (SEPA)',
  paymentMethodsHeading: 'Metodi di pagamento',
  customFieldsHeading: 'Campi aggiuntivi',
  acceptedOptionBadge: 'Accettata',
  commonToAllOptionsHeading: 'Comune a tutte le opzioni',
  totalIncludingCommonLines: 'Totale (righe comuni incluse)',
  correctedDocumentTitle: (title) => `${title} rettificata`,
  correctionOfInvoice: (number, date) => `Sostituisce la fattura ${number} del ${date}`,
  correctsInvoice: (number, date) => `Rettifica la fattura ${number} del ${date}`,
  vatInNationalCurrency: (currency) => `IVA in ${currency}`,
  taxableInNationalCurrency: (currency) => `Imponibile in ${currency}`,
  exchangeRate: (rate, date) => `Tasso di cambio: ${rate} (${date})`,
  identifierLabels: { VAT: 'Numero di partita IVA', LEGAL_ID: 'Numero di registrazione' },
  identifierMissing: 'mancante',
  lineColumnLabels: {
    description: 'Descrizione',
    quantity: 'Quantità',
    unit: 'Unità',
    unitPrice: 'Prezzo unitario',
    vatRate: 'Aliquota IVA',
    discountPercent: 'Sconto %',
    date: 'Data della prestazione',
  },
};

const PL: PdfChromeStrings = {
  status: 'Status',
  date: 'Data',
  totals: 'Podsumowanie',
  net: 'Netto',
  vatOn: (ratePercent, base) => `VAT ${ratePercent}% od ${base}`,
  salesTaxOn: (ratePercent, base) => `Podatek od sprzedaży ${ratePercent}% od ${base}`,
  salesTaxRate: 'Stawka podatku od sprzedaży',
  paymentTerms: 'Termin płatności',
  netDays: (days) => `${days} dni netto`,
  dueOnReceipt: 'Płatne przy odbiorze',
  total: 'Razem',
  yes: 'Tak',
  no: 'Nie',
  suggestedValueLabels: unitLabels([
    'Sztuka',
    'Jednostka',
    'Godzina',
    'Dzień',
    'Tydzień',
    'Miesiąc',
    'Rok',
    'Kilogram',
    'Gram',
    'Litr',
    'Metr',
    'Kilometr',
    'Zestaw',
    'Pudełko',
  ]),
  draftNoNumberYet: 'Wersja robocza — brak numeru',
  issuedWithoutNumber: 'Wystawiono bez numeru',
  scanToPaySepa: 'Zeskanuj, aby zapłacić (SEPA)',
  paymentMethodsHeading: 'Metody płatności',
  customFieldsHeading: 'Dodatkowe pola',
  acceptedOptionBadge: 'Zaakceptowano',
  commonToAllOptionsHeading: 'Wspólne dla wszystkich opcji',
  totalIncludingCommonLines: 'Razem (z pozycjami wspólnymi)',
  correctedDocumentTitle: (title) => `${title} korygująca`,
  correctionOfInvoice: (number, date) => `Zastępuje fakturę ${number} z dnia ${date}`,
  correctsInvoice: (number, date) => `Koryguje fakturę ${number} z dnia ${date}`,
  vatInNationalCurrency: (currency) => `VAT w ${currency}`,
  taxableInNationalCurrency: (currency) => `Podstawa opodatkowania w ${currency}`,
  exchangeRate: (rate, date) => `Kurs wymiany: ${rate} (${date})`,
  identifierLabels: { VAT: 'Numer VAT', LEGAL_ID: 'Numer rejestrowy' },
  identifierMissing: 'brak',
  lineColumnLabels: {
    description: 'Nazwa',
    quantity: 'Ilość',
    unit: 'Jednostka',
    unitPrice: 'Cena jednostkowa',
    vatRate: 'Stawka VAT',
    discountPercent: 'Rabat %',
    date: 'Data wykonania',
  },
};

const DE: PdfChromeStrings = {
  status: 'Status',
  date: 'Datum',
  totals: 'Summe',
  net: 'Netto',
  vatOn: (ratePercent, base) => `USt. ${ratePercent}% auf ${base}`,
  salesTaxOn: (ratePercent, base) => `Verkaufssteuer ${ratePercent}% auf ${base}`,
  salesTaxRate: 'Verkaufssteuersatz',
  paymentTerms: 'Zahlungsbedingungen',
  netDays: (days) => `${days} Tage netto`,
  dueOnReceipt: 'Zahlbar bei Erhalt',
  total: 'Gesamt',
  yes: 'Ja',
  no: 'Nein',
  suggestedValueLabels: unitLabels([
    'Stück',
    'Einheit',
    'Stunde',
    'Tag',
    'Woche',
    'Monat',
    'Jahr',
    'Kilogramm',
    'Gramm',
    'Liter',
    'Meter',
    'Kilometer',
    'Set',
    'Karton',
  ]),
  draftNoNumberYet: 'Entwurf — noch keine Nummer',
  issuedWithoutNumber: 'Ohne Nummer ausgestellt',
  scanToPaySepa: 'Zum Bezahlen scannen (SEPA)',
  paymentMethodsHeading: 'Zahlungsmethoden',
  customFieldsHeading: 'Zusätzliche Felder',
  acceptedOptionBadge: 'Akzeptiert',
  commonToAllOptionsHeading: 'Gemeinsam für alle Optionen',
  totalIncludingCommonLines: 'Gesamt (inkl. gemeinsamer Positionen)',
  correctedDocumentTitle: (title) => `${title} (Korrektur)`,
  correctionOfInvoice: (number, date) => `Ersetzt die Rechnung ${number} vom ${date}`,
  correctsInvoice: (number, date) => `Berichtigt die Rechnung ${number} vom ${date}`,
  vatInNationalCurrency: (currency) => `USt. in ${currency}`,
  taxableInNationalCurrency: (currency) => `Bemessungsgrundlage in ${currency}`,
  exchangeRate: (rate, date) => `Wechselkurs: ${rate} (${date})`,
  identifierLabels: { VAT: 'USt-IdNr.', LEGAL_ID: 'Registernummer' },
  identifierMissing: 'fehlt',
  lineColumnLabels: {
    description: 'Bezeichnung',
    quantity: 'Menge',
    unit: 'Einheit',
    unitPrice: 'Einzelpreis',
    vatRate: 'USt.-Satz',
    discountPercent: 'Rabatt %',
    date: 'Leistungsdatum',
  },
};

const PT: PdfChromeStrings = {
  status: 'Estado',
  date: 'Data',
  totals: 'Totais',
  net: 'Líquido',
  vatOn: (ratePercent, base) => `IVA ${ratePercent}% sobre ${base}`,
  salesTaxOn: (ratePercent, base) => `Imposto sobre vendas ${ratePercent}% sobre ${base}`,
  salesTaxRate: 'Taxa do imposto sobre vendas',
  paymentTerms: 'Condições de pagamento',
  netDays: (days) => `${days} dias líquidos`,
  dueOnReceipt: 'Pagamento na receção',
  total: 'Total',
  yes: 'Sim',
  no: 'Não',
  suggestedValueLabels: unitLabels([
    'Peça',
    'Unidade',
    'Hora',
    'Dia',
    'Semana',
    'Mês',
    'Ano',
    'Quilograma',
    'Grama',
    'Litro',
    'Metro',
    'Quilómetro',
    'Conjunto',
    'Caixa',
  ]),
  draftNoNumberYet: 'Rascunho — sem número ainda',
  issuedWithoutNumber: 'Emitido sem número',
  scanToPaySepa: 'Digitalize para pagar (SEPA)',
  paymentMethodsHeading: 'Formas de pagamento',
  customFieldsHeading: 'Campos adicionais',
  acceptedOptionBadge: 'Aceite',
  commonToAllOptionsHeading: 'Comum a todas as opções',
  totalIncludingCommonLines: 'Total (incluindo linhas comuns)',
  correctedDocumentTitle: (title) => `${title} retificada`,
  correctionOfInvoice: (number, date) => `Substitui a fatura ${number} de ${date}`,
  correctsInvoice: (number, date) => `Retifica a fatura ${number} de ${date}`,
  vatInNationalCurrency: (currency) => `IVA em ${currency}`,
  taxableInNationalCurrency: (currency) => `Valor tributável em ${currency}`,
  exchangeRate: (rate, date) => `Taxa de câmbio: ${rate} (${date})`,
  identifierLabels: { VAT: 'Número de IVA', LEGAL_ID: 'Número de registo' },
  identifierMissing: 'em falta',
  lineColumnLabels: {
    description: 'Designação',
    quantity: 'Quantidade',
    unit: 'Unidade',
    unitPrice: 'Preço unitário',
    vatRate: 'Taxa de IVA',
    discountPercent: 'Desconto %',
    date: 'Data da prestação',
  },
};

/** Japanese (imagepit/invoicerr#4). Terms follow the 国税庁 vocabulary for a qualified invoice
 *  (適格請求書): 登録番号, 適用税率, 消費税額. */
const JA_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

const JA: PdfChromeStrings = {
  status: 'ステータス',
  date: '作成日',
  totals: '合計金額',
  net: '小計（税抜）',
  vatOn: (ratePercent, base) => `${ratePercent}%対象 ${base} の消費税`,
  salesTaxOn: (ratePercent, base) => `${ratePercent}%対象 ${base} の売上税`,
  salesTaxRate: '売上税率',
  paymentTerms: '支払条件',
  netDays: (days) => `請求日から${days}日以内`,
  dueOnReceipt: '受領時払い',
  total: '合計（税込）',
  yes: 'はい',
  no: 'いいえ',
  suggestedValueLabels: unitLabels([
    '個',
    '単位',
    '時間',
    '日',
    '週',
    '月',
    '年',
    'kg',
    'g',
    'L',
    'm',
    'km',
    'セット',
    '箱',
  ]),
  draftNoNumberYet: '下書き（番号は未採番）',
  issuedWithoutNumber: '番号なしで発行',
  scanToPaySepa: 'スキャンして支払う（SEPA）',
  paymentMethodsHeading: 'お支払い方法',
  customFieldsHeading: '追加項目',
  acceptedOptionBadge: '承認済み',
  commonToAllOptionsHeading: 'すべてのオプションに共通',
  totalIncludingCommonLines: '合計（共通の明細を含む）',
  correctedDocumentTitle: (title) => `${title}《修正》`,
  correctionOfInvoice: (number, date) => `${date}付 請求書（${number}）を修正したもの`,
  correctsInvoice: (number, date) => `${date}付の請求書 ${number} を訂正`,
  vatInNationalCurrency: (currency) => `消費税額（${currency}）`,
  taxableInNationalCurrency: (currency) => `課税標準額（${currency}）`,
  exchangeRate: (rate, date) => `為替レート: ${rate}（${date}）`,
  identifierLabels: { VAT: '登録番号', LEGAL_ID: '法人番号' },
  identifierMissing: '未登録',
  lineColumnLabels: {
    description: '品名',
    quantity: '数量',
    unit: '単位',
    unitPrice: '単価',
    vatRate: '適用税率',
    discountPercent: '値引率（%）',
    date: '作業日',
  },
  formatDate: (value) => {
    const match = JA_DATE.exec(value);
    if (!match) return null;
    return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
  },
  documentLabels: {
    invoice: { en: 'Invoice', text: '請求書' },
    'invoice.client': { en: 'Client', text: '請求先' },
    'invoice.origin': { en: 'Origin document', text: '元の文書' },
    'invoice.correctsInvoiceId': { en: 'Corrects invoice', text: '訂正する請求書' },
    'invoice.issueDate': { en: 'Date', text: '請求日' },
    'invoice.dueDate': { en: 'Due date', text: '支払期限' },
    'invoice.currency': { en: 'Currency', text: '通貨' },
    'invoice.notes': { en: 'Notes', text: '備考' },
    'invoice.clientReference': { en: 'Client reference / PO number', text: 'ご注文番号' },
    'invoice.lines': { en: 'Lines', text: '明細' },
    quote: { en: 'Quote', text: '見積書' },
    'quote.client': { en: 'Client', text: '見積先' },
    'quote.issueDate': { en: 'Date', text: '見積日' },
    'quote.dueDate': { en: 'Due date', text: '有効期限' },
    'quote.currency': { en: 'Currency', text: '通貨' },
    'quote.notes': { en: 'Notes', text: '備考' },
    'quote.clientReference': { en: 'Client reference / PO number', text: 'ご注文番号' },
    'quote.lines': { en: 'Lines', text: '明細' },
  },
  recipientHonorifics: { company: '御中', individual: '様' },
  addressOrder: 'postalCodeFirst',
  reducedRateMark: '※',
  reducedRateNote: '※は軽減税率対象',
  // The same words as the application's Japanese status badges (frontend `documents.descriptors.*.statuses`).
  statusLabels: {
    draft: '下書き',
    validated: '確定済み',
    sending: '送信中',
    sent: '送信済み',
    send_failed: '送信失敗',
    cancelled: '取消済み',
    imported: '取込済み',
    signed: '署名済み',
    refused: '辞退',
    accepted: '承諾済み',
    received: '受領',
    approved: '承認済み',
    rejected: '却下',
    recorded: '記録済み',
  },
};

const CHROME_STRINGS: Record<RenderLanguage, PdfChromeStrings> = {
  en: EN,
  fr: FR,
  it: IT,
  pl: PL,
  de: DE,
  pt: PT,
  ja: JA,
};

/** Looks up this render layer's OWN vocabulary for `language`. Every member of
 *  `SUPPORTED_RENDER_LANGUAGES` is a key of `CHROME_STRINGS` by construction (the `Record` type above
 *  is exhaustive, not `Partial`), so this never actually falls through to `EN` for a well-typed
 *  caller — the `?? EN` exists only as the same defensive floor `resolveRecipientLanguage` already is
 *  for a caller that reaches this with an unchecked value (e.g. straight from the database). */
export function pdfChromeStrings(language: RenderLanguage): PdfChromeStrings {
  return CHROME_STRINGS[language] ?? EN;
}

/**
 * The header a line-table column prints: the translation when the subfield is one of the standard line
 * columns AND still carries that column's own English label, otherwise the label exactly as declared.
 * A plugin's field, or a descriptor that renamed a standard column through `documentLineFields`'
 * `overrides`, keeps its own wording, the same "labels are plain data" rule as every other label.
 */
export function lineColumnHeader(
  subField: { key: string; label: string },
  strings: PdfChromeStrings,
): string {
  const key = subField.key as LineColumnKey;
  if (!Object.hasOwn(EN.lineColumnLabels, key) || EN.lineColumnLabels[key] !== subField.label) {
    return subField.label;
  }
  return strings.lineColumnLabels[key];
}

/**
 * imagepit/invoicerr#4: the label `render-html.ts` prints for a document type (`fieldKey` absent) or
 * one of its fields — the translation from `strings.documentLabels` while the descriptor still
 * declares the English label it was written for, otherwise the label exactly as declared (the same
 * "labels are plain data" rule `lineColumnHeader` above holds). Every language but Japanese carries
 * no `documentLabels`, so it always gets the declared label back.
 */
export function documentLabel(
  strings: PdfChromeStrings,
  typeId: string,
  fieldKey: string | undefined,
  label: string,
): string {
  const entry = strings.documentLabels?.[fieldKey === undefined ? typeId : `${typeId}.${fieldKey}`];
  return entry && entry.en === label ? entry.text : label;
}

/**
 * `strings` with the tax named the way the seller's country names it: a sales-tax country prints
 * "Sales tax" where a VAT country prints "VAT", in the totals and in the line-table header. Any other
 * kind, or none, returns `strings` unchanged. Applied once per render, so every place that reads
 * `vatOn` or the `vatRate` header follows without knowing about tax kinds.
 */
export function withTaxWording(
  strings: PdfChromeStrings,
  taxKind: TaxSystemKind | undefined,
): PdfChromeStrings {
  if (taxKind !== 'SALES_TAX') return strings;
  return {
    ...strings,
    vatOn: strings.salesTaxOn,
    lineColumnLabels: { ...strings.lineColumnLabels, vatRate: strings.salesTaxRate },
  };
}
