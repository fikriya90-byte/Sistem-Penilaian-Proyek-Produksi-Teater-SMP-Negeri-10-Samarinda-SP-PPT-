/**
 * ============================================================================
 * SP-PPT SAMARINDA — GOOGLE APPS SCRIPT (Code.gs) LENGKAP
 * Sistem Penilaian & Manajemen Proyek Produksi Teater SMPN 10 Samarinda
 * ============================================================================
 * Mendukung:
 * 1. Simpan & baca Nilai 360 + Nilai Pertunjukan (tab "Assessments")
 * 2. Backup & Restore Modul Ekstra + Batch (tab "Backup_<modul>" dgn auto-chunking)
 * 3. Pengambilan Config Tahapan & Verifikasi Kode Kelas (action=config & classByCode)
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
      return jsonOut_({ ok: true, mode: 'backupExtra', module: body.module });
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
    // Jika ada sheet pertama dengan header penilaian lama, gunakan itu atau buat tab Assessments
    var first = ss.getSheets()[0];
    if (first && first.getLastRow() > 0) {
      var firstRow = first.getRange(1, 1, 1, first.getLastColumn()).getValues()[0];
      var joined = firstRow.join('|').toLowerCase();
      if (joined.indexOf('studentid') !== -1 || joined.indexOf('student_id') !== -1 || joined.indexOf('totalscore') !== -1) {
        return first;
      }
    }
    sh = ss.insertSheet('Assessments');
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow(ASSESSMENT_HEADERS);
    sh.setFrozenRows(1);
  }
  return sh;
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
      if ((key === 'scores' || key === 'autoScores') && typeof val === 'string' && val.trim().charAt(0) === '{') {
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
  var lastCol = sh.getLastColumn();
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
    return String(h || '').trim();
  });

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
  var lastCol = sh.getLastColumn();
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
    return String(h || '').trim();
  });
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

  // Hapus snapshot lama untuk classId ini agar sheet tetap rapi & hemat sel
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

  // Ambil batch syncedAt terbaru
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
