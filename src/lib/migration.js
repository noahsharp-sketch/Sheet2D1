import {
  formatCell,
  isValidIdentifier,
  quoteIdentifier,
  SQL_TYPES,
} from "./spreadsheet.js";

function csvEscape(value) {
  if (value == null) return "";
  if (value === "") return '""';
  const text = formatCell(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function sqlValue(value) {
  if (value == null) return "NULL";
  if (value === "") return "''";
  if (value instanceof Date) return `'${value.toISOString().replace(/'/g, "''")}'`;
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function isRelationshipApproved(decision) {
  return decision === true || decision === "approved";
}

export function isRelationshipRejected(decision) {
  return decision === "rejected";
}

export function validateDesign(tables, relationships, decisions) {
  const errors = [];
  const tableNames = new Set();
  for (const table of tables) {
    if (!isValidIdentifier(table.name)) {
      errors.push(`Table "${table.name}" has an invalid SQL identifier.`);
    }
    const tableKey = table.name.toLowerCase();
    if (tableNames.has(tableKey)) errors.push(`Table name "${table.name}" is duplicated.`);
    tableNames.add(tableKey);

    const columnNames = new Set();
    for (const column of table.columns) {
      if (!isValidIdentifier(column.name)) {
        errors.push(`Column "${column.name}" in ${table.name} has an invalid SQL identifier.`);
      }
      const columnKey = column.name.toLowerCase();
      if (columnNames.has(columnKey)) {
        errors.push(`Column name "${column.name}" is duplicated in ${table.name}.`);
      }
      columnNames.add(columnKey);
      if (!SQL_TYPES.includes(column.type)) {
        errors.push(`Column ${table.name}.${column.name} has an unsupported SQL type.`);
      }
    }

    if (table.primaryKey) {
      const primary = table.columns.find((column) => column.id === table.primaryKey);
      if (!primary) errors.push(`The selected primary key for ${table.name} no longer exists.`);
      else if (!primary.primaryKeyCandidate) {
        errors.push(
          `${table.name}.${primary.name} is selected as a primary key but contains missing or duplicate values.`
        );
      }
    }
  }

  for (const relationship of relationships) {
    if (!isRelationshipApproved(decisions[relationship.id])) continue;
    const source = tables.find((table) => table.id === relationship.sourceTableId);
    const target = tables.find((table) => table.id === relationship.targetTableId);
    const sourceColumn = source?.columns.find((column) => column.id === relationship.sourceColumnId);
    const targetColumn = target?.columns.find((column) => column.id === relationship.targetColumnId);
    if (!source || !target || !sourceColumn || !targetColumn) {
      errors.push("An approved relationship refers to a table or column that no longer exists.");
    } else if (target.primaryKey !== targetColumn.id) {
      errors.push(
        `Approve ${source.name}.${sourceColumn.name} → ${target.name}.${targetColumn.name} only after selecting the referenced column as its primary key.`
      );
    } else if (sourceColumn.type !== targetColumn.type) {
      errors.push(
        `The approved relationship ${source.name}.${sourceColumn.name} → ${target.name}.${targetColumn.name} uses different SQL types.`
      );
    }
  }
  return errors;
}

function createSchema(tables, relationships, decisions) {
  const statements = tables.map((table) => {
    const definitions = table.columns.map((column) => {
      const primaryKey = table.primaryKey === column.id ? " PRIMARY KEY" : "";
      return `  ${quoteIdentifier(column.name)} ${column.type}${primaryKey}`;
    });

    for (const relationship of relationships) {
      if (!isRelationshipApproved(decisions[relationship.id]) || relationship.sourceTableId !== table.id) continue;
      const sourceColumn = table.columns.find((column) => column.id === relationship.sourceColumnId);
      const targetTable = tables.find((item) => item.id === relationship.targetTableId);
      const targetColumn = targetTable?.columns.find(
        (column) => column.id === relationship.targetColumnId
      );
      if (sourceColumn && targetTable && targetColumn) {
        definitions.push(
          `  FOREIGN KEY (${quoteIdentifier(sourceColumn.name)}) REFERENCES ${quoteIdentifier(
            targetTable.name
          )} (${quoteIdentifier(targetColumn.name)})`
        );
      }
    }
    return `CREATE TABLE ${quoteIdentifier(table.name)} (\n${definitions.join(",\n")}\n);`;
  });
  return `${statements.join("\n\n")}\n`;
}

function createImportSql(tables) {
  const inserts = [];
  for (const table of tables) {
    if (table.columns.length === 0 || table.rows.length === 0) continue;
    const names = table.columns.map((column) => quoteIdentifier(column.name)).join(", ");
    const tableName = quoteIdentifier(table.name);
    for (const row of table.rows) {
      const values = table.columns.map((_, index) => sqlValue(row[index])).join(", ");
      inserts.push(`INSERT INTO ${tableName} (${names}) VALUES (${values});`);
    }
  }
  return `${inserts.join("\n")}${inserts.length ? "\n" : ""}`;
}

function createWarnings(tables, relationships, decisions, workbooks) {
  const lines = [
    "# Migration review warnings",
    "",
    "Review these findings before running the migration. Original cell values are preserved in the exported CSV files.",
    "",
  ];
  let count = 0;
  for (const table of tables) {
    const missing = table.columns.filter((column) => column.missingCount > 0);
    if (missing.length) {
      count += 1;
      lines.push(
        `- **Missing values — ${table.source.workbookName} / ${table.source.sheetName}:** ${missing
          .map((column) => `${column.originalName} (${column.missingCount})`)
          .join(", ")}.`
      );
    }
    if (table.duplicateRows > 0) {
      count += 1;
      lines.push(
        `- **Duplicate records — ${table.source.workbookName} / ${table.source.sheetName}:** ${table.duplicateRows} repeated row(s). No rows were removed.`
      );
    }
    for (const column of table.columns) {
      const inferredSqlType =
        column.inferredType === "integer" || column.inferredType === "boolean"
          ? "INTEGER"
          : column.inferredType === "decimal"
            ? "REAL"
            : "TEXT";
      if (column.type !== inferredSqlType) {
        count += 1;
        lines.push(
          `- **Type changed — ${table.name}.${column.name}:** the detected type maps to ${inferredSqlType}, but the selected SQL type is ${column.type}. Verify conversion compatibility.`
        );
      }
      if (column.inferredType === "date") {
        count += 1;
        lines.push(
          `- **Date formatting — ${table.name}.${column.name}:** date values are exported as ISO-8601 text.`
        );
      }
    }
  }
  for (const workbook of workbooks) {
    for (const sheet of workbook.sheets) {
      if (!sheet.isEmpty) continue;
      count += 1;
      lines.push(
        `- **Empty worksheet — ${workbook.name} / ${sheet.source.sheetName}:** no destination table was generated because no columns or data were detected.`
      );
    }
  }
  for (const relationship of relationships) {
    const source = tables.find((table) => table.id === relationship.sourceTableId);
    const target = tables.find((table) => table.id === relationship.targetTableId);
    const sourceColumn = source?.columns.find((column) => column.id === relationship.sourceColumnId);
    const targetColumn = target?.columns.find((column) => column.id === relationship.targetColumnId);
    const description = `${source?.name ?? "Unknown table"}.${sourceColumn?.name ?? "?"} → ${target?.name ?? "Unknown table"}.${targetColumn?.name ?? "?"}`;
    if (isRelationshipRejected(decisions[relationship.id])) continue;
    if (!isRelationshipApproved(decisions[relationship.id])) {
      count += 1;
      lines.push(
        `- **Unreviewed relationship — ${description}:** a possible match was detected; it was not added to the schema.`
      );
    } else if (relationship.confidence !== "strong") {
      count += 1;
      lines.push(
        `- **Uncertain relationship — ${description}:** only ${relationship.matches} of ${relationship.sourceValues} non-empty source values matched.`
      );
    }
  }
  if (count === 0) lines.push("- No data-quality or relationship warnings were detected.");
  lines.push("", "No records are deduplicated or discarded by this package.", "");
  return lines.join("\n");
}

function createMapping(tables, relationships, decisions, workbooks) {
  const sheets = workbooks.length
    ? workbooks.flatMap((workbook) =>
        workbook.sheets.map((sheet) => {
          const table = tables.find((item) => item.id === sheet.id);
          return {
            workbook: workbook.name,
            worksheet: sheet.source.sheetName,
            destinationTable: table?.name ?? null,
            status: table ? "mapped" : "empty",
            rowCount: sheet.rows.length,
            columns: table
              ? table.columns.map((column) => ({
                  originalName: column.originalName,
                  destinationName: column.name,
                  inferredType: column.inferredType,
                  sqlType: column.type,
                }))
              : [],
          };
        })
      )
    : tables.map((table) => ({
        workbook: table.source.workbookName,
        worksheet: table.source.sheetName,
        destinationTable: table.name,
        status: "mapped",
        rowCount: table.rows.length,
        columns: table.columns.map((column) => ({
          originalName: column.originalName,
          destinationName: column.name,
          inferredType: column.inferredType,
          sqlType: column.type,
        })),
      }));
  return {
    generatedAt: new Date().toISOString(),
    sourceFiles: workbooks.length
      ? workbooks.map((workbook) => workbook.name)
      : [...new Set(tables.map((table) => table.source.workbookName))],
    sheets,
    relationships: relationships.map((relationship) => {
      const source = tables.find((table) => table.id === relationship.sourceTableId);
      const target = tables.find((table) => table.id === relationship.targetTableId);
      const sourceColumn = source?.columns.find((column) => column.id === relationship.sourceColumnId);
      const targetColumn = target?.columns.find((column) => column.id === relationship.targetColumnId);
      return {
        from: source ? `${source.name}.${sourceColumn?.name ?? ""}` : null,
        to: target ? `${target.name}.${targetColumn?.name ?? ""}` : null,
        approved: isRelationshipApproved(decisions[relationship.id]),
        decision: isRelationshipRejected(decisions[relationship.id])
          ? "rejected"
          : isRelationshipApproved(decisions[relationship.id])
            ? "approved"
            : "pending",
        confidence: relationship.confidence,
        matchingValues: relationship.matches,
        sourceValues: relationship.sourceValues,
      };
    }),
  };
}

function createGuide(tables) {
  const csvFiles = tables
    .filter((table) => table.columns.length > 0)
    .map((table) => `data/${table.name}.csv`);
  return `# Cloudflare D1 migration guide

This package does not create or deploy a Cloudflare database. Review the schema and data before running commands.

## 1. Install Wrangler and create a database

\`\`\`sh
npm install --save-dev wrangler
npx wrangler login
npx wrangler d1 create YOUR_DATABASE_NAME
\`\`\`

Copy the database ID from Wrangler's output into your project's Wrangler configuration.

## 2. Create the tables

From the extracted package directory, apply the schema to a local D1 database first:

\`\`\`sh
npx wrangler d1 execute YOUR_DATABASE_NAME --local --file=./schema.sql
\`\`\`

After confirming the local schema, apply it to the remote database:

\`\`\`sh
npx wrangler d1 execute YOUR_DATABASE_NAME --remote --file=./schema.sql
\`\`\`

## 3. Import the spreadsheet rows

\`import.sql\` contains INSERT statements generated from the same preserved cell values as the CSV files. Wrangler executes SQL files rather than importing raw CSV, so this is the recommended path for D1. Review it, then import locally:

\`\`\`sh
npx wrangler d1 execute YOUR_DATABASE_NAME --local --file=./import.sql
\`\`\`

If the local import is correct, send the same inserts to D1:

\`\`\`sh
npx wrangler d1 execute YOUR_DATABASE_NAME --remote --file=./import.sql
\`\`\`

CSV files are provided for inspection or alternative import tooling:

${csvFiles.length ? csvFiles.map((file) => `- \`${file}\``).join("\n") : "- No worksheets with column headers were available."}

If you use another CSV-capable SQLite import tool, use \`mapping.json\` to match each \`data/*.csv\` file to its destination table and treat the first row as the column header. Do not import both the CSV data and \`import.sql\` into the same database. For large D1 imports, split \`import.sql\` into smaller files that respect Cloudflare D1 request limits. Run the SQL only once per database; INSERT statements are not idempotent and will create duplicates if re-run.

## 4. Verify the migration

\`\`\`sh
npx wrangler d1 execute YOUR_DATABASE_NAME --remote --command="SELECT name FROM sqlite_master WHERE type = 'table';"
\`\`\`

Review \`mapping.json\` and \`warnings.md\` alongside the source workbooks. This package never drops or overwrites tables.
`;
}

export function buildMigrationPackage(tables, relationships, decisions, workbooks = []) {
  const errors = validateDesign(tables, relationships, decisions);
  if (errors.length > 0) return { errors, files: null };

  const files = new Map([
    ["schema.sql", createSchema(tables, relationships, decisions)],
    ["import.sql", createImportSql(tables)],
    ["mapping.json", `${JSON.stringify(createMapping(tables, relationships, decisions, workbooks), null, 2)}\n`],
    ["migration-guide.md", createGuide(tables)],
    ["warnings.md", createWarnings(tables, relationships, decisions, workbooks)],
  ]);
  for (const table of tables) {
    if (table.columns.length === 0) continue;
    const header = table.columns.map((column) => csvEscape(column.name)).join(",");
    const records = table.rows.map((row) =>
      table.columns.map((_, index) => csvEscape(row[index])).join(",")
    );
    files.set(`data/${table.name}.csv`, `${[header, ...records].join("\r\n")}\r\n`);
  }
  return { errors: [], files };
}
