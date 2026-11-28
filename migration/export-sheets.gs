// =====================================================================
// BloodGasTrack — ส่งออกข้อมูลจาก Google Sheets (อ่านอย่างเดียว) สำหรับย้ายไป Postgres
// ใช้กับ Apps Script แบบ standalone "โปรเจกต์ใหม่ที่ไม่ deploy เป็นเว็บ" เจ้าของรันเองเท่านั้น
// ไม่ใช่ส่วนของเว็บแอปเดิม: ห้ามวางไว้ใน Code.js และห้ามเพิ่มเป็นฟังก์ชันสาธารณะของเว็บแอป
//
// วิธีใช้ (เจ้าของทำเอง):
//  1) สร้างโปรเจกต์ Apps Script ใหม่ (ไม่ผูกกับชีต ไม่ deploy) แล้ววางไฟล์นี้
//  2) Project Settings > Script properties: เพิ่ม SPREADSHEET_ID = รหัสของชีตระบบ (ID อยู่ใน URL ของชีต ห้ามส่งในแชทหรือใส่ในไฟล์นี้)
//  3) เลือกฟังก์ชัน exportSheetsToPrivateDrive แล้วกด Run (ครั้งแรก Google จะขออนุญาตอ่านชีตและสร้างไฟล์ใน Drive ของเจ้าของ)
//  4) ได้โฟลเดอร์ใหม่ bloodgas-export-<เวลา> ใน My Drive ของเจ้าของ (เป็นส่วนตัว ไม่แชร์) → ดาวน์โหลดลงเครื่องตัวเองไปไว้ที่ migration/exports/
//     (โฟลเดอร์นี้อยู่ใน .gitignore) → ห้ามส่งในแชท ห้ามใส่โฟลเดอร์ที่แชร์ ห้ามขึ้น repo → ลบหลังพ้นช่วงย้อนกลับ
//
// สิ่งที่สคริปต์ทำ: อ่านชีต Records, Logs, Users, Wards → สร้างไฟล์ JSON ใหม่ใน Drive ส่วนตัวของเจ้าของ เท่านั้น
// สิ่งที่สคริปต์ไม่ทำ: ไม่แก้ชีต ไม่เรียกเครือข่ายหรืออีเมล ไม่แชร์ไฟล์ ไม่ส่งออกคอลัมน์ Password ของชีต Users
// เวลาและวันที่ส่งออกเป็นค่าจริงแบบ ISO (UTC) พร้อมบอกเวลาประจำชีต ไม่จัดรูปแบบด้วยเวลาของโปรเจกต์นี้
// (เวลาของโปรเจกต์ standalone อาจไม่ใช่ Asia/Bangkok จึงห้ามใช้ตัวอ่านวัน/เวลาแบบท้องถิ่น)
// =====================================================================

const EXPORT_SHEET_NAMES_ = ['Records', 'Logs', 'Users', 'Wards'];
// ระบบเดิมอ่านรหัสผ่านจากคอลัมน์ B (index 1) ของชีต Users (Code.js: rows[i][1]) จึงตัดคอลัมน์นี้ตามตำแหน่งเสมอ
// และตัดคอลัมน์อื่นที่ชื่อหัวมีคำว่า password ด้วย
const USERS_PASSWORD_COLUMN_INDEX_ = 1;

function exportSheetsToPrivateDrive() {
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!spreadsheetId) {
    throw new Error('ยังไม่ได้ตั้ง Script property ชื่อ SPREADSHEET_ID (Project Settings > Script properties)');
  }
  const exportedAt = new Date().toISOString();
  const data = buildExport_(SpreadsheetApp.openById(spreadsheetId), exportedAt);

  // โฟลเดอร์ใหม่ใน My Drive ของเจ้าของ: ไฟล์ใหม่เป็นส่วนตัวโดยปริยาย ไม่มีการตั้งแชร์
  const folder = DriveApp.createFolder('bloodgas-export-' + exportedAt.replace(/[:.]/g, '-'));
  const manifest = {
    exportedAt: data.exportedAt,
    spreadsheetTimeZone: data.spreadsheetTimeZone,
    missingSheets: data.missingSheets,
    otherSheetsIgnored: data.otherSheetsIgnored,
    droppedColumns: data.droppedColumns,
    sheets: {},
  };
  Object.keys(data.sheets).forEach(function (name) {
    const sheet = data.sheets[name];
    manifest.sheets[name] = { rowCount: sheet.rowCount, columnCount: sheet.columnCount };
    folder.createFile(
      name.toLowerCase() + '.json',
      JSON.stringify({ sheet: name, exportedAt: data.exportedAt, spreadsheetTimeZone: data.spreadsheetTimeZone, data: sheet }),
      MimeType.PLAIN_TEXT
    );
  });
  folder.createFile('manifest.json', JSON.stringify(manifest, null, 2), MimeType.PLAIN_TEXT);
  Logger.log('ส่งออกเสร็จ: ' + Object.keys(manifest.sheets).map(function (n) { return n + ' ' + manifest.sheets[n].rowCount + ' แถว'; }).join(', '));
}

// ฟังก์ชันล้วน (ไม่แตะ Drive): อ่านชีตแล้วคืนอ็อบเจ็กต์ที่พร้อมแปลงเป็น JSON
// แต่ละชีต: values (ค่าดิบ) displayValues (ค่าที่แสดง) formulas (สูตร) numberFormats (รูปแบบตัวเลข) valueTypes (ชนิดของค่าดิบ)
// ทุกอาร์เรย์เป็นตาราง 2 มิติที่ index 0 = แถว 1 ของชีต (แถวหัวคอลัมน์) จึงได้เลขแถวในชีต = index + 1
function buildExport_(ss, exportedAt) {
  const out = {
    exportedAt: exportedAt,
    spreadsheetTimeZone: ss.getSpreadsheetTimeZone(),
    missingSheets: [],
    otherSheetsIgnored: [],
    droppedColumns: {},
    sheets: {},
  };
  ss.getSheets().forEach(function (sheet) {
    const name = sheet.getName();
    if (EXPORT_SHEET_NAMES_.indexOf(name) === -1) out.otherSheetsIgnored.push(name);
  });
  EXPORT_SHEET_NAMES_.forEach(function (name) {
    const sheet = ss.getSheetByName(name);
    if (!sheet) {
      out.missingSheets.push(name);
      return;
    }
    out.sheets[name] = exportSheet_(sheet, name === 'Users' ? out.droppedColumns : null);
  });
  return out;
}

function exportSheet_(sheet, droppedForUsers) {
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  if (lastRow < 1 || lastColumn < 1) {
    return { rowCount: 0, columnCount: 0, headers: [], values: [], displayValues: [], formulas: [], numberFormats: [], valueTypes: [] };
  }
  const range = sheet.getRange(1, 1, lastRow, lastColumn);
  const values = range.getValues();
  const displayValues = range.getDisplayValues();
  const formulas = range.getFormulas();
  const numberFormats = range.getNumberFormats();
  let headers = values[0].map(headerText_);

  let keep = headers.map(function (_, i) { return i; });
  if (droppedForUsers) {
    const dropped = [];
    keep = keep.filter(function (i) {
      const isPassword = i === USERS_PASSWORD_COLUMN_INDEX_ || /password/i.test(headers[i]);
      if (isPassword) dropped.push({ column: i + 1, header: headers[i] });
      return !isPassword;
    });
    droppedForUsers.Users = dropped; // บอกแค่ตำแหน่งกับหัวคอลัมน์ที่ตัด ไม่มีค่าในเซลล์
  }
  const only = function (rows) {
    return rows.map(function (row) { return keep.map(function (i) { return row[i]; }); });
  };

  const keptValues = only(values);
  headers = keep.map(function (i) { return headers[i]; });
  return {
    rowCount: lastRow,
    columnCount: keep.length,
    headers: headers,
    values: keptValues.map(function (row) { return row.map(jsonValue_); }),
    displayValues: only(displayValues),
    formulas: only(formulas),
    numberFormats: only(numberFormats),
    valueTypes: keptValues.map(function (row) { return row.map(valueType_); }),
  };
}

function isDate_(v) {
  return Object.prototype.toString.call(v) === '[object Date]';
}

function headerText_(v) {
  return isDate_(v) ? jsonValue_(v) : String(v).trim();
}

// วันที่/เวลา → ISO (UTC) จากค่าจริง ไม่ผ่านเวลาท้องถิ่นของโปรเจกต์
function jsonValue_(v) {
  if (isDate_(v)) return isNaN(v.getTime()) ? 'INVALID_DATE' : v.toISOString();
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
  return String(v);
}

function valueType_(v) {
  if (isDate_(v)) return 'date';
  if (v === '' || v === null || v === undefined) return 'empty';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'boolean';
  return 'string';
}
