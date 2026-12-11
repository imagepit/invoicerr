import { PDFDocument, StandardFonts } from "pdf-lib";

const api = Cypress.env("apiUrl");
const reportPath = "/api/documents/expense-report/pdf";
const period = { from: "2026-11-01", to: "2026-11-30" };

interface Receipt {
	fileRef: string;
	fileName: string;
	mime: string;
}

function uploadReceipt(blob: Blob, name: string) {
	return cy.window().then(async (win) => {
		const body = new win.FormData();
		body.append("file", blob, name);
		const response = await win.fetch(`${api}/api/documents/attachments/upload`, {
			method: "POST",
			credentials: "include",
			body,
		});
		expect(response.status, `uploaded ${name}`).to.equal(201);
		return response.json() as Promise<Receipt>;
	});
}

function saveExpense(description: string, date: string, amount: number, attachment?: Receipt) {
	return cy.request({
		method: "POST",
		url: `${api}/api/documents/types/expense/actions/save-draft`,
		body: {
			data: {
				description,
				date,
				amount,
				attachment,
				category: "travel",
				currency: "EUR",
				departure: "Harbor",
				arrival: "Central",
				route: "Green line",
				tripType: "round-trip",
			},
		},
	}).its("status").should("be.oneOf", [200, 201]);
}

describe("Expense report PDF", () => {
	before(() => {
		cy.resetAndSeed();
		cy.login();
	});

	it("downloads the sorted travel expenses, two receipt dividers and the original receipts", () => {
		cy.visit("/documents/expense");
		cy.then(async () => {
			const pdf = await PDFDocument.create();
			const page = pdf.addPage();
			const font = await pdf.embedFont(StandardFonts.Helvetica);
			page.drawText("Dummy rail receipt", { x: 80, y: 700, font });
			const bytes = await pdf.save();
			return new Blob([Uint8Array.from(bytes)], { type: "application/pdf" });
		}).then((pdf) => uploadReceipt(pdf, "rail.pdf")).then((attachment) =>
			saveExpense("Evening rail", "2026-11-28", 14.60, attachment),
		);
		cy.document().then((doc) => {
			const canvas = doc.createElement("canvas");
			canvas.width = 320;
			canvas.height = 200;
			const context = canvas.getContext("2d");
			if (!context) throw new Error("Unable to create a dummy JPEG");
			context.fillStyle = "#ffffff";
			context.fillRect(0, 0, 320, 200);
			context.fillStyle = "#142c44";
			context.font = "20px sans-serif";
			context.fillText("Dummy bus receipt", 26, 70);
			return new Cypress.Promise<Blob>((resolve, reject) => {
				canvas.toBlob((blob) => {
					if (blob) resolve(blob);
					else reject(new Error("Could not encode the dummy JPEG"));
				}, "image/jpeg");
			});
		}).then((jpeg) => uploadReceipt(jpeg, "bus.jpg")).then((attachment) =>
			saveExpense("Morning bus", "2026-11-01", 8.25, attachment),
		);
		saveExpense("Afternoon tram", "2026-11-14", 2.15);

		cy.intercept("GET", `${api}${reportPath}?*`).as("expenseReport");
		cy.get('[data-cy="expense-report-button"]').click();
		cy.get('[data-cy="expense-report-claimant"]').select("John Doe");
		cy.get('[data-cy="expense-report-date-from"]').clear().type(period.from);
		cy.get('[data-cy="expense-report-date-to"]').clear().type(period.to);
		cy.get('[data-cy="expense-report-category"]').select("travel");
		cy.get('[data-cy="expense-report-download"]').click();
		cy.wait("@expenseReport", { timeout: 30000 }).then(({ response }) => {
			expect(response?.statusCode).to.equal(200);
			expect(response?.headers["content-type"]).to.contain("application/pdf");
		});

		const file = `${Cypress.config("downloadsFolder")}/expense-report-${period.from}-${period.to}.pdf`;
		cy.readFile(file, "base64", { timeout: 20000 }).then((pdf) => {
			cy.task("pdfPageCount", pdf).should("equal", 5);
			cy.task<string>("extractPdfText", pdf).then((text) => {
				const [report, firstDivider, jpeg, thirdDivider, originalPdf] = text.split("\n\n");
				expect(report).to.match(/Morning bus[\s\S]*Afternoon tram[\s\S]*Evening rail/);
				expect(report).to.contain("John Doe").and.contain("25.00 EUR").and.contain("Approval");
				expect(report).to.contain("Green line").and.contain("Round trip");
				expect(firstDivider).to.contain("Receipt 1").and.contain("2026-11-01");
				expect(jpeg).to.equal("");
				expect(thirdDivider).to.contain("Receipt 3").and.contain("2026-11-28");
				expect(originalPdf).to.contain("Dummy rail receipt");
			});
		});
	});
});
