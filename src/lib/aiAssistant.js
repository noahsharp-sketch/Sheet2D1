// Placeholder for the future Cloudflare Worker + Google Gemini integration.
//
// When the backend is ready, this module will POST the schema summary to a
// Cloudflare Worker that holds the Gemini API key server-side. No API key
// should ever live in this frontend code.

export const AI_STATUS = {
  configured: false,
  message:
    "AI recommendations are not connected yet. Once a Cloudflare Worker backend with a Google Gemini API key is configured, Sheet2D1 will suggest a normalized design, explain table splits, and flag data quality problems here.",
};

export function summarizeForAI(sheets, schema, relationships) {
  return {
    workbooks: sheets.reduce((acc, sheet) => {
      const key = sheet.workbookName;
      if (!acc[key]) acc[key] = [];
      acc[key].push({
        worksheet: sheet.name,
        rows: sheet.rows.length,
        columns: sheet.columns,
      });
      return acc;
    }, {}),
    proposedTables: schema
      .filter((table) => table.keep)
      .map((table) => ({ name: table.tableName, columns: table.columns.map((column) => `${column.name} ${column.type}`) })),
    suggestedRelationships: relationships.map((rel) => ({
      source: rel.sourceColumn,
      target: rel.targetColumn,
      confidence: rel.coverage,
      status: rel.status,
    })),
  };
}

// Future call shape (not wired up yet):
//
// export async function fetchAiRecommendations(payload) {
//   const response = await fetch("https://your-worker.workers.dev/analyze", {
//     method: "POST",
//     headers: { "Content-Type": "application/json" },
//     body: JSON.stringify(payload),
//   });
//   if (!response.ok) throw new Error("AI request failed");
//   return response.json();
// }
