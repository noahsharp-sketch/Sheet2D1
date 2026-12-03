import { findSharedColumns, buildIssues } from "../lib/analysis.js";

export default function AnalysisView({ sheets, relationships }) {
  if (sheets.length === 0) {
    return (
      <section className="content-section">
        <h2>Data analysis</h2>
        <p className="empty-state">Upload workbooks first — the analysis runs automatically on your files.</p>
      </section>
    );
  }

  const sharedColumns = findSharedColumns(sheets);
  const issues = buildIssues(sheets, relationships);

  return (
    <div>
      {sheets.map((sheet) => (
        <section key={sheet.id} className="content-section">
          <div className="section-heading">
            <div>
              <h2>
                {sheet.workbookName} · {sheet.name}
              </h2>
              <p>
                {sheet.rows.length.toLocaleString()} rows · {sheet.columns.length} columns
              </p>
            </div>
          </div>

          <h3>Column profile</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Column</th>
                  <th>Detected type</th>
                  <th>Missing</th>
                  <th>Unique values</th>
                  <th>Possible key score</th>
                </tr>
              </thead>
              <tbody>
                {sheet.analysis.columnStats.map((stat) => (
                  <tr key={stat.name}>
                    <td>{stat.name}</td>
                    <td>
                      <span className="pill">{stat.type}</span>
                    </td>
                    <td>{stat.missing > 0 ? `${stat.missing} (${sheet.rows.length > 0 ? Math.round((stat.missing / sheet.rows.length) * 100) : 0}%)` : "—"}</td>
                    <td>{stat.uniqueCount.toLocaleString()}</td>
                    <td>{stat.pkScore > 0 ? `${stat.pkScore}/100` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {sheet.analysis.duplicateRowCount > 0 && (
            <div className="warning-box">
              ⚠ {sheet.analysis.duplicateRowCount} duplicate row(s) detected.
              {sheet.analysis.duplicateRowExamples.slice(0, 5).map((dup, index) => (
                <span key={index} className="muted"> (row {dup.firstRow} ≈ row {dup.duplicateRow})</span>
              ))}
            </div>
          )}

          {sheet.analysis.potentialKeys.length > 0 && (
            <p className="muted">
              Suggested primary key candidates: {sheet.analysis.potentialKeys.join(", ")}
            </p>
          )}
        </section>
      ))}

      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>Relationships between tables</h2>
            <p>Detected by matching id-like columns against candidate key columns across worksheets.</p>
          </div>
        </div>
        {relationships.length === 0 ? (
          <p className="empty-state">No cross-worksheet relationships detected yet.</p>
        ) : (
          <ul className="rel-list">
            {relationships.map((rel) => {
              const source = sheets.find((sheet) => sheet.id === rel.sourceSheetId);
              const target = sheets.find((sheet) => sheet.id === rel.targetSheetId);
              return (
                <li key={rel.id} className="rel-item">
                  <strong>
                    {source?.name}.{rel.sourceColumn}
                  </strong>
                  <span className="rel-arrow">→</span>
                  <strong>
                    {target?.name}.{rel.targetColumn}
                  </strong>
                  <span className="pill">{rel.coverage}% match</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {sharedColumns.length > 0 && (
        <section className="content-section">
          <h2>Columns shared across worksheets</h2>
          <ul className="rel-list">
            {sharedColumns.map((shared) => (
              <li key={shared.name} className="rel-item">
                <span className="pill">{shared.name}</span>
                <span className="muted">appears in {shared.locations.join(", ")}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="content-section">
        <h2>Potential design problems</h2>
        {issues.length === 0 ? (
          <p className="empty-state">No significant problems detected in the uploaded data.</p>
        ) : (
          <div className="issue-stack">
            {issues.slice(0, 40).map((issue, index) => (
              <div key={index} className="warning-box">
                ⚠ <strong>[{issue.severity.toUpperCase()}]</strong> {issue.message}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
