const DATE_CELL = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?$/;
const BOOL_WORDS = new Set(["true", "false", "yes", "no", "y", "n"]);

function isBlank(value) {
  return value === null || value === undefined || String(value).trim() === "";
}

export function inferCellType(value) {
  if (value instanceof Date) return "date";
  const text = String(value).trim();
  if (DATE_CELL.test(text)) return "date";
  if (BOOL_WORDS.has(text.toLowerCase())) return "boolean";
  const numeric = Number(text);
  if (Number.isFinite(numeric) && text !== "") {
    return Number.isInteger(numeric) ? "integer" : "decimal";
  }
  return "text";
}

function mergeTypes(current, next) {
  if (current === next) return current;
  if (current === null) return next;
  if (current === "text" || next === "text") return "text";
  const numeric = new Set(["integer", "decimal"]);
  if (numeric.has(current) && numeric.has(next)) return "decimal";
  if (numeric.has(current) && next === "date") return "text";
  if (numeric.has(next) && current === "date") return "text";
  return next;
}

export function scorePrimaryKey(columnName, cells) {
  const filled = cells.filter((value) => !isBlank(value));
  if (filled.length < 2) return { filled, unique: filled.length, score: 0 };
  const unique = new Set(filled.map((value) => String(value))).size;
  const isIdish = /(^|_)id$|^id$|_key$|^key$/i.test(columnName);
  const uniqueness = unique / filled.length;
  const score = uniqueness * 60 + (isIdish ? 25 : 0) + (filled.length / cells.length) * 15;
  return { filled, unique, score };
}

export function analyzeSheet(sheet) {
  const { columns, rows } = sheet;
  const columnStats = columns.map((name, colIndex) => {
    const cells = rows.map((row) => row[colIndex]);
    const filled = cells.filter((value) => !isBlank(value));
    let inferred = null;
    const distinct = new Set();
    let duplicates = 0;
    for (const value of filled) {
      const key = String(value);
      if (distinct.has(key)) duplicates += 1;
      distinct.add(key);
      inferred = mergeTypes(inferred, inferCellType(value));
    }
    const pk = scorePrimaryKey(name, cells);
    return {
      name,
      originalName: name,
      type: inferred ?? "text",
      missing: rows.length - filled.length,
      filledCount: filled.length,
      uniqueCount: distinct.size,
      duplicateCount: duplicates,
      pkScore: Math.round(pk.score),
    };
  });

  const duplicateRows = [];
  const rowKeys = new Map();
  rows.forEach((row, rowIndex) => {
    const key = JSON.stringify(row.map((value) => (isBlank(value) ? "" : String(value).trim().toLowerCase())));
    const first = rowKeys.get(key);
    if (first === undefined) {
      rowKeys.set(key, rowIndex);
    } else if (duplicateRows.length < 25) {
      duplicateRows.push({ firstRow: first + 2, duplicateRow: rowIndex + 2 });
    }
  });

  const potentialKeys = columnStats
    .filter((stat) => stat.uniqueCount > 1)
    .sort((a, b) => b.pkScore - a.pkScore)
    .slice(0, 3)
    .map((stat) => stat.name);

  return {
    columnStats,
    duplicateRowCount: rows.length - rowKeys.size,
    duplicateRowExamples: duplicateRows,
    potentialKeys,
  };
}

export function analyzeRelationships(sheets) {
  const relationships = [];
  const nameIndex = new Map();
  for (const sheet of sheets) {
    for (const stat of sheet.analysis.columnStats) {
      const key = normKey(stat.name);
      if (!nameIndex.has(key)) nameIndex.set(key, []);
      nameIndex.get(key).push({ sheet, stat });
    }
  }

  for (const sheet of sheets) {
    for (const stat of sheet.analysis.columnStats) {
      const idMatch = /^(.*?)(?:_id|_key|_code|_no|_number|id|number|code)$/.exec(normKey(stat.name));
      if (!idMatch || !idMatch[1]) continue;
      const targetName = normKey(idMatch[1]);
      for (const [key, entries] of nameIndex) {
        if (key !== targetName && key !== `${targetName}_id`) continue;
        for (const { sheet: targetSheet, stat: targetStat } of entries) {
          if (targetSheet === sheet && targetStat.name === stat.name) continue;
          if (targetStat.uniqueCount < 2) continue;
          const values = collectValues(sheet, stat.name);
          const targetValues = new Set(collectValues(targetSheet, targetStat.name).map((value) => String(value)));
          if (values.length === 0) continue;
          const matches = values.filter((value) => targetValues.has(String(value))).length;
          const coverage = matches / values.length;
          if (coverage >= 0.6) {
            relationships.push({
              id: nextRelId(),
              sourceSheetId: sheet.id,
              sourceColumn: stat.name,
              targetSheetId: targetSheet.id,
              targetColumn: targetStat.name,
              coverage: Math.round(coverage * 100),
              status: "suggested",
            });
          }
        }
      }
    }
  }

  const seen = new Set();
  return relationships.filter((rel) => {
    const key = `${rel.sourceSheetId}:${rel.sourceColumn}>${rel.targetSheetId}:${rel.targetColumn}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 20);
}

function nextRelId() {
  return `rel_${Math.random().toString(36).slice(2, 10)}`;
}

function normKey(name) {
  return String(name).trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function collectValues(sheet, columnName) {
  const colIndex = sheet.columns.indexOf(columnName);
  if (colIndex === -1) return [];
  return sheet.rows
    .map((row) => row[colIndex])
    .filter((value) => !isBlank(value))
    .map((value) => String(value));
}

export function findSharedColumns(sheets) {
  const groups = new Map();
  for (const sheet of sheets) {
    for (const stat of sheet.analysis.columnStats) {
      const key = normKey(stat.name);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(`${sheet.name}.${stat.name}`);
    }
  }
  const shared = [];
  for (const [key, entries] of groups) {
    if (entries.length > 1) shared.push({ name: key, locations: entries });
  }
  return shared.sort((a, b) => b.locations.length - a.locations.length).slice(0, 12);
}

export function buildIssues(sheets, relationships) {
  const issues = [];
  for (const sheet of sheets) {
    for (const stat of sheet.analysis.columnStats) {
      if (stat.missing > 0) {
        const pct = Math.round((stat.missing / sheet.rows.length) * 100);
        issues.push({
          severity: pct > 40 ? "high" : "medium",
          message: `${sheet.name} → "${stat.name}" is missing ${stat.missing} of ${sheet.rows.length} values (${pct}%).`,
        });
      }
    }
    if (sheet.analysis.duplicateRowCount > 0) {
      issues.push({
        severity: "medium",
        message: `${sheet.name} contains ${sheet.analysis.duplicateRowCount} duplicate row(s). Decide whether to keep or remove them before import.`,
      });
    }
    const noKey = sheet.analysis.potentialKeys.length === 0;
    if (noKey && sheet.rows.length > 0) {
      issues.push({
        severity: "medium",
        message: `${sheet.name} has no obvious unique column to act as a primary key. A generated id column is recommended.`,
      });
    }
  }
  for (const rel of relationships) {
    if (rel.coverage < 90) {
      issues.push({
        severity: "low",
        message: `Relationship ${rel.sourceColumn} → ${rel.targetColumn} matches only ${rel.coverage}% of values. Some references may not resolve.`,
      });
    }
  }
  return issues;
}
