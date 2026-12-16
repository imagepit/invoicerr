import { issueCreditNoteFor, sentInvoice } from "../support/credit-notes";

// Isolate each case in a fresh Japanese company. No delivery leaves the local mail sink.
Cypress.env("skipSeed", true);
const api = Cypress.env("apiUrl") + "/api";
const buyer = "buyer@example.invalid";
const month = new Date().toISOString().slice(0, 7);
const issueDate = month + "-01";
const dueDate = month + "-02";
const proof = Cypress.env("correctionEvidence");
type Data = Record<string, unknown>;
interface Invoice {
	id: string;
	data: Data;
	number: number;
	displayNumber: string;
	status: string;
}
interface Snapshot {
	id: string;
	kind: string;
	sourceDocumentId: string;
	contentHash: string;
}

function evidence(name: string, value: unknown) {
	if (proof) cy.writeFile(`cypress/downloads/issue-37-${name}.json`, JSON.stringify(value, null, 2));
}

function visit(path: string) {
	cy.visit(path, {
		onBeforeLoad(win) {
			win.localStorage.setItem("i18nextLng", "ja");
		},
	});
}

function action(name: string, data: Data, documentId?: string, params: Data = {}) {
	return cy
		.request<{ document: Invoice }>("POST", `${api}/documents/types/invoice/actions/${name}`, {
			data,
			documentId,
			params,
		})
		.then(({ body }) => body.document);
}

function issue(send: boolean) {
	return cy
		.request<{ id: string }>("POST", `${api}/clients`, {
			name: "見本商事株式会社",
			contactEmail: buyer,
			address: "見本町1番",
			postalCode: "100-0001",
			city: "千代田区",
			country: "Japan",
			countryCode: "JP",
			currency: "JPY",
			language: "ja",
			isActive: true,
			type: "COMPANY",
		})
		.then(({ body }) =>
			action("save-draft", {
				client: body.id,
				issueDate,
				dueDate,
				currency: "JPY",
				lines: [{ description: "月次保守サービス", quantity: 1, unit: "unit", unitPrice: 12000, vatRate: "10" }],
			}),
		)
		.then((d) => action("validate", d.data, d.id))
		.then((doc) => {
			expect(doc.status).to.eq("validated");
			if (send) sendInvoice(doc);
			return cy.wrap(doc);
		});
}

function sendInvoice(doc: Invoice) {
	action("send", doc.data, doc.id);
	cy.waitForDocumentStatus(`${api}/documents/${doc.id}?typeId=invoice`, ["sent"]);
}

function pdf(id: string) {
	return cy.request<string>({ url: `${api}/documents/${id}/pdf?typeId=invoice`, encoding: "binary" }).its("body");
}

function snapshot(id: string) {
	return cy.request<Snapshot[]>(`${api}/documents/archives?typeId=invoice`).then(({ body }) => {
		const row = body.find((r) => r.sourceDocumentId === id && r.kind === "ISSUED_SNAPSHOT");
		expect(row).to.exist;
		return row!;
	});
}

function openCorrection(doc: Invoice) {
	visit("/documents/invoice");
	cy.get(`[data-cy="document-correction-button-${doc.id}"]`, { timeout: 20000 }).click();
	cy.get('[data-cy="document-correction-route-CORRECTIVE_INVOICE-button"]').click();
	cy.location("pathname").should("eq", "/documents/invoice/new");
	cy.get('[data-cy="document-create-dialog"]').should("be.visible");
}

function checkScreens(old: Invoice, next: Invoice) {
	const label = `修正済み（${next.displayNumber}）`;
	visit("/documents/invoice");
	const row = `[data-cy="document-list-row-${old.id}"]`;
	cy.get(row).should("contain.text", label);
	cy.get(`[data-cy="document-row-action-send-${old.id}"]`).should("not.exist");
	if (proof) cy.get(row).screenshot("issue-49-original-list");
	cy.get(`[data-cy="document-open-link-${old.id}"]`).click();
	cy.get('[data-cy="document-settlement-section"]').should("contain.text", label);
	cy.get('[data-cy="document-action-send"]').should("not.exist");
	if (proof) cy.screenshot("issue-49-original-detail", { capture: "viewport", blackout: ['[data-slot="sidebar"]'] });
	cy.request({
		method: "POST",
		url: `${api}/documents/types/invoice/actions/send`,
		body: { data: old.data, documentId: old.id },
		failOnStatusCode: false,
	}).then(({ status, body }) => {
		expect(status).to.eq(409);
		expect(body.message).to.eq("修正済みの請求書です。修正版を選択してください。");
		if (proof) cy.writeFile("cypress/downloads/issue-49-send.json", { status, body });
	});
	cy.get('[data-cy="document-superseded-link"]').click();
	cy.location("pathname").should("eq", `/documents/invoice/${next.id}`);
	cy.intercept({ method: "GET", pathname: "/api/clients" }).as("clients");
	visit("/clients");
	cy.wait("@clients");
	cy.get(`[data-cy="client-row-menu-${buyer}"]`).click();
	cy.get(`[data-cy="statement-client-button-${buyer}"]`).click();
	cy.get(`[data-cy="client-statement-row-${old.id}"]`).should("contain.text", label);
	if (proof) cy.get('[data-cy="client-statement"]').screenshot("original-statement");
}

function checkAmounts(old: Invoice, next: Invoice) {
	cy.request(`${api}/documents/${old.id}/settlement?typeId=invoice`).then(({ body }) => {
		expect(body.settlement.outstandingMinor).to.eq(0);
		expect(body.settlement.supersededBy).to.deep.eq({ invoiceId: next.id, displayNumber: next.displayNumber });
		evidence("settlement", body.settlement);
	});
	cy.request(`${api}/documents?typeId=invoice&settlement=unsettled`).then(({ body }) => {
		const numbers = body.items.map((d: Invoice) => d.displayNumber);
		expect(numbers).to.deep.eq([next.displayNumber]);
		evidence("unsettled", numbers);
	});
	cy.request<string>(`${api}/accounting-export?from=${issueDate}&to=${month}-28`).then(({ body }) => {
		expect(body).not.to.contain(old.displayNumber);
		expect(body).to.contain("15000,1500,16500");
		expect(body).to.contain(`invoice,${next.displayNumber},${issueDate}`);
		evidence("csv", { rows: body.trim().split("\n") });
	});
	cy.request(`${api}/documents/dashboard/overview`).then(({ body }) => {
		expect(body.invoicedThisMonth).to.eq(15000);
		evidence("dashboard", { month: body.month, invoicedThisMonth: body.invoicedThisMonth });
	});
}

describe("Japanese full replacement invoices", () => {
	before(() => cy.task("resetDatabase"));
	beforeEach(() => {
		cy.viewport(1440, 950);
		cy.session("correction-owner", () => {
			cy.request({
				method: "POST",
				url: `${api}/auth/sign-up/email`,
				headers: { Origin: Cypress.config("baseUrl")! },
				body: {
					name: "Sample Operator",
					firstname: "Sample",
					lastname: "Operator",
					email: "test-owner@example.invalid",
					password: "Sample_Test_Password123!",
					acceptLegal: true,
				},
				log: false,
			});
		});
		const company = {
			name: "株式会社サンプル",
			country: "Japan",
			countryCode: "JP",
			currency: "JPY",
			identifiers: [{ scheme: "VAT", value: "T1234567890123" }],
		};
		cy.request("POST", `${api}/companies`, {
			...company,
			email: "company@example.invalid",
			address: "見本町2番",
			phone: "000-0000-0000",
			postalCode: "100-0001",
			city: "千代田区",
		}).then(({ body }) => cy.request("POST", `${api}/companies/switch`, { companyId: body.id }));
		cy.request("POST", `${api}/company/info`, { ...company, language: "ja", invoiceTransportId: "email" });
	});

	it("issues a linked replacement from the screen while preserving the original PDF and snapshot", () => {
		issue(false).then((old) => {
			pdf(old.id).as("original");
			snapshot(old.id).as("snapshot");
			openCorrection(old);
			cy.get('input[name="lines.0.unitPrice"]')
				.should("have.value", "12000")
				.type("{selectall}15000")
				.blur()
				.should("have.value", "15000");
			cy.intercept("POST", "**/types/invoice/actions/save-draft").as("save");
			cy.get('[data-cy="document-action-save-draft"]').click();
			cy.wait("@save").then(({ response }) => {
				expect(response?.statusCode).to.be.oneOf([200, 201]);
				expect(response?.body.document.data).to.include({ issueDate, dueDate, correctsInvoiceId: old.id });
			});
			cy.intercept("POST", "**/types/invoice/actions/validate").as("validate");
			cy.get('[data-cy="document-detail-page"]').should("be.visible");
			cy.openDocumentActionsMenu();
			cy.get('[data-cy="document-action-validate"]').click();
			cy.get('[data-cy="document-detail-lock-confirm-confirm"]').click();
			cy.wait("@validate").then(({ response }) => {
				const next: Invoice = response?.body.document;
				expect(next.status).to.eq("validated");
				expect(next.number).to.eq(old.number + 1);
				expect(next.displayNumber).not.to.eq(old.displayNumber);
				expect(next.data).to.include({ issueDate, dueDate, correctsInvoiceId: old.id });
				pdf(next.id).then((binary) => {
					const base64 = Cypress.Buffer.from(binary, "binary").toString("base64");
					if (proof) cy.writeFile("cypress/downloads/issue-37-replacement.pdf", base64, "base64");
					cy.task<string>("extractPdfText", base64).then((text) => {
						const compact = text.normalize("NFKC").replace(/\s+/g, "");
						expect(compact).to.include("請求書《修正》");
						expect(compact).to.include("16,500円");
						expect(compact).to.include(
							`${month.slice(0, 4)}年${Number(month.slice(5))}月1日付請求書(${old.displayNumber})を修正したもの`,
						);
						expect(compact).not.to.include("訂正する請求書");
					});
				});
				cy.get<string>("@original").then((original) => {
					pdf(old.id).should("eq", original);
					cy.get<Snapshot>("@snapshot").then((before) => {
						snapshot(old.id).should("deep.eq", before);
						cy.request<string>({ url: `${api}/documents/archives/${before.id}/original`, encoding: "binary" })
							.its("body")
							.should("eq", original);
						evidence("issued", {
							original: old.displayNumber,
							replacement: next.displayNumber,
							issueDate: next.data.issueDate,
							dueDate: next.data.dueDate,
							kind: before.kind,
							contentHash: before.contentHash,
							unchanged: true,
						});
					});
				});
				checkScreens(old, next);
			});
		});
	});

	it("counts only the replacement after delivery in receivables, accounting and the dashboard", () => {
		issue(true).then((old) => {
			cy.request(`${api}/documents?typeId=invoice&settlement=unsettled`)
				.its("body.items.0.id")
				.should("eq", old.id);
			action("save-draft", {
				...old.data,
				correctsInvoiceId: old.id,
				lines: [{ description: "月次保守サービス", quantity: 1, unit: "unit", unitPrice: 15000, vatRate: "10" }],
			})
				.then((d) => action("validate", d.data, d.id))
				.then((next) => {
					sendInvoice(next);
					checkAmounts(old, next);
				});
		});
	});

	for (const kind of ["payment", "credit"]) {
		it(`refuses a correction after a ${kind} even if its draft already exists`, () => {
			issue(true).then((old) => {
				const data = { ...old.data, correctsInvoiceId: old.id };
				action("save-draft", data).then((draft) => {
					if (kind === "payment")
						action("record-payment", old.data, old.id, {
							amount: 500,
							currency: "JPY",
							paidAt: issueDate,
							method: "bank_transfer",
						});
					else sentInvoice(old.id).then((invoice) => issueCreditNoteFor(invoice, { currency: "JPY", issueDate }));
					const reason = kind === "payment" ? "入金記録" : "送付済みのクレジットノート";
					cy.request({
						method: "POST",
						url: `${api}/documents/types/invoice/actions/validate`,
						body: { data: draft.data, documentId: draft.id },
						failOnStatusCode: false,
					}).then(({ status, body }) => {
						expect(status).to.eq(409);
						expect(body.message).to.contain(reason);
						evidence(kind, { status, message: body.message });
					});
					openCorrection(old);
					cy.get('[data-cy="document-action-save-draft"]').click();
					cy.contains(reason).should("be.visible");
					if (proof)
						cy.screenshot(`refused-${kind}`, { capture: "viewport", blackout: ['[data-slot="sidebar"]'] });
				});
			});
		});
	}
});
