// Legacy mixed shells may still invoke this exporter before the updated
// data-store script has activated. Never coerce a routine reference.
function exportRoutineReference(row) {
  if (typeof routineReference === "function") return routineReference(row);
  return [row?.protocolId, row?.protocol_id, row?.routineId].find(id =>
    (typeof id === "number" && Number.isFinite(id)) || (typeof id === "string" && id.trim())) ?? null;
}
// ========== DATA STUDIO / EXPORT VIEW ==========

let _loadSettingsUICallback = null;
let _importFileData = null;
let _programFileData = null;
let _importPreview = null;
let _programPreview = null;
let _recoveryPreview = null;
let _importBusy = false;
const _fileReadVersion = { data: 0, program: 0 };

const LAST_BACKUP_DOWNLOAD_KEY = "ft_last_backup_download_request";

const DATA_SCHEMAS = {
  workouts: ["id", "timestamp", "date", "name", "type", "duration_min", "calories_burned", "protocol_id", "notes", "weight_unit"],
  strength_sets: ["id", "timestamp", "date", "workout_id", "exercise_name", "set_index", "reps", "weight_kg", "target_reps", "target_weight", "target_rpe", "is_assisted_bodyweight"],
  cardios: ["id", "timestamp", "date", "workout_id", "name", "duration_min", "distance_km", "calories_burned"],
  measurements: ["id", "timestamp", "date", "weight", "weight_unit", "body_fat", "waist", "chest", "arms", "legs", "notes"],
  photos: ["id", "timestamp", "date", "label", "uri", "notes"],
  food_items: ["id", "timestamp", "name", "serving", "calories", "protein", "carbs", "fat", "fiber", "sugar", "sodium"],
  food_logs: ["id", "timestamp", "date", "meal", "food_name", "serving", "calories", "protein", "carbs", "fat", "fiber", "sugar", "sodium"],
  protocols: ["id", "timestamp", "name", "description", "version", "base_routine_id"],
  day_plans: ["id", "timestamp", "date", "name", "notes", "protocol_id"],
};

const ENTITY_STORAGE = {
  workouts: KEYS.workouts,
  strength_sets: KEYS.strengthSets,
  cardios: KEYS.cardios,
  measurements: KEYS.body,
  photos: KEYS.photos,
  food_items: KEYS.foodItems,
  food_logs: KEYS.food,
  protocols: KEYS.protocols,
  day_plans: KEYS.dayPlans,
};

const PROGRAM_SCHEMA_FIELDS = ["ProgramName", "Week", "Day", "Exercise", "Set", "Reps", "RPE", "Weight"];

function setLoadSettingsUICallback(fn) {
  _loadSettingsUICallback = fn;
}

const CSV_TYPED_ID_FIELDS = ["id", "workout_id", "protocol_id", "base_routine_id"];

function toCsv(rows, headers) {
  const idFields = CSV_TYPED_ID_FIELDS.filter(field => headers.includes(field));
  const csvHeaders = headers.concat(idFields.map(field => "fitone_" + field + "_type"));
  const escCsv = (v) => {
    const raw = v == null ? "" : String(v);
    if (raw.includes('"') || raw.includes(",") || /[\r\n]/.test(raw)) return '"' + raw.replace(/"/g, '""') + '"';
    return raw;
  };
  return [csvHeaders.join(",")]
    .concat(rows.map(row => headers.map(field => escCsv(row[field])).concat(
      idFields.map(field => importIdValid(row[field]) ? typeof row[field] : "")
    ).join(",")))
    .join("\n");
}

function parseCsv(text) {
  const records = [];
  let cells = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && (char === undefined || char === "\n" || char === "\r" || char === ",")) {
      cells.push(value);
      value = "";
      if (char !== ",") {
        if (cells.some(cell => cell.trim())) records.push(cells);
        cells = [];
        if (char === "\r" && text[i + 1] === "\n") i++;
      }
    } else if (char !== undefined) {
      value += char;
    }
  }
  if (quoted) throw new Error("CSV has an unclosed quoted field.");
  const headers = (records.shift() || []).map(cell => cell.trim());
  if (headers.some(header => !header) || new Set(headers).size !== headers.length) {
    throw new Error("CSV column names must be present and unique.");
  }
  return {
    headers,
    rows: records.map(record => record.length === headers.length
      ? Object.fromEntries(headers.map((header, index) => [header, record[index]]))
      : null),
  };
}

// CSV is a spreadsheet report. Keep formula-like imported text in JSON only.
function hevyReportText(value) {
  return /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? "" : value;
}

function normalizeExportPayload({ hevyReport = false } = {}) {
  requireHevyRuntime();
  const workouts = loadData(KEYS.workouts);
  const body = loadData(KEYS.body);
  const protocols = loadData(KEYS.protocols);
  const food = loadData(KEYS.food);
  const strengthSetsFromWorkouts = [];
  workouts.forEach((w) => {
    if (typeof HevyCsv !== "undefined" && HevyCsv.isHevy(w)) {
      if (hevyReport) {
        let setIndex = 0;
        for (const exercise of w.exercises) {
          for (const set of exercise.sets) strengthSetsFromWorkouts.push({
            id: set.id, timestamp: w.timestamp, date: w.date, workout_id: w.id,
            exercise_name: hevyReportText(exercise.name),
            set_index: ++setIndex, reps: set.reps, weight_kg: set.weight,
            is_assisted_bodyweight: exercise.isAssistedBodyweight ? "true" : "",
          });
        }
      }
      return;
    }
    (w.exercises || []).forEach((ex, idx) => {
      strengthSetsFromWorkouts.push({
        id: ex.id ?? ("export-set-" + JSON.stringify([w.id, idx])),
        timestamp: w.timestamp ?? Date.now(),
        date: w.date,
        workout_id: w.id,
        exercise_name: ex.name,
        set_index: idx + 1,
        reps: ex.reps || 0,
        weight_kg: ["lb", "lbs"].includes(String(ex.weightUnit || w.weightUnit).toLowerCase())
          ? (Number(ex.weight) || 0) * 0.45359237 : ex.weight || 0,
        target_reps: ex.targetReps || "",
        target_weight: ex.targetWeight || "",
        target_rpe: ex.targetRPE || "",
        is_assisted_bodyweight: ex.isAssistedBodyweight ? "true" : "false",
      });
    });
  });
  return {
    workouts: workouts.map((w) => typeof HevyCsv !== "undefined" && HevyCsv.isHevy(w) ? {
      ...w, duration_min: w.duration, protocol_id: w.protocolId ?? "", weight_unit: w.weightUnit,
      calories_burned: w.caloriesBurned ?? "",
      ...(hevyReport ? { name: hevyReportText(w.name), notes: hevyReportText(w.notes) } : {}),
    } : ({
      id: w.id,
      timestamp: w.timestamp ?? Date.now(),
      date: w.date,
      name: w.name,
      type: w.type,
      duration_min: w.duration || 0,
      calories_burned: w.caloriesBurned || 0,
      protocol_id: exportRoutineReference(w) ?? "",
      ...(w.dayPlanId != null ? { dayPlanId:w.dayPlanId, scheduledDate:w.scheduledDate } : {}),
      notes: w.notes || "",
      weight_unit: w.weightUnit || "",
      exercises: w.exercises || [],
    })),
    strength_sets: loadData(KEYS.strengthSets).concat(strengthSetsFromWorkouts),
    cardios: loadData(KEYS.cardios),
    measurements: body.map((m) => ({
      id: m.id,
      timestamp: m.timestamp || Date.now(),
      date: m.date,
      weight: m.weight ?? "",
      weight_unit: m.weightUnit || "",
      body_fat: m.bodyFat || "",
      waist: m.waist || "",
      chest: m.chest || "",
      arms: m.arms || "",
      legs: m.legs || "",
      notes: m.notes || "",
    })),
    photos: loadData(KEYS.photos),
    food_items: loadData(KEYS.foodItems),
    food_logs: food.map((f) => ({
      id: f.id,
      timestamp: f.timestamp || Date.now(),
      date: f.date,
      meal: f.meal || "",
      food_name: f.name || "",
      serving: f.serving || "",
      calories: f.calories || 0,
      protein: f.protein || 0,
      carbs: f.carbs || 0,
      fat: f.fat || 0,
      fiber: f.fiber || 0,
      sugar: f.sugar || 0,
      sodium: f.sodium || 0,
    })),
    protocols: protocols.map((p) => ({
      id: p.id,
      timestamp: p.createdAt || p.timestamp || Date.now(),
      name: p.name,
      description: p.description || "",
      version: p.version || 1,
      base_routine_id: p.baseRoutineId ?? "",
      exercises: p.exercises || [],
      plannedSets: p.plannedSets || [],
    })),
    day_plans: loadData(KEYS.dayPlans).map(plan => ({ ...plan, protocol_id: exportRoutineReference(plan) ?? "" })),
  };
}

function download(filename, content, type) {
  try {
    const blob = content instanceof Blob
      ? content
      : new Blob([content], { type: type || "text/plain;charset=utf-8" });
    if (!blob.size) throw new Error("Empty export payload");

    const entry = {
      filename: filename,
      size: blob.size,
      type: blob.type || type || "application/octet-stream",
      at: new Date().toISOString(),
    };
    const history = Array.isArray(window.fitOneExportHistory) ? window.fitOneExportHistory.slice(-19) : [];
    history.push(entry);
    window.fitOneLastExport = entry;
    window.fitOneExportHistory = history;
    window.dispatchEvent(new CustomEvent("fitone:download-prepared", { detail: entry }));

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    link.style.position = "fixed";
    link.style.left = "-9999px";
    link.style.top = "0";
    link.style.width = "1px";
    link.style.height = "1px";
    link.style.opacity = "0.01";
    link.style.pointerEvents = "none";
    document.body.appendChild(link);
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));

    setTimeout(() => {
      if (link.parentNode) link.parentNode.removeChild(link);
      URL.revokeObjectURL(url);
    }, 1500);

    return {
      ok: true,
      filename: filename,
      size: blob.size,
      type: entry.type,
    };
  } catch (error) {
    return {
      ok: false,
      filename: filename,
      size: 0,
      error: error instanceof Error ? error : new Error(String(error || "Download failed")),
    };
  }
}

window.fitOneDownloadFile = download;

function exportGlobalJSON() {
  const payload = {
    version: 3,
    exported_at: new Date().toISOString(),
    settings: loadSettings(),
    entities: normalizeExportPayload(),
  };
  const result = download("fitone-global-" + today() + ".json", JSON.stringify(payload, null, 2), "application/json");
  if (result.ok) showToast("Global JSON download started", "success");
  else showToast("Global JSON export failed", "error");
  return result;
}

function buildBackupSnapshot(reason) {
  return {
    version: 4,
    type: "backup",
    reason: String(reason || "manual"),
    exported_at: new Date().toISOString(),
    settings: loadSettings(),
    entities: normalizeExportPayload(),
  };
}

function saveBackupSnapshotLocally(snapshot) {
  return trackEntityWrite(() => saveBackupSnapshotLocallyTracked(snapshot));
}

async function saveBackupSnapshotLocallyTracked(snapshot) {
  requireHevyRuntime();
  await entityStoreReady;
  const db = await openEntityDb();
  const { values } = await updateEntityRecords(db, [KEYS.backupSnapshots], rows => {
    rows[KEYS.backupSnapshots] = rows[KEYS.backupSnapshots].concat({
      id: uid(),
      exported_at: snapshot.exported_at,
      reason: snapshot.reason,
      size: JSON.stringify(snapshot).length,
      snapshot,
    }).slice(-20);
  });
  _entityStoreCache[KEYS.backupSnapshots] = values[KEYS.backupSnapshots];
}

async function createBackupSnapshot(options) {
  const opts = options || {};
  if (!hevyRuntimeReady()) return { ok: false, local: false, requested: false, error: HEVY_RUNTIME_RELOAD };
  if (opts.download === false) await entityStoreReady;
  // A manual request needs both hydrated records and the button gesture.
  if (typeof _entityHydrated !== "undefined" && !_entityHydrated) {
    return { ok: false, local: false, requested: false };
  }
  if (!hevyRuntimeReady()) return { ok: false, local: false, requested: false, error: HEVY_RUNTIME_RELOAD };
  const snapshot = buildBackupSnapshot(opts.reason || "manual");
  const filename = "fitone-backup-" + today() + ".json";
  const serialized = JSON.stringify(snapshot);
  let requested = false;
  // Request the download during the button gesture, including on mobile Safari.
  if (opts.download !== false) {
    requested = download(filename, JSON.stringify(snapshot, null, 2), "application/json").ok;
    if (requested) safeSetItem(LAST_BACKUP_DOWNLOAD_KEY, snapshot.exported_at);
  }
  let local = false;
  try {
    await saveBackupSnapshotLocally(snapshot);
    local = true;
    const next = { ...settings, autoBackupLastRunAt: Date.now() };
    updateSettings(next);
    safeSetItem(KEYS.settings, JSON.stringify(next));
  } catch {
    // Report local and download outcomes independently.
  }
  window.dispatchEvent(new Event("fitone:backup-status"));
  return { ok: opts.download === false ? local : requested, local, requested, exportedAt: snapshot.exported_at, filename, size: serialized.length };
}

async function runScheduledBackupIfDue() {
  if (!settings.autoBackupEnabled) return { ok: false, skipped: "disabled" };
  const cadenceDays = Math.max(1, Number(settings.autoBackupFrequencyDays) || 7);
  const lastRun = Number(settings.autoBackupLastRunAt) || 0;
  const dueAt = lastRun + cadenceDays * 24 * 60 * 60 * 1000;
  if (lastRun && Date.now() < dueAt) return { ok: false, skipped: "not-due", dueAt };
  return createBackupSnapshot({ reason: "auto", download: false });
}

function parseDurationToMinutes(rawValue) {
  const raw = String(rawValue || "").trim();
  if (!raw) return 0;

  if (/^\d+(\.\d+)?$/.test(raw)) {
    const duration = Number(raw);
    if (Number.isFinite(duration)) return duration;
  }

  const hhmmss = raw.match(/^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/);
  if (hhmmss) {
    const h = Number(hhmmss[1]) || 0;
    const m = Number(hhmmss[2]) || 0;
    const s = Number(hhmmss[3]) || 0;
    return h * 60 + m + s / 60;
  }

  const iso = raw.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (iso && iso.slice(1).some(Boolean)) {
    const h = Number(iso[1]) || 0;
    const m = Number(iso[2]) || 0;
    const s = Number(iso[3]) || 0;
    const duration = h * 60 + m + s / 60;
    if (Number.isFinite(duration)) return duration;
  }

  throw new Error("Invalid activity duration");
}

function activityRowValue(row, candidates) {
  const keys = Object.keys(row || {});
  const lowerMap = {};
  keys.forEach((key) => {
    lowerMap[String(key).toLowerCase()] = key;
  });
  for (let i = 0; i < candidates.length; i++) {
    const found = lowerMap[String(candidates[i]).toLowerCase()];
    if (found) return row[found];
  }
  return "";
}

function detectActivityImportSource(headers, filename) {
  const lowered = (headers || []).map((h) => String(h || "").toLowerCase());
  const fileName = String(filename || "").toLowerCase();
  if (fileName.includes("strava")) return "strava";
  if (fileName.includes("garmin")) return "garmin";
  if (lowered.includes("activity date") && lowered.includes("activity name")) return "strava";
  if (lowered.includes("avg pace") || lowered.includes("activity type")) return "garmin";
  return "generic";
}

function exportAllCsvFiles() {
  const entities = normalizeExportPayload({ hevyReport: true });
  const results = Object.keys(DATA_SCHEMAS).map((entity) => {
    const headers = DATA_SCHEMAS[entity];
    const rows = entities[entity] || [];
    const csv = toCsv(rows, headers);
    return download(entity + ".csv", csv, "text/csv;charset=utf-8");
  });
  const successCount = results.filter((result) => result && result.ok).length;
  if (successCount === results.length) showToast("CSV downloads started for all datasets", "success");
  else if (successCount > 0) showToast("Some CSV downloads started. Check browser multiple-download permissions.", "warning");
  else showToast("CSV export failed", "error");
  return results;
}

function renderSchemaDocs() {
  const target = $("schemaDocs");
  if (!target) return;
  const blocks = Object.keys(DATA_SCHEMAS).map((entity) => {
    const fields = DATA_SCHEMAS[entity];
    return (
      '<div class="mb-12"><div style="font-weight:600;margin-bottom:6px">' + entity + ".csv</div>" +
      '<div class="schema-scroll"><table class="schema-table"><tr><th>field</th><th>description</th></tr>' +
      fields.map((f) => "<tr><td>" + f + "</td><td>" + (f === "id" ? "Primary key" : "Schema field") + "</td></tr>").join("") +
      "</table></div></div>"
    );
  });
  target.innerHTML = blocks.join("");
}

function ensureImportTypeOptions() {
  const sel = $("dataImportType");
  if (!sel) return;
  sel.innerHTML = Object.keys(DATA_SCHEMAS)
    .map(key => '<option value="' + key + '">' + IMPORT_DATASET_LABELS[ENTITY_STORAGE[key]] + "</option>")
    .join("");
}

function normalizeImportHeaderKey(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

const IMPORT_FIELD_ALIASES = {
  workouts: {
    name: ["workout_name", "workout name", "workoutname", "title", "activity_name", "activity name", "session_name"],
    date: ["workout_date", "workout date", "activity_date", "activity date", "start_date", "start date", "logged_date", "time", "timestamp"],
    type: ["workout_type", "workout type", "activity_type", "activity type"],
    duration_min: ["duration", "duration_minutes", "duration minutes", "moving_time", "moving time", "elapsed_time", "elapsed time", "minutes"],
    calories_burned: ["calories", "calories burned", "energy", "kcal"],
    timestamp: ["time", "logged_at", "logged at", "created_at", "created at", "start_time", "start time"],
  },
  food_logs: {
    food_name: ["name", "food", "item", "item_name", "item name"],
    meal: ["meal_type", "meal type", "meal_name", "meal name"],
    date: ["logged_date", "logged date", "entry_date", "entry date", "time", "timestamp"],
    timestamp: ["time", "logged_at", "logged at", "created_at", "created at"],
  },
};

function getHeaderAliasMatch(headers, candidates) {
  const normalizedCandidates = (candidates || []).map((item) => normalizeImportHeaderKey(item));
  return (headers || []).find((header) => {
    const key = normalizeImportHeaderKey(header);
    return normalizedCandidates.includes(key);
  });
}

function importValue(value) {
  return value !== "" && value != null;
}

function importIdValid(id) {
  return (typeof id === "string" && !!id.trim()) || (typeof id === "number" && Number.isFinite(id));
}

function validImportCalendarDate(year, month, day) {
  const date = new Date(0);
  date.setUTCFullYear(+year, +month - 1, +day);
  return date.getUTCFullYear() === +year && date.getUTCMonth() === +month - 1 && date.getUTCDate() === +day;
}

function parseImportDateTime(raw) {
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?=$|[T ])/);
  if (iso) return validImportCalendarDate(...iso.slice(1)) ? Date.parse(raw) : NaN;

  // Keep legacy numeric dates local unless the file supplies a timezone.
  const yearFirst = raw.match(/^(\d{4})([/-])(\d{1,2})\2(\d{1,2})(?=$|[ ,])(.*)$/);
  const us = raw.match(/^(\d{1,2})([/-])(\d{1,2})\2(\d{4}|\d{2})(?=$|[ ,])(.*)$/);
  if (yearFirst || us) {
    const [, yearText, month, day, suffix] = (yearFirst && [null, yearFirst[1], yearFirst[3], yearFirst[4], yearFirst[5]]) ||
      [null, us[4], us[1], us[3], us[5]];
    const year = yearText.length === 2
      ? Number(yearText) + (Number(yearText) < 50 ? 2000 : 1900) : Number(yearText);
    return validImportCalendarDate(year, month, day) ? Date.parse(month + "/" + day + "/" + year + suffix) : NaN;
  }
  const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  const text = raw.replace(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day|sday|nesday|rsday|urday)?,? /i, "");
  const monthFirst = text.match(/^([a-z]+) (\d{1,2}),? (\d{4})(?=$|[ ,])/i);
  const dayFirst = text.match(/^(\d{1,2}) ([a-z]+) (\d{4})(?=$|[ ,])/i);
  const named = monthFirst || dayFirst;
  if (!named) return NaN;
  const month = months.indexOf(named[monthFirst ? 1 : 2].slice(0, 3).toLowerCase()) + 1;
  return validImportCalendarDate(named[3], month, named[monthFirst ? 2 : 1]) ? Date.parse(raw) : NaN;
}

function importDate(value) {
  if (!importValue(value)) return "";
  if (typeof value !== "string" && typeof value !== "number") return "";
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return Number.isFinite(parseImportDateTime(raw)) ? raw : "";
  }
  const time = /^-?\d+$/.test(raw) ? Number(raw) : parseImportDateTime(raw);
  const date = new Date(time);
  return Number.isFinite(+date) ? localDateStr(date) : "";
}

function importTimestamp(value, date, capturedAt) {
  if (!importValue(value)) return date ? +new Date(date + "T12:00:00") : capturedAt;
  if (typeof value !== "string" && typeof value !== "number") throw new Error("Invalid timestamp");
  const raw = String(value).trim();
  const timestamp = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : parseImportDateTime(raw);
  if (!Number.isFinite(+new Date(timestamp))) throw new Error("Invalid timestamp");
  return timestamp;
}

function canonicalImportJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalImportJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalImportJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

async function makeImportId(kind, record) {
  const bytes = new TextEncoder().encode(canonicalImportJson(record));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "import-" + kind + "-" + Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

function assertSupportedImportFormat(headers) {
  const fields = new Set(headers.map(normalizeImportHeaderKey));
  if (["starttime", "exercisetitle", "setindex"].every(field => fields.has(field))) {
    throw new Error("Hevy set-by-set exports are unsupported in this picker. Use Import Hevy workout CSV.");
  }
}

function renderColumnMapping(area, headers, fields, attribute, kind) {
  const options = '<option value="">Skip</option>' +
    headers.map(header => '<option value="' + escAttr(header) + '">' + esc(header) + '</option>').join("");
  area.innerHTML = '<div class="card-title">Column mapping</div>' + fields.map(field =>
    '<label class="form-group import-column"><span>' + esc(field) + '</span><select ' +
    attribute + '="' + escAttr(field) + '">' + options + '</select></label>').join("");
  for (const field of fields) {
    const aliases = (IMPORT_FIELD_ALIASES[kind] || {})[field] || [];
    const exact = headers.find(header => header.toLowerCase() === field.toLowerCase());
    const match = exact || getHeaderAliasMatch(headers, [field]) || getHeaderAliasMatch(headers, aliases);
    if (match) {
      const select = area.querySelector('[' + attribute + '="' + field + '"]');
      select.value = match;
      select.dataset.autoMapped = "1";
    }
  }
}

function readColumnMapping(area, attribute) {
  return Object.fromEntries(Array.from(area.querySelectorAll("[" + attribute + "]"), select =>
    [select.getAttribute(attribute), { column: select.value, automatic: select.dataset.autoMapped === "1" }]));
}

const IMPORT_NUMERIC_FIELDS = {
  workouts: ["duration_min", "calories_burned"],
  strength_sets: ["set_index", "reps", "weight_kg", "target_reps", "target_weight", "target_rpe", "effective_load"],
  cardios: ["duration_min", "distance_km", "calories_burned"],
  measurements: ["weight", "body_fat", "waist", "chest", "arms", "legs"],
  food_items: ["calories", "protein", "carbs", "fat", "fiber", "sugar", "sodium"],
  food_logs: ["calories", "protein", "carbs", "fat", "fiber", "sugar", "sodium"],
  protocols: ["version"],
};

function numberForImport(value, field) {
  const number = (typeof value === "number" || (typeof value === "string" && value.trim())) ? Number(value) : NaN;
  if (!Number.isFinite(number) || number < 0) throw new Error("Invalid " + field);
  return number;
}

const IMPORT_REQUIRED_NAMES = {
  workouts: "name", strength_sets: "exercise_name", photos: "uri", food_items: "name",
  food_logs: "food_name", protocols: "name",
};

async function mapEntityImportRow(raw, entity, mapping, json, capturedAt) {
  if (["workouts", "strength_sets", "cardios"].includes(entity)) requireHevyRuntime();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Expected an object or a complete CSV row");
  if (json && entity === "workouts" && typeof HevyCsv !== "undefined" &&
      (HevyCsv.isReservedId(raw.id) || raw.importSource?.kind === "hevy-csv")) {
    // Provenance-backed history is a complete typed record. Generic column
    // mapping would drop empty source fields or reinterpret its measurements.
    const rebuilt = await HevyCsv.rebuildBackup(raw);
    const fields = ["id", "timestamp", "date", "name", "type", "duration", "weightUnit", "notes", "exercises", "importSource"];
    if (!fields.every(key => sameImportRecords(raw[key], rebuilt[key]))) {
      throw new Error("Hevy backup details do not match its source.");
    }
    return { rows: { [KEYS.workouts]: rebuilt }, typedId: true, typedWorkoutLink: true };
  }
  const row = json ? { ...raw } : {};
  let typedId = json;
  let typedWorkoutLink = json;
  let typedRoutineLink = json;
  for (const [field, { column, automatic }] of Object.entries(mapping)) {
    delete row[field];
    if (!column) continue;
    let source = column;
    if (json && automatic && !importValue(raw[source])) {
      const aliases = (IMPORT_FIELD_ALIASES[entity] || {})[field] || [];
      source = getHeaderAliasMatch(Object.keys(raw).filter(key => importValue(raw[key])), [field, ...aliases]);
    }
    if (source && Object.hasOwn(raw, source)) {
      const type = !json && source === field && CSV_TYPED_ID_FIELDS.includes(field) ? raw["fitone_" + field + "_type"] : "";
      if (type) {
        if (!["number", "string"].includes(type) || !importValue(raw[source])) throw new Error("Invalid type for " + field);
        const value = type === "number" ? Number(raw[source]) : raw[source];
        if (!importIdValid(value) || (type === "number" && String(value) !== raw[source])) throw new Error("Invalid typed " + field);
        row[field] = value;
        if (field === "id") typedId = true;
        if (field === "workout_id") typedWorkoutLink = true;
        if (field === "protocol_id" || field === "base_routine_id") typedRoutineLink = true;
      } else {
        row[field] = typeof raw[source] === "string" && !json ? raw[source].trim() : raw[source];
      }
    }
  }
  const required = IMPORT_REQUIRED_NAMES[entity];
  if (required && (typeof row[required] !== "string" || !row[required].trim())) throw new Error("Missing " + required);
  for (const field of IMPORT_NUMERIC_FIELDS[entity] || []) {
    if (importValue(row[field])) row[field] = numberForImport(row[field], field);
    else delete row[field];
  }
  if (entity === "measurements" && !["weight", "body_fat", "bodyFat", "waist", "chest", "arms", "legs"].some(field => importValue(row[field]))) {
    throw new Error("Missing a body measurement");
  }
  if (typeof HevyCsv !== "undefined") {
    if (entity === "workouts" && (HevyCsv.isReservedId(row.id) || row.importSource?.kind === "hevy-csv")) {
      throw new Error("Hevy workout CSV summaries cannot be restored. Use a Workouts JSON backup.");
    }
    if (["strength_sets", "cardios"].includes(entity) && HevyCsv.isReservedId(row.workout_id)) {
      throw new Error("Hevy report rows are not restore records. Import the Workouts JSON backup.");
    }
  }
  if (entity === "workouts") {
    row.type = row.type || "strength";
    row.duration = row.duration_min ?? row.duration ?? 0;
    row.caloriesBurned = row.calories_burned ?? row.caloriesBurned ?? 0;
    row.protocolId = importValue(row.protocol_id) ? row.protocol_id : (row.protocolId ?? null);
    if (row.exercises != null && (!Array.isArray(row.exercises) || row.exercises.some(ex => !ex || typeof ex.name !== "string"))) {
      throw new Error("Invalid workout exercises");
    }
    row.exercises = row.exercises || [];
  }
  if (entity === "day_plans" && importValue(row.protocol_id)) row.protocolId = row.protocol_id;
  if (entity === "measurements" && row.body_fat != null) row.bodyFat = row.body_fat;
  if (entity === "protocols") {
    row.baseRoutineId = importValue(row.base_routine_id) ? row.base_routine_id : (row.baseRoutineId ?? null);
    for (const field of ["exercises", "plannedSets"]) {
      if (row[field] != null && (!Array.isArray(row[field]) || row[field].some(item => !item || typeof item !== "object"))) {
        throw new Error("Invalid " + field);
      }
    }
  }
  if (["workouts", "measurements"].includes(entity) && row.weight_unit) row.weightUnit = row.weight_unit;
  if (entity === "food_logs") {
    row.name = row.food_name;
    row.meal = row.meal || "snack";
    for (const field of IMPORT_NUMERIC_FIELDS.food_logs) row[field] ??= 0;
  }
  const date = importDate(row.date);
  if (importValue(row.date) && !date) throw new Error("Invalid date");
  const timestamp = importTimestamp(row.timestamp, date, capturedAt);
  if (DATA_SCHEMAS[entity].includes("date")) {
    if (!date && !importValue(row.timestamp)) throw new Error("Missing date or timestamp");
    row.date = date || localDateStr(new Date(timestamp));
  }
  if (!importValue(row.id)) {
    const { id, timestamp: suppliedTime, ...identity } = row;
    row.id = await makeImportId(entity, { ...identity, time: suppliedTime ? timestamp : null });
  }
  if (!importIdValid(row.id)) throw new Error("Invalid ID");
  row.timestamp = timestamp;
  return { rows: { [ENTITY_STORAGE[entity]]: row }, typedId, typedWorkoutLink, typedRoutineLink };
}

async function mapActivityImportRow(raw, source) {
  if (!raw) throw new Error("Incomplete CSV row");
  const value = (...fields) => String(activityRowValue(raw, fields)).trim();
  const originalDate = value("Activity Date", "Date", "Start Time", "start_time");
  const date = importDate(originalDate);
  if (!date) throw new Error("Missing or invalid activity date");
  const duration = value("Moving Time", "Elapsed Time", "Duration", "Time");
  let durationMin = parseDurationToMinutes(duration);
  if (source === "strava" && /^\d+(\.\d+)?$/.test(duration)) durationMin /= 60;
  const km = value("Distance (km)", "distance_km");
  const meters = value("Distance (m)", "distance_m");
  const miles = value("Distance (mi)", "distance_mi");
  const distanceKm = [km, meters, miles].some(importValue)
    ? importValue(km) ? numberForImport(km, "distance") : importValue(meters) ? numberForImport(meters, "distance") / 1000 : numberForImport(miles, "distance") * 1.609344
    : numberForImport(value("Distance") || 0, "distance");
  const calories = numberForImport(value("Calories", "Energy") || 0, "calories");
  if (!durationMin && !distanceKm && !calories) throw new Error("Missing activity duration, distance or calories");
  const name = String(value("Activity Name", "Title", "Workout Name", "Name") || "Cardio Session").trim();
  const timestamp = /^\d{4}-\d{2}-\d{2}$/.test(originalDate) ? importTimestamp("", date) : importTimestamp(originalDate, date);
  const identity = value("Activity ID", "activity_id", "ID") || { name, timestamp, durationMin, distanceKm, calories };
  const workoutId = await makeImportId("activity", { source, identity });
  return {
    [KEYS.workouts]: {
      id: workoutId, timestamp, date, name, type: "cardio", duration: Math.round(durationMin),
      caloriesBurned: Math.round(calories), notes: "Imported from " + source, exercises: [], protocolId: null,
    },
    [KEYS.cardios]: {
      id: workoutId + "-cardio", timestamp, date, workout_id: workoutId, name, source,
      duration_min: Number(durationMin.toFixed(2)), distance_km: Number(distanceKm.toFixed(3)),
      calories_burned: Math.round(calories), avg_pace_min_per_km: distanceKm ? Number((durationMin / distanceKm).toFixed(2)) : 0,
      route_points: [],
    },
  };
}

async function mapProgramImport(file, mapping) {
  const groups = new Map();
  const errors = [];
  file.rows.forEach((raw, index) => {
    try {
      if (!raw) throw new Error("Incomplete CSV row");
      const read = field => (raw[mapping[field]?.column] || "").trim();
      const exerciseName = read("Exercise");
      if (!exerciseName) throw new Error("Missing Exercise");
      const name = read("ProgramName") || "Imported Program";
      const week = read("Week") || "1";
      const day = read("Day") || "1";
      const groupKey = JSON.stringify([name, week, day]);
      const sets = groups.get(groupKey)?.sets || [];
      const number = field => importValue(read(field)) ? numberForImport(read(field), field) : null;
      const set = {
        exerciseId: exerciseName.toLowerCase(), exerciseName, setIndex: number("Set") ?? sets.length + 1,
        targetReps: number("Reps"), targetWeight: number("Weight"), targetRPE: number("RPE"),
      };
      sets.push(set);
      groups.set(groupKey, { name: name + " - W" + week + "D" + day, sets });
    } catch (error) {
      errors.push("Row " + (index + 1) + " · " + error.message);
    }
  });
  const candidates = [];
  for (const { name, sets } of groups.values()) {
    const id = await makeImportId("program", { name, sets });
    candidates.push({ rows: { [KEYS.protocols]: {
      id, name, description: "Imported from spreadsheet", version: 1, baseRoutineId: null, createdAt: file.capturedAt,
      plannedSets: sets.map((set, index) => ({ ...set, id: id + "-" + (index + 1) })),
      exercises: sets.map(set => ({
        name: set.exerciseName, sets: set.setIndex, reps: set.targetReps ?? 0, weight: set.targetWeight ?? 0,
      })),
    } } });
  }
  return { candidates, errors };
}

async function mapImportCandidates(file, mapping) {
  if (file.kind === "program") return mapProgramImport(file, mapping);
  const candidates = [];
  const errors = [];
  for (const [index, row] of file.rows.entries()) {
    try {
      const mapped = file.kind === "activity"
        ? { rows: await mapActivityImportRow(row, file.source) }
        : await mapEntityImportRow(row, file.entity, mapping, file.json, file.capturedAt);
      candidates.push({ ...mapped, index });
    } catch (error) {
      errors.push("Row " + (index + 1) + " · " + error.message);
    }
  }
  return { candidates, errors };
}

function importRecordKeys(file, replace) {
  if (file.kind === "activity") return [KEYS.workouts, KEYS.cardios];
  if (file.kind === "program") return [KEYS.protocols];
  const key = ENTITY_STORAGE[file.entity];
  if (key === KEYS.workouts && replace) return [key, KEYS.strengthSets, KEYS.cardios, KEYS.protocols];
  if (key === KEYS.workouts || key === KEYS.dayPlans) return [key, KEYS.protocols];
  if (key === KEYS.protocols && replace) return [key, KEYS.workouts, KEYS.dayPlans, KEYS.trainingPlan];
  if (key === KEYS.strengthSets || key === KEYS.cardios) return [key, KEYS.workouts];
  return [key];
}

function sameImportRecords(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) return false;
  if (left instanceof Date) return Object.is(+left, +right);
  if (!Array.isArray(left) && Object.getPrototypeOf(left) !== Object.prototype) return false;
  if (Array.isArray(left) && left.length !== right.length) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right, key) && sameImportRecords(left[key], right[key]));
}

function freezeImportPlan(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeImportPlan(child);
    Object.freeze(value);
  }
  return value;
}

function planImportChanges(file, replace, keys, current, mapped) {
  const primary = keys[0];
  const next = { ...current };
  const ids = Object.fromEntries(keys.map(key => [key, new Set((replace && key === primary ? [] : current[key]).map(row => row.id))]));
  const errors = mapped.errors.slice();
  const added = [];
  let duplicates = 0;
  const acceptedById = new Map();
  const legacyNumericIds = new Set(current[primary].filter(row => typeof row.id === "number").map(row => String(row.id)));
  const legacyWorkoutIds = new Map();
  const linksToWorkouts = file.kind === "entity" && [KEYS.strengthSets, KEYS.cardios].includes(primary);
  if (linksToWorkouts) {
    for (const id of ids[KEYS.workouts]) {
      if (!importIdValid(id)) continue;
      const text = String(id);
      const candidates = legacyWorkoutIds.get(text) || [];
      candidates.push(id);
      legacyWorkoutIds.set(text, candidates);
    }
  }
  // Legacy CSV did not carry reference types. Do not prefer an exact-looking
  // string over a numeric lookalike; typed CSV/JSON retain the literal ID.
  const routineCandidates = new Map();
  const routineRows = (current[KEYS.protocols] || []).concat(
    primary === KEYS.protocols ? mapped.candidates.map(candidate => candidate.rows[primary]) : []);
  for (const row of routineRows.concat(window.STARTER_ROUTINES || [])) {
    if (!importIdValid(row?.id)) continue;
    const key = String(row.id);
    const values = routineCandidates.get(key) || new Set();
    values.add(row.id);
    routineCandidates.set(key, values);
  }
  for (const { rows, index, typedId, typedWorkoutLink, typedRoutineLink } of mapped.candidates) {
    let incoming = rows[primary];
    const link = incoming.workout_id;
    if (linksToWorkouts && importValue(link)) {
      const candidates = typedWorkoutLink
        ? (ids[KEYS.workouts].has(link) ? [link] : [])
        : (legacyWorkoutIds.get(String(link)) || []);
      if (candidates.length !== 1) {
        const reason = candidates.length
          ? "Ambiguous linked workout ID. Use a typed FitOne CSV or JSON export."
          : "Linked workout is missing. Import workouts first.";
        errors.push("Row " + (index + 1) + " · " + reason);
        continue;
      }
      if (link !== candidates[0]) incoming = { ...incoming, workout_id: candidates[0] };
    }
    const referenceField = primary === KEYS.protocols ? "baseRoutineId"
      : [KEYS.workouts, KEYS.dayPlans].includes(primary) ? "protocolId" : null;
    if (referenceField && file.kind === "entity") {
      const link = referenceField === "protocolId" ? exportRoutineReference(incoming) : incoming[referenceField];
      if (importValue(link) && !typedRoutineLink) {
        const candidates = routineCandidates.get(String(link));
        if (candidates?.size > 1) {
          errors.push("Row " + (index + 1) + " · Ambiguous linked routine ID. Use a typed FitOne CSV or JSON export.");
          continue;
        }
        if (candidates?.size === 1) {
          const id = [...candidates][0];
          // Update the mirrored canonical CSV field too, if present.
          const alias = referenceField === "protocolId" ? "protocol_id" : "base_routine_id";
          incoming = { ...incoming, [referenceField]: id, ...(Object.hasOwn(incoming, alias) ? {[alias]:id} : {}) };
        }
      }
    }
    let entries = incoming === rows[primary] ? Object.entries(rows) : [[primary, incoming]];
    if (replace && !typedId && legacyNumericIds.has(incoming.id)) {
      errors.push("Row " + (index + 1) + " · Ambiguous CSV ID. Use a typed FitOne CSV or JSON export.");
      continue;
    }
    if (replace && acceptedById.has(incoming.id) && !sameImportRecords(acceptedById.get(incoming.id), incoming)) {
      errors.push("Row " + (index + 1) + " · This ID belongs to different records in the file.");
      continue;
    }
    if (file.kind === "activity") {
      const cardioKey = KEYS.cardios;
      const existingCardio = current[cardioKey].find(row => row.id === rows[cardioKey].id);
      const existingWorkout = current[KEYS.workouts].find(row => row.id === incoming.id);
      if ((existingCardio && existingCardio.workout_id !== incoming.id) || (existingWorkout && existingWorkout.type !== "cardio")) {
        errors.push("Row " + (index + 1) + " · Activity ID conflicts with another workout.");
        continue;
      }
      // A previous delete may have left one half of an imported activity.
      entries = entries.filter(([key, row]) => !ids[key].has(row.id));
    }
    if (!entries.length || entries.some(([key, row]) => ids[key].has(row.id))) {
      duplicates++;
      continue;
    }
    added.push(incoming);
    acceptedById.set(incoming.id, incoming);
    for (const [key, row] of entries) {
      if (next[key] === current[key]) next[key] = replace && key === primary ? [] : current[key].slice();
      next[key].push(row);
      ids[key].add(row.id);
    }
  }
  const removed = {};
  let overwritten = 0;
  let blocked = replace && errors.length ? "Fix invalid rows before replacing records, or choose Merge." : "";
  if (replace && added.length) {
    overwritten = current[primary].filter(row => ids[primary].has(row.id)).length;
    removed[primary] = current[primary].length - overwritten;
    const removedIds = new Set(current[primary].filter(row => !ids[primary].has(row.id)).map(row => row.id));
    if (primary === KEYS.workouts) {
      for (const key of [KEYS.strengthSets, KEYS.cardios]) {
        const retained = current[key].filter(row => !removedIds.has(row.workout_id));
        removed[key] = current[key].length - retained.length;
        if (removed[key]) next[key] = retained;
      }
    }
    if (primary === KEYS.protocols && (keys.slice(1).some(key => current[key].some(row => removedIds.has(exportRoutineReference(row)))) || next[primary].some(row => removedIds.has(row.baseRoutineId)))) {
      blocked = "Replace would remove routines used by workouts or plans. Choose Merge or remove those links first.";
    }
  }
  return freezeImportPlan({
    keys: keys.slice(), before: current, after: next,
    mode: replace ? "replace" : "merge", kind: file.kind, entity: file.entity,
    source: file.source, count: added.length, duplicates, invalid: errors.length,
    errors: errors.slice(0, 8), removed, overwritten, blocked,
    names: added.slice(0, 4).map(row => row.name || row.exercise_name || row.date || String(row.id)),
    routineIds: file.kind === "program" ? added.map(row => row.id) : [],
  });
}

const IMPORT_DATASET_LABELS = {
  [KEYS.workouts]: "workouts", [KEYS.strengthSets]: "strength sets", [KEYS.cardios]: "cardio details",
  [KEYS.body]: "body measurements", [KEYS.photos]: "photos", [KEYS.foodItems]: "food items",
  [KEYS.food]: "food logs", [KEYS.protocols]: "routines", [KEYS.dayPlans]: "day plans",
};

const _previewVersion = { data: 0, program: 0 };

function setImportPreview(channel, preview) {
  if (channel === "program") _programPreview = preview;
  else _importPreview = preview;
}

function importResultBox(channel) {
  return $(channel === "program" ? "programImportResult" : "importSummary");
}

function renderImportResult(channel, preview) {
  const box = importResultBox(channel);
  if (!box) return;
  const singular = preview.count === 1;
  const unit = preview.kind === "program" ? (singular ? "routine" : "routines")
    : preview.kind === "activity" ? (singular ? "activity" : "activities") : (singular ? "record" : "records");
  box.replaceChildren();
  const line = text => {
    const node = document.createElement("p");
    node.textContent = text;
    box.append(node);
  };
  line((preview.mode === "replace" ? "Replace preview" : "Merge preview") +
    " · " + preview.count + " " + unit + " to write · " + preview.duplicates + " duplicate · " + preview.invalid + " invalid");
  if (preview.kind === "program") line("Counts show routines to write and invalid CSV rows.");
  if (preview.kind === "activity") line("Distance without a unit is read as kilometres. Use Distance (mi) or Distance (m) for other units.");
  if (preview.mode === "replace" && preview.count) {
    line("Remove: " + Object.entries(preview.removed)
      .map(([key, count]) => count + " " + IMPORT_DATASET_LABELS[key]).join(", ") + ".");
    line("Overwrite " + preview.overwritten + " existing records. Add " + (preview.count - preview.overwritten) + " new records.");
    line("FitOne will keep the latest pre-Replace snapshot in this browser. Clearing browser data removes it.");
  }
  if (preview.blocked) line(preview.blocked);
  if (preview.names.length) line("Preview includes " + preview.names.join(", ") + ".");
  for (const reason of preview.errors) line(reason);
  if (!preview.count || preview.blocked) return;
  const button = document.createElement("button");
  button.id = channel === "program" ? "commitProgramImportBtn" : "commitImportBtn";
  button.className = "btn btn-primary btn-block mt-8";
  button.textContent = preview.mode === "replace" ? "Confirm Replace" : "Confirm Import";
  box.append(button);
}

async function previewSelectedImport(channel) {
  const file = channel === "program" ? _programFileData : _importFileData;
  const box = importResultBox(channel);
  if (!file || !box || typeof transactImportRecords !== "function") return;
  const version = ++_previewVersion[channel];
  setImportPreview(channel, null);
  box.textContent = "Preparing preview…";
  const replace = file.kind === "entity" && $("dataImportMode").value === "replace";
  const keys = importRecordKeys(file, replace);
  try {
    requireHevyRuntime();
    const mapping = channel === "program" ? readColumnMapping($("programImportPreview"), "data-program-map")
      : readColumnMapping($("importMappingArea"), "data-map-target");
    const mapped = await mapImportCandidates(file, mapping);
    const preview = await transactImportRecords(keys, current => planImportChanges(file, replace, keys, current, mapped), { readOnly: true });
    if (version !== _previewVersion[channel]) return;
    setImportPreview(channel, preview);
    renderImportResult(channel, preview);
  } catch (error) {
    if (version === _previewVersion[channel]) box.textContent = error.message;
  }
}

async function handleStudioFile(event, kind) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  const channel = kind === "program" ? "program" : "data";
  const box = importResultBox(channel);
  if (!box) return;
  const area = $(channel === "program" ? "programImportPreview" : "importMappingArea");
  const entity = $("dataImportType")?.value;
  const version = ++_fileReadVersion[channel];
  ++_previewVersion[channel];
  setImportPreview(channel, null);
  if (channel === "program") _programFileData = null;
  else _importFileData = null;
  area.replaceChildren();
  box.textContent = "Reading file…";
  try {
    const content = await file.text();
    if (version !== _fileReadVersion[channel]) return;
    const json = kind === "entity" && /\.json$/i.test(file.name);
    let parsed;
    if (json) {
      const payload = JSON.parse(content.replace(/^\uFEFF/, ""));
      const rows = Array.isArray(payload) ? payload : payload?.entities?.[entity];
      if (!Array.isArray(rows)) throw new Error("Choose the dataset contained in this JSON file.");
      parsed = { rows, headers: [...new Set(rows.flatMap(row => row && typeof row === "object" && !Array.isArray(row) ? Object.keys(row) : []))] };
    } else {
      parsed = parseCsv(content);
    }
    assertSupportedImportFormat(parsed.headers);
    if (!parsed.rows.length) throw new Error("The selected dataset has no rows.");
    const pending = { ...parsed, json, kind, entity, capturedAt: Date.now(), source: detectActivityImportSource(parsed.headers, file.name) };
    if (channel === "program") {
      _programFileData = pending;
      renderColumnMapping(area, parsed.headers, PROGRAM_SCHEMA_FIELDS, "data-program-map", kind);
    } else {
      _importFileData = pending;
      if (kind === "entity") renderColumnMapping(area, parsed.headers, DATA_SCHEMAS[entity], "data-map-target", entity);
    }
    await previewSelectedImport(channel);
  } catch (error) {
    if (version === _fileReadVersion[channel]) box.textContent = error.message;
  }
}

function renderImportRecovery(snapshot = loadData(KEYS.importRecovery)[0]) {
  const text = $("importRecoveryStatus");
  if (!text) return;
  text.textContent = snapshot
    ? "Latest pre-Replace snapshot: " + IMPORT_DATASET_LABELS[snapshot.keys[0]] + ", " + new Date(snapshot.at).toLocaleString() + "."
    : "No pre-Replace snapshot saved in this browser.";
  $("reviewImportRecoveryBtn").hidden = !snapshot;
  $("confirmImportRecoveryBtn").hidden = !_recoveryPreview;
}

function assignChangedImportRows(current, next) {
  for (const [key, rows] of Object.entries(next)) {
    if (!sameImportRecords(current[key], rows)) current[key] = rows;
  }
}

async function commitSelectedImport(channel) {
  const preview = channel === "program" ? _programPreview : _importPreview;
  if (_importBusy || !preview?.count || preview.blocked) return;
  _importBusy = true;
  const box = importResultBox(channel);
  const button = box.querySelector("button");
  if (button) button.disabled = true;
  const replace = preview.mode === "replace";
  const version = _previewVersion[channel];
  try {
    requireHevyRuntime();
    if (preview.keys.includes(KEYS.workouts) &&
      preview.after[KEYS.workouts].some(HevyCsv.isHevy)) await requireHevyCompatibleTabs();
    const keys = replace ? [...preview.keys, KEYS.importRecovery] : preview.keys;
    await transactImportRecords(keys, current => {
      if (version !== _previewVersion[channel]) throw new Error("The mapping or import mode changed. Review the new preview.");
      const compared = Object.fromEntries(preview.keys.map(key => [key, current[key]]));
      if (!sameImportRecords(compared, preview.before)) throw new Error("Records changed. Review the refreshed preview before importing.");
      assignChangedImportRows(current, preview.after);
      if (replace) {
        // Routines are only a read dependency when validating workout/day-plan links.
        const recoveryKeys = preview.keys.filter(key => key !== KEYS.protocols || preview.keys[0] === KEYS.protocols);
        const select = rows => Object.fromEntries(recoveryKeys.map(key => [key, rows[key]]));
        current[KEYS.importRecovery] = [{
          id: uid(), at: Date.now(), keys: recoveryKeys, before: select(compared), after: select(preview.after),
        }];
      }
    });
    setImportPreview(channel, null);
    const unit = preview.kind === "program" ? "routine" : preview.kind === "activity" ? "activity" : "record";
    const label = preview.count === 1 ? unit : unit === "activity" ? "activities" : unit + "s";
    box.textContent = "Imported " + preview.count + " " + label + ".";
    _recoveryPreview = null;
    renderImportRecovery();
    if (preview.kind === "program") {
      window._highlightRoutineIds = preview.routineIds;
      if (typeof window.goToWorkoutLibrary === "function") window.goToWorkoutLibrary();
    }
    emitDataChange(preview.kind === "activity"
      ? { source: "data", reason: "import-activity", count: preview.count }
      : { source: "data", reason: "commitImport", entity: preview.entity, mode: preview.mode });
    showToast(box.textContent, "success");
  } catch (error) {
    if (version === _previewVersion[channel]) {
      // A failed commit always requires a fresh preview, even when storage later recovers.
      await previewSelectedImport(channel);
      const line = document.createElement("p");
      line.textContent = "Import was not saved. " + error.message;
      box.prepend(line);
    }
  } finally {
    _importBusy = false;
  }
}

async function reviewImportRecovery() {
  const box = $("importRecoveryMessage");
  _recoveryPreview = null;
  try {
    requireHevyRuntime();
    const [snapshot] = await transactImportRecords([KEYS.importRecovery], current => current[KEYS.importRecovery], { readOnly: true });
    if (!snapshot) throw new Error("No recovery snapshot is available.");
    _recoveryPreview = snapshot.id;
    renderImportRecovery(snapshot);
    const restoredKeys = snapshot.keys.filter(key => !sameImportRecords(snapshot.before[key], snapshot.after[key]));
    box.textContent = "Restore the previous " + restoredKeys.map(key =>
      snapshot.before[key].length + " " + IMPORT_DATASET_LABELS[key]).join(", ") +
      ". This reverses the last Replace if its datasets and linked records are unchanged.";
  } catch (error) {
    renderImportRecovery();
    box.textContent = error.message;
  }
}

async function restoreImportRecovery() {
  if (_importBusy || !_recoveryPreview) return;
  _importBusy = true;
  const requestedId = _recoveryPreview;
  const box = $("importRecoveryMessage");
  try {
    requireHevyRuntime();
    const [snapshot] = await transactImportRecords([KEYS.importRecovery], current => current[KEYS.importRecovery], { readOnly: true });
    if (snapshot?.id !== requestedId) throw new Error("The recovery snapshot changed. Review the latest snapshot.");
    if (snapshot.before[KEYS.workouts]?.some(HevyCsv.isHevy)) {
      await requireHevyCompatibleTabs();
    }
    await transactImportRecords([...snapshot.keys, KEYS.importRecovery], current => {
      if (current[KEYS.importRecovery][0]?.id !== requestedId) throw new Error("The recovery snapshot changed. Review the latest snapshot.");
      for (const key of snapshot.keys) {
        if (!sameImportRecords(current[key], snapshot.after[key])) {
          throw new Error("Records have changed since Replace. Restore was stopped to preserve the newer records.");
        }
      }
      assignChangedImportRows(current, snapshot.before);
      current[KEYS.importRecovery] = [];
    });
    box.textContent = "Restored records from before Replace.";
    emitDataChange({ source: "data", reason: "restoreImport" });
  } catch (error) {
    box.textContent = error.message;
  } finally {
    _recoveryPreview = null;
    renderImportRecovery();
    _importBusy = false;
  }
}

function printTemplate(kind) {
  const w = window.open("", "_blank");
  if (!w) return;
  const workoutRows = new Array(12)
    .fill(0)
    .map(() => "<tr><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>")
    .join("");
  const nutritionRows = new Array(14)
    .fill(0)
    .map(() => "<tr><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>")
    .join("");
  const body =
    kind === "workout"
      ? "<h2>FitOne Blank Workout Log</h2><table><tr><th>Exercise</th><th>Sets</th><th>Reps</th><th>Weight</th></tr>" + workoutRows + "</table>"
      : "<h2>FitOne Blank Nutrition Diary</h2><table><tr><th>Meal</th><th>Food</th><th>Calories</th><th>Protein</th><th>Carbs/Fat</th></tr>" + nutritionRows + "</table>";
  w.document.write(
    "<!doctype html><html><head><title>FitOne Template</title><style>body{font-family:Arial,sans-serif;padding:20px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #666;padding:8px;text-align:left}</style></head><body>" +
      body +
      "</body></html>"
  );
  w.document.close();
  w.focus();
  w.print();
}

function refreshClearedDataViews() {
  _recoveryPreview = null;
  renderImportRecovery();
  updateSettings(loadSettings());
  restoreWorkoutDraft(readWorkoutDraft());
  if (_loadSettingsUICallback) _loadSettingsUICallback();
  refreshToday();
  refreshLog();
  refreshWorkoutHistory();
  refreshFavorites();
}

function clearAllData() {
  if (!hevyRuntimeReady()) { showToast(HEVY_RUNTIME_RELOAD, "error"); return; }
  if (typeof restoreClearedEntityStoreWithReceipt !== "function") {
    showToast("Delete All is available after the app update.", "warning");
    return;
  }
  showConfirmModal("Delete All Data", "This will erase active fitness data and settings. You will have 5 seconds to undo. Any water held for separate review stays in this browser.", async () => {
    let before;
    let cleared;
    let snapshot;
    try {
      before = Object.fromEntries(CLEAR_PREFERENCE_KEYS.map(key => [key, localStorage.getItem(key)]));
      if (before[WORKOUT_DRAFT_KEY] !== null && !readWorkoutDraft()) {
        throw new Error("The stored workout draft could not be verified.");
      }
      if (before[KEYS.settings] !== null) {
        const stored = JSON.parse(before[KEYS.settings]);
        if (!stored || typeof stored !== "object" || Array.isArray(stored)) throw new Error("Stored app settings could not be verified.");
      }
      cleared = Object.fromEntries(CLEAR_PREFERENCE_KEYS.map(key => [key, null]));
      snapshot = await clearEntityStoreWithReceipt(before, cleared);
    } catch (error) {
      showToast("Delete All stopped. " + error.message, "error");
      return;
    }

    // Some view refreshes seed challenge records. Wait until Undo has settled.
    updateSettings(loadSettings());
    restoreWorkoutDraft(null);
    const refresh = setTimeout(refreshClearedDataViews, 5000);
    let message = "All data deleted";
    if (snapshot.legacyRetained) message = "Active data deleted. Verified older browser copies are retained.";
    try {
      if (typeof readWaterRecovery === "function" && readWaterRecovery().copies.length) {
        message = "Active data deleted. Retained water stays in this browser.";
      }
    } catch {
      message = "Active data deleted. A retained water copy could not be read.";
    }
    showUndoToast(message, async () => {
      clearTimeout(refresh);
      try {
        await restoreClearedEntityStoreWithReceipt(snapshot, cleared, before);
        refreshClearedDataViews();
        showToast("Data restored", "success");
      } catch (error) {
        showToast("Undo stopped. " + error.message, "error");
      }
    });
  });
}

function initExportEvents() {
  if (typeof initHevyImport === "function") initHevyImport();
  ensureImportTypeOptions();
  renderSchemaDocs();
  const panel = $("panel-data");
  if (!panel) return;
  const importFile = $("importFile");
  const programFile = $("programImportFile");
  const activityFile = $("activityImportFile");

  panel.addEventListener("click", (e) => {
    const id = e.target && e.target.id;
    if (["exportGlobalJsonBtn", "exportGlobalCsvBtn", "exportWorkoutsJsonBtn", "importDataBtn",
      "importActivityCsvBtn", "programImportBtn", "deleteAllDataBtn"].includes(id) && !hevyRuntimeReady()) {
      showToast(HEVY_RUNTIME_RELOAD, "error");
      return;
    }
    if (id === "exportGlobalJsonBtn") exportGlobalJSON();
    else if (id === "exportGlobalCsvBtn") exportAllCsvFiles();
    else if (id === "exportWorkoutsJsonBtn") {
      const result = download("fitone-workouts-" + today() + ".json", JSON.stringify({ version: 3, entities: { workouts: normalizeExportPayload().workouts } }, null, 2), "application/json");
      showToast(result.ok ? "Workouts JSON download started" : "Workouts JSON export failed", result.ok ? "success" : "error");
    }
    else if (id === "importDataBtn") importFile?.click();
    else if (id === "importActivityCsvBtn") activityFile?.click();
    else if (id === "deleteAllDataBtn") clearAllData();
    else if (id === "commitImportBtn") void commitSelectedImport("data");
    else if (id === "programImportBtn") programFile?.click();
    else if (id === "commitProgramImportBtn") void commitSelectedImport("program");
    else if (id === "reviewImportRecoveryBtn") void reviewImportRecovery();
    else if (id === "confirmImportRecoveryBtn") void restoreImportRecovery();
    else if (id === "printWorkoutTemplateBtn") printTemplate("workout");
    else if (id === "printNutritionTemplateBtn") printTemplate("nutrition");
  });

  panel.addEventListener("change", (e) => {
    const target = e.target;
    if (target.id === "dataImportType") {
      ++_fileReadVersion.data;
      ++_previewVersion.data;
      _importFileData = null;
      _importPreview = null;
      $("importMappingArea").replaceChildren();
      $("importSummary").textContent = "Choose a file for this dataset.";
    } else if (target.id === "dataImportMode" || target.hasAttribute("data-map-target")) {
      delete target.dataset.autoMapped;
      void previewSelectedImport("data");
    } else if (target.hasAttribute("data-program-map")) {
      delete target.dataset.autoMapped;
      void previewSelectedImport("program");
    }
  });
  importFile?.addEventListener("change", e => void handleStudioFile(e, "entity"));
  programFile?.addEventListener("change", e => void handleStudioFile(e, "program"));
  activityFile?.addEventListener("change", e => void handleStudioFile(e, "activity"));
  window.addEventListener("fitone:entityStoreReady", () => renderImportRecovery());
  renderImportRecovery();
}

window.fitOneSafeClearData = true;
window.createBackupSnapshot = createBackupSnapshot;
window.runScheduledBackupIfDue = runScheduledBackupIfDue;
