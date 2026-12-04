import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { analyzeColumn, parseWorkbook } from "../src/lib/spreadsheet.js";

function createExcelFile(name, sheetName, rows) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), sheetName);
  const buffer = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
  return { name, arrayBuffer: async () => buffer };
}

test("analyzeColumn computes type-specific statistics and mixed-type evidence", () => {
  const numeric = analyzeColumn([2, 4.5, null, 8]);
  assert.equal(numeric.inferredType, "decimal");
  assert.equal(numeric.hasTypeInconsistency, false);
  assert.equal(numeric.statistics.numeric.min, 2);
  assert.equal(numeric.statistics.numeric.max, 8);
  assert.equal(numeric.statistics.numeric.mean, 4.833333333333333);
  assert.equal(numeric.statistics.missingRate, 0.25);

  const mixed = analyzeColumn(["ready", 12, "pending"]);
  assert.equal(mixed.inferredType, "text");
  assert.equal(mixed.hasTypeInconsistency, true);
  assert.equal(mixed.inconsistentCount, 1);
  assert.equal(mixed.inconsistentRecordIndexes[0], 2);
});

test("parseWorkbook reports duplicate groups, null rates, and ranked key safety", async () => {
  const workbook = await parseWorkbook(
    createExcelFile("inventory.xlsx", "Inventory", [
      ["ID", "Amount", "Mixed", "Optional"],
      [1, 12.5, "open", null],
      [2, 10, 12, "x"],
      [2, 10, "open", "y"],
      [2, 10, "open", "y"],
    ])
  );
  const sheet = workbook.sheets[0];
  const amount = sheet.columns.find((column) => column.originalName === "Amount");
  const mixed = sheet.columns.find((column) => column.originalName === "Mixed");
  const optional = sheet.columns.find((column) => column.originalName === "Optional");
  const id = sheet.columns.find((column) => column.originalName === "ID");

  assert.equal(sheet.duplicateRows, 1);
  assert.deepEqual(sheet.duplicateGroups, [{ count: 2, recordIndexes: [3, 4] }]);
  assert.equal(amount.statistics.numeric.mean, 10.625);
  assert.equal(mixed.hasTypeInconsistency, true);
  assert.equal(mixed.inconsistentCount, 1);
  assert.equal(optional.statistics.missingRate, 0.25);
  assert.equal(id.primaryKeyCandidate, false);
  assert.equal(sheet.primaryKeySuggestions[0].safe, false);
});

test("complete unique ID columns are safe, ranked primary-key suggestions", async () => {
  const workbook = await parseWorkbook(
    createExcelFile("people.xlsx", "People", [
      ["ID", "Name"],
      [1, "A"],
      [2, "B"],
    ])
  );
  const sheet = workbook.sheets[0];
  assert.equal(sheet.primaryKey, sheet.columns[0].id);
  assert.deepEqual(sheet.primaryKeySuggestions[0], {
    columnId: sheet.columns[0].id,
    score: 100,
    safe: true,
    reasons: ["all values are present and unique", "column name resembles an identifier"],
  });
});

test("the optimized parser entry continues to read legacy XLS workbooks", async () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([["ID", "Name"], [7, "Ada"]]),
    "People"
  );
  const buffer = XLSX.write(workbook, { type: "array", bookType: "xls" });
  const parsed = await parseWorkbook({
    name: "people.xls",
    arrayBuffer: async () => buffer,
  });

  assert.equal(parsed.sheets[0].rows.length, 1);
  assert.deepEqual(parsed.sheets[0].rows[0], [7, "Ada"]);
});
