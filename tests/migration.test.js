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
