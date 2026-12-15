// Local-first peer sync: generate/import encrypted-free sync codes that users can transfer manually.

const SYNC_ENTITY_MAP = {
  food: KEYS.food,
  workouts: KEYS.workouts,
  body: KEYS.body,
  water: KEYS.water,
  protocols: KEYS.protocols,
  routines: KEYS.routines,
  strengthSets: KEYS.strengthSets,
  cardios: KEYS.cardios,
  foodItems: KEYS.foodItems,
  mealTemplates: KEYS.mealTemplates,
  favorites: KEYS.favorites,
  dayPlans: KEYS.dayPlans,
  wellness: KEYS.wellness,
};

const SYNC_PAYLOAD_VERSION = 2;

function readSyncOps() {
  const rows = loadData(KEYS.syncOps);
  return Array.isArray(rows) ? rows : [];
}

function listPendingSyncOperations() {
  return readSyncOps().slice(-80).reverse();
}

function enqueueSyncOperation(type, payload) {
  const ops = readSyncOps();
  ops.push({
    id: uid(),
    ts: Date.now(),
    type: String(type || "mutation"),
    payload: payload || {},
  });
  saveData(KEYS.syncOps, ops.slice(-300));
}

function collectSyncPayload() {
  const entities = {};
  Object.keys(SYNC_ENTITY_MAP).forEach(function (name) {
    entities[name] = loadData(SYNC_ENTITY_MAP[name]);
  });

  return {
    version: SYNC_PAYLOAD_VERSION,
    exportedAt: new Date().toISOString(),
    settings: loadSettings(),
    entities: entities,
  };
}

function encodeSyncPayload(payload) {
  const json = JSON.stringify(payload || {});
  return btoa(unescape(encodeURIComponent(json)));
}

function decodeSyncPayload(code) {
  const text = String(code || "").trim();
  if (!text) throw new Error("Sync code is empty");

  let json;
  try {
    json = decodeURIComponent(escape(atob(text)));
  } catch {
    json = text;
  }

  const parsed = JSON.parse(json);
  if (!parsed || typeof parsed !== "object") throw new Error("Invalid sync payload");
  return parsed;
}

function getMergeKey(row, preserveIdType) {
  if (!row || typeof row !== "object") return "";
  if (row.id || (preserveIdType && row.id === 0)) return "id:" + (preserveIdType ? JSON.stringify(row.id) : String(row.id));
  if (row.date && row.name) return "dn:" + String(row.date) + "|" + String(row.name);
  return "ts:" + String(row.timestamp || row.ts || "") + "|" + JSON.stringify(row).slice(0, 120);
}

function mergeEntityRows(existing, incoming, preserveIdType = false) {
  const out = {};
  (Array.isArray(existing) ? existing : []).forEach(function (row) {
    const key = getMergeKey(row, preserveIdType);
    if (!key) return;
    out[key] = row;
  });
  (Array.isArray(incoming) ? incoming : []).forEach(function (row) {
    const key = getMergeKey(row, preserveIdType);
    if (!key) return;
    const prev = out[key];
    if (!prev) {
      out[key] = row;
      return;
    }
    const prevTs = Number(prev.timestamp || prev.ts || 0);
    const nextTs = Number(row.timestamp || row.ts || 0);
    out[key] = nextTs >= prevTs ? row : prev;
  });
  return Object.keys(out).map(function (key) { return out[key]; });
}

async function applySyncPayload(payload, mode) {
  const mergeMode = String(mode || "merge").toLowerCase() === "replace" ? "replace" : "merge";
  const entities = payload && payload.entities ? payload.entities : {};

  const replace = mergeMode === "replace";
  if (typeof HevyCsv !== "undefined") {
    const incoming = Array.isArray(entities.workouts) ? entities.workouts : [];
    if (incoming.some(row => HevyCsv.isHevy(row) || HevyCsv.isReservedId(row?.id)) ||
        [entities.strengthSets, entities.cardios].some(rows => Array.isArray(rows) && rows.some(row => HevyCsv.isReservedId(row?.workout_id)))) {
      throw new Error("Move Hevy workout history with a Workouts JSON backup.");
    }
    if (replace) {
      // Check and replace the authoritative workout store before touching
      // unrelated datasets. A stale tab's cache cannot authorize a Replace.
      await transactImportRecords([KEYS.workouts], current => {
        if (current[KEYS.workouts].some(HevyCsv.isHevy)) {
          throw new Error("Sync Replace would erase Hevy history. Use Data Studio to review a replacement.");
        }
        current[KEYS.workouts] = incoming;
      }, { invalidate: [KEYS.workouts], requireCompleteWorkout: true });
    }
  }
  for (const [name, key] of Object.entries(SYNC_ENTITY_MAP)) {
    if (key !== KEYS.food && key !== KEYS.body) continue;
    const incoming = Array.isArray(entities[name]) ? entities[name] : [];
    if (!replace && !incoming.length) continue;
    const update = current => replace ? incoming : mergeEntityRows(current, incoming, true);
    if (typeof changeLogEntries === "function") await changeLogEntries(key, update, { replace });
    else saveData(key, update(loadData(key)));
  }
  for (const [name, key] of Object.entries(SYNC_ENTITY_MAP)) {
    if (key === KEYS.food || key === KEYS.body) continue;
    const incoming = Array.isArray(entities[name]) ? entities[name] : [];
    if (key === KEYS.workouts && typeof HevyCsv !== "undefined") {
      if (!replace && incoming.length) await transactImportRecords([key], current => {
        current[key] = mergeEntityRows(current[key], incoming, true);
      }, { requireCompleteWorkout: true });
    } else if (key === KEYS.protocols && typeof changeManagedEntries === "function") {
      if (replace || incoming.length) await changeManagedEntries(key, current => replace ? incoming : mergeEntityRows(current, incoming, true));
    } else if (key === KEYS.water && typeof transactImportRecords === "function") {
      if (replace || incoming.length) await transactImportRecords([key], current => {
        current[key] = replace ? incoming : mergeEntityRows(current[key], incoming, true);
      }, { invalidate: replace ? [key] : [] });
    } else {
      saveData(key, replace ? incoming : mergeEntityRows(loadData(key), incoming));
    }
  }

  if (payload && payload.settings && typeof payload.settings === "object") {
    const mergedSettings = mergeMode === "replace"
      ? { ...defaultSettings(), ...payload.settings }
      : { ...loadSettings(), ...payload.settings };
    updateSettings(mergedSettings);
    safeSetItem(KEYS.settings, JSON.stringify(mergedSettings));
  }

  if (typeof window.notifyDataChanged === "function") {
    window.notifyDataChanged({ source: "sync", reason: "apply", mode: mergeMode });
  }

  return {
    applied: true,
    mode: mergeMode,
    version: Number(payload && payload.version) || 1,
  };
}

function createPeerSyncCode() {
  return encodeSyncPayload(collectSyncPayload());
}

function applyPeerSyncCode(code, mode) {
  const payload = decodeSyncPayload(code);
  return applySyncPayload(payload, mode || "merge");
}

function performSyncNow() {
  const code = createPeerSyncCode();
  const bytes = Math.round((code.length * 3) / 4);
  saveData(KEYS.syncOps, []);
  return Promise.resolve({
    synced: true,
    mode: "peer-code",
    code: code,
    bytes: bytes,
  });
}
