import { PDFDocument, StandardFonts } from "pdf-lib";

// This spec seeds a Japanese company and uses auth requests with an explicit Origin.
Cypress.env("skipSeed", true);

const api = Cypress.env("apiUrl");
const issueDate = "2026-08-18";
const archiveSection = '[data-cy="document-archive-section"]';

interface Upload {
	fileRef: string;
	fileName: string;
	mime: string;
}

interface Archive {
	id: string;
	kind: string;
	contentHash: string;
	retentionUntil: string | null;
	sourceDocumentId: string;
	documentExists: boolean;
	indexSnapshot: {
		amount: number;
		currency: string;
		counterparty: string;
		transactionDate: string | null;
		fileName: string;
	} | null;
}

interface DocumentResult {
	id: string;
	data: Record<string, unknown>;
	status: string;
	displayNumber: string;
}

function action(type: string, name: string, data: Record<string, unknown>, documentId?: string) {
	return cy.request<{ document: DocumentResult }>({
		method: "POST",
		url: `${api}/api/documents/types/${type}/actions/${name}`,
		body: { data, documentId, params: name === "delete" ? { reason: "Duplicate entry" } : {} },
	});
}

function upload(path: string, bytes: Blob, name: string) {
	return cy.window().then(async (win) => {
		const form = new win.FormData();
		form.append("file", bytes, name);
		const res = await win.fetch(`${api}/api/documents/${path}/upload`, {
			method: "POST",
			body: form,
			credentials: "include",
		});
		expect(res.status, `upload of ${name}`).to.eq(201);
		return res.json() as Promise<Upload>;
	});
}

async function samplePdf(text: string) {
	const pdf = await PDFDocument.create();
	const font = await pdf.embedFont(StandardFonts.Helvetica);
	pdf.addPage().drawText(text, { x: 48, y: 730, font });
	const bytes = Uint8Array.from(await pdf.save());
	return new Blob([bytes], { type: "application/pdf" });
}

function original(id: string) {
	return cy.request<string>({ url: `${api}/api/documents/archives/${id}/original`, encoding: "binary" });
}

function listArchives(typeId: string, filters: Record<string, unknown> = {}) {
	return cy.request<Archive[]>({ url: `${api}/api/documents/archives`, qs: { typeId, ...filters } });
}

function writeEvidence(name: string, data: unknown) {
	if (Cypress.env("archiveEvidence"))
		cy.writeFile(`cypress/downloads/issue-35-${name}.json`, JSON.stringify(data, null, 2));
}

function showArchive(typeId: string, documentId: string, rows: number) {
	cy.visit(`/documents/${typeId}`);
	cy.openDocument(documentId);
	cy.get(archiveSection).find("li").should("have.length", rows);
}

function captureArchive(name: string) {
	if (Cypress.env("archiveEvidence")) cy.get(archiveSection).scrollIntoView().screenshot(`issue-35-${name}`);
}

describe("Archive of original documents in Japan", () => {
	before(() => {
		cy.task("resetDatabase");
	});

	beforeEach(() => {
		cy.session("archive-originals-owner", () => {
			cy.request({
				method: "POST",
				url: `${api}/api/auth/sign-up/email`,
				headers: { Origin: Cypress.config("baseUrl")! },
				body: {
					name: "Sample Archive Member",
					firstname: "Sample",
					lastname: "Member",
					email: "archive-owner@example.invalid",
					password: "Sample_Test_Password123!",
					acceptLegal: true,
				},
				log: false,
			});
		});
		cy.request<{ id: string }>("POST", `${api}/api/companies`, {
			name: "Sample Archive KK",
			email: "archive@example.invalid",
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
			name: "Sample Archive KK",
			country: "Japan",
			countryCode: "JP",
			currency: "JPY",
			invoiceTransportId: "email",
			identifiers: [{ scheme: "VAT", value: "T1234567890123" }],
		});
	});

	it("preserves received invoice originals and their indexes through replacement, amount edits and deletion", () => {
		cy.visit("/documents/received-invoice");
		const type = "received-invoice";
		const base = { issueDate, supplier: "Sample Supplier GK", currency: "JPY", grossAmount: 1200 };
		cy.then(() => samplePdf("Original supplier invoice"))
			.then((pdf) => upload("received-invoices", pdf, "first.pdf"))
			.then((first) =>
				action(type, "receive", {
					...base,
					fileRef: first.fileRef,
					fileName: first.fileName,
					fileMime: first.mime,
				}),
			)
			.then(({ body: { document } }) => {
				showArchive(type, document.id, 1);
				cy.then(() => samplePdf("Replacement supplier invoice"))
					.then(async (pdf) => ({
						pdf,
						expected: Cypress.Buffer.from(await pdf.arrayBuffer()).toString("binary"),
					}))
					.then(({ pdf, expected }) =>
						upload("received-invoices", pdf, "replacement.pdf").then((file) => ({ file, expected })),
					)
					.then(({ file, expected }) => {
						const data = { ...base, fileRef: file.fileRef, fileName: file.fileName, fileMime: file.mime };
						action(type, "receive", data, document.id);
						action(type, "receive", data, document.id);
						showArchive(type, document.id, 2);
						cy.get(archiveSection)
							.find('[data-cy^="document-archive-verify-"]')
							.each((button) => {
								cy.wrap(button).click();
							});
						cy.get(archiveSection)
							.find('[data-cy^="document-archive-verify-result-"]')
							.should("have.length", 2);
						captureArchive("received-originals");
						const beforeEdit: Array<{ id: string; status: string }> = [];
						listArchives(type).then(({ body: rows }) => {
							expect(rows).to.have.length(2);
							for (const row of rows) {
								expect(row.retentionUntil).to.eq("2035-08-18T00:00:00.000Z");
								cy.request("POST", `${api}/api/documents/archives/${row.id}/verify`).then(({ body }) => {
									expect(body).to.deep.eq({ status: "intact" });
									beforeEdit.push({ id: row.id, ...body });
								});
							}
						});
						action(type, "receive", { ...data, grossAmount: 1400 }, document.id);
						action(type, "delete", {}, document.id);
						listArchives(type, { includeDeleted: false }).its("body").should("have.length", 0);
						listArchives(type).then(({ body: rows }) => {
							expect(rows).to.have.length(3);
							expect(rows[0]).to.deep.include({
								kind: "INBOUND_ORIGINAL",
								sourceDocumentId: document.id,
								documentExists: false,
								indexSnapshot: {
									amount: 1400,
									currency: "JPY",
									counterparty: base.supplier,
									transactionDate: issueDate,
									fileName: file.fileName,
								},
							});
							original(rows[0].id).then((res) => {
								expect(res.body).to.eq(expected);
								expect(res.headers["content-disposition"]).to.include("replacement.pdf");
								writeEvidence("received", {
									verify: beforeEdit,
									afterDelete: rows,
									original: { status: res.status, bytesMatch: true },
								});
							});
						});
					});
			});
	});

	it("archives an undated received invoice without a retention deadline", () => {
		cy.visit("/documents/received-invoice");
		cy.then(() => samplePdf("Undated supplier invoice"))
			.then((pdf) => upload("received-invoices", pdf, "undated.pdf"))
			.then((file) =>
				action("received-invoice", "receive", {
					supplier: "Sample Supplier GK",
					fileRef: file.fileRef,
					fileName: file.fileName,
					fileMime: file.mime,
				}),
			);
		listArchives("received-invoice").then(({ body: rows }) => {
			expect(rows).to.have.length(1);
			expect(rows[0].retentionUntil).to.be.null;
			expect(rows[0].indexSnapshot).not.to.have.property("transactionDate");
			writeEvidence("undated", rows);
		});
	});

	it("returns a deleted expense's JPEG and blocks a company reset while it is retained", () => {
		cy.visit("/documents/expense");
		cy.document()
			.then((doc) => {
				const canvas = doc.createElement("canvas");
				canvas.width = 180;
				canvas.height = 80;
				const context = canvas.getContext("2d")!;
				context.fillStyle = "white";
				context.fillRect(0, 0, 180, 80);
				context.fillStyle = "black";
				context.fillText("Sample rail receipt", 16, 38);
				return new Cypress.Promise<Blob>((resolve, reject) => {
					canvas.toBlob(
						(blob) => (blob ? resolve(blob) : reject(new Error("JPEG encoding failed"))),
						"image/jpeg",
					);
				});
			})
			.then(async (jpeg) => ({
				jpeg,
				expected: Cypress.Buffer.from(await jpeg.arrayBuffer()).toString("binary"),
			}))
			.then(({ jpeg, expected }) =>
				upload("attachments", jpeg, "rail.jpg").then((attachment) => ({ attachment, expected })),
			)
			.then(({ attachment, expected }) => {
				const data = {
					description: "Travel",
					payee: "Sample Rail GK",
					date: "2026-09-14",
					currency: "JPY",
					amount: 1600,
					category: "other",
					attachment,
				};
				action("expense", "save-draft", data).then(({ body: { document } }) => {
					showArchive("expense", document.id, 1);
					captureArchive("expense-original");
					action("expense", "delete", {}, document.id);
					listArchives("expense").then(({ body: rows }) => {
						expect(rows).to.have.length(1);
						expect(rows[0]).to.deep.include({
							documentExists: false,
							retentionUntil: "2035-09-14T00:00:00.000Z",
							indexSnapshot: {
								amount: 1600,
								currency: "JPY",
								counterparty: data.payee,
								transactionDate: data.date,
								fileName: "rail.jpg",
							},
						});
						original(rows[0].id).then((res) => {
							expect(res.headers["content-type"]).to.include("image/jpeg");
							expect(res.body).to.eq(expected);
							cy.request(`${api}/api/danger/reset/company-data/preflight`).then(({ body: preflight }) => {
								expect(preflight).to.include({ blocked: true, retainedDocuments: 1 });
								cy.clearEmails();
								cy.request("POST", `${api}/api/danger/otp`);
								cy.getLastEmail().then((mail) => {
									const otp = String(mail.Text || mail.HTML || "").match(/\b\d{8}\b/)?.[0];
									expect(Boolean(otp), "the reset code was delivered").to.eq(true);
									cy.request({
										method: "POST",
										url: `${api}/api/danger/reset/company-data`,
										body: { otp },
										failOnStatusCode: false,
										log: false,
									}).then(({ status, body }) => {
										expect(status).to.eq(409);
										expect(body).to.include({ code: "RETENTION_BLOCKED", retainedDocuments: 1 });
										writeEvidence("expense", {
											afterDelete: rows,
											original: { status: res.status, bytesMatch: true },
											preflight,
											reset: { status, body },
										});
									});
								});
							});
						});
					});
				});
			});
	});

	it("serves the same numbered PDF from the download and the archive after validation without send", () => {
		cy.request<{ id: string }>("POST", `${api}/api/clients`, {
			name: "Sample Buyer GK",
			contactEmail: "buyer@example.invalid",
			address: "Example Street",
			postalCode: "100-0001",
			city: "Tokyo",
			country: "Japan",
			countryCode: "JP",
			currency: "JPY",
			isActive: true,
			type: "COMPANY",
		})
			.then(({ body: client }) =>
				action("invoice", "save-draft", {
					client: client.id,
					issueDate,
					dueDate: "2026-09-30",
					currency: "JPY",
					lines: [
						{ description: "Sample service", quantity: 1, unit: "unit", unitPrice: 2200, vatRate: "10" },
					],
				}),
			)
			.then(({ body: draft }) => action("invoice", "validate", draft.document.data, draft.document.id))
			.then(({ body: { document } }) => {
				expect(document.status).to.eq("validated");
				expect(document.displayNumber).to.be.a("string").and.not.be.empty;
				listArchives("invoice").then(({ body: rows }) => {
					expect(rows).to.have.length(1);
					expect(rows[0]).to.include({ kind: "ISSUED_SNAPSHOT", sourceDocumentId: document.id });
					cy.request<string>({
						url: `${api}/api/documents/${document.id}/pdf?typeId=invoice`,
						encoding: "binary",
					}).then((res) => {
						original(rows[0].id).its("body").should("eq", res.body);
						const base64 = Cypress.Buffer.from(res.body, "binary").toString("base64");
						cy.task<string>("extractPdfText", base64).then((text) => {
							expect(text.replace(/\s+/g, "")).to.include(document.displayNumber.replace(/\s+/g, ""));
							writeEvidence("validated", {
								archives: rows,
								status: document.status,
								displayNumber: document.displayNumber,
								download: { status: res.status, bytesMatch: true },
							});
						});
					});
				});
				showArchive("invoice", document.id, 1);
				captureArchive("validated-invoice");
			});
	});
});
