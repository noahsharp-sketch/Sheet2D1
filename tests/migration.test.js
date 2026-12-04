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

// --- Existing tests preserved from original migration.test.js ---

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
  assert.equal(
    JSON.parse(result.files.get("mapping.json")).relationships[0].decision,
    "rejected"
  );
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
  assert.match(
    result.files.get("schema.sql"),
    /FOREIGN KEY \("person_id"\) REFERENCES "people" \("id"\)/
  );
});

// --- Additional helper for flexible column types ---

function typedColumn(id, name, type, primaryKeyCandidate = true) {
  return {
    id,
    name,
    originalName: name,
    type,
    inferredType:
      type === "INTEGER"
        ? "integer"
        : type === "REAL"
          ? "decimal"
          : "text",
    primaryKeyCandidate,
    primaryKeyScore: 100,
    missingCount: 0,
    duplicateValueCount: 0,
    hasTypeInconsistency: false,
    inconsistentCount: 0,
    statistics: { missingRate: 0 },
  };
}

// --- SQL export tests ---

test("schema.sql creates a table with quoted columns and types", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.columns.push(typedColumn("people-age", "age", "INTEGER"));
  people.rows = [
    [1, "Alice", 30],
    [2, "Bob", 25],
  ];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  const sql = result.files.get("schema.sql");
  assert.match(sql, /CREATE TABLE "people" \(/);
  assert.match(sql, /"id" INTEGER PRIMARY KEY/);
  assert.match(sql, /"name" TEXT/);
  assert.match(sql, /"age" INTEGER/);
});

test("schema.sql marks the selected primary key with PRIMARY KEY constraint", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, "Alice"]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  assert.match(result.files.get("schema.sql"), /"id" INTEGER PRIMARY KEY/);
});

test("schema.sql omits PRIMARY KEY when no primary key is selected", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, "Alice"]];
  people.primaryKey = "";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  assert.match(result.files.get("schema.sql"), /"id" INTEGER/);
  assert.notMatch(result.files.get("schema.sql"), /PRIMARY KEY/);
});

test("import.sql inserts rows with correct column list and values", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.columns.push(typedColumn("people-age", "age", "INTEGER"));
  people.rows = [
    [1, "Alice", 30],
    [2, "Bob", 25],
  ];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  const sql = result.files.get("import.sql");
  assert.match(
    sql,
    /INSERT INTO "people" \("id", "name", "age"\) VALUES \(1, 'Alice', 30\);/
  );
  assert.match(
    sql,
    /INSERT INTO "people" \("id", "name", "age"\) VALUES \(2, 'Bob', 25\);/
  );
});
test("SQL injection-style string values are safely escaped as a single quoted literal", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, "); DROP TABLE people; --"]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  const sql = result.files.get("import.sql");
  assert.match(sql, /\); DROP TABLE people; --'/);
  assert.equal(sql.match(/INSERT INTO/g)?.length, 1, "only one INSERT statement should be generated");
  assert.equal(sql.match(/VALUES/g)?.length, 1, "only one VALUES clause should be generated");
});

test("import.sql formats dates, booleans, and numbers correctly", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-joined", "joined", "TEXT"));
  people.columns.push(typedColumn("people-active", "active", "INTEGER"));
  people.columns.push(typedColumn("people-score", "score", "REAL"));
  people.rows = [[1, new Date("2024-01-15T10:30:00Z"), true, 9.5]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  assert.match(
    result.files.get("import.sql"),
    /VALUES \(1, '2024-01-15T10:30:00.000Z', 1, 9.5\)/
  );
});

test("schema.sql includes FOREIGN KEY only for approved relationships", () => {
  const source = table("orders-table", "orders", "orders-id");
  source.columns.push(typedColumn("orders-person", "person_id", "INTEGER", false));
  source.rows = [[1, 2]];
  source.primaryKey = "orders-id";

  const target = table("people-table", "people", "people-id");
  target.columns.push(typedColumn("people-name", "name", "TEXT", true));
  target.rows = [[1, "Alice"]];
  target.primaryKey = "people-id";

  const approvedRel = {
    id: "rel-approved",
    sourceTableId: source.id,
    sourceColumnId: "orders-person",
    targetTableId: target.id,
    targetColumnId: "people-id",
    confidence: "strong",
    matches: 1,
    sourceValues: 1,
  };
  const rejectedRel = {
    id: "rel-rejected",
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
    [approvedRel, rejectedRel],
    { [approvedRel.id]: "approved", [rejectedRel.id]: "rejected" }
  );
  assert.deepEqual(result.errors, []);
  const sql = result.files.get("schema.sql");
  assert.match(
    sql,
    /FOREIGN KEY \("person_id"\) REFERENCES "people" \("id"\)/
  );
  assert.equal(
    sql.match(/FOREIGN KEY/g)?.length,
    1,
    "only approved relationships generate FK clauses"
  );
});

test("foreign keys are declared after their target tables in schema.sql", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, "Alice"]];
  people.primaryKey = "people-id";

  const orders = table("orders-table", "orders", "orders-id");
  orders.columns.push(typedColumn("orders-person", "person_id", "INTEGER", false));
  orders.rows = [[2, 1]];
  orders.primaryKey = "orders-id";

  const rel = {
    id: "orders-people-fk",
    sourceTableId: orders.id,
    sourceColumnId: "orders-person",
    targetTableId: people.id,
    targetColumnId: "people-id",
    confidence: "strong",
    matches: 1,
    sourceValues: 1,
test("zero-row tables produce schema and CSV header but no INSERT statements", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  assert.match(result.files.get("schema.sql"), /CREATE TABLE "people"/);
  assert.notMatch(result.files.get("import.sql"), /INSERT INTO/);
  assert.match(result.files.get("data/people.csv"), /"id","name"/);
});

// --- CSV export tests ---

test("data/<table>.csv header matches column names", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.columns.push(typedColumn("people-age", "age", "INTEGER"));
  people.rows = [
    [1, "Alice", 30],
    [2, "Bob", 25],
  ];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  const csv = result.files.get("data/people.csv");
  assert.ok(csv, "CSV file should exist for people table");
  const lines = csv.split("\r\n");
  assert.equal(lines[0], '"id","name","age"');
});

test("data/<table>.csv row count matches data rows", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [
    [1, "Alice"],
    [2, "Bob"],
    [3, "Carol"],
  ];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  const csv = result.files.get("data/people.csv");
  const lines = csv.split("\r\n").filter((line) => line.length > 0);
  assert.equal(lines.length, 4, "header plus 3 data rows");
});

test("CSV escapes commas inside values", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, "Smith, John"]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  assert.match(result.files.get("data/people.csv"), /"Smith, John"/);
});

test("CSV escapes double quotes inside values", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, 'Say "hi"']];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  assert.match(result.files.get("data/people.csv"), /"Say ""hi"""/);
});

test("CSV leaves empty cells empty", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, null], [2, "Bob"]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  const lines = result.files.get("data/people.csv").split("\r\n");
  assert.equal(lines[1], "1,", "null cell should produce empty field");
  assert.equal(lines[2], "2,Bob", "non-empty cell should produce value");
});

test("CSV escapes newlines inside values", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, "line1\nline2"]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  assert.match(result.files.get("data/people.csv"), /"line1\nline2"/);
});

test("CSV ZIP paths use sanitized table names for unusual but valid identifiers", () => {
  const people = table("people-table", "my_table", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, "Alice"]];
// --- Migration validation tests ---

test("invalid table identifier produces a validation error", () => {
  const bad = {
    id: "bad-table",
    name: "bad-table",
    rows: [[1]],
    columns: [column("bad-id", "id", true)],
    primaryKey: "bad-id",
    duplicateRows: 0,
    duplicateGroups: [],
    source: { workbookName: "bad.xlsx", sheetName: "Bad" },
  };

  const result = buildMigrationPackage([bad], [], {});
  assert.ok(result.errors.length > 0, "should have validation errors");
  assert.match(result.errors[0], /invalid SQL identifier/i);
  assert.equal(result.files, null, "should not produce files when validation fails");
});

test("duplicate table names produce a validation error", () => {
  const t1 = table("table-1", "duplicate", "table-1-id");
  const t2 = table("table-2", "duplicate", "table-2-id");
  const result = buildMigrationPackage([t1, t2], [], {});
  assert.ok(result.errors.length > 0);
  assert.match(result.errors[0], /duplicated/i);
  assert.equal(result.files, null);
});

test("invalid column identifier produces a validation error", () => {
  const people = table("people-table", "people", "people-id");
  const badCol = column("bad-col", "bad-name", true);
  people.columns.push(badCol);
  people.rows = [[1, "x"]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.ok(result.errors.length > 0);
  assert.match(result.errors[0], /invalid SQL identifier/i);
  assert.equal(result.files, null);
});

test("duplicate column names produce a validation error", () => {
  const people = table("people-table", "people", "people-id");
  const col1 = column("col-1", "name", true);
  const col2 = column("col-2", "name", true);
  people.columns.push(col1, col2);
  people.rows = [[1, "x"]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.ok(result.errors.length > 0);
  assert.match(result.errors[0], /duplicated/i);
  assert.equal(result.files, null);
});

test("unsupported SQL type produces a validation error", () => {
  const people = table("people-table", "people", "people-id");
  const blobCol = column("blob-col", "data", true);
  blobCol.type = "BLOB";
test("approved FK whose target column is not the primary key produces a validation error", () => {
  const source = table("orders-table", "orders", "orders-id");
  source.columns.push(typedColumn("orders-person", "person_id", "INTEGER", false));
  source.rows = [[1, 2]];
  source.primaryKey = "orders-id";

  const target = table("people-table", "people", "people-id");
  target.columns.push(typedColumn("people-name", "name", "TEXT"));
  target.rows = [[1, "Alice"]];
  target.primaryKey = "";

  const rel = {
    id: "bad-fk",
    sourceTableId: source.id,
    sourceColumnId: "orders-person",
    targetTableId: target.id,
    targetColumnId: "people-name",
    confidence: "strong",
    matches: 1,
    sourceValues: 1,
  };

  const result = buildMigrationPackage([source, target], [rel], { [rel.id]: "approved" });
  assert.ok(result.errors.length > 0);
  assert.match(result.errors[0], /primary key/i);
  assert.equal(result.files, null);
});

test("approved FK with mismatched SQL types produces a validation error", () => {
  const source = table("orders-table", "orders", "orders-id");
  source.columns.push(typedColumn("orders-person", "person_id", "INTEGER", false));
  source.rows = [[1, 2]];
  source.primaryKey = "orders-id";

  const target = table("people-table", "people", "people-id");
  target.columns.push(typedColumn("people-name", "name", "TEXT", true));
  target.rows = [[1, "Alice"]];
  target.primaryKey = "people-id";

  const rel = {
    id: "type-mismatch-fk",
    sourceTableId: source.id,
    sourceColumnId: "orders-person",
    targetTableId: target.id,
    targetColumnId: "people-name",
    confidence: "strong",
    matches: 1,
    sourceValues: 1,
  };

  const result = buildMigrationPackage([source, target], [rel], { [rel.id]: "approved" });
  assert.ok(result.errors.length > 0);
  assert.match(result.errors[0], /different SQL types/i);
  assert.equal(result.files, null);
});

test("approved FK referencing a missing table or column produces a validation error", () => {
  const source = table("orders-table", "orders", "orders-id");
  source.columns.push(typedColumn("orders-person", "person_id", "INTEGER", false));
  source.rows = [[1, 2]];
  source.primaryKey = "orders-id";

  const rel = {
    id: "missing-fk",
    sourceTableId: source.id,
    sourceColumnId: "orders-person",
    targetTableId: "nonexistent-table",
    targetColumnId: "nonexistent-column",
    confidence: "strong",
    matches: 1,
    sourceValues: 1,
  };

  const result = buildMigrationPackage([source], [rel], { [rel.id]: "approved" });
  assert.ok(result.errors.length > 0);
  assert.match(result.errors[0], /no longer exists/i);
  assert.equal(result.files, null);
});

test("empty spreadsheets produce no schema validation errors", () => {
  const result = buildMigrationPackage([], [], {});
  assert.deepEqual(result.errors, []);
  assert.ok(result.files.has("schema.sql"));
  assert.ok(result.files.has("import.sql"));
});

test("empty workbook with no sheets produces no tables and no empty-sheet warnings", () => {
  const workbook = {
    name: "empty.xlsx",
    sheets: [],
  };
  const result = buildMigrationPackage([], [], {}, [workbook]);
  assert.deepEqual(result.errors, []);
  assert.ok(result.files.has("schema.sql"));
  const warnings = result.files.get("warnings.md");
  assert.notMatch(warnings, /Empty worksheet/);
});

test("workbook with mixed empty and populated sheets warns about empty sheets only", () => {
  const populated = table("people-table", "people", "people-id");
  populated.columns.push(typedColumn("people-name", "name", "TEXT"));
  populated.rows = [[1, "Alice"]];
  populated.primaryKey = "people-id";

  const workbook = {
    name: "mixed.xlsx",
    sheets: [
      { id: "empty-sheet-1", isEmpty: true, source: { sheetName: "Blank" }, rows: [] },
      { id: "empty-sheet-2", isEmpty: true, source: { sheetName: "Empty2" }, rows: [] },
    ],
  };
  const result = buildMigrationPackage([populated], [], {}, [workbook]);
  assert.deepEqual(result.errors, []);
  assert.ok(result.files.has("data/people.csv"));
  const warnings = result.files.get("warnings.md");
  assert.match(warnings, /Empty worksheet — mixed\.xlsx \/ Blank/);
  assert.match(warnings, /Empty worksheet — mixed\.xlsx \/ Empty2/);
  const emptyWarnings = warnings.match(/Empty worksheet/g);
  assert.equal(emptyWarnings?.length, 2, "exactly two empty-sheet warnings");
});
  people.columns.push(blobCol);
  people.rows = [[1]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.ok(result.errors.length > 0);
  assert.match(result.errors[0], /unsupported SQL type/i);
  assert.equal(result.files, null);
});
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  assert.ok(result.files.has("data/my_table.csv"), "CSV path should use table name with underscores");
});
  };

  const result = buildMigrationPackage([people, orders], [rel], {
    [rel.id]: "approved",
  });
  assert.deepEqual(result.errors, []);
  const sql = result.files.get("schema.sql");
  const peopleIdx = sql.indexOf('CREATE TABLE "people"');
  const ordersIdx = sql.indexOf('CREATE TABLE "orders"');
  const fkIdx = sql.indexOf("FOREIGN KEY");
  assert.ok(peopleIdx >= 0, "people table should be declared");
  assert.ok(ordersIdx >= 0, "orders table should be declared");
  assert.ok(fkIdx >= 0, "foreign key clause should be declared");
  assert.ok(peopleIdx < ordersIdx, "target table should be declared before referencing table");
  assert.ok(fkIdx > ordersIdx, "foreign key should appear inside the referencing table's definition");
  const openParens = (sql.match(/\(/g) || []).length;
  const closeParens = (sql.match(/\)/g) || []).length;
  assert.equal(openParens, closeParens, "schema SQL should have balanced parentheses");
});

test("import.sql emits NULL for empty cells", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, null], [2, "Bob"]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  assert.match(result.files.get("import.sql"), /VALUES \(1, NULL\)/);
  assert.match(result.files.get("import.sql"), /VALUES \(2, 'Bob'\)/);
});

test("import.sql emits empty-string SQL literal for empty-string cells", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, ""], [2, "Bob"]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  assert.match(result.files.get("import.sql"), /VALUES \(1, ''\)/);
  assert.match(result.files.get("import.sql"), /VALUES \(2, 'Bob'\)/);
});

test("import.sql escapes single quotes in string values", () => {
  const people = table("people-table", "people", "people-id");
  people.columns.push(typedColumn("people-name", "name", "TEXT"));
  people.rows = [[1, "O'Brien"]];
  people.primaryKey = "people-id";

  const result = buildMigrationPackage([people], [], {});
  assert.deepEqual(result.errors, []);
  assert.match(result.files.get("import.sql"), /VALUES \(1, 'O''Brien'\)/);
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
