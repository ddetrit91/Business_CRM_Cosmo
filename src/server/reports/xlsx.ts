import { crc32, deflateRawSync } from "node:zlib";
import { startOfDay } from "../dates";

/** day — «2026-12-23», moment — точное время. Пустое значение оставляет ячейку пустой. */
type Kind = "text" | "number" | "day" | "moment";
export type Cell = string | number | Date | null;
/** `total` добавляет под столбцом сумму формулой. */
export type Column = { title: string; kind?: Kind; width?: number; total?: boolean };
export type Sheet = { name: string; title: string; columns: Column[]; rows: Cell[][] };

const STYLE = { title: 1, header: 2, text: 3, number: 4, day: 5, moment: 6, totalText: 7, totalNumber: 8, headerNumber: 9 };
const WIDTH: Record<Kind, number> = { text: 30, number: 18, day: 14, moment: 19 };
const HEADER_ROW = 2;
const DAY = 86_400_000;
/** 1 января 1970 года в счёте дней Excel. */
const EPOCH = 25_569;
/** Сдвиг Ташкента: в ячейке нет часового пояса, поэтому пишем местное время. */
const OFFSET = Date.parse("1970-01-01T00:00:00Z") - startOfDay("1970-01-01").getTime();

// Управляющие символы в XML запрещены: с ними Excel не откроет файл.
const escape = (text: string) =>
  text
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** 0 → A, 26 → AA. */
export function columnName(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26));
  return index < 26 ? letter : columnName(Math.floor(index / 26) - 1) + letter;
}

const textCell = (ref: string, text: string, style: number) => `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escape(text)}</t></is></c>`;

function toCell(ref: string, value: Cell, kind: Kind) {
  if (value === null || value === "") return "";
  // Текст всегда остаётся текстом: «=1+1» в имени клиента не станет формулой.
  if (kind === "text") return textCell(ref, String(value), STYLE.text);
  if (kind === "number") return `<c r="${ref}" s="${STYLE.number}"><v>${Number(value)}</v></c>`;
  const time = value instanceof Date ? value.getTime() + OFFSET : Date.parse(`${value}T00:00:00Z`);
  return `<c r="${ref}" s="${STYLE[kind]}"><v>${(kind === "day" ? Math.floor(time / DAY) : time / DAY) + EPOCH}</v></c>`;
}

function sheetXml({ title, columns, rows }: Sheet, totalLabel: string) {
  const last = HEADER_ROW + rows.length;
  const row = (number: number, cells: string[]) => `<row r="${number}">${cells.join("")}</row>`;
  const total = (column: Column, index: number) => {
    const name = columnName(index);
    if (index === 0) return textCell(`${name}${last + 1}`, totalLabel, STYLE.totalText);
    if (!column.total) return textCell(`${name}${last + 1}`, "", STYLE.totalText);
    const value = rows.reduce((sum, cells) => sum + Number(cells[index] ?? 0), 0);
    return `<c r="${name}${last + 1}" s="${STYLE.totalNumber}"><f>SUM(${name}${HEADER_ROW + 1}:${name}${last})</f><v>${value}</v></c>`;
  };
  const hasTotal = rows.length > 0 && columns.some((column) => column.total);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${HEADER_ROW}" topLeftCell="A${HEADER_ROW + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns
    .map(({ kind = "text", width = WIDTH[kind] }, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
    .join("")}</cols><sheetData>${row(1, [textCell("A1", title, STYLE.title)])}${row(
    HEADER_ROW,
    columns.map((column, index) => textCell(`${columnName(index)}${HEADER_ROW}`, column.title, column.kind === "number" ? STYLE.headerNumber : STYLE.header)),
  )}${rows.map((cells, at) => row(HEADER_ROW + 1 + at, columns.map(({ kind = "text" }, index) => toCell(`${columnName(index)}${HEADER_ROW + 1 + at}`, cells[index] ?? null, kind)))).join("")}${
    hasTotal ? row(last + 1, columns.map(total)) : ""
  }</sheetData><autoFilter ref="A${HEADER_ROW}:${columnName(columns.length - 1)}${last}"/></worksheet>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/><numFmt numFmtId="165" formatCode="dd\\.mm\\.yyyy\\ hh:mm"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFE6F2"/></patternFill></fill></fills><borders count="2"><border/><border><left/><right/><top style="thin"/><bottom/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="10"><xf/><xf fontId="1" applyFont="1"/><xf fontId="2" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="49" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="3" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf><xf numFmtId="164" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf><xf numFmtId="165" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf><xf fontId="2" borderId="1" applyFont="1" applyBorder="1"/><xf numFmtId="3" fontId="2" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1"/><xf fontId="2" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>`;

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

/** Файл .xlsx — это ZIP с несколькими XML. Для простых таблиц отдельная библиотека не нужна. */
export function buildWorkbook(sheets: Sheet[], totalLabel: string) {
  const numbered = sheets.map((sheet, index) => ({ sheet, id: index + 1 }));
  return zip([
    ["[Content_Types].xml", `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>${numbered.map(({ id }) => `<Override PartName="/xl/worksheets/sheet${id}.xml" ContentType="${TYPE}.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${numbered.map(({ sheet, id }) => `<sheet name="${escape(sheet.name.replace(/[[\]:*?/\\]/g, " ").slice(0, 31))}" sheetId="${id}" r:id="rId${id}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${numbered.map(({ id }) => `<Relationship Id="rId${id}" Type="${REL}/worksheet" Target="worksheets/sheet${id}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", STYLES],
    ...numbered.map(({ sheet, id }): [string, string] => [`xl/worksheets/sheet${id}.xml`, sheetXml(sheet, totalLabel)]),
  ]);
}

/** 1 января 1980 года: дата внутри архива обязательна, но никому не нужна. */
const DOS_DATE = 0x21;
const DEFLATE = 8;

function zip(files: [name: string, text: string][]) {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of files) {
    const path = Buffer.from(name);
    const data = Buffer.from(text);
    const packed = deflateRawSync(data);
    // Общая часть заголовка файла и записи в оглавлении.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(DEFLATE, 4);
    common.writeUInt16LE(DOS_DATE, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(path.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04"), common, path, packed]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.concat([Buffer.from("PK\x01\x02"), Buffer.from([20, 0]), common, tail, path]));
    parts.push(local);
    offset += local.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(index.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, index, Buffer.from("PK\x05\x06"), end]);
}
