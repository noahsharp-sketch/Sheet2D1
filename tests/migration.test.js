import assert from "node:assert/strict";
import test from "node:test";
import { buildMigrationPackage } from "../src/lib/migration.js";

function column(id, name, primaryKeyCandidate = true) {
  return {
    id,
    name,
    originalName: name,
    type: "INTEGER",
    inferredType: "integer",
    primaryKeyCandidate,
    primaryKeyScore: 100,
    missingCount: 0,
    duplicateValueCount: 0,
    hasTypeInconsistency: false,
    inconsistentCount: 0,
    statistics: { missingRate: 0 },
  };
}

function table(id, name, columnId) {
  const key = column(columnId, "id");
  return {
    id,
    name,
    rows: [[1]],
    columns: [key],
    primaryKey: columnId,
    duplicateRows: 0,
    duplicateGroups: [],
    source: { workbookName: `${name}.xlsx`, sheetName: name },
  };
}

test("rejected relationship is excluded from SQL and recorded in mapping", () => {
  const source = table("orders", "orders", "orders-id");
  source.columns.push(column("orders-person", "person_id", false));
  source.rows = [[1, 2]];
  const target = table("people", "people", "people-id");
  const relationship = {
    id: "orders-person-link",
    sourceTableId: source.id,
    sourceColumnId: "orders-person",
    targetTableId: target.id,
    targetColumnId: "people-id",
    confidence: "strong",
    matches: 1,
    sourceValues: 1,
  };

  const result = buildMigrationPackage(
    [source, target],
    [relationship],
    { [relationship.id]: "rejected" }
  );
  assert.deepEqual(result.errors, []);
  assert.doesNotMatch(result.files.get("schema.sql"), /FOREIGN KEY/);
  assert.equal(JSON.parse(result.files.get("mapping.json")).relationships[0].decision, "rejected");
  assert.doesNotMatch(result.files.get("warnings.md"), /Unreviewed relationship/);
});

test("approved relationship generates a SQLite foreign key", () => {
  const source = table("orders", "orders", "orders-id");
  source.columns.push(column("orders-person", "person_id", false));
  source.rows = [[1, 2]];
  const target = table("people", "people", "people-id");
  const relationship = {
    id: "orders-person-link",
    sourceTableId: source.id,
    sourceColumnId: "orders-person",
    targetTableId: target.id,
    targetColumnId: "people-id",
    confidence: "strong",
    matches: 1,
    sourceValues: 1,
  };

  const result = buildMigrationPackage(
    [source, target],
    [relationship],
    { [relationship.id]: "approved" }
  );
  assert.deepEqual(result.errors, []);
  assert.match(result.files.get("schema.sql"), /FOREIGN KEY \("person_id"\) REFERENCES "people" \("id"\)/);
});

test("empty worksheet warning is emitted once regardless of destination table count", () => {
  const workbook = {
    name: "source.xlsx",
    sheets: [
      {
        id: "blank-sheet",
        isEmpty: true,
        source: { sheetName: "Blank" },
        rows: [],
      },
    ],
  };
  const result = buildMigrationPackage(
    [table("people", "people", "people-id"), table("orders", "orders", "orders-id")],
    [],
    {},
    [workbook]
  );
  const emptyWarnings = result.files
    .get("warnings.md")
    .match(/Empty worksheet — source\.xlsx \/ Blank/g);
  assert.equal(emptyWarnings?.length, 1);
});
