import React, { lazy, Suspense, useMemo, useRef, useState } from "react";
import {
  getRelationships,
  normalizeName,
  parseWorkbook,
  SQL_TYPES,
} from "./lib/spreadsheet.js";
import {
  buildMigrationPackage,
  isRelationshipApproved,
  isRelationshipRejected,
} from "./lib/migration.js";
import { calculateReadiness } from "./lib/readiness.js";

const ERDiagram = lazy(() => import("./components/ERDiagram.jsx"));
const ReadinessDashboard = lazy(() => import("./components/ReadinessDashboard.jsx"));

const NAV_ITEMS = [
  { id: "overview", label: "Overview", icon: "◫" },
  { id: "upload", label: "Upload Files", icon: "↑" },
  { id: "analysis", label: "Data Analysis", icon: "⌕" },
  { id: "designer", label: "Database Designer", icon: "▦" },
  { id: "readiness", label: "Migration Readiness", icon: "✓" },
  { id: "export", label: "Migration Export", icon: "⇩" },
];

function uniqueTableName(value, used) {
  const base = normalizeName(value) || "table";
  let name = base;
  let index = 2;
  while (used.has(name.toLowerCase())) {
    name = `${base}_${index}`;
    index += 1;
  }
  used.add(name.toLowerCase());
  return name;
}

function getSimilarColumns(tables) {
  const groups = new Map();
  for (const table of tables) {
    for (const column of table.columns) {
      const key = normalizeName(column.originalName);
      if (!key) continue;
      const group = groups.get(key) ?? [];
      group.push({ table, column });
      groups.set(key, group);
    }
  }
  return [...groups.values()].filter(
    (group) => new Set(group.map((item) => item.table.id)).size > 1
  );
}

function formatNumber(value) {
  return new Intl.NumberFormat().format(value);
}

function App() {
  const inputRef = useRef(null);
  const [activePage, setActivePage] = useState("overview");
  const [workbooks, setWorkbooks] = useState([]);
  const [tables, setTables] = useState([]);
  const [relationships, setRelationships] = useState({});
  const [diagramPositions, setDiagramPositions] = useState({});
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [errors, setErrors] = useState([]);
  const [reviewed, setReviewed] = useState(false);
  const [exportErrors, setExportErrors] = useState([]);
  const [exporting, setExporting] = useState(false);

  const sourceTables = useMemo(
    () => workbooks.flatMap((workbook) => workbook.sheets.filter((sheet) => !sheet.isEmpty)),
    [workbooks]
  );
  const suggestions = useMemo(() => getRelationships(sourceTables), [sourceTables]);
  const relatedColumns = useMemo(() => getSimilarColumns(sourceTables), [sourceTables]);
  const totalSheets = workbooks.reduce((sum, workbook) => sum + workbook.sheets.length, 0);
  const totalRecords = tables.reduce((sum, table) => sum + table.rows.length, 0);
  const totalColumns = tables.reduce(
    (sum, table) => sum + table.columns.length,
    0
  );
  const migration = useMemo(
    () =>
      activePage === "export"
        ? buildMigrationPackage(tables, suggestions, relationships, workbooks)
        : { errors: [], files: null },
    [activePage, tables, suggestions, relationships, workbooks]
  );
  const readiness = useMemo(
    () => calculateReadiness(tables, suggestions, relationships, reviewed, workbooks),
    [tables, suggestions, relationships, reviewed, workbooks]
  );

  async function addFiles(fileList) {
    const selected = Array.from(fileList ?? []);
    if (selected.length === 0 || loading) return;
    setLoading(true);
    setErrors([]);
    setExportErrors([]);
    setReviewed(false);
    const loaded = [];
    const failed = [];
    const usedNames = new Set(tables.map((table) => table.name.toLowerCase()));

    for (const file of selected) {
      try {
        const workbook = await parseWorkbook(file);
        workbook.sheets = workbook.sheets.map((sheet) => ({
          ...sheet,
          name: uniqueTableName(sheet.name, usedNames),
        }));
        loaded.push(workbook);
      } catch (error) {
        failed.push(`${file.name}: ${error instanceof Error ? error.message : "Could not read this file."}`);
      }
    }

    if (loaded.length > 0) {
      const newTables = loaded.flatMap((workbook) => workbook.sheets.filter((sheet) => !sheet.isEmpty));
      setWorkbooks((current) => [...current, ...loaded]);
      setTables((current) => [...current, ...newTables]);
      setActivePage("overview");
    }
    setErrors(failed);
    setLoading(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  function removeWorkbook(workbookId) {
    setWorkbooks((current) => current.filter((workbook) => workbook.id !== workbookId));
    setTables((current) => current.filter((table) => table.source.workbookId !== workbookId));
    setReviewed(false);
    setExportErrors([]);
  }

  function updateTable(tableId, updates) {
    setTables((current) =>
      current.map((table) => (table.id === tableId ? { ...table, ...updates } : table))
    );
    setReviewed(false);
    setExportErrors([]);
  }

  function updateColumn(tableId, columnId, updates) {
    setTables((current) =>
      current.map((table) =>
        table.id === tableId
          ? {
              ...table,
              columns: table.columns.map((column) =>
                column.id === columnId ? { ...column, ...updates } : column
              ),
            }
          : table
      )
    );
    setReviewed(false);
    setExportErrors([]);
  }

  function decideRelationship(id, decision) {
    setRelationships((current) => ({ ...current, [id]: decision }));
    setReviewed(false);
    setExportErrors([]);
  }

  function updateDiagramPosition(tableId, position) {
    setDiagramPositions((current) => ({ ...current, [tableId]: position }));
  }

  async function downloadPackage() {
    if (!reviewed || migration.errors.length > 0 || !migration.files) {
      setExportErrors(migration.errors.length ? migration.errors : ["Review and approve the migration before downloading."]);
      return;
    }
    setExporting(true);
    setExportErrors([]);
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      for (const [path, content] of migration.files) zip.file(path, content);
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "sheet2d1-migration.zip";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setExportErrors([
        `Could not create the ZIP package: ${error instanceof Error ? error.message : "Unexpected export error."}`,
      ]);
    } finally {
      setExporting(false);
    }
  }

  const openUpload = () => inputRef.current?.click();

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#overview" onClick={(event) => {
          event.preventDefault();
          setActivePage("overview");
        }}>
          <span className="brand-icon">S</span>
          <span className="brand-copy">
            <strong>Sheet2D1</strong>
            <small>SPREADSHEET MIGRATOR</small>
          </span>
        </a>

        <div className="nav-caption">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => (
            <button
              className={`nav-item ${activePage === item.id ? "active" : ""}`}
              key={item.id}
              onClick={() => setActivePage(item.id)}
            >
              <span className="nav-icon" aria-hidden="true">{item.icon}</span>
              <span>{item.label}</span>
              {item.id === "upload" && workbooks.length > 0 && (
                <span className="nav-count">{workbooks.length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <span className="local-indicator" />
          <div>
            <strong>Local processing</strong>
            <small>Workbooks stay in your browser</small>
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <div className="breadcrumb">PROJECT <span>/</span> MIGRATION WORKSPACE</div>
            <h1>{NAV_ITEMS.find((item) => item.id === activePage)?.label}</h1>
          </div>
          <button className="button button-primary top-upload" onClick={openUpload} disabled={loading}>
            <span aria-hidden="true">＋</span> Add workbook
          </button>
          <input
            ref={inputRef}
            className="visually-hidden"
            type="file"
            accept=".xlsx,.xls"
            multiple
            disabled={loading}
            onChange={(event) => addFiles(event.target.files)}
            aria-label="Choose Excel workbooks"
          />
        </header>

        {errors.length > 0 && (
          <div className="alert alert-error" role="alert">
            <div><strong>Some workbooks could not be opened</strong>{errors.map((error) => <p key={error}>{error}</p>)}</div>
            <button aria-label="Dismiss errors" onClick={() => setErrors([])}>×</button>
          </div>
        )}

        {activePage === "overview" && (
          <OverviewPage
            workbooks={workbooks}
            tables={tables}
            totalSheets={totalSheets}
            totalRecords={totalRecords}
            suggestions={suggestions}
            loading={loading}
            onUpload={openUpload}
            onNavigate={setActivePage}
            onRemove={removeWorkbook}
          />
        )}
        {activePage === "upload" && (
          <UploadPage
            workbooks={workbooks}
            dragging={dragging}
            loading={loading}
            onUpload={openUpload}
            onRemove={removeWorkbook}
            onFiles={addFiles}
            onDragChange={setDragging}
          />
        )}
        {activePage === "analysis" && (
          <AnalysisPage
            tables={tables}
            relationships={suggestions}
            decisions={relationships}
            similarColumns={relatedColumns}
            columnCount={totalColumns}
            onNavigate={setActivePage}
          />
        )}
        {activePage === "designer" && (
          <Suspense fallback={<LoadingView label="Loading database designer…" />}>
            <DesignerPage
              tables={tables}
              relationships={suggestions}
              decisions={relationships}
              onTableChange={updateTable}
              onColumnChange={updateColumn}
              positions={diagramPositions}
              onPositionChange={updateDiagramPosition}
              onRelationshipDecision={decideRelationship}
              onNavigate={setActivePage}
            />
          </Suspense>
        )}
        {activePage === "readiness" && (
          <Suspense fallback={<LoadingView label="Loading migration readiness…" />}>
            <ReadinessDashboard readiness={readiness} onNavigate={setActivePage} />
          </Suspense>
        )}
        {activePage === "export" && (
          <ExportPage
            tables={tables}
            migration={migration}
            readiness={readiness}
            decisions={relationships}
            reviewed={reviewed}
            exportErrors={exportErrors}
            exporting={exporting}
            onReviewed={setReviewed}
            onDownload={downloadPackage}
            onNavigate={setActivePage}
          />
        )}
      </main>
    </div>
  );
}

function LoadingView({ label }) {
  return <div className="loading-line" role="status"><span className="spinner" />{label}</div>;
}

function PageIntro({ eyebrow, title, description, action }) {
  return (
    <div className="page-intro">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}

function OverviewPage({
  workbooks,
  tables,
  totalSheets,
  totalRecords,
  suggestions,
  loading,
  onUpload,
  onNavigate,
  onRemove,
}) {
  const stats = [
    { label: "Workbooks", value: workbooks.length, icon: "▤", note: "Excel files" },
    { label: "Worksheets", value: totalSheets, icon: "▦", note: "Across all workbooks" },
    { label: "Records", value: formatNumber(totalRecords), icon: "≡", note: "Rows with data" },
    { label: "Detected tables", value: tables.length, icon: "⌗", note: "Ready to design" },
  ];
  const completedSteps = [
    workbooks.length > 0,
    tables.length > 0,
    tables.length > 0 && tables.some((table) => table.primaryKey),
  ].filter(Boolean).length;

  return (
    <>
      <section className="welcome-panel">
        <div className="welcome-copy">
          <div className="welcome-label"><span className="sparkle">✦</span> EXCEL TO CLOUDFLARE D1</div>
          <h2>Make your spreadsheets<br />work like a database.</h2>
          <p>Inspect your workbooks, shape a clean schema, and prepare a migration package — all in your browser.</p>
          <button className="button button-primary" onClick={() => onNavigate(workbooks.length ? "designer" : "upload")}>
            {workbooks.length ? "Continue designing" : "Start with your files"} <span aria-hidden="true">→</span>
          </button>
        </div>
        <div className="welcome-art" aria-hidden="true">
          <div className="art-sheet"><span /><span /><span /><span /><span /><span /></div>
          <div className="art-arrow">→</div>
          <div className="art-database"><div /><div /><div /></div>
          <span className="art-orbit orbit-one" /><span className="art-orbit orbit-two" />
        </div>
      </section>

      <div className="stats-grid">
        {stats.map((stat) => (
          <article className="stat-card" key={stat.label}>
            <div className="stat-card-top"><span className="stat-icon">{stat.icon}</span><span className="stat-note">{stat.note}</span></div>
            <span className="stat-label">{stat.label}</span>
            <strong>{stat.value}</strong>
          </article>
        ))}
      </div>

      <div className="overview-grid">
        <section className="panel workbook-panel">
          <div className="section-heading">
            <div><span className="eyebrow">YOUR SOURCE DATA</span><h2>Uploaded workbooks</h2></div>
            <button className="button button-secondary button-small" onClick={onUpload}>＋ Add files</button>
          </div>
          {loading && <div className="loading-line"><span className="spinner" /> Reading workbook locally…</div>}
          {workbooks.length === 0 && !loading ? (
            <div className="empty-inline">
              <span className="empty-icon">↑</span>
              <strong>No workbooks yet</strong>
              <p>Choose Excel files to inspect their sheets and data.</p>
              <button className="text-link" onClick={onUpload}>Browse files <span aria-hidden="true">→</span></button>
            </div>
          ) : (
            <div className="workbook-list">
              {workbooks.map((workbook) => (
                <WorkbookRow key={workbook.id} workbook={workbook} onRemove={onRemove} />
              ))}
            </div>
          )}
        </section>

        <section className="panel progress-panel">
          <div className="section-heading">
            <div><span className="eyebrow">MIGRATION PATH</span><h2>Project progress</h2></div>
            <span className="progress-percent">{Math.round((completedSteps / 3) * 100)}%</span>
          </div>
          <div className="progress-track"><span style={{ width: `${(completedSteps / 3) * 100}%` }} /></div>
          <div className="progress-steps">
            <ProgressStep complete={workbooks.length > 0} title="Upload spreadsheets" subtitle={workbooks.length ? `${workbooks.length} workbook${workbooks.length === 1 ? "" : "s"} added` : "Add your Excel workbooks"} onClick={() => onNavigate("upload")} />
            <ProgressStep complete={tables.length > 0} title="Review data analysis" subtitle={tables.length ? `${tables.length} table${tables.length === 1 ? "" : "s"} detected` : "Analyze sheet structure"} onClick={() => onNavigate("analysis")} />
            <ProgressStep complete={tables.some((table) => table.primaryKey)} title="Design your database" subtitle={tables.some((table) => table.primaryKey) ? "Schema is ready for review" : "Choose keys and relationships"} onClick={() => onNavigate("designer")} />
          </div>
          {suggestions.length > 0 && <div className="suggestion-note"><span>↗</span> {suggestions.length} possible relationship{suggestions.length === 1 ? "" : "s"} to review</div>}
        </section>
      </div>

      <section className="assistant-placeholder">
        <div className="assistant-mark">✦</div>
        <div className="assistant-text">
          <span className="eyebrow">AI DATABASE ASSISTANT</span>
          <h3>Thoughtful recommendations, coming soon</h3>
          <p>Gemini integration is not configured. Your data is analyzed locally; no AI request or workbook upload is made.</p>
        </div>
        <span className="coming-soon">BACKEND NOT CONNECTED</span>
      </section>
    </>
  );
}

function ProgressStep({ complete, title, subtitle, onClick }) {
  return (
    <button className="progress-step" onClick={onClick}>
      <span className={`step-check ${complete ? "complete" : ""}`}>{complete ? "✓" : ""}</span>
      <span className="step-copy"><strong>{title}</strong><small>{subtitle}</small></span>
      <span className="step-arrow" aria-hidden="true">→</span>
    </button>
  );
}

function WorkbookRow({ workbook, onRemove }) {
  const records = workbook.sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0);
  const sheetNames = workbook.sheets.map((sheet) => sheet.source.sheetName);
  return (
    <article className="workbook-row">
      <div className="file-mark">X</div>
      <div className="workbook-info">
        <strong title={workbook.name}>{workbook.name}</strong>
        <small>{workbook.sheets.length} worksheet{workbook.sheets.length === 1 ? "" : "s"} <span>·</span> {formatNumber(records)} records</small>
        <div className="sheet-chips">
          {sheetNames.slice(0, 4).map((name, index) => <span key={`${name}-${index}`}>{name || "Untitled sheet"}</span>)}
          {sheetNames.length > 4 && <span>+{sheetNames.length - 4}</span>}
        </div>
      </div>
      <button className="icon-button remove-button" aria-label={`Remove ${workbook.name}`} title="Remove workbook" onClick={() => onRemove(workbook.id)}>×</button>
    </article>
  );
}

function formatStatistic(value) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
}

function formatColumnStatistics(column) {
  const statistics = column.statistics;
  const parts = [`${statistics.distinctCount} distinct`];
  if (statistics.numeric) {
    parts.push(
      `min ${formatStatistic(statistics.numeric.min)}`,
      `max ${formatStatistic(statistics.numeric.max)}`,
      `avg ${formatStatistic(statistics.numeric.mean)}`
    );
  }
  if (statistics.date) {
    parts.push(
      `from ${new Date(statistics.date.min).toLocaleDateString()}`,
      `to ${new Date(statistics.date.max).toLocaleDateString()}`
    );
  }
  if (statistics.text) {
    parts.push(
      `length ${statistics.text.minLength}–${statistics.text.maxLength}`,
      `avg ${formatStatistic(statistics.text.averageLength)}`
    );
  }
  if (statistics.boolean) {
    parts.push(`${statistics.boolean.trueCount} true`, `${statistics.boolean.falseCount} false`);
  }
  return parts.join(" · ");
}

function UploadPage({ workbooks, dragging, loading, onUpload, onRemove, onFiles, onDragChange }) {
  return (
    <>
      <PageIntro eyebrow="LOCAL WORKBOOK READER" title="Bring your spreadsheets together" description="Select multiple Excel workbooks. Each worksheet is parsed locally; original cell values stay in this browser." />
      <div
        className={`drop-zone ${dragging ? "drag-active" : ""}`}
        onDragEnter={(event) => { event.preventDefault(); onDragChange(true); }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) onDragChange(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          onDragChange(false);
          onFiles(event.dataTransfer.files);
        }}
      >
        <div className="drop-icon"><span>↑</span></div>
        <h2>{loading ? "Reading your workbooks…" : "Drop Excel workbooks here"}</h2>
        <p>or browse from your computer</p>
        <button className="button button-primary" onClick={onUpload} disabled={loading}>
          {loading ? <><span className="spinner" /> Processing</> : "Choose Excel files"}
        </button>
        <div className="drop-meta"><span>.XLSX</span><span>.XLS</span><span>MULTIPLE FILES</span><span>LOCAL ONLY</span></div>
      </div>
      <section className="panel upload-results">
        <div className="section-heading">
          <div><span className="eyebrow">WORKBOOK INVENTORY</span><h2>Files and worksheets</h2></div>
          <span className="subtle-count">{workbooks.length} workbook{workbooks.length === 1 ? "" : "s"}</span>
        </div>
        {workbooks.length === 0 ? (
          <div className="empty-table">Uploaded workbooks and worksheet details will appear here.</div>
        ) : workbooks.map((workbook) => (
          <div className="uploaded-workbook" key={workbook.id}>
            <WorkbookRow workbook={workbook} onRemove={onRemove} />
            <div className="worksheet-list">
              {workbook.sheets.map((sheet, index) => (
                <div className="worksheet-row" key={`${workbook.id}-${index}`}>
                  <div className="worksheet-title">
                    <span className="sheet-mini-icon">▦</span>
                    <strong>{sheet.source.sheetName || `Worksheet ${index + 1}`}</strong>
                    {sheet.isEmpty && <span className="badge badge-muted">EMPTY</span>}
                  </div>
                  <span className="worksheet-rows">{formatNumber(sheet.rows.length)} rows</span>
                  <p>{sheet.columns.length ? sheet.columns.map((column) => column.originalName).join(" · ") : "No column headers or data detected."}</p>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>
    </>
  );
}

function AnalysisPage({ tables, relationships, decisions, similarColumns, columnCount, onNavigate }) {
  const missingCells = tables.reduce((sum, table) => sum + table.columns.reduce((total, column) => total + column.missingCount, 0), 0);
  const duplicates = tables.reduce((sum, table) => sum + table.duplicateRows, 0);
  const duplicateGroups = tables.reduce((sum, table) => sum + table.duplicateGroups.length, 0);
  const inconsistentColumns = tables.reduce(
    (sum, table) => sum + table.columns.filter((column) => column.hasTypeInconsistency).length,
    0
  );
  const recommendations = tables.flatMap((table) => {
    const items = [];
    const columnsWithMissing = table.columns.filter((column) => column.missingCount > 0);
    if (columnsWithMissing.length) {
      items.push({
        id: `${table.id}-missing`,
        title: `Review missing values in ${table.source.sheetName}`,
        detail: `${columnsWithMissing.map((column) => `${column.originalName}: ${column.missingCount}`).join(" · ")}. Choose whether blanks are valid; no values are filled automatically.`,
      });
    }
    if (table.duplicateRows > 0) {
      items.push({
        id: `${table.id}-duplicates`,
        title: `Inspect ${table.duplicateRows} repeated record(s) in ${table.source.sheetName}`,
        detail: "Review duplicate groups before migration. No records are removed or merged.",
      });
    }
    const mixedColumns = table.columns.filter((column) => column.hasTypeInconsistency);
    if (mixedColumns.length) {
      items.push({
        id: `${table.id}-types`,
        title: `Review inconsistent types in ${table.source.sheetName}`,
        detail: `${mixedColumns.map((column) => column.originalName).join(", ")} contains mixed value types. TEXT is the lossless default unless you confirm a conversion.`,
      });
    }
    if (!table.primaryKeySuggestions.some((suggestion) => suggestion.safe)) {
      items.push({
        id: `${table.id}-key`,
        title: `Choose a stable key for ${table.source.sheetName}`,
        detail: "No column is both complete and unique. Review the ranked suggestions or leave the table without a primary key.",
      });
    }
    return items;
  });
  if (tables.length === 0) {
    return <EmptyWorkflow title="Upload a workbook to begin analysis" description="Sheet2D1 will identify columns, data types, missing values, duplicate rows, and possible key relationships from your actual spreadsheet data." onNavigate={() => onNavigate("upload")} />;
  }
  return (
    <>
      <PageIntro eyebrow="SPREADSHEET HEALTH CHECK" title="Understand what’s in your data" description="Analysis runs locally on the rows in your uploaded worksheets. Findings are suggestions to review, not automatic changes." action={<span className="analysis-status"><span /> ANALYSIS COMPLETE</span>} />
      <div className="analysis-summary">
        <div><span>Columns analyzed</span><strong>{formatNumber(columnCount)}</strong></div>
        <div><span>Missing cells</span><strong className={missingCells ? "metric-warn" : ""}>{formatNumber(missingCells)}</strong></div>
        <div><span>Duplicate groups</span><strong className={duplicateGroups ? "metric-warn" : ""}>{formatNumber(duplicateGroups)}</strong></div>
        <div><span>Mixed-type columns</span><strong className={inconsistentColumns ? "metric-warn" : ""}>{formatNumber(inconsistentColumns)}</strong></div>
        <div><span>Possible links</span><strong>{relationships.length}</strong></div>
      </div>
      <section className="panel analysis-panel">
        <div className="section-heading"><div><span className="eyebrow">SHEET-BY-SHEET</span><h2>Detected structure and quality</h2></div></div>
        <div className="analysis-table-list">
          {tables.map((table) => (
            <article className="analysis-table-card" key={table.id}>
              <div className="analysis-table-title">
                <div className="table-glyph">▦</div>
                <div><strong>{table.source.sheetName}</strong><small>{table.source.workbookName}</small></div>
                <span className="analysis-row-count">{formatNumber(table.rows.length)} rows</span>
              </div>
              <div className="column-analysis">
                {table.columns.map((column) => (
                  <React.Fragment key={column.id}>
                    <div className="column-analysis-row">
                      <span className="column-name">{column.originalName}</span>
                      <span className="type-chip">{column.inferredType}</span>
                      <span className={`quality-text ${column.missingCount ? "quality-warn" : ""}`}>
                        {column.missingCount
                          ? `${column.missingCount} missing (${formatStatistic(column.statistics.missingRate * 100)}%)`
                          : "complete"}
                      </span>
                      <span className={column.primaryKeyCandidate ? "candidate-text" : "subtle-text"}>
                        {column.primaryKeyCandidate ? "Complete & unique" : `${column.uniqueCount} unique`}
                      </span>
                    </div>
                    <div className="column-stat-row">
                      <span>{formatColumnStatistics(column)}</span>
                      {column.hasTypeInconsistency && (
                        <strong className="quality-warn">
                          Mixed values: {Object.entries(column.typeCounts).map(([type, count]) => `${type} ${count}`).join(" · ")}
                          {" "}({column.inconsistentCount} inconsistent; sample data rows {column.inconsistentRecordIndexes.join(", ") || "—"})
                        </strong>
                      )}
                    </div>
                  </React.Fragment>
                ))}
              </div>
              <div className="finding-row">
                <span className={`finding-pill ${table.duplicateRows ? "warning" : "positive"}`}>
                  {table.duplicateRows ? `${table.duplicateRows} repeated record(s) in ${table.duplicateGroups.length} group(s)` : "No duplicate rows"}
                </span>
                {table.primaryKey && <span className="finding-pill positive">Selected key suggestion: {table.columns.find((column) => column.id === table.primaryKey)?.originalName}</span>}
                {!table.primaryKey && <span className="finding-pill warning">No safe primary key selected</span>}
              </div>
              {table.duplicateGroups.length > 0 && (
                <details className="duplicate-details">
                  <summary>Inspect duplicate record groups ({table.duplicateGroups.length})</summary>
                  <ul>
                    {table.duplicateGroups.slice(0, 8).map((group) => (
                      <li key={group.recordIndexes.join("-")}>
                        {group.count} identical rows at data record indexes {group.recordIndexes.join(", ")}
                      </li>
                    ))}
                  </ul>
                  {table.duplicateGroups.length > 8 && <small>Showing the first 8 groups.</small>}
                </details>
              )}
              <div className="pk-suggestions">
                <span>PRIMARY KEY SUGGESTIONS</span>
                {table.primaryKeySuggestions.slice(0, 3).map((suggestion) => {
                  const column = table.columns.find((item) => item.id === suggestion.columnId);
                  return (
                    <span className={suggestion.safe ? "safe" : "unsafe"} key={suggestion.columnId}>
                      {column?.originalName} · {suggestion.score}% · {suggestion.safe ? "safe candidate" : "review data"}
                    </span>
                  );
                })}
              </div>
            </article>
          ))}
        </div>
      </section>
      <section className="panel recommendations-panel">
        <div className="section-heading">
          <div><span className="eyebrow">DATA QUALITY NEXT STEPS</span><h2>Recommendations to review</h2></div>
          <span className="subtle-count">{recommendations.length} item{recommendations.length === 1 ? "" : "s"}</span>
        </div>
        {recommendations.length === 0 ? (
          <p className="muted-copy">No missing-value, duplicate, type-consistency, or primary-key concerns were detected.</p>
        ) : (
          <div className="recommendation-list">
            {recommendations.map((recommendation) => (
              <div className="recommendation-row" key={recommendation.id}>
                <span className="recommendation-mark">!</span>
                <div><strong>{recommendation.title}</strong><p>{recommendation.detail}</p></div>
              </div>
            ))}
          </div>
        )}
      </section>
      <div className="analysis-lower-grid">
        <section className="panel">
          <div className="section-heading"><div><span className="eyebrow">COLUMN SIMILARITY</span><h2>Shared column names</h2></div></div>
          {similarColumns.length === 0 ? <p className="muted-copy">No repeated column names across worksheets yet.</p> : (
            <div className="similar-list">
              {similarColumns.map((group) => (
                <div className="similar-group" key={group[0].column.originalName}>
                  <span className="similar-name">{group[0].column.originalName}</span>
                  <span>{group.map(({ table }) => table.source.sheetName).join(" · ")}</span>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="panel">
          <div className="section-heading"><div><span className="eyebrow">DATA RELATIONSHIPS</span><h2>Possible foreign keys</h2></div></div>
          {relationships.length === 0 ? <p className="muted-copy">No matching values between unique columns were detected.</p> : relationships.slice(0, 5).map((relationship) => {
            const source = tables.find((table) => table.id === relationship.sourceTableId);
            const target = tables.find((table) => table.id === relationship.targetTableId);
            const from = source?.columns.find((column) => column.id === relationship.sourceColumnId);
            const to = target?.columns.find((column) => column.id === relationship.targetColumnId);
            const decision = decisions[relationship.id];
            const status = isRelationshipApproved(decision)
              ? "APPROVED"
              : isRelationshipRejected(decision)
                ? "REJECTED"
                : relationship.confidence.toUpperCase();
            return <div className="relationship-line" key={relationship.id}><span>{source?.source.sheetName}.{from?.originalName}</span><b>→</b><span>{target?.source.sheetName}.{to?.originalName}</span><em>{status}</em></div>;
          })}
          <button className="text-link panel-link" onClick={() => onNavigate("designer")}>Review relationship suggestions <span>→</span></button>
        </section>
      </div>
      <div className="assistant-placeholder compact-assistant">
        <div className="assistant-mark">✦</div>
        <div className="assistant-text"><span className="eyebrow">GEMINI ASSISTANT</span><h3>AI analysis is not connected</h3><p>Future recommendations will run through a secure backend. No API key is used or exposed by this app.</p></div>
        <span className="coming-soon">NOT CONFIGURED</span>
      </div>
    </>
  );
}

function DesignerPage({
  tables,
  relationships,
  decisions,
  positions,
  onPositionChange,
  onRelationshipDecision,
  onTableChange,
  onColumnChange,
  onNavigate,
}) {
  if (tables.length === 0) {
    return <EmptyWorkflow title="Upload worksheets to design your database" description="Once files are analyzed, edit table names, columns, SQL types, primary keys, and suggested relationships here." onNavigate={() => onNavigate("upload")} />;
  }
  return (
    <>
      <PageIntro eyebrow="SCHEMA WORKSPACE" title="Shape your database design" description="Your source cells remain unchanged. Edit destination names and types, then choose keys and review each suggested link." action={<button className="button button-primary" onClick={() => onNavigate("export")}>Review & export <span>→</span></button>} />
      <div className="design-note"><span className="note-icon">i</span><span>Every worksheet with headers starts as its own table. No source rows are removed or combined.</span><button className="text-link" onClick={() => onNavigate("analysis")}>View analysis</button></div>
      <ERDiagram
        tables={tables}
        relationships={relationships}
        decisions={decisions}
        positions={positions}
        onPositionChange={onPositionChange}
        onRelationshipDecision={onRelationshipDecision}
      />
      <div className="designer-table-list">
        {tables.map((table) => (
          <section className="panel designer-table" id={`schema-table-${table.id}`} key={table.id}>
            <div className="designer-table-heading">
              <div className="table-glyph">▦</div>
              <label className="field-label table-name-field">TABLE NAME<input value={table.name} onChange={(event) => onTableChange(table.id, { name: event.target.value })} /></label>
              <span className="source-label">FROM <strong>{table.source.workbookName}</strong> / {table.source.sheetName}</span>
              <span className="table-records">{formatNumber(table.rows.length)} records</span>
            </div>
            <div className="schema-header"><span>ORIGINAL COLUMN</span><span>DESTINATION NAME</span><span>SQL TYPE</span><span>DATA QUALITY</span><span>KEY</span></div>
            {table.columns.map((column) => (
              <div className="schema-row" key={column.id}>
                <div className="original-column"><strong>{column.originalName}</strong><small>{column.inferredType} detected</small></div>
                <input aria-label={`Destination name for ${column.originalName}`} value={column.name} onChange={(event) => onColumnChange(table.id, column.id, { name: event.target.value })} />
                <select aria-label={`SQL type for ${column.originalName}`} value={column.type} onChange={(event) => {
                  if (SQL_TYPES.includes(event.target.value)) onColumnChange(table.id, column.id, { type: event.target.value });
                }}>
                  {SQL_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                </select>
                <span className={`quality-text ${column.missingCount ? "quality-warn" : ""}`}>{column.missingCount ? `${column.missingCount} missing` : "Complete"}</span>
                <label className="key-radio" title={column.primaryKeyCandidate ? "Unique values; safe key candidate" : "This column has missing or repeated values"}>
                  <input
                    type="radio"
                    name={`primary-key-${table.id}`}
                    checked={table.primaryKey === column.id}
                    onChange={() => onTableChange(table.id, { primaryKey: column.id })}
                  />
                  <span>{column.primaryKeyCandidate ? "PK" : "Select"}</span>
                </label>
              </div>
            ))}
            <div className="designer-table-footer">
              <span>{table.columns.length} columns <span>·</span> {table.duplicateRows ? <strong className="quality-warn">{table.duplicateRows} duplicate records</strong> : "No duplicate records"}</span>
              <label className="no-key"><input type="radio" name={`primary-key-${table.id}`} checked={!table.primaryKey} onChange={() => onTableChange(table.id, { primaryKey: "" })} /> No primary key</label>
            </div>
          </section>
        ))}
      </div>

      <div className="designer-bottom-action"><span>Review your schema and warnings before downloading.</span><button className="button button-primary" onClick={() => onNavigate("export")}>Review migration <span>→</span></button></div>
    </>
  );
}

function ExportPage({ tables, migration, readiness, decisions, reviewed, exportErrors, exporting, onReviewed, onDownload, onNavigate }) {
  if (tables.length === 0) {
    return <EmptyWorkflow title="Your migration package starts with a spreadsheet" description="Upload an Excel workbook, review its analysis, and approve a schema before exporting." onNavigate={() => onNavigate("upload")} />;
  }
  const fileList = migration.files ? [...migration.files.keys()] : [];
  return (
    <>
      <PageIntro eyebrow="READY-TO-REVIEW PACKAGE" title="Prepare your D1 migration" description="Review the generated SQL, CSV data, mappings, and warnings. Nothing is deployed automatically." />
      <section className="panel export-readiness-checklist">
        <div className="section-heading">
          <div><span className="eyebrow">MIGRATION READINESS · {readiness.score}/100</span><h2>Export readiness checklist</h2></div>
          <button className="text-link" onClick={() => onNavigate("readiness")}>Open full dashboard →</button>
        </div>
        <div className="export-checklist-items">
          {readiness.checklist.map((item) => (
            <div className={`export-checklist-item checklist-${item.state}`} key={item.id}>
              <span>{item.state === "done" ? "✓" : item.state === "blocked" ? "!" : "○"}</span>
              <div><strong>{item.label}</strong><small>{item.detail}</small></div>
            </div>
          ))}
        </div>
      </section>
      {migration.errors.length > 0 && <div className="alert alert-error validation-alert"><div><strong>Fix these schema issues before export</strong>{migration.errors.map((error) => <p key={error}>{error}</p>)}</div></div>}
      <div className="export-layout">
        <section className="panel package-panel">
          <div className="section-heading"><div><span className="eyebrow">PACKAGE CONTENTS</span><h2>sheet2d1-migration.zip</h2><p>{tables.length} tables · {formatNumber(tables.reduce((sum, table) => sum + table.rows.length, 0))} rows · {fileList.length} files</p></div><div className="zip-icon">ZIP</div></div>
          <div className="package-file-list">
            {fileList.map((path) => (
              <div className="package-file" key={path}>
                <span className={`file-type-icon ${path.endsWith(".sql") ? "sql" : path.endsWith(".csv") ? "csv" : path.endsWith(".json") ? "json" : "doc"}`}>{path.split(".").pop().toUpperCase()}</span>
                <span>{path}</span><span className="file-check">✓</span>
              </div>
            ))}
          </div>
          <div className="export-includes"><span>✓ schema.sql</span><span>✓ import.sql</span><span>✓ worksheet CSVs</span><span>✓ mapping & guide</span><span>✓ review warnings</span></div>
        </section>
        <section className="panel export-summary">
          <span className="eyebrow">BEFORE YOU DOWNLOAD</span>
          <h2>Review and approve</h2>
          <p>Check that table names, keys, data types, and any approved relationships reflect your intentions.</p>
          <div className="review-summary-row"><span>Worksheets / tables</span><strong>{tables.length}</strong></div>
          <div className="review-summary-row"><span>Approved relationships</span><strong>{Object.values(decisions).filter(isRelationshipApproved).length}</strong></div>
          <div className="review-summary-row"><span>Warnings to review</span><strong className={migration.files ? "" : "quality-warn"}>{migration.errors.length ? "Schema errors" : "See warnings.md"}</strong></div>
          <button className="text-link" onClick={() => onNavigate("designer")}>← Back to database designer</button>
        </section>
      </div>
      {migration.files && (
        <details className="panel sql-preview">
          <summary><span><span className="eyebrow">SCHEMA PREVIEW</span><strong>Inspect generated schema.sql</strong></span><span className="preview-toggle">Show preview <b>＋</b></span></summary>
          <pre>{migration.files.get("schema.sql")}</pre>
        </details>
      )}
      <section className="approval-panel">
        <label className="approval-check">
          <input type="checkbox" checked={reviewed} onChange={(event) => onReviewed(event.target.checked)} disabled={migration.errors.length > 0} />
          <span className="custom-check">{reviewed ? "✓" : ""}</span>
          <span><strong>I reviewed this migration package</strong><small>I understand the included warnings and will verify the generated files before running them.</small></span>
        </label>
        <button className="button button-primary download-button" disabled={!reviewed || migration.errors.length > 0 || exporting} onClick={onDownload}>
          {exporting ? <><span className="spinner" /> Building ZIP…</> : <><span aria-hidden="true">↓</span> Download migration ZIP</>}
        </button>
      </section>
      {exportErrors.length > 0 && <div className="alert alert-error" role="alert"><div><strong>Export not ready</strong>{exportErrors.map((error) => <p key={error}>{error}</p>)}</div></div>}
      <div className="export-safety"><span>⌑</span> This package contains only CREATE TABLE and INSERT statements. It does not contain destructive SQL or deploy anything to Cloudflare.</div>
    </>
  );
}

function EmptyWorkflow({ title, description, onNavigate }) {
  return (
    <div className="empty-workflow panel">
      <span className="empty-icon">▦</span>
      <span className="eyebrow">GET STARTED</span>
      <h2>{title}</h2>
      <p>{description}</p>
      <button className="button button-primary" onClick={onNavigate}>Upload Excel files <span>→</span></button>
    </div>
  );
}

export default App;
