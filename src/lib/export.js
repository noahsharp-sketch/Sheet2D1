function csvEscape(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsv(headers, rows) {
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

export function buildMapping(schema, relationships) {
  return {
    generatedAt: new Date().toISOString(),
    target: "cloudflare-d1",
    tables: schema
      .filter((table) => table.keep)
      .map((table) => ({
        destinationTable: table.tableName,
        sourceWorkbook: table.sourceWorkbook,
        sourceWorksheet: table.sourceSheet,
        columns: table.columns.map((column) => ({
          sourceColumn: column.originalName,
          destinationColumn: column.name,
          sqlType: column.type,
          isPrimaryKey: column.isPrimaryKey,
          generated: Boolean(column.generated),
        })),
      })),
    relationships: relationships
      .filter((rel) => rel.status === "approved")
      .map((rel) => ({
        from: { column: rel.sourceColumn, sheetId: rel.sourceSheetId },
        to: { column: rel.targetColumn, sheetId: rel.targetSheetId },
        confidence: `${rel.coverage}%`,
      })),
  };
}

export function buildMigrationGuide(schema, csvNames) {
  const lines = [
    "# Cloudflare D1 Migration Guide",
    "",
    "This guide walks you through creating a Cloudflare D1 database and importing",
    "the data from your spreadsheets.",
    "",
    "## 1. Prerequisites",
    "",
    "- A Cloudflare account (the free plan includes D1).",
    "- Node.js installed locally.",
    "- The Wrangler CLI: `npm install -g wrangler` then `wrangler login`.",
    "",
    "## 2. Create the database",
    "",
    "```",
    "wrangler d1 create my-database",
    "```",
    "",
    "Note the `database_id` that Wrangler prints, and add this to your",
    "`wrangler.toml`:",
    "",
    "```toml",
    "[[d1_databases]]",
    'binding = "DB"',
    'database_name = "my-database"',
    'database_id = "<paste-your-database-id>"',
    "```",
    "",
    "## 3. Create the tables",
    "",
    "Run the included schema file:",
    "",
    "```",
    "wrangler d1 execute my-database --local --file=./schema.sql",
    "```",
    "",
    "When you are ready to apply it to the live database, drop `--local`",
    "(you will be asked to confirm).",
    "",
    "## 4. Import the data",
    "",
    "D1 imports CSV files one table at a time:",
    "",
    ...csvNames.map((name) => `\`\`\`\nwrangler d1 execute my-database --local --command "IMPORT" --file=./${name}\n\`\`\``),
    "",
    "Note: D1's CSV import uses `--file` with a command of your choice; for bulk",
    "inserts the simplest reliable path is the generated CSV plus",
    "`wrangler d1 execute --file` with a small SQL wrapper, or the Cloudflare",
    "dashboard importer.",
    "",
    "## 5. Verify",
    "",
    "```",
    "wrangler d1 execute my-database --local --command 'SELECT name FROM sqlite_master'",
    "```",
    "",
    "## Tables in this migration",
    "",
    ...schema
      .filter((table) => table.keep)
      .flatMap((table) => [
        `- **${table.tableName}** (from workbook "${table.sourceWorkbook}", worksheet "${table.sourceSheet}")`,
        ...table.columns.map(
          (column) =>
            `  - \`${column.name}\` ${column.type}${column.isPrimaryKey ? " — PRIMARY KEY" : ""}${column.generated ? " (generated)" : ""}`
        ),
      ]),
    "",
    "Never run destructive SQL statements (DROP, DELETE, TRUNCATE) against a",
    "database you have not backed up.",
  ];
  return lines.join("\n") + "\n";
}

export function buildWarningsDoc(issues, schema, relationships) {
  const rejected = relationships.filter((rel) => rel.status === "rejected");
  const lines = [
    "# Migration Warnings & Review Notes",
    "",
    "Review these items before running the migration against a live database.",
    "",
    "## Detected issues",
    "",
    issues.length > 0
      ? issues.map((issue) => `- **[${issue.severity.toUpperCase()}]** ${issue.message}`).join("\n")
      : "No significant issues detected.",
    "",
    "## Rejected relationships",
    "",
    rejected.length > 0
      ? rejected.map((rel) => `- ${rel.sourceColumn} → ${rel.targetColumn} was rejected and is NOT included in the schema.`).join("\n")
      : "No relationships were rejected.",
    "",
    "## Generated primary keys",
    "",
    ...schema
      .filter((table) => table.keep && table.columns.some((column) => column.generated))
      .map((table) => `- **${table.tableName}**: an \`id\` INTEGER PRIMARY KEY was added because no unique column was found.`),
    "",
    "## Data conversion notes",
    "",
    "- Dates are stored as TEXT in ISO format (SQLite/D1 convention).",
    "- Booleans are stored as INTEGER (0/1).",
    "- Decimal values from mixed-precision columns are stored as REAL.",
    "- Empty spreadsheet cells become NULL in the database.",
  ];
  return lines.join("\n") + "\n";
}
