import { gzipSync } from "node:zlib";

// Assemble a single-page ASCII invoice so the PDF preview works without a PDF dependency.
function invoice(number) {
  const text =
    "BT /F1 18 Tf 60 720 Td (Invoice " + number + " - CHF 125.00) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + text.length + " >>\nstream\n" + text + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  let table = "xref\n0 6\n0000000000 65535 f \n";
  for (const [index, body] of objects.entries()) {
    table += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += index + 1 + " 0 obj\n" + body + "\nendobj\n";
  }
  return (
    pdf +
    table +
    "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" +
    pdf.length +
    "\n%%EOF\n"
  );
}

function landscape(sky, mountains) {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="640" height="360" fill="' +
    sky +
    '"/><circle cx="420" cy="120" r="54" fill="#fff1bc"/><path d="M0 250L190 65L360 240L500 140L640 290V360H0Z" fill="' +
    mountains +
    '"/></svg>'
  );
}

export const samples = {
  documents: {
    "invoices/2026/1001.pdf": invoice(1001),
    "invoices/2026/1002.pdf": invoice(1002),
    "reports/2026/storage.csv":
      "month,objects,bytes\nNovember,312,150013\nDecember,490,285002\n",
  },
  media: {
    "photos/alps/sunset.svg": landscape("#efa879", "#673864"),
    "photos/alps/morning.svg": landscape("#a6d7ee", "#224959"),
  },
  backups: {},
  logs: {},
  empty: {},
};
for (const date of ["2026-12-30", "2026-12-31", "2027-01-01"]) {
  samples.backups["daily/" + date + "T020000Z.sql.gz"] = gzipSync(
    "CREATE TABLE example (id INTEGER);\nINSERT INTO example VALUES (1);\n",
  );
  samples.logs[date.replaceAll("-", "/") + "/access.log"] =
    date + "T02:00:00Z GET /health 200\n";
}
