import * as XLSX from "xlsx";

let counter = 0;
function nextId(prefix) {
  counter += 1;
  return `${prefix}_${counter}_${Math.random().toString(36).slice(2, 8)}`;
}

function cleanHeaderName(raw, index) {
  const name = raw === null || raw === undefined ? "" : String(raw).trim();
  return name || `column_${index + 1}`;
}

function dedupeNames(names) {
  const seen = new Map();
  return names.map((name) => {
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    return count === 0 ? name : `${name}_${count + 1}`;
  });
}

function isEmptyCell(cell) {
  return cell === null || cell === undefined || String(cell).trim() === "";
}

export async function parseWorkbookFile(file) {
  const lowerName = file.name.toLowerCase();
  if (!lowerName.endsWith(".xlsx") && !lowerName.endsWith(".xls")) {
    throw new Error(`"${file.name}" is not an Excel file. Use .xlsx or .xls.`);
  }

  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw new Error(`"${file.name}" could not be read from your computer.`);
  }

  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: "array", cellDates: true });
  } catch {
    throw new Error(`"${file.name}" could not be opened as an Excel workbook.`);
  }

  const sheets = workbook.SheetNames.map((sheetName) => {
    const worksheet = workbook.Sheets[sheetName];
    let matrix = [];
    try {
      matrix = XLSX.utils.sheet_to_json(worksheet, {
        header: 1,
        defval: null,
        blankrows: false,
      });
    } catch {
      matrix = [];
    }

    const dataRows = matrix.filter((row) => row.some((cell) => !isEmptyCell(cell)));
    const headerRow = dataRows.length > 0 ? dataRows.shift() : [];
    const columns = dedupeNames(headerRow.map(cleanHeaderName));
    const rows = dataRows.map((row) =>
      columns.map((_, index) => {
        const value = row[index];
        return value === undefined ? null : value;
      })
    );

    return {
      id: nextId("sheet"),
      name: sheetName,
      columns,
      rows,
    };
  });

  return {
    id: nextId("wb"),
    name: file.name,
    sheets,
  };
}
