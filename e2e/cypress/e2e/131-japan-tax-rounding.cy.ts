export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * imagepit/invoicerr#3 - the VAT of each rate is rounded once per document with the company's
 * rounding mode, and Japan's country data defaults that mode to FLOOR (切り捨て).
 *
 * One invoice, two rates: 1,234 JPY x 3 at 10% (base 3,702, VAT 370.2) and 567 JPY x 7 at 8% (base
 * 3,969, VAT 317.52). Rounded down that is 370 + 317 = 687 JPY of VAT and 8,358 JPY gross; rounded
 * half up it would be 370 + 318 = 688 and 8,359. The 8% line is the one that tells the modes apart.
 *
 * Proven against the running stack, for a Japanese company that never chose a mode:
 * - the saved invoice records `taxRoundingMode: "FLOOR"` in its own data;
 * - `GET /documents/:id/totals`, the PDF text and the detail screen all show 317 JPY at 8% and
 *   8,358 JPY gross;
 * - once the invoice is validated (issued), switching the company to HALF_UP leaves that invoice's
 *   figures unchanged, while a new draft is saved with HALF_UP (318 JPY at 8%).
 *
 * Every name and number below is a dummy.
 */
const api = Cypress.env("apiUrl");
const YEAR = new Date().getFullYear();
const ISSUE_DATE = `${YEAR}-01-15`;
const DUE_DATE = `${YEAR}-02-28`;

function updateCompany(body: Record<string, unknown>) {
	return cy.request({ method: "POST", url: `${api}/api/company/info`, body }).then((res) => {
		expect(res.status, "company settings saved").to.be.oneOf([200, 201]);
	});
}

function switchCompanyToJapan() {
	return updateCompany({
		name: "Sample Trading KK",
		country: "Japan",
		countryCode: "JP",
		currency: "JPY",
		invoiceTransportId: "email",
		identifiers: [{ scheme: "VAT", value: "T1234567890123" }],
	});
}

function createJapaneseClient(): Cypress.Chainable<string> {
	return cy
		.request({
			method: "POST",
			url: `${api}/api/clients`,
			body: {
				name: "Example Buyer GK",
				contactEmail: "buyer@example.com",
				address: "1-2-3 Example",
				postalCode: "100-0001",
				city: "Chiyoda",
				country: "Japan",
				countryCode: "JP",
				currency: "JPY",
				isActive: true,
				type: "COMPANY",
			},
		})
		.then((res) => {
			expect(res.status, "Japanese client created").to.be.oneOf([200, 201]);
			return res.body.id as string;
		});
}

function invoiceData(clientId: string) {
	return {
		client: clientId,
		issueDate: ISSUE_DATE,
		dueDate: DUE_DATE,
		currency: "JPY",
		lines: [
			{ description: "Standard-rate item", quantity: 3, unit: "unit", unitPrice: 1234, vatRate: "10" },
			{ description: "Reduced-rate item", quantity: 7, unit: "unit", unitPrice: 567, vatRate: "8" },
		],
	};
}

function saveInvoiceDraft(data: Record<string, unknown>): Cypress.Chainable<{ id: string; data: Record<string, unknown> }> {
	return cy
		.request({ method: "POST", url: `${api}/api/documents/types/invoice/actions/save-draft`, body: { data } })
		.then((res) => {
			expect(res.status, "invoice draft saved").to.be.oneOf([200, 201]);
			return { id: res.body.document.id as string, data: res.body.document.data as Record<string, unknown> };
		});
}

type VatEntry = { ratePercent: number; baseMinor: number; vatMinor: number };

function expectTotals(id: string, vat8: number, gross: number) {
	return cy
		.request({ url: `${api}/api/documents/${id}/totals?typeId=invoice` })
		.its("body")
		.then((totals) => {
			expect(totals.currency).to.eq("JPY");
			const breakdown = totals.vatBreakdown as VatEntry[];
			expect(breakdown, "one VAT row per rate").to.deep.equal([
				{ ratePercent: 8, baseMinor: 3969, vatMinor: vat8 },
				{ ratePercent: 10, baseMinor: 3702, vatMinor: 370 },
			]);
			expect(totals.netMinor).to.eq(7671);
			expect(totals.vatMinor).to.eq(370 + vat8);
			expect(totals.grossMinor).to.eq(gross);
		});
}

describe("imagepit/invoicerr#3 - Japan: the VAT of each rate is rounded down by default", () => {
	beforeEach(() => {
		cy.resetAndSeed();
		cy.login();
		switchCompanyToJapan();
	});

	it("resolves the Japanese default to FLOOR for a company that chose nothing", () => {
		cy.request(`${api}/api/company/info`)
			.its("body")
			.then((company) => {
				expect(company.taxRoundingMode ?? null, "no choice of its own").to.eq(null);
				expect(company.resolvedTaxRoundingMode, "jp.json's own default").to.eq("FLOOR");
			});
	});

	it("rounds 8% of 3,969 JPY down to 317 JPY on the API, the PDF and the screen", () => {
		createJapaneseClient().then((clientId) => {
			saveInvoiceDraft(invoiceData(clientId)).then(({ id, data }) => {
				expect(data.taxRoundingMode, "the mode is recorded on the document").to.eq("FLOOR");

				expectTotals(id, 317, 8358);

				cy.request({ url: `${api}/api/documents/${id}/pdf?typeId=invoice`, encoding: "binary" }).then((res) => {
					expect(res.status).to.eq(200);
					const base64 = Cypress.Buffer.from(res.body as string, "binary").toString("base64");
					cy.task("extractPdfText", base64).then((rawText) => {
						const text = String(rawText).replace(/\s+/g, " ");
						expect(text, "8% VAT rounded down (317 JPY)").to.match(/\b317\s*JPY/);
						expect(text, "never the rounded-half-up 318 JPY").not.to.match(/\b318\s*JPY/);
						expect(text, "gross 8,358 JPY").to.match(/\b8,?358\s*JPY/);
					});
				});

				cy.visit("/documents/invoice", { timeout: 20000 });
				cy.openDocument(id);
				cy.get('[data-cy="document-totals-vat"]', { timeout: 10000 }).should("have.length", 2);
				cy.get('[data-cy="document-totals-vat"]').eq(0).should("contain", "317 JPY");
				cy.get('[data-cy="document-totals-vat"]').eq(1).should("contain", "370 JPY");
				cy.get('[data-cy="document-totals-gross"]').invoke("text").should("match", /^8358 JPY$/);
			});
		});
	});

	it("keeps an issued invoice's VAT after the company switches to HALF_UP, and a new draft follows the new mode", () => {
		createJapaneseClient().then((clientId) => {
			const data = invoiceData(clientId);
			saveInvoiceDraft(data).then(({ id, data: saved }) => {
				cy.request({
					method: "POST",
					url: `${api}/api/documents/types/invoice/actions/validate`,
					body: { documentId: id, data: saved },
				}).then((res) => expect(res.status, "invoice validated").to.be.oneOf([200, 201]));

				updateCompany({ taxRoundingMode: "HALF_UP" });
				cy.request(`${api}/api/company/info`).its("body.resolvedTaxRoundingMode").should("eq", "HALF_UP");

				cy.request({ url: `${api}/api/documents/${id}?typeId=invoice` })
					.its("body")
					.then((doc) => {
						expect(doc.status).to.eq("validated");
						expect(doc.data.taxRoundingMode, "the issued invoice keeps its own mode").to.eq("FLOOR");
					});
				expectTotals(id, 317, 8358);

				saveInvoiceDraft(data).then(({ id: draftId, data: draftData }) => {
					expect(draftData.taxRoundingMode, "a new draft takes the new setting").to.eq("HALF_UP");
					expectTotals(draftId, 318, 8359);
				});
			});
		});
	});

	it("refuses a rounding mode that does not exist", () => {
		cy.request({
			method: "POST",
			url: `${api}/api/company/info`,
			body: { taxRoundingMode: "BANKERS" },
			failOnStatusCode: false,
		}).then((res) => {
			expect(res.status).to.eq(400);
		});
	});
});
