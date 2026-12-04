import {
  isRelationshipApproved,
  isRelationshipRejected,
  validateDesign,
} from "./migration.js";

function percentage(numerator, denominator) {
  return denominator > 0 ? Math.round((numerator / denominator) * 100) : 0;
}

function inferredSqlType(column) {
  if (column.inferredType === "integer" || column.inferredType === "boolean") return "INTEGER";
  if (column.inferredType === "decimal") return "REAL";
  return "TEXT";
}

export function calculateReadiness(
  tables,
  relationships,
  decisions,
  packageReviewed = false,
  workbooks = []
) {
  const schemaErrors = validateDesign(tables, relationships, decisions);
  const totalRecords = tables.reduce((sum, table) => sum + table.rows.length, 0);
  const totalCells = tables.reduce(
    (sum, table) => sum + table.rows.length * table.columns.length,
    0
  );
  const missingCells = tables.reduce(
    (sum, table) => sum + table.columns.reduce((columnSum, column) => columnSum + column.missingCount, 0),
    0
  );
  const duplicateRecords = tables.reduce((sum, table) => sum + table.duplicateRows, 0);
  const inconsistentValues = tables.reduce(
    (sum, table) =>
      sum +
      table.columns.reduce(
        (columnSum, column) => columnSum + (column.inconsistentCount ?? 0),
        0
      ),
    0
  );
  const keyedTables = tables.filter((table) => {
    const key = table.columns.find((column) => column.id === table.primaryKey);
    return Boolean(key?.primaryKeyCandidate);
  }).length;
  const reviewedRelationships = relationships.filter(
    (relationship) =>
      isRelationshipApproved(decisions[relationship.id]) ||
      isRelationshipRejected(decisions[relationship.id])
  ).length;
  const pendingRelationships = relationships.length - reviewedRelationships;
  const missingRate = totalCells > 0 ? missingCells / totalCells : 0;
  const duplicateRate = totalRecords > 0 ? duplicateRecords / totalRecords : 0;
  const inconsistentRate = totalCells > 0 ? inconsistentValues / totalCells : 0;
  const schemaPoints = tables.length > 0 && schemaErrors.length === 0 ? 40 : 0;
  const keyPoints = tables.length > 0 ? Math.round((keyedTables / tables.length) * 25) : 0;
  const dataQualityPoints = tables.length
    ? Math.max(
        0,
        Math.round(
          20 -
            Math.min(8, missingRate * 40) -
            Math.min(6, duplicateRate * 30) -
            Math.min(6, inconsistentRate * 30)
        )
      )
    : 0;
  const relationshipPoints = relationships.length
    ? Math.round((reviewedRelationships / relationships.length) * 15)
    : 15;
  const score =
    tables.length > 0
      ? schemaPoints + keyPoints + dataQualityPoints + relationshipPoints
      : 0;
  const warnings = [];
  const recommendations = [];

  for (const error of schemaErrors) {
    warnings.push({ id: `schema-${warnings.length}`, severity: "critical", message: error });
  }
  for (const table of tables) {
    if (!table.primaryKey) {
      warnings.push({
        id: `${table.id}-primary-key`,
        severity: "high",
        message: `${table.name} has no selected primary key.`,
      });
      recommendations.push({
        id: `${table.id}-key-recommendation`,
        title: `Review a primary key for ${table.name}`,
        detail: table.primaryKeySuggestions.some((suggestion) => suggestion.safe)
          ? "Select a complete, unique column in the designer."
          : "No safe candidate was found. Identify a stable key or intentionally leave this table without one.",
        page: "designer",
      });
    }

    for (const column of table.columns) {
      if (column.missingCount > 0) {
        warnings.push({
          id: `${column.id}-missing`,
          severity: "medium",
          message: `${table.name}.${column.name} has ${column.missingCount} missing value(s) (${Math.round(column.statistics.missingRate * 100)}%).`,
        });
        recommendations.push({
          id: `${column.id}-missing-recommendation`,
          title: `Review missing values in ${table.name}.${column.name}`,
          detail: "Decide whether blanks are valid or need correction in the source workbook. Sheet2D1 does not fill them automatically.",
          page: "analysis",
        });
      }
      if (column.duplicateValueCount > 0 && column.primaryKeyScore >= 60) {
        recommendations.push({
          id: `${column.id}-duplicates-recommendation`,
          title: `Check repeated values in ${table.name}.${column.name}`,
          detail: "Repeated values make this column unsuitable as a unique key; review the ranked suggestions.",
          page: "analysis",
        });
      }
      if (column.hasTypeInconsistency) {
        warnings.push({
          id: `${column.id}-types`,
          severity: "high",
          message: `${table.name}.${column.name} contains ${column.inconsistentCount} value(s) that differ from its predominant type.`,
        });
        recommendations.push({
          id: `${column.id}-type-recommendation`,
          title: `Review mixed types in ${table.name}.${column.name}`,
          detail: "Normalize the source values or keep the destination as TEXT to avoid an unreviewed conversion.",
          page: "analysis",
        });
      }
      const expectedType = inferredSqlType(column);
      if (column.type !== expectedType) {
        warnings.push({
          id: `${column.id}-conversion`,
          severity: "medium",
          message: `${table.name}.${column.name} is mapped to ${column.type}, while detected values suggest ${expectedType}.`,
        });
        recommendations.push({
          id: `${column.id}-conversion-recommendation`,
          title: `Review the type mapping for ${table.name}.${column.name}`,
          detail: "Confirm the destination type can represent every original value. The source cell data is not changed.",
          page: "designer",
        });
      }
      if (column.inferredType === "date") {
        warnings.push({
          id: `${column.id}-date-format`,
          severity: "low",
          message: `${table.name}.${column.name} date values will be exported as ISO-8601 text.`,
        });
      }
    }
    if (table.duplicateRows > 0) {
      warnings.push({
        id: `${table.id}-duplicate-rows`,
        severity: "medium",
        message: `${table.name} has ${table.duplicateRows} repeated record(s) in ${table.duplicateGroups.length} duplicate group(s).`,
      });
      recommendations.push({
        id: `${table.id}-duplicate-recommendation`,
        title: `Review duplicate records in ${table.name}`,
        detail: "Inspect the duplicate groups before migration. No source records are removed or combined.",
        page: "analysis",
      });
    }
  }
  for (const workbook of workbooks) {
    for (const sheet of workbook.sheets) {
      if (!sheet.isEmpty) continue;
      warnings.push({
        id: `${sheet.id}-empty`,
        severity: "low",
        message: `${workbook.name} / ${sheet.source.sheetName} is empty and will not produce a database table.`,
      });
    }
  }
  for (const relationship of relationships) {
    if (
      isRelationshipApproved(decisions[relationship.id]) ||
      isRelationshipRejected(decisions[relationship.id])
    ) {
      if (
        isRelationshipApproved(decisions[relationship.id]) &&
        relationship.confidence !== "strong"
      ) {
        warnings.push({
          id: `${relationship.id}-uncertain`,
          severity: "medium",
          message: `Approved relationship ${relationship.id} is uncertain: ${relationship.matches} of ${relationship.sourceValues} non-empty source values matched.`,
        });
        recommendations.push({
          id: `${relationship.id}-uncertain-review`,
          title: "Verify an uncertain approved relationship",
          detail: "Check unmatched values in the source workbook before relying on this foreign-key constraint.",
          page: "designer",
        });
      }
      continue;
    }
    warnings.push({
      id: `${relationship.id}-pending`,
      severity: "medium",
      message: `Relationship ${relationship.id} has not been approved or rejected.`,
    });
    recommendations.push({
      id: `${relationship.id}-review`,
      title: "Review a suggested foreign key",
      detail: "Confirm the match and observed cardinality in the database designer, or explicitly reject it.",
      page: "designer",
    });
  }

  const checklist = [
    {
      id: "analysis",
      label: "At least one worksheet is ready to map",
      state: tables.length > 0 ? "done" : "blocked",
      detail: `${tables.length} destination table(s) detected`,
      page: "upload",
    },
    {
      id: "schema",
      label: "Schema identifiers and relationships validate",
      state: schemaErrors.length === 0 && tables.length > 0 ? "done" : "blocked",
      detail: schemaErrors.length ? `${schemaErrors.length} blocking schema issue(s)` : "No blocking SQL validation issues",
      page: "designer",
    },
    {
      id: "keys",
      label: "Primary keys selected",
      state: tables.length > 0 && keyedTables === tables.length ? "done" : "review",
      detail: `${keyedTables} of ${tables.length} tables have a safe selected key`,
      page: "designer",
    },
    {
      id: "quality",
      label: "Data quality findings reviewed",
      state: missingCells || duplicateRecords || inconsistentValues ? "review" : "done",
      detail: `${missingCells} missing cell(s), ${duplicateRecords} repeated record(s), ${inconsistentValues} inconsistent value(s)`,
      page: "analysis",
    },
    {
      id: "relationships",
      label: "Relationship suggestions assessed",
      state: pendingRelationships === 0 ? "done" : "review",
      detail: `${reviewedRelationships} of ${relationships.length} suggestions approved or rejected`,
      page: "designer",
    },
    {
      id: "approval",
      label: "Migration package explicitly reviewed",
      state: packageReviewed ? "done" : "review",
      detail: packageReviewed ? "Export approval recorded" : "Confirm on the migration export screen",
      page: "export",
    },
  ];

  return {
    score,
    schemaErrors,
    schemaValid: schemaErrors.length === 0 && tables.length > 0,
    readyToExport: tables.length > 0 && schemaErrors.length === 0 && packageReviewed,
    warnings,
    recommendations,
    checklist,
    metrics: {
      tables: tables.length,
      records: totalRecords,
      missingCells,
      duplicateRecords,
      duplicateGroups: tables.reduce((sum, table) => sum + table.duplicateGroups.length, 0),
      inconsistentColumns: tables.reduce(
        (sum, table) => sum + table.columns.filter((column) => column.hasTypeInconsistency).length,
        0
      ),
      inconsistentValues,
      keyedTables,
      relationshipCount: relationships.length,
      reviewedRelationships,
      pendingRelationships,
      missingPercentage: percentage(missingCells, totalCells),
    },
    points: {
      schema: schemaPoints,
      keys: keyPoints,
      dataQuality: dataQualityPoints,
      relationships: relationshipPoints,
    },
  };
}
