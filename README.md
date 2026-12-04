# Sheet2D1

Sheet2D1 is a browser-based Excel-to-Cloudflare-D1 migration planner. It reads `.xlsx` and `.xls` workbooks locally, analyzes worksheets, lets you review an editable SQLite/D1 schema, and downloads a ZIP migration package. It does not require an app database, send workbook data to a service, expose API keys, or deploy to Cloudflare.

## Run locally

```sh
npm install
npm run dev
```

Create a production build with `npm run build`.

## Workflow

1. Add one or more Excel workbooks with the upload screen or drag and drop.
2. Review inferred types, column statistics, missing values, duplicate groups, mixed-type values, and ranked primary-key suggestions.
3. Use the visual entity-relationship diagram to move table cards and assess relationship matches and observed cardinality. Edit destination names, SQL types, keys, and approve or reject each suggested relationship in the designer.
4. Check the migration-readiness score, schema validation, prioritized findings, and export checklist.
5. Review the schema and warnings, confirm the approval checkbox, and download `sheet2d1-migration.zip`.

The ZIP contains `schema.sql`, `import.sql`, one CSV per proposed table under `data/`, `mapping.json`, `migration-guide.md`, and `warnings.md`. The SQL generator validates identifiers and allowed SQL types. The package uses only `CREATE TABLE` and `INSERT`; it never drops tables or silently deduplicates source rows. Review the generated files before running them.

Run the focused analysis and migration tests with `npm test`.

## AI integration

The AI assistant is an explicit placeholder. No Gemini API key or backend is configured, and no AI call is made. A future Gemini integration should be implemented behind a secure Cloudflare Worker; never put the API key in the browser bundle or send complete source workbooks unnecessarily.

## Implementation

- React 19 and Vite
- SheetJS compact parser for `.xlsx`; the full parser loads only for legacy `.xls` workbooks, all locally in the browser
- JSZip for in-browser package generation
- No application database or paid service

The database diagram, readiness dashboard, and ZIP generator are loaded on demand, so their code is not part of the initial page bundle.
