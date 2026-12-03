import react from "react";
import React, { useState } from "react";
import * as XLSX from "xlsx";

export default function App() {
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleFiles(event) {
    const selectedFiles = Array.from(event.target.files || []);

    setError("");
    setFiles([]);
    setLoading(true);

    try {
      const results = [];

      for (const file of selectedFiles) {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: "array" });

        const sheets = workbook.SheetNames.map((sheetName) => {
          const worksheet = workbook.Sheets[sheetName];
          const rows = XLSX.utils.sheet_to_json(worksheet, {
            defval: null,
          });

          return {
            name: sheetName,
            rowCount: rows.length,
            columns: rows.length > 0 ? Object.keys(rows[0]) : [],
            sample: rows.slice(0, 3),
          };
        });

        results.push({
          name: file.name,
          sheets,
        });
      }

      setFiles(results);
    } catch (err) {
      console.error(err);
      setError("Something went wrong while reading the Excel files.");
    } finally {
      setLoading(false);
      event.target.value = "";
    }
  }

  const totalSheets = files.reduce(
    (total, file) => total + file.sheets.length,
    0
  );

  const totalRows = files.reduce(
    (total, file) =>
      total +
      file.sheets.reduce((sum, sheet) => sum + sheet.rowCount, 0),
    0
  );

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">S</div>
          <span>Sheet2D1</span>
        </div>
        <span className="version">MIGRATION PLANNER</span>
      </header>

      <main className="main">
        <section className="intro">
          <span className="eyebrow">EXCEL TO CLOUDFLARE D1</span>
          <h1>Turn spreadsheets into a database.</h1>
          <p>
            Upload your Excel files. Sheet2D1 will inspect the data,
            identify possible relationships, and help prepare a database
            migration.
          </p>
        </section>

        <section className="upload-card">
          <div className="upload-icon">↑</div>
          <h2>Upload your spreadsheets</h2>
          <p>
            Select one or multiple Excel workbooks to get started.
          </p>

          <label className="upload-button">
            Choose Excel Files
            <input
              type="file"
              accept=".xlsx,.xls"
              multiple
              onChange={handleFiles}
            />
          </label>

          <span className="file-note">Supported formats: .xlsx and .xls</span>
        </section>

        {loading && <p className="status">Reading your spreadsheets...</p>}

        {error && <p className="error">{error}</p>}

        {files.length > 0 && (
          <section className="results">
            <div className="results-heading">
              <div>
                <span className="eyebrow">UPLOAD COMPLETE</span>
                <h2>Your spreadsheets</h2>
              </div>
              <span className="file-count">{files.length} files</span>
            </div>

            <div className="stats">
              <div className="stat">
                <span>Files</span>
                <strong>{files.length}</strong>
              </div>
              <div className="stat">
                <span>Sheets</span>
                <strong>{totalSheets}</strong>
              </div>
              <div className="stat">
                <span>Total rows</span>
                <strong>{totalRows.toLocaleString()}</strong>
              </div>
            </div>

            {files.map((file, fileIndex) => (
              <div className="file-card" key={fileIndex}>
                <h3>📄 {file.name}</h3>

                {file.sheets.map((sheet, sheetIndex) => (
                  <div className="sheet" key={sheetIndex}>
                    <div className="sheet-heading">
                      <strong>{sheet.name}</strong>
                      <span>{sheet.rowCount} rows</span>
                    </div>

                    <p>
                      {sheet.columns.length > 0
                        ? sheet.columns.join(" · ")
                        : "No column headers or data detected."}
                    </p>
                  </div>
                ))}
              </div>
            ))}
          </section>
        )}
      </main>
    </div>
  );
}
