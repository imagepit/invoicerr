import { PDFDocument, StandardFonts } from "pdf-lib";

// This spec seeds a Japanese company and uses auth requests with an explicit Origin.
Cypress.env("skipSeed", true);

const api = Cypress.env("apiUrl");
const issueDate = "2026-08-18";
const search = `${api}/api/documents/archives/search`;

interface Upload {
	fileRef: string;
	fileName: string;
	mime: string;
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

describe("Search and export original documents in Japan", () => {
	before(() => {
		cy.task("resetDatabase");
	});

	beforeEach(() => {
		cy.session("archive-search-owner", () => {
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

	it("filters the three original types, preserves deleted files, and scopes both search and ZIP", () => {
		cy.viewport(1240, 800);
		cy.visit("/archive-search", {
			onBeforeLoad(win) {
				win.localStorage.setItem("i18nextLng", "ja");
			},
		});
		cy.request<{ id: string }>("POST", `${api}/api/clients`, {
			name: "見本商事",
			contactEmail: "buyer@example.invalid",
			address: "Example Street",
			postalCode: "100-0001",
			city: "Tokyo",
			country: "Japan",
			countryCode: "JP",
			currency: "JPY",
			isActive: true,
			type: "COMPANY",
		}).then(({ body: client }) => {
			const data = {
				client: client.id,
				issueDate,
				currency: "JPY",
				lines: [{ description: "Service", quantity: 1, unit: "unit", unitPrice: 2000, vatRate: "10" }],
			};
			action("invoice", "save-draft", { ...data, dueDate: "2026-09-30" }).then(({ body: { document } }) =>
				action("invoice", "validate", document.data, document.id),
			);
			action("quote", "save-draft", data).then(({ body: { document } }) => {
				cy.request("POST", `${api}/api/documents/types/quote/actions/send`, {
					documentId: document.id,
					data,
					params: { recipient: "buyer@example.invalid" },
				});
				cy.waitForDocumentStatus(`${api}/api/documents/${document.id}?typeId=quote`, ["sent"]);
				cy.request(`${api}/api/documents/${document.id}/archives?typeId=quote`)
					.its("body")
					.should("have.length.greaterThan", 0);
			});
		});
		cy.then(() => samplePdf("Supplier invoice"))
			.then((pdf) => upload("received-invoices", pdf, "supplier.pdf"))
			.then((file) =>
				action("received-invoice", "receive", {
					supplier: "見本印刷",
					supplierNumber: "P-12",
					issueDate: "2026-08-12",
					grossAmount: 1200,
					currency: "JPY",
					fileRef: file.fileRef,
					fileName: file.fileName,
					fileMime: file.mime,
				}),
			);
		cy.then(() => samplePdf("Train receipt"))
			.then((pdf) => upload("attachments", pdf, "rail.pdf"))
			.then((attachment) =>
				action("expense", "save-draft", {
					date: "2026-08-04",
					description: "Travel",
					payee: "架空鉄道",
					currency: "JPY",
					amount: 800,
					attachment,
				}),
			)
			.then(({ body: { document } }) => action("expense", "delete", {}, document.id));

		const rows = '[data-cy="archive-result"]';
		cy.reload();
		cy.get('[data-sidebar="trigger"]').click();
		cy.get(rows).should("have.length", 3).and("contain.text", "削除済み");
		cy.intercept("GET", "**/api/documents/archives/*/original").as("original");
		cy.contains(rows, "架空鉄道").find("button").click();
		cy.wait("@original").its("response.statusCode").should("eq", 200);
		cy.intercept("GET", "**/api/documents/archives/search/export*").as("zip");
		cy.get('[data-cy="archive-export"]').click();
		cy.wait("@zip").its("response.statusCode").should("eq", 200);
		checkZip("all", ["invoice", "received-invoice", "expense"]);

		function filter(name: string, values: Record<string, string>, expected: string[]) {
			cy.contains("button", "クリア").click();
			for (const [field, value] of Object.entries(values)) {
				if (field === "currency") cy.get("#currency").select(value);
				else cy.get("#" + field).type(value);
			}
			cy.get('[data-cy="archive-submit"]').click();
			cy.get(rows).should("have.length", expected.length);
			expected.forEach((party, index) => cy.get(rows).eq(index).should("contain.text", party));
			if (Cypress.env("archiveEvidence")) cy.get('[data-cy="archive-search"]').screenshot("issue-34-" + name);
		}
		filter("dates", { dateFrom: "2026-08-12", dateTo: issueDate }, ["見本商事", "見本印刷"]);
		filter("amounts", { amountMin: "800", amountMax: "1200", currency: "JPY" }, ["見本印刷", "架空鉄道"]);
		filter("party", { counterparty: "鉄道" }, ["架空鉄道"]);
		filter(
			"combined",
			{
				dateFrom: "2026-08-01",
				dateTo: "2026-08-31",
				amountMin: "1000",
				amountMax: "2000",
				currency: "JPY",
				counterparty: "見本",
			},
			["見本印刷"],
		);
		for (const qs of [
			{ dateFrom: "2026-02-29" },
			{ dateFrom: issueDate, dateTo: "2026-01-01" },
			{ amountMin: "2", amountMax: "1", currency: "JPY" },
			{ amountMin: "1" },
		]) {
			cy.request({ url: search, qs, failOnStatusCode: false }).its("status").should("eq", 400);
		}
		cy.request<{ key: string }>({
			method: "POST",
			url: `${api}/api/api-keys`,
			body: { name: "Archive", scopes: ["expenses:read"] },
			log: false,
		}).then(({ body }) => {
			// A session takes precedence over the API key in AuthGuard.
			cy.clearAllCookies();
			const headers = { "x-api-key": body.key };
			cy.request({ url: search, headers, log: false }).then(({ body }) => {
				expect(body.total).to.eq(1);
				expect(body.items[0]).to.include({ typeId: "expense", deleted: true });
			});
			for (const url of [search, search + "/export"]) {
				cy.request({ url, headers, qs: { typeId: "invoice" }, log: false, failOnStatusCode: false })
					.its("status")
					.should("eq", 403);
			}
			checkZip("expenses", ["expense"], headers);
		});
	});
});

function checkZip(name: string, types: string[], headers: Record<string, string> = {}) {
	const path = `cypress/downloads/issue-34-${name}.zip`;
	cy.request<string>({ url: search + "/export", headers, encoding: "binary", log: false }).then((res) => {
		expect(res.headers["content-type"]).to.include("application/zip");
		cy.writeFile(path, res.body, "binary", { log: false });
	});
	cy.exec(`unzip -Z1 ${path}`).then(({ stdout }) => {
		const files = stdout.trim().split(/\r?\n/);
		expect(files.pop()).to.eq("index.csv");
		expect(files).to.have.length(types.length);
		cy.exec(`unzip -p ${path} index.csv`).then(({ stdout }) => {
			// The fixture fields contain neither commas nor embedded quotes.
			const lines = stdout
				.trim()
				.split(/\r?\n/)
				.map((line) => line.slice(1, -1).split('","'));
			expect(lines.shift()).to.deep.eq([
				"取引日",
				"金額",
				"通貨",
				"取引先",
				"別名",
				"類型",
				"原本の種類",
				"文書番号",
				"ZIP内のファイル名",
				"保存日時",
				"文書の有無",
			]);
			expect(lines.map((row) => row[5])).to.deep.eq(types);
			expect(lines.map((row) => row[8])).to.deep.eq(files);
			expect(lines[lines.length - 1]).to.include("なし");
			if (types.length === 3) expect(lines.map((row) => row[1])).to.deep.eq(["2200", "1200", "800"]);
		});
	});
}
