import { jsPDF } from "jspdf";

import { parsePdf } from "@/lib/parsing/parse-pdf";

it("reads a PDF straight from an in-memory study plan export", async () => {
  const plan = new jsPDF();
  plan.text("Chapter 1: Matrices", 5, 10);
  const bytes = Buffer.from(plan.output("arraybuffer"));
  expect(await parsePdf(bytes)).toContain("Chapter 1: Matrices");
});
