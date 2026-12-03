const SQL_TYPES = ["INTEGER", "REAL", "TEXT", "BLOB"];

export const SQL_TYPE_LABELS = {
  text: "TEXT",
  integer: "INTEGER",
  decimal: "REAL",
  date: "TEXT",
  boolean: "INTEGER",
};

export function slugify(name, fallback = "table") {
  const slug = String(name || "")
    .toLowerCase()
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_{2,}/g, "_");
  return slug || fallback;
}

export function sanitizeIdentifier(name, fallback = "col") {
  const slug = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_{2,}/g, "_");
  return /^[a-z]/.test(slug) ? slug : `t_${slug || fallback}`;
}

export function isValidIdentifier(name) {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(String(name || ""));
}

export function buildSchemaModel(sheets) {
  const usedNames = new Set();
  return sheets.map((sheet) => {
    const base = slugify(sheet.name, "table");
    let tableName = base;
    let suffix = 2;
    while (usedNames.has(tableName)) {
      tableName = `${base}_${suffix}`;
      suffix += 1;
    }
    usedNames.add(tableName);

    const usedCols = new Set();
    const pkCandidate = sheet.analysis.potentialKeys[0] ?? null;
    const columns = sheet.columns.map((name, index) => {
      const stat = sheet.analysis.columnStats[index];
      let columnName = sanitizeIdentifier(name, `col_${index + 1}`);
      let colSuffix = 2;
      while (usedCols.has(columnName)) {
        columnName = `${sanitizeIdentifier(name, `col_${index + 1}`)}_${colSuffix}`;
        colSuffix += 1;
      }
      usedCols.add(columnName);
      return {
        originalName: name,
        name: columnName,
        type: SQL_TYPE_LABELS[stat.type] ?? "TEXT",
        nullable: stat.missing > 0,
        isPrimaryKey: pkCandidate === name && stat.uniqueCount === stat.filledCount,
      };
    });

    if (!columns.some((column) => column.isPrimaryKey)) {
      columns.unshift({
        originalName: null,
        name: "id",
        type: "INTEGER",
        nullable: false,
        isPrimaryKey: true,
        generated: true,
      });
    }

    return {
      sheetId: sheet.id,
      sourceWorkbook: sheet.workbookName,
      sourceSheet: sheet.name,
      tableName,
      columns,
      keep: true,
    };
  });
}

export function buildForeignKeys(schema, relationships) {
  const fkBySheet = new Map();
  for (const rel of relationships) {
    if (rel.status !== "approved") continue;
    const list = fkBySheet.get(rel.sourceSheetId) ?? [];
    const target = schema.find((table) => table.sheetId === rel.targetSheetId);
    if (!target) continue;
    const sourceCol = schema
      .find((table) => table.sheetId === rel.sourceSheetId)
      ?.columns.find((column) => column.originalName === rel.sourceColumn);
    const targetCol = target.columns.find((column) => column.originalName === rel.targetColumn);
    if (!sourceCol || !targetCol) continue;
    list.push({ column: sourceCol.name, referencesTable: target.tableName, referencesColumn: targetCol.name, coverage: rel.coverage });
    fkBySheet.set(rel.sourceSheetId, list);
  }
  return fkBySheet;
}

export function generateSchemaSql(schema, relationships) {
  const fkBySheet = buildForeignKeys(schema, relationships);
  const statements = [];
  statements.push("PRAGMA foreign_keys = ON;");
  statements.push("");

  for (const table of schema) {
    if (!table.keep) continue;
    const lines = table.columns.map((column) => {
      const parts = [`  "${column.name}" ${column.type}`];
      if (column.isPrimaryKey) parts.push("PRIMARY KEY");
      if (!column.nullable && !column.isPrimaryKey) parts.push("NOT NULL");
      return parts.join(" ");
    });
    const fks = fkBySheet.get(table.sheetId) ?? [];
    for (const fk of fks) {
      lines.push(`  FOREIGN KEY ("${fk.column}") REFERENCES "${fk.referencesTable}"("${fk.referencesColumn}")`);
    }
    statements.push(`CREATE TABLE IF NOT EXISTS "${table.tableName}" (\n${lines.join(",\n")}\n);`);
    statements.push("");
  }
  return statements.join("\n").trimEnd() + "\n";
}
