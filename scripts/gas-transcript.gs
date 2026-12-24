// 備份：Apps Script 專案「Ben LINE Gmail」的「逐字稿」檔案（2026-12-24 第 6 版）。整段貼回「逐字稿」檔案即可還原；「程式碼」不要動。
// LINE 小助理（Apps Script）— 會議逐字稿、報告、紀錄表、讀雲端檔案
try {
  API_.saveTranscript = saveTranscript_;
  API_.saveDoc = saveDoc_;
  API_.createLog = createLog_;
  API_.readFile = readFile_;
  API_.saveFile = saveFile_;
  API_.readTab = readTab_;
  API_.shareSheet = shareSheet_;
} catch (e) { Logger.log('請把這個檔案拖到「程式碼」下面'); }

function subFolder_(name) {
  var parent = folder_(), it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function saveTranscript_(title, text) {
  var doc = DocumentApp.create(String(title || '會議逐字稿').slice(0, 120));
  doc.getBody().setText(String(text || '').slice(0, 900000));
  doc.saveAndClose();
  DriveApp.getFileById(doc.getId()).moveTo(subFolder_('會議逐字稿'));
  return { id: doc.getId(), url: doc.getUrl(), name: doc.getName() };
}

function saveDoc_(title, text, folderName) {
  var doc = DocumentApp.create(String(title || '報告').slice(0, 120)), body = doc.getBody();
  var lines = String(text || '').slice(0, 900000).split('\n'), i = 0;
  var isRow = function (l) { return /^\s*\|.*\|\s*$/.test(l); };
  var clean = function (s) { return s.replace(/\*\*(.+?)\*\*/g, '$1'); };
  while (i < lines.length) {
    var l = lines[i];
    if (isRow(l)) {
      var rows = [];
      while (i < lines.length && isRow(lines[i])) {
        var cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map(function (c) { return c.trim(); });
        if (!cells.every(function (c) { return /^:?-{2,}:?$/.test(c); })) rows.push(cells);
        i++;
      }
      if (rows.length) {
        var w = Math.max.apply(null, rows.map(function (r) { return r.length; }));
        rows = rows.map(function (r) { while (r.length < w) r.push(''); return r; });
        var t = body.appendTable(rows);
        t.getRow(0).editAsText().setBold(true);
        for (var c = 0; c < w; c++) t.getRow(0).getCell(c).setBackgroundColor('#EEF2F1');
      }
      continue;
    }
    if (/^# /.test(l)) body.appendParagraph(clean(l.slice(2))).setHeading(DocumentApp.ParagraphHeading.HEADING1);
    else if (/^## /.test(l)) body.appendParagraph(clean(l.slice(3))).setHeading(DocumentApp.ParagraphHeading.HEADING2);
    else if (/^### /.test(l)) body.appendParagraph(clean(l.slice(4))).setHeading(DocumentApp.ParagraphHeading.HEADING3);
    else if (/^\s*[-・*] /.test(l)) body.appendListItem(clean(l.replace(/^\s*[-・*] /, ''))).setGlyphType(DocumentApp.GlyphType.BULLET);
    else if (/^\s*\d+[.、] /.test(l)) body.appendListItem(clean(l.replace(/^\s*\d+[.、] /, ''))).setGlyphType(DocumentApp.GlyphType.NUMBER);
    else body.appendParagraph(clean(l));
    i++;
  }
  if (body.getNumChildren() > 1 && body.getChild(0).getType() === DocumentApp.ElementType.PARAGRAPH && body.getChild(0).asParagraph().getText() === '') body.removeChild(body.getChild(0));
  doc.saveAndClose();
  DriveApp.getFileById(doc.getId()).moveTo(subFolder_(String(folderName || '報告')));
  return { id: doc.getId(), url: doc.getUrl(), name: doc.getName() };
}

function createLog_(title, headers) {
  var h = (headers && headers.length) ? headers : ['日期', '項目', '內容', '結果', '備註', '記錄人', '原始訊息', '記錄時間'];
  var ss = SpreadsheetApp.create('紀錄表｜' + String(title || '群組').slice(0, 80)), s = ss.getSheets()[0];
  s.setName('紀錄');
  s.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold').setBackground('#EEF2F1').setFontColor('#12524F');
  s.setFrozenRows(1);
  s.setColumnWidths(1, h.length, 140);
  s.getRange('A2:A').setNumberFormat('yyyy/MM/dd');
  DriveApp.getFileById(ss.getId()).moveTo(folder_());
  return info_(ss, s);
}

/* 有別人的群組裡新建的記帳表、紀錄表：直接把那張表設成「知道連結的人都能檢視」（Ben 12/24）。
   表要直接放在主資料夾裡小幫手才寫得進去（見「程式碼」的 open_），所以不搬家。
   只改：直接放在主資料夾、是 Google 試算表、10 分鐘內剛建好的；其他一律拒絕（Ben 自己的檔案不會被改）。 */
function shareSheet_(idOrUrl) {
  var id = String(idOrUrl || '').replace(/^.*\/d\/([\w-]{20,}).*$/, '$1');
  if (!/^[\w-]{20,}$/.test(id)) throw new Error('試算表連結格式不對');
  var file = DriveApp.getFileById(id), folderId = folder_().getId(), inside = false, parents = file.getParents();
  while (parents.hasNext()) if (parents.next().getId() === folderId) inside = true;
  if (!inside) throw new Error('不在小幫手的資料夾裡，不改權限');
  if (file.getMimeType() !== MimeType.GOOGLE_SHEETS) throw new Error('不是 Google 試算表，不改權限');
  if (Date.now() - file.getDateCreated().getTime() > 10 * 60 * 1000) throw new Error('不是剛建好的表，不改權限');
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return { id: id, shared: true };
}

function readFile_(idOrUrl, onlyShared) {
  var m = String(idOrUrl || '').match(/[-\w]{25,}/);
  if (!m) throw new Error('連結格式不對');
  var f;
  try { f = DriveApp.getFileById(m[0]); } catch (e) { throw new Error('NO_ACCESS'); }
  if (onlyShared) {
    var a = f.getSharingAccess();
    if (a !== DriveApp.Access.ANYONE && a !== DriveApp.Access.ANYONE_WITH_LINK) throw new Error('NOT_SHARED');
  }
  var mt = f.getMimeType(), name = f.getName();
  if (mt === MimeType.GOOGLE_DOCS) return { name: name, kind: 'text', text: DocumentApp.openById(f.getId()).getBody().getText().slice(0, 200000) };
  if (mt === MimeType.GOOGLE_SHEETS) {
    var ss = SpreadsheetApp.openById(f.getId());
    return { name: name, kind: 'sheets', sheets: ss.getSheets().slice(0, 10).map(function (s) {
      var r = Math.min(s.getLastRow(), 5000), c = Math.min(s.getLastColumn(), 60);
      return { name: s.getName(), rows: r && c ? s.getRange(1, 1, r, c).getDisplayValues() : [] };
    }) };
  }
  var blob = (mt === MimeType.GOOGLE_SLIDES || mt === MimeType.GOOGLE_DRAWINGS) ? f.getAs('application/pdf') : f.getBlob();
  var bytes = blob.getBytes();
  if (bytes.length > 15 * 1024 * 1024) throw new Error('TOO_BIG');
  var fname = (mt === MimeType.GOOGLE_SLIDES || mt === MimeType.GOOGLE_DRAWINGS) ? name + '.pdf' : name;
  return { name: fname, kind: 'blob', mime: blob.getContentType(), data: Utilities.base64Encode(bytes) };
}

function authorizeDocs() {
  var d = DocumentApp.create('權限測試（可刪）');
  DriveApp.getFileById(d.getId()).setTrashed(true);
  Logger.log('好了，Google 文件權限已開通。');
}

// 私人助理群的照片、檔案存到「LINE 小助理｜廠商帳 / 私人存檔 / 年-月」
function saveFile_(name, mime, b64, path) {
  var folder = folder_();
  String(path || '私人存檔').split('/').forEach(function (p) {
    if (!p) return;
    var it = folder.getFoldersByName(p);
    folder = it.hasNext() ? it.next() : folder.createFolder(p);
  });
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), mime || 'application/octet-stream', String(name || '檔案').slice(0, 200));
  var f = folder.createFile(blob);
  return { id: f.getId(), url: f.getUrl(), name: f.getName() };
}

/* 疏文法會名冊：讀試算表的某一頁（gid；沒給就第一頁），整頁的值 */
function readTab_(id, gid) {
  var ss;
  try { ss = SpreadsheetApp.openById(String(id)); } catch (e) { throw new Error('NO_ACCESS'); }
  var sh = ss.getSheets().filter(function (s) { return gid == null || gid === '' || String(s.getSheetId()) === String(gid); })[0];
  if (!sh) throw new Error('找不到這一頁');
  var r = Math.min(sh.getLastRow(), 6000), c = Math.min(sh.getLastColumn(), 200);
  return { title: ss.getName(), name: sh.getName(), rows: r && c ? sh.getRange(1, 1, r, c).getDisplayValues() : [] };
}
