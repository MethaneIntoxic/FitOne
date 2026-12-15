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

const HEVY_SYNC_GUIDANCE = "Move Hevy workout history with Workouts JSON in Data Studio. Update the receiving FitOne first.";

function containsHevySyncHistory(entities) {
  requireHevyRuntime();
  return (entities.workouts || []).some(row => row?.importSource?.kind === "hevy-csv" || HevyCsv.isReservedId(row?.id)) ||
    [entities.strengthSets, entities.cardios].some(rows => (rows || []).some(row => HevyCsv.isReservedId(row?.workout_id)));
}

function syncScope(keys) {
  return [...new Set(keys.some(key => WORKOUT_ENTITY_KEYS.includes(key))
    ? [...keys, ...WORKOUT_ENTITY_KEYS] : keys)];
}

function assertSyncStorageReady(keys) {
  if (keys.some(key => WORKOUT_ENTITY_KEYS.includes(key)) && entityFallback.getItem(WORKOUT_PENDING_KEY) !== null) {
    throw new Error("Finish saving the pending workout before syncing.");
  }
  const journals = keys.flatMap(key => [key, LOG_CHANGE_KEYS[key], MANAGED_CHANGE_KEYS[key]].filter(Boolean));
  if (keys.some(key => WORKOUT_ENTITY_KEYS.includes(key))) journals.push(...workoutFallbackKeys());
  if (keys.includes(KEYS.water)) journals.push(WATER_PENDING_KEY);
  if (journals.some(key => entityFallback.getItem(key) !== null) ||
      localStorage.getItem(CLEAR_PREFERENCES_RECOVERY_KEY) !== null) {
    throw new Error("Pending browser records need recovery. Reopen FitOne before syncing; both copies are retained.");
  }
}

async function collectSyncPayload() {
  requireHevyRuntime();
  await entityStoreReady;
  requireHevyRuntime();
  requireWritableEntityStorage();
  if (!navigator.locks) throw new Error("This browser cannot safely coordinate peer sync.");
  const keys = syncScope(Object.values(SYNC_ENTITY_MAP));
  return withEntityWriteLocks(keys, async () => {
    assertSyncStorageReady(keys);
    const records = await loadEntityRecords();
    assertSyncStorageReady(keys);
    const entities = Object.fromEntries(Object.entries(SYNC_ENTITY_MAP).map(([name, key]) =>
      [name, records.find(row => row.key === key)?.value ?? []]));
    validateSyncEntities(entities);
    if (containsHevySyncHistory(entities)) throw new Error(HEVY_SYNC_GUIDANCE);
    return { version: SYNC_PAYLOAD_VERSION, exportedAt: new Date().toISOString(), settings: loadSettings(), entities };
  });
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

function validateSyncEntities(entities) {
  if (!entities || typeof entities !== "object" || Array.isArray(entities)) throw new Error("Invalid sync datasets.");
  for (const name of Object.keys(SYNC_ENTITY_MAP)) {
    if (!Object.hasOwn(entities, name)) continue;
    const rows = entities[name];
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
      throw new Error("Invalid sync dataset: " + name);
    }
  }
}

function applySyncPayload(payload, mode) {
  return trackEntityWrite(() => applySyncPayloadTracked(payload, mode));
}

async function applySyncPayloadTracked(payload, mode) {
  requireHevyRuntime();
  const mergeMode = String(mode || "merge").toLowerCase() === "replace" ? "replace" : "merge";
  const replace = mergeMode === "replace";
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid sync payload.");
  const entities = payload.entities ?? {};
  validateSyncEntities(entities);
  if (containsHevySyncHistory(entities)) throw new Error(HEVY_SYNC_GUIDANCE);
  if (payload.settings != null && (typeof payload.settings !== "object" || Array.isArray(payload.settings))) {
    throw new Error("Invalid sync preferences.");
  }
  const nextPreferences = payload.settings ? (replace
    ? { ...defaultSettings(), ...payload.settings }
    : { ...loadSettings(), ...payload.settings }) : null;
  const preferenceBytes = nextPreferences ? JSON.stringify(nextPreferences) : null;
  const entries = Object.entries(SYNC_ENTITY_MAP).map(([name, key]) => [key, entities[name] || []])
    .filter(([, rows]) => replace || rows.length);
  const keys = entries.map(([key]) => key);
  const scope = syncScope(keys);
  await entityStoreReady;
  requireHevyRuntime();
  requireWritableEntityStorage();
  if (!navigator.locks) throw new Error("This browser cannot safely coordinate peer sync.");
  if (keys.length) {
    const db = await openEntityDb().catch(() => null);
    if (!db) {
      requireWritableEntityStorage();
      // A single-log offline Merge keeps its existing recoverable journal.
      // Multi-store sync and Replace require one durable transaction.
      if (!replace && keys.length === 1 && LOG_CHANGE_KEYS[keys[0]] && !nextPreferences) {
        await changeLogEntries(keys[0], current => mergeEntityRows(current, entries[0][1], true));
      } else {
        throw new Error("Browser storage is unavailable. Reopen FitOne before syncing.");
      }
    } else {
      await withEntityWriteLocks(scope, async () => {
        assertSyncStorageReady(scope);
        const { values } = await updateEntityRecords(db, scope, current => {
          // Never reconcile a pending journal as part of a rejected sync.
          requireHevyRuntime();
          assertSyncStorageReady(scope);
          if (replace && containsHevySyncHistory({
            workouts: current[KEYS.workouts], strengthSets: current[KEYS.strengthSets], cardios: current[KEYS.cardios]
          })) throw new Error("Sync Replace would erase Hevy history. " + HEVY_SYNC_GUIDANCE);
          for (const [key, incoming] of entries) {
            const next = replace ? incoming : mergeEntityRows(current[key], incoming, true);
            if (!sameEntityRecords(current[key], next)) current[key] = next;
          }
        }, { changedOnly: true, invalidate: replace ? keys : [] });
        Object.assign(_entityStoreCache, values);
      });
    }
  }
  // Local preferences are separate from the atomic entity transaction.
  // Distinguish a preference write failure from a failed record transfer.
  let settingsApplied = true;
  if (preferenceBytes !== null) {
    settingsApplied = safeSetItem(KEYS.settings, preferenceBytes);
    if (settingsApplied) updateSettings(nextPreferences);
  }
  if (typeof window.notifyDataChanged === "function") window.notifyDataChanged({ source: "sync", reason: "apply", mode: mergeMode });
  return { applied: true, settingsApplied, mode: mergeMode, version: Number(payload.version) || 1 };
}

async function createPeerSyncCode() {
  return encodeSyncPayload(await collectSyncPayload());
}

function applyPeerSyncCode(code, mode) {
  const payload = decodeSyncPayload(code);
  return applySyncPayload(payload, mode || "merge");
}

async function performSyncNow() {
  const code = await createPeerSyncCode();
  const bytes = Math.round((code.length * 3) / 4);
  saveData(KEYS.syncOps, []);
  return Promise.resolve({
    synced: true,
    mode: "peer-code",
    code: code,
    bytes: bytes,
  });
}
