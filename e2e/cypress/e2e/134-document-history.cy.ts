Cypress.env("skipSeed", true);

const api = Cypress.env("apiUrl");
const typeId = "received-invoice";
const actions = `${api}/api/documents/types/${typeId}/actions`;

describe("Japanese document history", () => {
	before(() => {
		cy.task("resetDatabase");
	});

	beforeEach(() => {
		cy.session("history-originals-owner", () => {
			cy.request({
				method: "POST",
				url: `${api}/api/auth/sign-up/email`,
				headers: { Origin: Cypress.config("baseUrl")! },
				body: {
					name: "Sample History Member",
					firstname: "Sample",
					lastname: "Member",
					email: "history-owner@example.invalid",
					password: "Sample_Test_Password123!",
					acceptLegal: true,
				},
				log: false,
			});
		});
		cy.request<{ id: string }>("POST", `${api}/api/companies`, {
			name: "Sample History KK",
			email: "history@example.invalid",
			address: "Example Street",
			phone: "000-0000-0000",
			postalCode: "100-0001",
			city: "Tokyo",
			country: "Japan",
			countryCode: "JP",
			currency: "JPY",
			identifiers: [{ scheme: "VAT", value: "T1234567890123" }],
		}).then(({ body }) => cy.request("POST", `${api}/api/companies/switch`, { companyId: body.id }));
		cy.request("POST", `${api}/api/company/info`, {
			name: "Sample History KK",
			country: "Japan",
			countryCode: "JP",
			currency: "JPY",
			invoiceTransportId: "email",
			identifiers: [{ scheme: "VAT", value: "T1234567890123" }],
		});
	});


	it("shows a correction and preserves a deletion with its required reason and last values", () => {
		cy.request("POST", `${actions}/receive`, {
			data: { supplier: "Sample Supplier GK", issueDate: "2026-08-18", currency: "JPY", grossAmount: 1200 },
		}).then(({ body: { document } }) => {
			cy.visit("/documents/received-invoice");
			cy.openDocument(document.id);
			cy.get('[data-cy="document-change-reason"]').type("Recheck total");
			cy.get('[data-cy="document-unsaved-save"]').should("not.exist");
			cy.get('[data-cy="document-field-grossAmount-input"]').type("{selectall}1400").blur().should("have.value", "1400");
			cy.get('[data-cy="document-unsaved-save"]').click();
			cy.get('[data-cy="document-history-section"]').should("contain", "Recheck total")
				.and("contain", "1200").and("contain", "1400").and("contain", "Sample Member");
			cy.get('[data-cy="document-change-reason"]').should("have.value", "");
			const url = `${actions}/delete`;
			cy.request({ method: "POST", url, body: { documentId: document.id, data: {} }, failOnStatusCode: false })
				.its("status").should("eq", 400);
			cy.openDocumentActionsMenu();
			cy.get('[data-cy="document-action-delete"]').click();
			cy.get('[data-cy="document-detail-delete-confirm-confirm"]').click();
			cy.get('[data-cy="document-delete-reason"]').should("have.attr", "aria-invalid", "true").type("Duplicate");
			cy.intercept("POST", "**/actions/delete").as("remove");
			cy.get('[data-cy="document-detail-delete-confirm-confirm"]').click();
			cy.wait("@remove").its("response.statusCode").should("be.oneOf", [200, 201]);
			cy.request(`${api}/api/documents/history?typeId=${typeId}`).then(({ body }) => {
				expect(body).to.have.length(2);
				expect(body[0]).to.include({ documentId: document.id, action: "delete", reason: "Duplicate", after: null });
				expect(body[0].before.data.grossAmount).to.eq(1400);
				expect(body[1].before.data.grossAmount).to.eq(1200);
			});
		});
	});
});

export {};
