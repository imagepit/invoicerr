export {}; // makes this spec a module, not a global script -- see tsconfig.json

/**
 * imagepit/invoicerr#2 - Japan (JP) added as a country, data only (`countries/data/jp.json`).
 *
 * Before that file existed, every document action of a Japanese company was refused with a 403
 * naming the missing policy. This spec proves the file is enough for the core flow, end to end
 * against the running backend: a Japanese company (the seeded company switched to Japan through the
 * API, the same way 31-national-channels.cy.ts switches country) creates a quote with a 10% line and
 * an 8% (reduced rate) line, converts it into an invoice and validates that invoice, which numbers it
 * `INVOICE-<year>-<seq>` (jp.json's own number format) and locks it. A second draft invoice is then
 * deleted, which the policy allows only while it is a draft.
 *
 * Every name and number below is a dummy. The registration number is "T" plus 13 digits, the shape
 * jp.json's VAT scheme pattern accepts; no check digit is verified.
 *
 * Totals are not a claim about Japanese rounding: the amounts are chosen so that no rounding happens
 * (imagepit/invoicerr#3 owns the rounding rule).
 */
const api = Cypress.env("apiUrl");
const YEAR = new Date().getFullYear();
const ISSUE_DATE = `${YEAR}-01-15`;
const DUE_DATE = `${YEAR}-02-28`;

function switchCompanyToJapan() {
	return cy
		.request({
			method: "POST",
			url: `${api}/api/company/info`,
			body: {
				name: "Sample Trading KK",
				country: "Japan",
				countryCode: "JP",
				currency: "JPY",
				invoiceTransportId: "email",
				identifiers: [{ scheme: "VAT", value: "T1234567890123" }],
			},
		})
		.then((res) => {
			expect(res.status, "company switched to Japan").to.be.oneOf([200, 201]);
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

/** One standard-rate line and one reduced-rate line: 10,000 JPY at 10% and 5,000 JPY at 8%. */
function lines() {
	return [
		{ description: "Consulting", quantity: 1, unit: "unit", unitPrice: 10000, vatRate: "10" },
		{ description: "Packaged food (reduced rate)", quantity: 1, unit: "unit", unitPrice: 5000, vatRate: "8" },
	];
}

describe("imagepit/invoicerr#2 - Japan (JP): quote, invoice and validate", () => {
	beforeEach(() => {
		cy.resetAndSeed();
		cy.login();
		switchCompanyToJapan();
	});

	it("saves a registration number (T + 13 digits) on the Japanese company", () => {
		cy.request(`${api}/api/company/info`)
			.its("body")
			.then((company) => {
				expect(company.countryCode).to.eq("JP");
				const vat = company.partyIdentifiers.find((i: { scheme: string }) => i.scheme === "VAT");
				expect(vat?.value, "registration number saved").to.eq("T1234567890123");
			});
	});

	it("a quote with 10% and 8% lines converts into an invoice that validates as INVOICE-<year>-<seq>", () => {
		createJapaneseClient().then((clientId) => {
			const quoteData = { client: clientId, issueDate: ISSUE_DATE, currency: "JPY", lines: lines() };

			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/quote/actions/save-draft`,
				body: { data: quoteData },
			}).then((savedQuote) => {
				expect(savedQuote.status, "quote draft saved (not a 403 any more)").to.be.oneOf([200, 201]);
				const quoteId = savedQuote.body.document.id as string;

				cy.request({
					method: "POST",
					url: `${api}/api/documents/types/quote/actions/convert-to-invoice`,
					body: { documentId: quoteId, data: quoteData },
				}).then((converted) => {
					expect(converted.status, "convert-to-invoice accepted").to.be.oneOf([200, 201]);
					const invoiceId = converted.body.document.id as string;
					const convertedData = converted.body.document.data as Record<string, unknown> & {
						lines: Array<Record<string, unknown>>;
					};
					expect(convertedData.lines, "both lines followed the quote").to.have.length(2);

					// What convert-to-invoice deliberately leaves for the user: the due date and each line's
					// unit (see 117-quote-send-stock.cy.ts).
					const invoiceData = {
						...convertedData,
						issueDate: ISSUE_DATE,
						dueDate: DUE_DATE,
						lines: convertedData.lines.map((line) => ({ ...line, unit: "unit" })),
					};
					cy.request({
						method: "POST",
						url: `${api}/api/documents/types/invoice/actions/save-draft`,
						body: { documentId: invoiceId, data: invoiceData },
					}).then((saved) => expect(saved.status, "invoice draft completed").to.be.oneOf([200, 201]));

					cy.request({ url: `${api}/api/documents/${invoiceId}/totals?typeId=invoice` })
						.its("body")
						.then((totals) => {
							expect(totals.currency).to.eq("JPY");
							// 10,000 + 1,000 (10%) + 5,000 + 400 (8%) = 16,400 JPY; JPY has no minor unit.
							expect(totals.grossMinor, "16,400 JPY gross").to.eq(16400);
						});

					cy.request({
						method: "POST",
						url: `${api}/api/documents/types/invoice/actions/validate`,
						body: { documentId: invoiceId, data: invoiceData },
					}).then((validated) => expect(validated.status, "validate accepted").to.be.oneOf([200, 201]));

					cy.request({ url: `${api}/api/documents/${invoiceId}?typeId=invoice` })
						.its("body")
						.then((doc) => {
							expect(doc.status).to.eq("validated");
							expect(doc.displayNumber, "jp.json's own number format").to.match(
								new RegExp(`^INVOICE-${YEAR}-\\d{4}$`),
							);
						});

					// An issued invoice is no longer editable as a draft (消費税法 第五十七条の四 第四項).
					cy.request({
						method: "POST",
						url: `${api}/api/documents/types/invoice/actions/save-draft`,
						body: { documentId: invoiceId, data: invoiceData },
						failOnStatusCode: false,
					}).then((res) => expect(res.status, "re-saving a validated invoice is refused").to.eq(409));
				});
			});
		});
	});

	it("deletes a draft invoice", () => {
		createJapaneseClient().then((clientId) => {
			cy.request({
				method: "POST",
				url: `${api}/api/documents/types/invoice/actions/save-draft`,
				body: {
					data: { client: clientId, issueDate: ISSUE_DATE, dueDate: DUE_DATE, currency: "JPY", lines: lines() },
				},
			}).then((saved) => {
				const invoiceId = saved.body.document.id as string;
				cy.request({
					method: "POST",
					url: `${api}/api/documents/types/invoice/actions/delete`,
					body: { documentId: invoiceId },
				}).then((res) => expect(res.status, "draft deleted").to.be.oneOf([200, 201, 204]));
				cy.request({ url: `${api}/api/documents/${invoiceId}?typeId=invoice`, failOnStatusCode: false })
					.its("status")
					.should("eq", 404);
			});
		});
	});
});
