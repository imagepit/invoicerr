# Evidence for imagepit/invoicerr#6

Image under test: `ghcr.io/imagepit/invoicerr:a57be7010d32d1cdd74135f002590a483085f161`
(digest `sha256:14f85277479ce3c587a3f990544a681b7033fe2e3182ff011637dd009db9f41f`, linux/amd64,
run under emulation on an arm64 Mac with Docker Desktop), started from `imagepit/compose.local.yml`
with an override that replaces the `invoicerr` build by the published image. Checked 2026-12-07.

- `invoice-form-10-8.jpg`: the invoice form with one 10% line and one 8% (reduced rate) line.
- `invoice-finalized.jpg`: the finalized invoice INVOICE-2026-0001 on screen.
- `invoice-pdf-page1.png`: page 1 of the downloaded PDF, rendered with `pdftoppm -r 110`.

All company names, people, emails and registration numbers are dummy values.
