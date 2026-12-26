export interface XlsxSheet {
  name: string;
  head: string[];
  rows: (string | number)[][];
  footerRows?: number;
  widths?: number[];
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(u8: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ u8[i]) & 0xff];
  return (c ^ 0xffffffff) >>> 0;
}

function zipStore(files: { name: string; data: string | Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const entries = files.map((f) => {
    const name = enc.encode(f.name);
    const data = f.data instanceof Uint8Array ? f.data : enc.encode(String(f.data));
    return { name, data, crc: crc32(data) };
  });
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  entries.forEach((e) => {
    const local = new Uint8Array(30 + e.name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x0021, true);
    lv.setUint32(14, e.crc, true);
    lv.setUint32(18, e.data.length, true);
    lv.setUint32(22, e.data.length, true);
    lv.setUint16(26, e.name.length, true);
    lv.setUint16(28, 0, true);
    local.set(e.name, 30);
    parts.push(local, e.data);
    const cd = new Uint8Array(46 + e.name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x0021, true);
    cv.setUint32(16, e.crc, true);
    cv.setUint32(20, e.data.length, true);
    cv.setUint32(24, e.data.length, true);
    cv.setUint16(28, e.name.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(e.name, 46);
    central.push(cd);
    offset += local.length + e.data.length;
  });
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = new Uint8Array(offset + cdSize + 22);
  let pos = 0;
  parts.forEach((x) => {
    all.set(x, pos);
    pos += x.length;
  });
  central.forEach((x) => {
    all.set(x, pos);
    pos += x.length;
  });
  all.set(eocd, pos);
  return all;
}

function xmlEsc(v: unknown): string {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colName(n: number): string {
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** 文本单元格防公式注入：以 = + - @ 开头时前置单引号按纯文本保存 */
function safeCellText(v: unknown): string {
  const s = String(v == null ? '' : v);
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}

function sheetXml(sheet: XlsxSheet): string {
  const head = sheet.head.length ? sheet.head : [''];
  const rows = sheet.rows ?? [];
  const colCount = head.length;
  const defaultWidths = [12, 10, 13, 13, 18, 20, 20, 10, 14, 10, 10, 18, 10, 24];
  const widths = sheet.widths ?? [];
  let cols = '<cols>';
  for (let i = 0; i < colCount; i++) {
    const w = widths[i] ?? defaultWidths[i] ?? 14;
    cols += `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
  }
  cols += '</cols>';
  const all: (string | number)[][] = [head, ...rows];
  const footerRows = Math.max(0, Number(sheet.footerRows) || 0);
  const dataEnd = Math.max(1, all.length - footerRows);
  let xml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<dimension ref="A1:${colName(colCount)}${all.length}"/>` +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<sheetFormatPr defaultRowHeight="18"/>${cols}<sheetData>`;
  all.forEach((r, ri) => {
    const isFooter = footerRows > 0 && ri >= dataEnd;
    xml += `<row r="${ri + 1}"${ri === 0 ? ' ht="22" customHeight="1"' : isFooter ? ' ht="20" customHeight="1"' : ''}>`;
    for (let ci = 0; ci < colCount; ci++) {
      const v = r[ci];
      const ref = `${colName(ci + 1)}${ri + 1}`;
      const st = ri === 0 ? ' s="1"' : isFooter ? ' s="2"' : '';
      if (typeof v === 'number' && Number.isFinite(v)) {
        xml += `<c r="${ref}"${st}><v>${v}</v></c>`;
      } else {
        xml += `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${xmlEsc(safeCellText(v))}</t></is></c>`;
      }
    }
    xml += '</row>';
  });
  xml += `</sheetData><autoFilter ref="A1:${colName(colCount)}${dataEnd}"/></worksheet>`;
  return xml;
}

export function safeFileName(s: string): string {
  return String(s).replace(/[\\/:*?"<>|]/g, '_');
}

export function safeSheetName(s: string): string {
  return (
    String(s || 'Sheet')
      .replace(/[\\/?*[\]:]/g, ' ')
      .trim()
      .slice(0, 31) || 'Sheet'
  );
}

/** 生成多 Sheet XLSX（ZIP Store，无第三方依赖） */
export function buildXlsx(sheets: XlsxSheet[]): Uint8Array {
  const list: XlsxSheet[] =
    Array.isArray(sheets) && sheets.length ? sheets : [{ name: 'Sheet1', head: [''], rows: [] }];
  const files: { name: string; data: string | Uint8Array }[] = [];
  const overrides = list
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('');
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    overrides +
    '</Types>';
  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';
  const sheetTags = list
    .map(
      (s, i) =>
        `<sheet name="${xmlEsc(safeSheetName(s.name))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join('');
  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets>${sheetTags}</sheets></workbook>`;
  const wbRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    list
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join('') +
    `<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    '</Relationships>';
  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2"><font><sz val="11"/><color rgb="FF243B3F"/><name val="等线"/></font><font><b/><sz val="11"/><color rgb="FF102A2D"/><name val="等线"/></font></fonts>' +
    '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7F6F2"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2FAF7"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>' +
    '</styleSheet>';
  files.push({ name: '[Content_Types].xml', data: contentTypes });
  files.push({ name: '_rels/.rels', data: rootRels });
  files.push({ name: 'xl/workbook.xml', data: workbook });
  files.push({ name: 'xl/_rels/workbook.xml.rels', data: wbRels });
  files.push({ name: 'xl/styles.xml', data: styles });
  list.forEach((s, i) =>
    files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) }),
  );
  return zipStore(files);
}

export function downloadXlsx(filename: string, sheets: XlsxSheet[]): void {
  const bytes = buildXlsx(sheets);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}