const EMPTY_VALUES = new Set(["", null, undefined]);

export const SQL_TYPES = ["TEXT", "INTEGER", "REAL"];

export function normalizeName(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

function uniqueName(name, used) {
  const base = name || "column";
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function isMissing(value) {
  return EMPTY_VALUES.has(value) || (typeof value === "number" && Number.isNaN(value));
}

function valueType(value) {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) return "date";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isInteger(value) ? "integer" : "decimal";
  }
  return "text";
}

function cellKey(value) {
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}

export function analyzeColumn(values) {
  const present = values.filter((value) => !isMissing(value));
  const uniqueValues = new Set(present.map(cellKey));
  const typeCounts = {};
  let numericMin = Infinity;
  let numericMax = -Infinity;
  let numericSum = 0;
  let numericCount = 0;
  let dateMin = Infinity;
  let dateMax = -Infinity;
  let textMinLength = Infinity;
  let textMaxLength = -Infinity;
  let textLengthTotal = 0;
  let textCount = 0;
  let trueCount = 0;
  let falseCount = 0;

  for (const value of present) {
    const type = valueType(value);
    typeCounts[type] = (typeCounts[type] ?? 0) + 1;
    if (type === "integer" || type === "decimal") {
      numericMin = Math.min(numericMin, value);
      numericMax = Math.max(numericMax, value);
      numericSum += value;
      numericCount += 1;
    }
    if (type === "date") {
      dateMin = Math.min(dateMin, value.valueOf());
      dateMax = Math.max(dateMax, value.valueOf());
    }
    if (type === "text") {
      const length = String(value).length;
      textMinLength = Math.min(textMinLength, length);
      textMaxLength = Math.max(textMaxLength, length);
      textLengthTotal += length;
      textCount += 1;
    }
    if (type === "boolean" && value) trueCount += 1;
    if (type === "boolean" && !value) falseCount += 1;
  }

  const observedTypes = Object.keys(typeCounts);
  const numericOnly = observedTypes.every((type) => type === "integer" || type === "decimal");
  const hasTypeInconsistency = observedTypes.length > 1 && !numericOnly;
  const dominantType =
    Object.entries(typeCounts).sort((left, right) => right[1] - left[1])[0]?.[0] ?? "text";
  const inferredType =
    observedTypes.length === 0
      ? "text"
      : numericOnly
        ? observedTypes.includes("decimal")
          ? "decimal"
          : "integer"
        : observedTypes.length === 1
          ? observedTypes[0]
          : "text";
  const missingCount = values.length - present.length;
  const uniqueCount = uniqueValues.size;
  const statistics = {
    valueCount: present.length,
    distinctCount: uniqueCount,
    uniqueRate: present.length > 0 ? uniqueCount / present.length : 0,
    missingCount,
    missingRate: values.length > 0 ? missingCount / values.length : 0,
  };

  if (numericCount > 0) {
    statistics.numeric = {
      min: numericMin,
      max: numericMax,
      mean: numericSum / numericCount,
    };
  }
  if (Number.isFinite(dateMin)) {
    statistics.date = {
      min: new Date(dateMin).toISOString(),
      max: new Date(dateMax).toISOString(),
    };
  }
  if (textCount > 0) {
    statistics.text = {
      minLength: textMinLength,
      maxLength: textMaxLength,
      averageLength: textLengthTotal / textCount,
    };
  }
  if (trueCount + falseCount > 0) statistics.boolean = { trueCount, falseCount };

  const inconsistentRecordIndexes = [];
  if (hasTypeInconsistency) {
    values.forEach((value, index) => {
      if (!isMissing(value) && valueType(value) !== dominantType && inconsistentRecordIndexes.length < 20) {
        inconsistentRecordIndexes.push(index + 1);
      }
    });
  }

  return {
    inferredType,
    dominantType,
    typeCounts,
    hasTypeInconsistency,
    inconsistentCount: hasTypeInconsistency
      ? present.length - (typeCounts[dominantType] ?? 0)
      : 0,
    inconsistentRecordIndexes,
    missingCount,
    uniqueCount,
    duplicateValueCount: present.length - uniqueCount,
    statistics,
  };
}

function findDuplicateGroups(rows) {
  const occurrences = new Map();
  rows.forEach((row, index) => {
    const key = JSON.stringify(row.map(cellKey));
    const indexes = occurrences.get(key) ?? [];
    indexes.push(index + 1);
    occurrences.set(key, indexes);
  });
  return [...occurrences.values()]
    .filter((indexes) => indexes.length > 1)
    .map((recordIndexes) => ({ count: recordIndexes.length, recordIndexes }));
}

function createSheet(sheetName, matrix, workbookId, sheetIndex) {
  const rowsWithContent = matrix.filter(
    (row) => Array.isArray(row) && row.some((value) => !isMissing(value))
  );
  const headerRow = rowsWithContent.shift() || [];
  let width = headerRow.length;
  for (const row of rowsWithContent) width = Math.max(width, row.length);
  const usedNames = new Set();
  const columns = Array.from({ length: width }, (_, index) => {
    const rawHeader = headerRow[index];
    const originalName = isMissing(rawHeader) ? `Column ${index + 1}` : String(rawHeader);
    return {
      id: `${workbookId}-${sheetIndex}-column-${index}`,
      originalName,
      name: uniqueName(normalizeName(originalName) || `column_${index + 1}`, usedNames),
      type: "TEXT",
      inferredType: "text",
      missingCount: 0,
      uniqueCount: 0,
      primaryKeyCandidate: false,
    };
  });
  const data = rowsWithContent.map((row) =>
    Array.from({ length: width }, (_, index) => row[index] ?? null)
  );
  const duplicateGroups = findDuplicateGroups(data);
  const duplicateRows = duplicateGroups.reduce((sum, group) => sum + group.count - 1, 0);

  columns.forEach((column, columnIndex) => {
    const values = data.map((row) => row[columnIndex]);
    const analysis = analyzeColumn(values);
    const { inferredType, uniqueCount } = analysis;
    Object.assign(column, analysis);
    column.type =
      inferredType === "integer" || inferredType === "boolean"
        ? "INTEGER"
        : inferredType === "decimal"
          ? "REAL"
          : "TEXT";
    column.primaryKeyCandidate =
      analysis.missingCount === 0 &&
      analysis.statistics.valueCount > 0 &&
      uniqueCount === analysis.statistics.valueCount;
    const idLike = /(^id$|_id$)/i.test(normalizeName(column.originalName));
    column.primaryKeyScore = Math.round(
      analysis.statistics.uniqueRate * 65 +
        (1 - analysis.statistics.missingRate) * 25 +
        (idLike ? 10 : 0)
    );
    column.primaryKeyReasons = [
      ...(column.primaryKeyCandidate ? ["all values are present and unique"] : []),
      ...(idLike ? ["column name resembles an identifier"] : []),
      ...(analysis.missingCount > 0 ? [`${analysis.missingCount} value(s) are missing`] : []),
      ...(analysis.duplicateValueCount > 0
        ? [`${analysis.duplicateValueCount} repeated value(s)`]
        : []),
    ];
  });

  const tableBase = normalizeName(sheetName) || `sheet_${sheetIndex + 1}`;
  const candidate =
    [...columns]
      .filter((column) => column.primaryKeyCandidate)
      .sort((left, right) => right.primaryKeyScore - left.primaryKeyScore)[0] ?? null;
  const primaryKeySuggestions = [...columns]
    .filter((column) => column.statistics.valueCount > 0)
    .sort((left, right) => right.primaryKeyScore - left.primaryKeyScore)
    .map((column) => ({
      columnId: column.id,
      score: column.primaryKeyScore,
      safe: column.primaryKeyCandidate,
      reasons: column.primaryKeyReasons,
    }));

  return {
    id: `${workbookId}-sheet-${sheetIndex}`,
    source: { workbookId, workbookName: "", sheetName },
    name: tableBase,
    columns,
    rows: data,
    duplicateRows,
    duplicateGroups,
    primaryKeySuggestions,
    primaryKey: candidate?.id ?? "",
    isEmpty: columns.length === 0,
  };
}

export async function parseWorkbook(file) {
  if (!/\.(xlsx|xls)$/i.test(file.name)) {
    throw new Error("Choose an Excel workbook ending in .xlsx or .xls.");
  }
  const workbookId =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const buffer = await file.arrayBuffer();
  let readWorkbook;
  let sheetToJson;
  if (/\.xls$/i.test(file.name)) {
    ({ readWorkbook, sheetToJson } = await import("./legacyXlsParser.js"));
  } else {
    const XLSXModule = await import("xlsx/dist/xlsx.mini.min.js");
    const XLSX = XLSXModule.default ?? XLSXModule;
    readWorkbook = XLSX.read;
    sheetToJson = XLSX.utils.sheet_to_json;
  }
  const workbook = readWorkbook(buffer, { type: "array", cellDates: true });
  const sheets = workbook.SheetNames.map((sheetName, index) => {
    const matrix = sheetToJson(workbook.Sheets[sheetName], {
      header: 1,
      defval: null,
      raw: true,
      blankrows: false,
    });
    const sheet = createSheet(sheetName, matrix, workbookId, index);
    sheet.source.workbookName = file.name;
    return sheet;
  });

  return {
    id: workbookId,
    name: file.name,
    sheets,
  };
}

export function getRelationships(tables) {
  const suggestions = [];
  for (const source of tables) {
    for (const sourceColumn of source.columns) {
      const sourceName = normalizeName(sourceColumn.originalName).replace(/_id$/, "");
      if (!sourceName) continue;

      for (const target of tables) {
        if (source.id === target.id) continue;
        const targetTableName = normalizeName(target.source.sheetName).replace(/s$/, "");
        const targetColumn = target.columns.find((column) => {
          const targetName = normalizeName(column.originalName);
          return (
            targetName === normalizeName(sourceColumn.originalName) ||
            targetName === sourceName ||
            (targetName === "id" && sourceName === targetTableName)
          );
        });
        if (!targetColumn || !targetColumn.primaryKeyCandidate || target.rows.length === 0) continue;

        const targetColumnIndex = target.columns.indexOf(targetColumn);
        const targetValues = new Set(
          target.rows
            .map((row) => row[targetColumnIndex])
            .filter((value) => !isMissing(value))
            .map(cellKey)
        );
        const sourceColumnIndex = source.columns.indexOf(sourceColumn);
        const sourceValues = source.rows
          .map((row) => row[sourceColumnIndex])
          .filter((value) => !isMissing(value))
          .map(cellKey);
        const matches = sourceValues.filter((value) => targetValues.has(value)).length;
        if (sourceValues.length > 0 && matches > 0) {
          const targetReferenceCounts = new Map();
          for (const row of source.rows) {
            const value = row[sourceColumnIndex];
            const key = isMissing(value) ? null : cellKey(value);
            if (key !== null && targetValues.has(key)) {
              targetReferenceCounts.set(key, (targetReferenceCounts.get(key) ?? 0) + 1);
            }
          }
          const referencedTargets = targetReferenceCounts.size;
          let maxSourceRowsPerTarget = 0;
          for (const count of targetReferenceCounts.values()) {
            maxSourceRowsPerTarget = Math.max(maxSourceRowsPerTarget, count);
          }
          const sourceMissingCount = source.rows.length - sourceValues.length;
          suggestions.push({
            id: `${source.id}:${sourceColumn.id}->${target.id}:${targetColumn.id}`,
            sourceTableId: source.id,
            sourceColumnId: sourceColumn.id,
            targetTableId: target.id,
            targetColumnId: targetColumn.id,
            matches,
            sourceValues: sourceValues.length,
            sourceDistinctValues: new Set(sourceValues).size,
            sourceMissingCount,
            targetUnreferencedCount: target.rows.length - referencedTargets,
            cardinality: {
              sourceToTarget: sourceMissingCount > 0 ? "0..1" : "1",
              targetToSource: `${target.rows.length > referencedTargets ? "0" : "1"}..${
                maxSourceRowsPerTarget > 1 ? "N" : "1"
              }`,
            },
            confidence: matches === sourceValues.length ? "strong" : "possible",
          });
        }
      }
    }
  }
  return suggestions;
}

export function isValidIdentifier(value) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

export function quoteIdentifier(value) {
  if (!isValidIdentifier(value)) {
    throw new Error(`"${value}" is not a valid SQL identifier. Use letters, numbers, and underscores.`);
  }
  return `"${value}"`;
}

export function formatCell(value) {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}
