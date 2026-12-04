import assert from "node:assert/strict";
import test from "node:test";
import { calculateReadiness } from "../src/lib/readiness.js";

function createTable({ name = "people", id = "people-sheet", columns = [] } = {}) {
  const key = columns.length
    ? columns[0]
    : {
      id: `${id}-id`,
        name: "id",
        originalName: "id",
        type: "INTEGER",
        inferredType: "integer",
        primaryKeyCandidate: true,
        primaryKeyScore: 100,
        missingCount: 0,
        duplicateValueCount: 0,
        hasTypeInconsistency: false,
        inconsistentCount: 0,
        statistics: { missingRate: 0 },
      };
  return {
    id,
    name,
    rows: [[1]],
    columns: [key],
    primaryKey: key.id,
    duplicateRows: 0,
    duplicateGroups: [],
    primaryKeySuggestions: [{ safe: true }],
    source: { workbookName: "people.xlsx", sheetName: "People" },
  };
}

test("readiness score weights schema, keys, data quality, and reviewed suggestions", () => {
  const table = createTable();
  const relationship = { id: "people-link" };
  const pending = calculateReadiness([table], [relationship], {});
  assert.equal(pending.score, 85);
  assert.equal(pending.points.schema, 40);
  assert.equal(pending.points.keys, 25);
  assert.equal(pending.points.dataQuality, 20);
  assert.equal(pending.points.relationships, 0);
  assert.equal(pending.readyToExport, false);

  const rejected = calculateReadiness([table], [relationship], { "people-link": "rejected" }, true);
  assert.equal(rejected.score, 100);
  assert.equal(rejected.readyToExport, true);
  assert.equal(rejected.metrics.pendingRelationships, 0);
});

test("invalid schema blocks export regardless of score", () => {
  const result = calculateReadiness([createTable({ name: "people-data" })], [], {}, true);
  assert.equal(result.schemaValid, false);
  assert.equal(result.readyToExport, false);
  assert.equal(result.checklist.find((item) => item.id === "schema").state, "blocked");
  assert.ok(result.warnings.some((warning) => warning.severity === "critical"));
});

test("empty worksheets are warned once and do not produce tables", () => {
  const workbook = {
    name: "people.xlsx",
    sheets: [{ id: "empty-sheet", isEmpty: true, source: { sheetName: "Blank" }, rows: [] }],
  };
  const result = calculateReadiness([], [], {}, false, [workbook]);
  assert.equal(result.metrics.tables, 0);
  assert.equal(result.warnings.filter((warning) => warning.id === "empty-sheet-empty").length, 1);
  assert.equal(result.checklist.find((item) => item.id === "analysis").state, "blocked");
});

test("readiness highlights type conversions and uncertain approved relationships", () => {
  const source = createTable({ id: "orders", name: "orders" });
  const target = createTable({ id: "people", name: "people" });
  source.columns[0].type = "TEXT";
  target.columns[0].type = "TEXT";
  const relationship = {
    id: "orders-person-link",
    sourceTableId: source.id,
    sourceColumnId: source.columns[0].id,
    targetTableId: target.id,
    targetColumnId: target.columns[0].id,
    confidence: "moderate",
    matches: 1,
    sourceValues: 2,
  };
  const result = calculateReadiness(
    [source, target],
    [relationship],
    { [relationship.id]: "approved" }
  );
  assert.ok(result.warnings.some((warning) => warning.id === `${source.columns[0].id}-conversion`));
  assert.ok(result.warnings.some((warning) => warning.id === `${relationship.id}-uncertain`));
  assert.ok(result.recommendations.some((recommendation) => recommendation.id === `${relationship.id}-uncertain-review`));
});
