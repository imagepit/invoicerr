import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { vi } from 'vitest';
import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { EntityReferenceRegistry } from '../references/reference-registry';
import { renderDocumentInstance } from '../rendering/render-instance-pdf';
import { ciiFormatProvider } from './cii-provider';
import { buildFacturxFormatProvider } from './facturx-provider';
import { DocumentFormatParty } from './format-provider';
import { peppolBisFormatProvider } from './peppol-bis-provider';
import { ublFormatProvider } from './ubl-provider';

vi.mock('../rendering/render-instance-pdf');

const descriptor = buildInvoiceDescriptor();
const registration = 'T8000000000000';
const seller: DocumentFormatParty = {
  name: 'Example Seller',
  address: '1 Sample Street',
  city: 'Tokyo',
  postalCode: '100-0001',
  country: 'Japan',
  email: 'seller@example.com',
  partyIdentifiers: [
    { scheme: 'VAT', value: registration },
    { scheme: 'LEGAL_ID', value: '8000000000000' },
    { scheme: 'PEPPOL_ENDPOINT', value: '0188:8000000000000' },
  ],
};
const buyer: DocumentFormatParty = {
  ...seller,
  name: 'Example Buyer',
  email: 'buyer@example.com',
  partyIdentifiers: [
    { scheme: 'VAT', value: 'T9000000000000' },
    { scheme: 'PEPPOL_ENDPOINT', value: '0188:9000000000000' },
  ],
};
const document = {
  id: 'invoice-1',
  displayNumber: 'INV-2026-001',
  status: 'draft',
  createdAt: new Date('2026-12-08'),
  data: {
    client: 'client-1',
    issueDate: '2026-12-08',
    dueDate: '2027-01-08',
    currency: 'JPY',
    buyerReference: 'PO-1',
    lines: [{ description: 'Consulting', quantity: 1, unit: 'hour', unitPrice: 1000, vatRate: '10' }],
  },
};

const ciiRegistration = /<ram:SpecifiedTaxRegistration>\s*<ram:ID schemeID="FC">T8000000000000<\/ram:ID>/;

describe('Japanese tax registration in EN 16931 exports', () => {
  it.each([ublFormatProvider, ciiFormatProvider, peppolBisFormatProvider])(
    'validates a domestic standard-rated invoice as $id',
    async (provider) => {
      const result = await provider.build(descriptor, document, seller, buyer);
      expect(result.validation.errors).toEqual([]);
      expect(result.validation.valid).toBe(true);
      const xml = Buffer.from(result.bytes).toString('utf8');
      expect(xml).not.toContain('T9000000000000');
      if (provider.id === 'cii') {
        expect(xml).toMatch(ciiRegistration);
      } else {
        const taxSchemes = xml.match(/<cac:PartyTaxScheme>[\s\S]*?<\/cac:PartyTaxScheme>/g);
        expect(taxSchemes).toEqual([
          expect.stringMatching(
            /<cbc:CompanyID>T8000000000000<\/cbc:CompanyID>\s*<cac:TaxScheme>\s*<cbc:ID>TAX<\/cbc:ID>/,
          ),
        ]);
      }
    },
    30_000,
  );

  it('embeds the seller tax registration in Factur-X', async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    vi.mocked(renderDocumentInstance).mockResolvedValue({
      pdf: Buffer.from(await pdf.save()),
      totals: {
        currency: 'JPY',
        lines: [],
        netMinor: 0,
        vatMinor: 0,
        grossMinor: 0,
        vatBreakdown: [],
        warnings: [],
      },
      referenceLabels: {},
      companyName: seller.name,
    });
    const provider = buildFacturxFormatProvider({ referenceRegistry: new EntityReferenceRegistry() });
    const result = await provider.build(descriptor, document, seller, buyer, 'company-1');
    expect(result.validation.errors).toEqual([]);
    const embedded = await PDFDocument.load(result.bytes, { updateMetadata: false });
    const stream = embedded.context
      .enumerateIndirectObjects()
      .map(([, object]) => object)
      .find(
        (object) =>
          object instanceof PDFRawStream &&
          object.dict.get(PDFName.of('Type'))?.toString() === '/EmbeddedFile',
      );
    expect(stream).toBeInstanceOf(PDFRawStream);
    if (!(stream instanceof PDFRawStream)) throw new Error('Factur-X XML attachment is missing');
    expect(Buffer.from(decodePDFRawStream(stream).decode()).toString('utf8')).toMatch(ciiRegistration);
  }, 30_000);

  it('validates a Japanese export with an out-of-scope line', async () => {
    const exportDocument = {
      ...document,
      data: {
        ...document.data,
        lines: document.data.lines.map((line) => ({
          ...line,
          vatRate: '0',
          __crossBorderCategory: 'O',
          __crossBorderExemptionReason: 'VATEX-EU-O',
        })),
      },
    };
    const result = await ublFormatProvider.build(descriptor, exportDocument, seller, {
      ...buyer,
      country: 'France',
      partyIdentifiers: [],
    });
    expect(result.validation.errors).toEqual([]);
    expect(Buffer.from(result.bytes).toString('utf8')).toMatch(
      /<cac:ClassifiedTaxCategory>\s*<cbc:ID>O<\/cbc:ID>/,
    );
  }, 30_000);

  it.each([ublFormatProvider, ciiFormatProvider, peppolBisFormatProvider])(
    'validates a seller with only a registration number as $id',
    async (provider) => {
      const result = await provider.build(
        descriptor,
        document,
        {
          ...seller,
          partyIdentifiers: seller.partyIdentifiers.filter(({ scheme }) => scheme !== 'LEGAL_ID'),
        },
        buyer,
      );
      expect(result.validation.errors).toEqual([]);
      if (provider.id !== 'cii') {
        expect(Buffer.from(result.bytes).toString('utf8')).toMatch(
          /<cac:PartyIdentification>\s*<cbc:ID>T8000000000000<\/cbc:ID>/,
        );
      }
    },
    30_000,
  );

  it('rejects a standard-rated invoice when the seller has no tax registration', async () => {
    const result = await ublFormatProvider.build(
      descriptor,
      document,
      {
        ...seller,
        partyIdentifiers: [{ scheme: 'LEGAL_ID', value: '8000000000000' }],
      },
      buyer,
    );
    expect(result.validation.valid).toBe(false);
    expect(result.validation.errors.join(' ')).toContain('BR-S-02');
  }, 30_000);

  it('keeps a French seller VAT identifier in BT-31', async () => {
    const result = await ublFormatProvider.build(
      descriptor,
      document,
      {
        ...seller,
        country: 'France',
        partyIdentifiers: [
          { scheme: 'VAT', value: 'FR12345678901' },
          { scheme: 'LEGAL_ID', value: '12345678900017' },
        ],
      },
      { ...buyer, country: 'France', partyIdentifiers: [] },
    );
    expect(result.validation.errors).toEqual([]);
    expect(Buffer.from(result.bytes).toString('utf8')).toMatch(
      /<cbc:CompanyID>FR12345678901<\/cbc:CompanyID>\s*<cac:TaxScheme>\s*<cbc:ID>VAT<\/cbc:ID>/,
    );
  }, 30_000);
});
