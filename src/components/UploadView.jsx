export default function UploadView({ workbooks, isParsing, errors, onFiles, onRemoveWorkbook }) {
  return (
    <div>
      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>Upload Excel workbooks</h2>
            <p>Add one or more .xlsx or .xls files. Everything is read locally in your browser.</p>
          </div>
        </div>
        <div
          className={`dropzone ${isParsing ? "dropzone-busy" : ""}`}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            onFiles(event.dataTransfer.files);
          }}
        >
          <div className="dropzone-icon">↑</div>
          <p className="dropzone-title">Drag and drop your Excel files here</p>
          <p className="dropzone-hint">or choose files from your computer</p>
          <label className="primary-button upload-label">
            {isParsing ? "Reading files..." : "Choose Excel Files"}
            <input
              type="file"
              accept=".xlsx,.xls"
              multiple
              disabled={isParsing}
              onChange={(event) => {
                onFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </label>
        </div>
        {errors.length > 0 && (
          <div className="issue-stack">
            {errors.map((error, index) => (
              <div key={index} className="warning-box">⚠ {error}</div>
            ))}
          </div>
        )}
      </section>

      {workbooks.length > 0 && (
        <section className="content-section">
          <div className="section-heading">
            <div>
              <h2>Uploaded workbooks</h2>
              <p>Each worksheet becomes a candidate table in the designer.</p>
            </div>
          </div>
          <div className="workbook-list">
            {workbooks.map((workbook) => (
              <div key={workbook.id} className="workbook-card">
                <div className="workbook-head">
                  <div>
                    <h3>📄 {workbook.name}</h3>
                    <p className="muted">{workbook.sheets.length} worksheet(s)</p>
                  </div>
                  <button className="danger-button" onClick={() => onRemoveWorkbook(workbook.id)}>
                    Remove
                  </button>
                </div>
                <div className="sheet-grid">
                  {workbook.sheets.map((sheet) => (
                    <div key={sheet.id} className="sheet-card">
                      <strong>{sheet.name}</strong>
                      <span className="pill">{sheet.rows.length.toLocaleString()} rows</span>
                      <p className="muted">
                        {sheet.columns.length > 0 ? sheet.columns.join(", ") : "No column headers detected."}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
