import React from "react";

function severityClass(severity) {
  return `warning-${severity}`;
}

function ReadinessDashboard({ readiness, onNavigate }) {
  const { metrics, points, warnings, recommendations, checklist } = readiness;
  const scoreColor =
    readiness.score >= 80 ? "#42c998" : readiness.score >= 55 ? "#e4b45f" : "#ee7e88";
  const warningCount = warnings.filter((warning) => warning.severity === "critical" || warning.severity === "high").length;
  const hasTables = metrics.tables > 0;
  const isBlocked = !hasTables || readiness.schemaErrors.length > 0;

  return (
    <>
      <div className="page-intro readiness-intro">
        <div>
          <span className="eyebrow">MIGRATION HEALTH CHECK</span>
          <h2>{hasTables ? "Migration readiness" : "Start with a workbook"}</h2>
          <p>Review quality findings and schema checks before exporting. The score is a guide, not a guarantee of data correctness.</p>
        </div>
        <button className="button button-primary" onClick={() => onNavigate("export")}>
          Open migration export <span aria-hidden="true">→</span>
        </button>
      </div>

      <section className="panel readiness-hero">
        <div
          className="readiness-ring"
          style={{ "--readiness-color": scoreColor, "--readiness-angle": `${readiness.score * 3.6}deg` }}
          role="img"
          aria-label={`${readiness.score} out of 100 readiness score`}
        >
          <div><strong>{readiness.score}</strong><small>of 100</small></div>
        </div>
        <div className="readiness-overview">
          <span className={`readiness-status ${readiness.readyToExport ? "status-ready" : isBlocked ? "status-blocked" : "status-review"}`}>
            {readiness.readyToExport ? "READY TO EXPORT" : isBlocked ? "ACTION REQUIRED" : "REVIEW IN PROGRESS"}
          </span>
          <h3>{readiness.readyToExport ? "Migration package reviewed" : !hasTables ? "Upload a spreadsheet to begin analysis" : "A few checks need your attention"}</h3>
          <p>
            {readiness.schemaErrors.length
              ? `${readiness.schemaErrors.length} blocking schema issue(s) must be resolved before exporting.`
              : !hasTables
                ? "No workbook data is available yet. Upload .xlsx or .xls files to calculate data quality and schema readiness locally."
                : "Resolve or review the items below. Missing and duplicate data is never changed automatically."}
          </p>
          <div className="readiness-point-breakdown">
            <span>Schema <strong>{points.schema}/40</strong></span>
            <span>Primary keys <strong>{points.keys}/25</strong></span>
            <span>Data quality <strong>{points.dataQuality}/20</strong></span>
            <span>Relationships <strong>{points.relationships}/15</strong></span>
          </div>
        </div>
        <div className="readiness-score-note">
          <strong>{warningCount} critical/high warning{warningCount === 1 ? "" : "s"}</strong>
          <small>Blocking schema errors prevent export regardless of score.</small>
        </div>
      </section>

      <div className="readiness-metrics">
        <div className="readiness-metric"><span>Tables</span><strong>{metrics.tables}</strong></div>
        <div className="readiness-metric"><span>Records</span><strong>{metrics.records.toLocaleString()}</strong></div>
        <div className="readiness-metric"><span>Missing cells</span><strong className={metrics.missingCells ? "metric-warn" : ""}>{metrics.missingCells.toLocaleString()} <small>{metrics.missingPercentage}%</small></strong></div>
        <div className="readiness-metric"><span>Duplicate records</span><strong className={metrics.duplicateRecords ? "metric-warn" : ""}>{metrics.duplicateRecords.toLocaleString()}</strong></div>
        <div className="readiness-metric"><span>Mixed-type columns</span><strong className={metrics.inconsistentColumns ? "metric-warn" : ""}>{metrics.inconsistentColumns}</strong></div>
      </div>

      <div className="readiness-content-grid">
        <section className="panel readiness-warnings">
          <div className="section-heading">
            <div><span className="eyebrow">PRIORITIZED FINDINGS</span><h2>Critical warnings</h2></div>
            <span className="subtle-count">{warnings.length} finding{warnings.length === 1 ? "" : "s"}</span>
          </div>
          {warnings.length === 0 ? (
            <div className="readiness-empty"><span>✓</span><strong>No migration warnings</strong><small>Current schema and data checks found no issues.</small></div>
          ) : (
            <div className="readiness-warning-list">
              {warnings.slice(0, 10).map((warning) => (
                <article className={`readiness-warning ${severityClass(warning.severity)}`} key={warning.id}>
                  <span className="warning-severity">{warning.severity}</span>
                  <p>{warning.message}</p>
                </article>
              ))}
              {warnings.length > 10 && <small className="warning-overflow">Showing 10 of {warnings.length} findings. See Data Analysis and warnings.md for full details.</small>}
            </div>
          )}
        </section>

        <section className="panel readiness-checklist">
          <div className="section-heading">
            <div><span className="eyebrow">EXPORT CHECKLIST</span><h2>Before you migrate</h2></div>
          </div>
          <div className="checklist-items">
            {checklist.map((item) => (
              <button
                type="button"
                className={`readiness-checklist-item checklist-${item.state}`}
                key={item.id}
                onClick={() => onNavigate(item.page)}
              >
                <span className="checklist-icon">{item.state === "done" ? "✓" : item.state === "blocked" ? "!" : "○"}</span>
                <span><strong>{item.label}</strong><small>{item.detail}</small></span>
                <span className="checklist-arrow" aria-hidden="true">→</span>
              </button>
            ))}
          </div>
        </section>
      </div>

      <section className="panel readiness-recommendations">
        <div className="section-heading">
          <div><span className="eyebrow">SAFE NEXT STEPS</span><h2>Data quality recommendations</h2></div>
          <span className="subtle-count">{recommendations.length} recommendation{recommendations.length === 1 ? "" : "s"}</span>
        </div>
        {recommendations.length === 0 ? (
          <p className="muted-copy">No data-quality actions are suggested. Verify the source data and schema before migration.</p>
        ) : (
          <div className="readiness-recommendation-grid">
            {recommendations.slice(0, 8).map((recommendation) => (
              <article className="readiness-recommendation" key={recommendation.id}>
                <div><strong>{recommendation.title}</strong><p>{recommendation.detail}</p></div>
                <button className="text-link" onClick={() => onNavigate(recommendation.page)}>Review <span aria-hidden="true">→</span></button>
              </article>
            ))}
            {recommendations.length > 8 && (
              <p className="warning-overflow">Showing 8 of {recommendations.length} recommendations. The complete findings remain available in the analysis and export views.</p>
            )}
          </div>
        )}
      </section>
      <p className="readiness-method-note">
        Score weights: schema validation 40, primary-key coverage 25, data quality 20, and relationship review 15. Explicitly rejected suggestions count as reviewed. Export approval remains a separate required step.
      </p>
    </>
  );
}

export default ReadinessDashboard;
