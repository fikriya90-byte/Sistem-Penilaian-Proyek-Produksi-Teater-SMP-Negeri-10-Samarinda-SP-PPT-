/**
 * ============================================================================
 * SP-PPT SAMARINDA — GOOGLE APPS SCRIPT (Code.gs) LENGKAP
 * Sistem Penilaian & Manajemen Proyek Produksi Teater SMPN 10 Samarinda
 * ============================================================================
 * Mendukung:
 * 1. Simpan & baca Nilai 360 + Nilai Pertunjukan + Revisi Guru (tab "Assessments")
 * 2. Backup & Restore Modul Ekstra + Batch (tab "Backup_<modul>" dgn auto-chunking)
 * 3. Arsip Kas & Laporan Kas Terbaca (tab "Backup_kasArchives", "Kas_Arsip", "Kas_Laporan")
 * 4. Pengambilan Config Tahapan & Verifikasi Kode Kelas (action=config & classByCode)
 * ============================================================================
 */

var ASSESSMENT_HEADERS = [
  'id',
  'classId',
  'studentId',
  'studentName',
  'studentRole',
  'studentDivision',
  'assessorId',
  'assessorName',
  'assessorRole',
  'assessorCategory',
  'assessorType',
  'stage',
  'scores',
  'autoScores',
  'totalScore',
  'version',
  'isFinal',
  'comment',
  'teacherRevision',
  'createdAt',
  'updatedAt'
];

var EXTRA_CHUNK_SIZE = 45000;

function doGet(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    var action = String(params.action || '').trim();
    var classId = String(params.classId || '').trim();
    var ss = SpreadsheetApp.getActiveSpreadsheet();

    if (action === 'config') {
      return jsonOut_(handleGetConfig_(ss, classId));
    }

    if (action === 'classByCode') {
      return jsonOut_(handleClassByCode_(ss, String(params.code || '').trim()));
    }

    if (action === 'getExtra') {
      var moduleKey = String(params.module || '').trim();
      return jsonOut_(handleGetExtra_(ss, classId, moduleKey));
    }

    if (action === 'getKasArchives') {
      return jsonOut_(handleGetKasArchives_(ss, classId));
    }

    // Default: ambil daftar penilaian
    var rows = readAssessmentRows_(ss, classId);
    return jsonOut_({ ok: true, count: rows.length, rows: rows });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var body = JSON.parse(rawBody);
    var action = String(body.action || 'save').trim();
    var ss = SpreadsheetApp.getActiveSpreadsheet();

    if (action === 'backupBatch' && body.groups) {
      var synced = [];
      var groups = body.groups;
      for (var modKey in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, modKey)) continue;
        var modData = groups[modKey] || {};
        writeExtraSnapshot_(ss, body.classId, body.className, modKey, modData, body.createdAt);
        if (modKey === 'assessments' && modData.assessments && modData.assessments.length) {
          upsertAssessmentBatch_(ss, modData.assessments);
        }
        if (modKey === 'finance') {
          writeReadableActiveFinance_(ss, body.classId, body.className, modData);
        }
        synced.push(modKey);
      }
      return jsonOut_({ ok: true, mode: 'backupBatch', modulesSynced: synced });
    }

    if (action === 'backupExtra') {
      writeExtraSnapshot_(
        ss,
        body.classId,
        body.className,
        body.module,
        body.records || {},
        body.syncedAt
      );
      if (body.module === 'assessments' && body.records && body.records.assessments) {
        upsertAssessmentBatch_(ss, body.records.assessments);
      }
      if (body.module === 'finance') {
        writeReadableActiveFinance_(ss, body.classId, body.className, body.records || {});
      }
      return jsonOut_({ ok: true, mode: 'backupExtra', module: body.module });
    }

    if (action === 'backupKasArchive') {
      var archiveObj = body.archive || body;
      var savedArchive = writeKasArchiveSnapshot_(ss, archiveObj);
      return jsonOut_({ ok: true, mode: 'backupKasArchive', id: savedArchive.id });
    }

    // Default action: 'save' 1 record penilaian
    var record = body.record || body;
    var savedId = upsertAssessmentRow_(ss, record);
    return jsonOut_({ ok: true, mode: 'save', id: savedId });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

// ============================================================================
// ASSESSMENTS TAB HELPERS
// ============================================================================

function getOrCreateAssessmentsSheet_(ss) {
  var sh = ss.getSheetByName('Assessments');
  if (!sh) {
    var first = ss.getSheets()[0];
    if (first && first.getLastRow() > 0) {
      var firstRow = first.getRange(1, 1, 1, first.getLastColumn()).getValues()[0];
      var joined = firstRow.join('|').toLowerCase();
      if (joined.indexOf('studentid') !== -1 || joined.indexOf('student_id') !== -1 || joined.indexOf('totalscore') !== -1) {
        sh = first;
      }
    }
    if (!sh) {
      sh = ss.insertSheet('Assessments');
    }
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow(ASSESSMENT_HEADERS);
    sh.setFrozenRows(1);
  }
  return sh;
}

function ensureAssessmentHeaders_(sh) {
  var lastCol = Math.max(1, sh.getLastColumn());
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
    return String(h || '').trim();
  });
  var missing = [];
  for (var i = 0; i < ASSESSMENT_HEADERS.length; i++) {
    if (headers.indexOf(ASSESSMENT_HEADERS[i]) === -1) {
      missing.push(ASSESSMENT_HEADERS[i]);
    }
  }
  if (missing.length > 0) {
    var startCol = headers.length + 1;
    sh.getRange(1, startCol, 1, missing.length).setValues([missing]);
    headers = headers.concat(missing);
  }
  return headers;
}

function readAssessmentRows_(ss, classId) {
  var sh = ss.getSheetByName('Assessments') || ss.getSheets()[0];
  if (!sh || sh.getLastRow() < 2) return [];

  var data = sh.getDataRange().getValues();
  var headers = data[0].map(function(h) { return String(h || '').trim(); });
  var targetLower = String(classId || '').trim().toLowerCase();
  var out = [];

  for (var i = 1; i < data.length; i++) {
    var rowArr = data[i];
    var obj = {};
    var hasValue = false;
    for (var c = 0; c < headers.length; c++) {
      var key = headers[c];
      if (!key) continue;
      var val = rowArr[c];
      if (val !== '' && val !== null && val !== undefined) hasValue = true;
      if ((key === 'scores' || key === 'autoScores' || key === 'teacherRevision') && typeof val === 'string' && val.trim().charAt(0) === '{') {
        try { val = JSON.parse(val); } catch (ignore) {}
      }
      obj[key] = val;
    }
    if (!hasValue) continue;
    if (targetLower) {
      var rowClass = String(obj.classId || obj.class_id || '').trim().toLowerCase();
      if (rowClass && rowClass !== targetLower) continue;
    }
    out.push(obj);
  }
  return out;
}

function upsertAssessmentRow_(ss, record) {
  var sh = getOrCreateAssessmentsSheet_(ss);
  var lastRow = sh.getLastRow();
  var headers = ensureAssessmentHeaders_(sh);

  var recId = String(
    record.id ||
    ((record.assessorId || '') + '_' + (record.studentId || '') + '_' + (record.stage || ''))
  );
  var rowValues = headers.map(function(h) {
    if (h === 'id') return recId;
    var v = record[h];
    if (v === undefined || v === null) return '';
    if (typeof v === 'object') return JSON.stringify(v);
    return v;
  });

  var idCol = headers.indexOf('id');
  if (idCol !== -1 && lastRow >= 2) {
    var idRange = sh.getRange(2, idCol + 1, lastRow - 1, 1).getValues();
    for (var r = 0; r < idRange.length; r++) {
      if (String(idRange[r][0] || '').trim() === recId) {
        sh.getRange(r + 2, 1, 1, headers.length).setValues([rowValues]);
        return recId;
      }
    }
  }

  sh.appendRow(rowValues);
  return recId;
}

function upsertAssessmentBatch_(ss, records) {
  if (!records || !records.length) return;
  var sh = getOrCreateAssessmentsSheet_(ss);
  var lastRow = sh.getLastRow();
  var headers = ensureAssessmentHeaders_(sh);
  var idCol = headers.indexOf('id');

  var existingMap = {};
  if (idCol !== -1 && lastRow >= 2) {
    var existingIds = sh.getRange(2, idCol + 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < existingIds.length; i++) {
      var eid = String(existingIds[i][0] || '').trim();
      if (eid) existingMap[eid] = i + 2;
    }
  }

  var toAppend = [];
  for (var k = 0; k < records.length; k++) {
    var record = records[k];
    if (!record) continue;
    var recId = String(
      record.id ||
      ((record.assessorId || '') + '_' + (record.studentId || '') + '_' + (record.stage || ''))
    );
    var rowValues = headers.map(function(h) {
      if (h === 'id') return recId;
      var v = record[h];
      if (v === undefined || v === null) return '';
      if (typeof v === 'object') return JSON.stringify(v);
      return v;
    });

    if (existingMap[recId]) {
      sh.getRange(existingMap[recId], 1, 1, headers.length).setValues([rowValues]);
    } else {
      toAppend.push(rowValues);
      existingMap[recId] = -1;
    }
  }

  if (toAppend.length > 0) {
    sh.getRange(sh.getLastRow() + 1, 1, toAppend.length, headers.length).setValues(toAppend);
  }
}

// ============================================================================
// KAS ARCHIVES & LAPORAN KAS TERBACA
// ============================================================================

function getOrCreateKasArchiveStoreSheet_(ss) {
  var sh = ss.getSheetByName('Backup_kasArchives');
  if (!sh) {
    sh = ss.insertSheet('Backup_kasArchives');
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow(['ArchiveId', 'ClassId', 'ClassName', 'Title', 'ArchivedAt', 'ChunkIndex', 'TotalChunks', 'JsonSnapshot']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function getOrCreateKasSummarySheet_(ss) {
  var sh = ss.getSheetByName('Kas_Arsip');
  if (!sh) {
    sh = ss.insertSheet('Kas_Arsip');
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow([
      'ArchiveId', 'ClassId', 'ClassName', 'Title', 'ArchivedAt', 'ArchivedBy',
      'Reason', 'TotalIncome', 'TotalExpense', 'KasSiswa', 'Balance', 'PeriodCount', 'EntryCount', 'PaidCount'
    ]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function getOrCreateKasLedgerSheet_(ss) {
  var sh = ss.getSheetByName('Kas_Laporan');
  if (!sh) {
    sh = ss.insertSheet('Kas_Laporan');
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow(['ArchiveId', 'ClassId', 'ClassName', 'Title', 'Date', 'Type', 'Category', 'Description', 'Amount', 'RecordedBy']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function deleteRowsWhereMatch_(sh, colAIndexZero, valA, colBIndexZero, valB) {
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return;
  var data = sh.getRange(2, 1, lastRow - 1, Math.max(colAIndexZero, colBIndexZero || 0) + 1).getValues();
  for (var r = data.length - 1; r >= 0; r--) {
    var matchA = String(data[r][colAIndexZero] || '').trim() === valA;
    var matchB = colBIndexZero === null || colBIndexZero === undefined
      ? true
      : String(data[r][colBIndexZero] || '').trim() === valB;
    if (matchA && matchB) {
      sh.deleteRow(r + 2);
    }
  }
}

function writeKasArchiveSnapshot_(ss, archive) {
  if (!archive || !archive.id) {
    throw new Error('Data arsip kas tidak memiliki id');
  }
  var archiveId = String(archive.id).trim();
  var cid = String(archive.classId || '').trim();
  var cname = String(archive.className || '').trim();
  var title = String(archive.title || 'Arsip Kas').trim();
  var archivedAt = String(archive.archivedAt || new Date().toISOString());

  // 1. Simpan JSON lengkap ber-chunk di Backup_kasArchives
  var storeSh = getOrCreateKasArchiveStoreSheet_(ss);
  deleteRowsWhereMatch_(storeSh, 0, archiveId, 1, cid);

  var jsonStr = JSON.stringify(archive);
  var chunks = [];
  for (var pos = 0; pos < jsonStr.length; pos += EXTRA_CHUNK_SIZE) {
    chunks.push(jsonStr.slice(pos, pos + EXTRA_CHUNK_SIZE));
  }
  if (chunks.length === 0) chunks.push('{}');

  var storeRows = [];
  for (var i = 0; i < chunks.length; i++) {
    storeRows.push([archiveId, cid, cname, title, archivedAt, i + 1, chunks.length, chunks[i]]);
  }
  storeSh.getRange(storeSh.getLastRow() + 1, 1, storeRows.length, 8).setValues(storeRows);

  // 2. Simpan ringkasan terbaca manusia di Kas_Arsip
  var sumSh = getOrCreateKasSummarySheet_(ss);
  deleteRowsWhereMatch_(sumSh, 0, archiveId, 1, cid);
  var sm = archive.summary || {};
  sumSh.appendRow([
    archiveId,
    cid,
    cname,
    title,
    archivedAt,
    String(archive.archivedBy || ''),
    String(archive.reason || ''),
    Number(sm.totalIncome || 0),
    Number(sm.totalExpense || 0),
    Number(sm.saldoKasSiswa || 0),
    Number(sm.balance || 0),
    Number(sm.periodCount || 0),
    Number(sm.entryCount || 0),
    Number(sm.paidCount || 0)
  ]);

  // 3. Simpan rincian transaksi kas ke Kas_Laporan
  var ledgerSh = getOrCreateKasLedgerSheet_(ss);
  deleteRowsWhereMatch_(ledgerSh, 0, archiveId, 1, cid);
  var entries = archive.cashEntries || [];
  if (entries.length > 0) {
    var ledgerRows = entries.map(function(e) {
      return [
        archiveId,
        cid,
        cname,
        title,
        String(e.date || ''),
        String(e.type || ''),
        String(e.category || ''),
        String(e.description || ''),
        Number(e.amount || 0),
        String(e.recordedByName || '')
      ];
    });
    ledgerSh.getRange(ledgerSh.getLastRow() + 1, 1, ledgerRows.length, 10).setValues(ledgerRows);
  }

  return { id: archiveId };
}

function writeReadableActiveFinance_(ss, classId, className, modData) {
  var cid = String(classId || '').trim();
  var cname = String(className || '').trim();
  var ledgerSh = getOrCreateKasLedgerSheet_(ss);
  deleteRowsWhereMatch_(ledgerSh, 0, 'AKTIF', 1, cid);
  var entries = (modData && modData.cashEntries) ? modData.cashEntries : [];
  if (entries.length > 0) {
    var rows = entries.map(function(e) {
      return [
        'AKTIF',
        cid,
        cname,
        'Kas Aktif Saat Ini',
        String(e.date || ''),
        String(e.type || ''),
        String(e.category || ''),
        String(e.description || ''),
        Number(e.amount || 0),
        String(e.recordedByName || '')
      ];
    });
    ledgerSh.getRange(ledgerSh.getLastRow() + 1, 1, rows.length, 10).setValues(rows);
  }
}

function handleGetKasArchives_(ss, classId) {
  var sh = ss.getSheetByName('Backup_kasArchives');
  if (!sh || sh.getLastRow() < 2) {
    return { ok: true, archives: [] };
  }
  var data = sh.getDataRange().getValues();
  var cid = String(classId || '').trim();
  var groups = {};

  for (var i = 1; i < data.length; i++) {
    var rowCid = String(data[i][1] || '').trim();
    if (cid && rowCid !== cid) continue;
    var aid = String(data[i][0] || '').trim();
    if (!aid) continue;
    if (!groups[aid]) groups[aid] = [];
    groups[aid].push({
      chunkIndex: Number(data[i][5] || 1),
      chunk: String(data[i][7] || '')
    });
  }

  var archives = [];
  for (var key in groups) {
    if (!Object.prototype.hasOwnProperty.call(groups, key)) continue;
    var list = groups[key];
    list.sort(function(a, b) { return a.chunkIndex - b.chunkIndex; });
    var rawJson = list.map(function(x) { return x.chunk; }).join('');
    try {
      var parsed = JSON.parse(rawJson);
      archives.push(parsed);
    } catch (ignore) {}
  }

  archives.sort(function(a, b) {
    return new Date(b.archivedAt || 0).getTime() - new Date(a.archivedAt || 0).getTime();
  });
  return { ok: true, archives: archives };
}

// ============================================================================
// EXTRA BACKUP & CHUNKING HELPERS (Backup_<module>)
// ============================================================================

function getExtraSheetName_(modKey) {
  var clean = String(modKey || 'extra').replace(/[^a-zA-Z0-9_-]/g, '');
  return ('Backup_' + clean).slice(0, 30);
}

function getOrCreateExtraSheet_(ss, modKey) {
  var name = getExtraSheetName_(modKey);
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow(['ClassId', 'ClassName', 'Module', 'SyncedAt', 'ChunkIndex', 'TotalChunks', 'JsonSnapshot']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function writeExtraSnapshot_(ss, classId, className, modKey, dataObj, syncedAt) {
  var sh = getOrCreateExtraSheet_(ss, modKey);
  var cid = String(classId || '').trim();
  var cname = String(className || '').trim();
  var stamp = String(syncedAt || new Date().toISOString());
  var jsonStr = JSON.stringify(dataObj || {});

  var lastRow = sh.getLastRow();
  if (lastRow >= 2) {
    var existing = sh.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var r = existing.length - 1; r >= 0; r--) {
      if (String(existing[r][0] || '').trim() === cid) {
        sh.deleteRow(r + 2);
      }
    }
  }

  var chunks = [];
  if (jsonStr.length === 0) {
    chunks.push('{}');
  } else {
    for (var pos = 0; pos < jsonStr.length; pos += EXTRA_CHUNK_SIZE) {
      chunks.push(jsonStr.slice(pos, pos + EXTRA_CHUNK_SIZE));
    }
  }

  var rows = [];
  for (var idx = 0; idx < chunks.length; idx++) {
    rows.push([cid, cname, String(modKey || ''), stamp, idx + 1, chunks.length, chunks[idx]]);
  }
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 7).setValues(rows);
}

function handleGetExtra_(ss, classId, modKey) {
  if (!modKey) return { ok: false, error: 'Parameter module wajib diisi' };
  var sh = ss.getSheetByName(getExtraSheetName_(modKey));
  if (!sh || sh.getLastRow() < 2) {
    return { ok: true, records: null };
  }

  var data = sh.getDataRange().getValues();
  var cid = String(classId || '').trim();
  var matched = [];
  for (var i = 1; i < data.length; i++) {
    if (!cid || String(data[i][0] || '').trim() === cid) {
      matched.push({
        syncedAt: String(data[i][3] || ''),
        chunkIndex: Number(data[i][4] || 1),
        totalChunks: Number(data[i][5] || 1),
        chunk: String(data[i][6] || '')
      });
    }
  }
  if (matched.length === 0) return { ok: true, records: null };

  var latestStamp = matched[matched.length - 1].syncedAt;
  var latestChunks = matched.filter(function(m) { return m.syncedAt === latestStamp; });
  latestChunks.sort(function(a, b) { return a.chunkIndex - b.chunkIndex; });

  var fullJson = latestChunks.map(function(m) { return m.chunk; }).join('');
  try {
    return { ok: true, syncedAt: latestStamp, records: JSON.parse(fullJson) };
  } catch (err) {
    return { ok: false, error: 'Gagal parse JSON backup: ' + err.message };
  }
}

function handleGetConfig_(ss, classId) {
  var extra = handleGetExtra_(ss, classId, 'configs');
  if (extra && extra.ok && extra.records && extra.records.stageManager) {
    return {
      ok: true,
      config: {
        stageDeadlines: extra.records.stageManager.stageDeadlines || {},
        currentStage: extra.records.stageManager.currentStage || null
      }
    };
  }
  return { ok: true, config: { stageDeadlines: {}, currentStage: null } };
}

function handleClassByCode_(ss, code) {
  var target = String(code || '').replace(/-+/g, '').trim().toLowerCase();
  if (!target) return { ok: false };
  var sh = ss.getSheetByName(getExtraSheetName_('configs'));
  if (!sh || sh.getLastRow() < 2) return { ok: false };

  var data = sh.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    var chunk = String(data[i][6] || '').replace(/-+/g, '').toLowerCase();
    if (chunk.indexOf(target) === -1) continue;
    var res = handleGetExtra_(ss, String(data[i][0] || ''), 'configs');
    if (res && res.ok && res.records && res.records.classes && res.records.classes.length) {
      var c = res.records.classes[0];
      var cCodeNorm = String(c.code || '').replace(/-+/g, '').trim().toLowerCase();
      if (cCodeNorm === target || cCodeNorm.indexOf(target) !== -1 || target.indexOf(cCodeNorm) !== -1) {
        return { ok: true, class: { id: c.id, name: c.name, code: c.code } };
      }
    }
  }
  return { ok: false };
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
