// ========== DATA STORE ==========
// Centralized data model, localStorage read/write, ID generation, computed metrics

// The Hevy provenance runtime is a dependency of transfer/backup code,
// even when a particular dataset appears native. Keep this contract in the
// core script: a missing or older optional script must not authorize a write.
const HEVY_RUNTIME_REVISION = 2;
const HEVY_RUNTIME_RELOAD = "FitOne files are incomplete or incompatible. Save other work, reconnect and reload. Keep browser data.";

function hevyRuntimeReady() {
  return typeof HevyCsv !== "undefined" && HevyCsv?.runtimeRevision === HEVY_RUNTIME_REVISION &&
    ["parse", "classify", "isHevy", "isReservedId", "rebuildBackup", "volumeKg"].every(name => typeof HevyCsv[name] === "function") &&
    typeof HEVY_IMPORT_VIEW_REVISION !== "undefined" && HEVY_IMPORT_VIEW_REVISION === HEVY_RUNTIME_REVISION &&
    typeof requireHevyCompatibleTabs === "function" &&
    typeof document !== "undefined" && document.documentElement.dataset.hevyHistory === "1";
}

function requireHevyRuntime() {
  if (!hevyRuntimeReady()) throw new Error(HEVY_RUNTIME_RELOAD);
}

// ========== UTILITY ==========
const $ = (id) => document.getElementById(id);

const uid = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : "xxxx-xxxx-xxxx".replace(/x/g, () =>
        Math.floor(Math.random() * 16).toString(16)
      );

// Local date string (YYYY-MM-DD) using local timezone
const today = () => {
  const d = new Date();
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
};

const localDateStr = (d) =>
  d.getFullYear() +
  "-" +
  String(d.getMonth() + 1).padStart(2, "0") +
  "-" +
  String(d.getDate()).padStart(2, "0");

const fmtDate = (d) =>
  new Date(d + "T00:00:00").toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

const fmtTime = (ts) => {
  const d = new Date(ts);
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
};

// UI handles must not collapse numeric and string routine IDs. Persist the
// decoded primitive, never this JSON representation or a truthy fallback.
function routineIdPresent(id) {
  return typeof id === "number" ? Number.isFinite(id) : typeof id === "string" && id.trim() !== "";
}
function routineControlValue(id) {
  return routineIdPresent(id) ? JSON.stringify(id) : "";
}
function routineIdFromControl(value) {
  if (value === "") return null;
  try {
    const id = JSON.parse(value);
    return routineIdPresent(id) && routineControlValue(id) === value ? id : undefined;
  } catch { return undefined; }
}
function routineReference(row) {
  return [row?.protocolId, row?.protocol_id, row?.routineId].find(routineIdPresent) ?? null;
}

// ========== ESCAPE HELPERS ==========
function esc(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}

function escAttr(str) {
  return (str || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// ========== SAFE STORAGE HELPER ==========
function safeSetItem(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (e) {
    if (typeof showToast === "function") {
      showToast("Storage full! Clear old data.", "error");
    }
    return false;
  }
}

// ========== STORAGE KEYS ==========
const KEYS = {
  food: "ft_food",
  workouts: "ft_workouts",
  body: "ft_body",
  protocols: "ft_protocols",
  routines: "ft_routines",
  machineSetups: "ft_machine_setups",
  strengthSets: "ft_strength_sets",
  cardios: "ft_cardios",
  measurements: "ft_measurements",
  photos: "ft_photos",
  foodItems: "ft_food_items",
  recipes: "ft_recipes",
  foodLogs: "ft_food_logs",
  dayPlans: "ft_day_plans",
  trainingPlan: "ft_training_plan",
  uxTelemetry: "ft_ux_telemetry",
  settings: "ft_settings",
  water: "ft_water",
  favorites: "ft_favorites",
  mealTemplates: "ft_meal_templates",
  wellness: "ft_wellness",
  tdee: "ft_tdee",
  syncOps: "ft_sync_ops",
  webhookQueue: "ft_webhook_queue",
  backupSnapshots: "ft_backup_snapshots",
  importRecovery: "ft_import_recovery",
  xpProfile: "ft_xp_profile",
  challengeHistory: "ft_challenge_history",
  challenges: "ft_challenges",
};

const ENTITY_KEYS = Object.values(KEYS).filter((key) => key !== KEYS.settings);
const ENTITY_DB_NAME = "fitone_entities_v1";
const ENTITY_DB_STORE = "entities";
const WORKOUT_DRAFT_KEY = "ft_workout_draft_v1";
const WORKOUT_PENDING_KEY = "ft_workout_pending_v1";
const WORKOUT_DELETIONS_KEY = "ft_workout_deletions_v1";
const WORKOUT_CHANGES_KEY = "ft_workout_changes_v1";
const WATER_PENDING_KEY = "ft_water_pending_v1";
const WATER_RECOVERY_KEY = "ft_water_recovery_v1";
const WATER_REPLAY_BASE_KEY = "ft_water_replay_base_v1";
const LOG_CHANGE_KEYS = { [KEYS.food]: "ft_food_log_changes_v1", [KEYS.body]: "ft_body_log_changes_v1" };
const WORKOUT_ENTITY_KEYS = [KEYS.strengthSets, KEYS.cardios, KEYS.workouts];
const MANAGED_ENTITY_KEYS = [
  KEYS.protocols, KEYS.photos, KEYS.foodItems, KEYS.dayPlans, KEYS.trainingPlan, KEYS.importRecovery,
];
const MANAGED_CHANGE_KEYS = Object.fromEntries(MANAGED_ENTITY_KEYS.map(key => [key, key + "_changes_v1"]));

let _entityStoreCache = Object.create(null);
let _entityDbPromise = null;
const managedBaseStamps = Object.create(null);
let waterReplayBase;

function isWaterReplayStamp(value) {
  return Array.isArray(value) && value.length === 2 &&
    value.every(part => part === null || (typeof part === "string" && part.length > 0));
}

function readWaterReplayStamp(values, present) {
  const receipt = present.has(CLEAR_PREFERENCES_COMMIT_KEY) ? values[CLEAR_PREFERENCES_COMMIT_KEY] : null;
  const generations = present.has(UNDO_GENERATIONS_KEY) ? values[UNDO_GENERATIONS_KEY] : {};
  if ((present.has(CLEAR_PREFERENCES_COMMIT_KEY) && (typeof receipt !== "string" || !receipt)) ||
      !generations || typeof generations !== "object" || Array.isArray(generations)) return null;
  const generation = Object.hasOwn(generations, KEYS.water) ? generations[KEYS.water]?.generation : null;
  const stamp = [receipt, generation];
  return isWaterReplayStamp(stamp) ? stamp : null;
}

function rememberWaterReplayStamp(stamp) {
  waterReplayBase = stamp;
  try { entityFallback.setItem(WATER_REPLAY_BASE_KEY, JSON.stringify(stamp)); }
  catch { /* The in-memory observation remains valid for this session. */ }
}

function lastWaterReplayStamp() {
  if (waterReplayBase !== undefined) return waterReplayBase;
  try {
    const saved = JSON.parse(entityFallback.getItem(WATER_REPLAY_BASE_KEY) || "null");
    return isWaterReplayStamp(saved) ? saved : null;
  } catch {
    return null;
  }
}

function managedStoreStamp(values, key) {
  const receipt = values[CLEAR_PREFERENCES_COMMIT_KEY];
  return [typeof receipt === "string" ? receipt : null, values[UNDO_GENERATIONS_KEY]?.[key]?.generation || null];
}

function cloneStoreValue(value) {
  if (typeof value === "undefined") return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    if (Array.isArray(value)) return value.slice();
    if (value && typeof value === "object") return { ...value };
    return value;
  }
}

function isEntityKey(key) {
  return key !== KEYS.settings;
}

function seedEntityCacheFromLocalStorage() {
  ENTITY_KEYS.forEach(function (key) {
    try {
      const raw = entityFallback.getItem(key);
      if (raw == null) return;
      _entityStoreCache[key] = JSON.parse(raw);
    } catch {
      _entityStoreCache[key] = [];
    }
  });
}

const entityStorageScript = typeof document === "undefined" ? null : document.currentScript;
const hasCurrentStorageShell = !entityStorageScript || entityStorageScript.dataset.entityStorage === "2" && entityStorageScript.dataset.entityShell === "29";
let entityUpgradeError;

function openEntityDb() {
  if (!hasCurrentStorageShell || entityUpgradeError) {
    return Promise.reject(entityUpgradeError || new Error("Reload FitOne to use the updated storage."));
  }
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("IndexedDB unavailable"));
  if (_entityDbPromise) return _entityDbPromise;

  _entityDbPromise = new Promise(function (resolve, reject) {
    // A v1 tab holds its connection until it closes. After upgrade its explicit
    // open(..., 1) cannot write to IndexedDB, and its fallback keys stay isolated.
    const req = indexedDB.open(ENTITY_DB_NAME, 2);
    let migrationError;
    req.onblocked = () => {
      entityUpgradeError = new Error("Close other FitOne tabs, then reload to update browser storage.");
      reject(entityUpgradeError);
    };
    req.onupgradeneeded = function () {
      const db = req.result;
      if (!db.objectStoreNames.contains(ENTITY_DB_STORE)) {
        db.createObjectStore(ENTITY_DB_STORE, { keyPath: "key" });
      }
      try {
        if (localStorage.getItem("ft_storage_v2:legacy_copied")) return;
        const pending = ENTITY_FALLBACK_KEYS.map(key => [key, localStorage.getItem(key), entityFallback.getItem(key)]);
        for (const [key, oldValue, newValue] of pending) {
          if (oldValue !== null && newValue !== null && oldValue !== newValue) {
            throw new Error("Older browser records conflict with pending records. Both copies are retained.");
          }
        }
        for (const [key, oldValue, newValue] of pending) {
          if (oldValue !== null && newValue === null) entityFallback.setItem(key, oldValue);
        }
        // All staged copies are retained even if IndexedDB subsequently aborts.
        localStorage.setItem("ft_storage_v2:legacy_copied", "1");
      } catch (error) {
        migrationError = error;
        req.transaction.abort();
      }
    };
    req.onsuccess = function () {
      const db = req.result;
      if (entityUpgradeError) db.close();
      else resolve(db);
    };
    req.onerror = function () {
      _entityDbPromise = null;
      if (migrationError) entityUpgradeError = migrationError;
      reject(migrationError || req.error || new Error("IndexedDB open failed"));
    };
  });

  return _entityDbPromise;
}

function requireWritableEntityStorage() {
  if (!hasCurrentStorageShell || entityUpgradeError) {
    throw entityUpgradeError || new Error("Reload FitOne to use the updated storage.");
  }
}

// An update must not navigate away while durable writes are queued or running.
let pendingEntityWrites = 0;
function trackEntityWrite(run) {
  pendingEntityWrites++;
  try {
    return Promise.resolve(run()).finally(() => { pendingEntityWrites--; });
  } catch (error) {
    pendingEntityWrites--;
    return Promise.reject(error);
  }
}

function writeEntityRecord(...args) {
  return trackEntityWrite(() => writeEntityRecordTracked(...args));
}

function writeEntityRecordTracked(key, value) {
  return openEntityDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(ENTITY_DB_STORE, "readwrite");
      tx.objectStore(ENTITY_DB_STORE).put({ key: key, value: cloneStoreValue(value), updatedAt: Date.now() });
      tx.oncomplete = function () {
        resolve(true);
      };
      tx.onabort = function () {
        reject(tx.error || new Error("IndexedDB write failed"));
      };
    });
  });
}

function loadEntityRecords({ rememberManagedBases = false } = {}) {
  return openEntityDb().then(function (db) {
    return new Promise(function (resolve, reject) {
      const tx = db.transaction(ENTITY_DB_STORE, "readonly");
      const req = tx.objectStore(ENTITY_DB_STORE).getAll();
      req.onsuccess = function () {
        const rows = Array.isArray(req.result) ? req.result : [];
        if (rememberManagedBases) {
          const metadata = Object.fromEntries(rows.filter(row => isEntityMetadata(row.key)).map(row => [row.key, row.value]));
          for (const key of MANAGED_ENTITY_KEYS) managedBaseStamps[key] = managedStoreStamp(metadata, key);
          rememberWaterReplayStamp(readWaterReplayStamp(metadata, new Set(Object.keys(metadata))));
        }
        resolve(rows.filter(row => !isEntityMetadata(row.key)));
      };
      req.onerror = function () {
        reject(req.error || new Error("IndexedDB read failed"));
      };
    });
  });
}

const ENTITY_FALLBACK_KEYS = [
  ...ENTITY_KEYS, WORKOUT_PENDING_KEY, WORKOUT_DELETIONS_KEY, WORKOUT_CHANGES_KEY, WATER_PENDING_KEY,
  ...Object.values(LOG_CHANGE_KEYS), ...Object.values(MANAGED_CHANGE_KEYS),
];

function entityFallbackKey(key) {
  return "ft_storage_v2:" + key;
}

const entityFallback = {
  getItem: key => localStorage.getItem(entityFallbackKey(key)),
  setItem: (key, value) => localStorage.setItem(entityFallbackKey(key), value),
  removeItem: key => localStorage.removeItem(entityFallbackKey(key)),
};

async function captureLegacyBrowserCopies() {
  const copies = ENTITY_FALLBACK_KEYS.flatMap(key => {
    const raw = localStorage.getItem(key);
    return raw === null ? [] : [{ key, raw }];
  });
  return Promise.all(copies.map(async copy => ({ ...copy, digest: await legacyCopyDigest(copy.raw) })));
}

async function legacyCopyDigest(raw) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest));
}

// A plain legacy copy stays isolated. Only remember its identity when a
// matching staged snapshot is verified in the same durable transaction.
async function matchingLegacyDigest(key, raw) {
  if (raw === null || localStorage.getItem(key) !== raw) return null;
  return legacyCopyDigest(raw).catch(() => null);
}

function rememberLegacyCopy(current, key, raw, digest) {
  if (digest && localStorage.getItem(key) === raw) {
    current[VERIFIED_LEGACY_KEY] = { ...current[VERIFIED_LEGACY_KEY], [key]: digest };
  }
}

function verifyLegacyBrowserCopies(records, copies) {
  const captured = new Map(copies.map(copy => [copy.key, copy]));
  const verified = { ...records.find(row => row.key === VERIFIED_LEGACY_KEY)?.value };
  for (const key of ENTITY_FALLBACK_KEYS) {
    const raw = localStorage.getItem(key);
    const copy = captured.get(key);
    if (raw !== (copy?.raw ?? null)) {
      throw new Error("Older browser records changed. Both copies are retained.");
    }
    if (raw === null) continue;
    const durable = records.find(row => row.key === key);
    if (sameEntityRecords(verified[key], copy.digest)) continue;
    try {
      if (durable && sameEntityRecords(JSON.parse(raw), durable.value)) {
        verified[key] = copy.digest;
        continue;
      }
    } catch { /* An unreadable legacy copy remains pending. */ }
    throw new Error("Delete All and Undo are paused while an older FitOne tab has retained browser records.");
  }
  return verified;
}

function assertNoPendingEntityData() {
  if (ENTITY_FALLBACK_KEYS.some(key => entityFallback.getItem(key) !== null)) {
    throw new Error("Delete All and Undo are paused while pending browser records need recovery. Both copies are retained.");
  }
}

const CLEAR_PREFERENCES_RECOVERY_KEY = "ft_clear_preferences_recovery_v1";
const CLEAR_PREFERENCES_COMMIT_KEY = "ft_clear_preferences_commit_v1";
const UNDO_GENERATIONS_KEY = "ft_undo_generations_v1";
const VERIFIED_LEGACY_KEY = "ft_verified_legacy_v1";
const isEntityMetadata = key => key === CLEAR_PREFERENCES_COMMIT_KEY || key === UNDO_GENERATIONS_KEY || key === VERIFIED_LEGACY_KEY;
const CLEAR_PREFERENCE_KEYS = [KEYS.settings, "ft_onboarding_complete", "ft_last_backup_download_request", WORKOUT_DRAFT_KEY];

function restoreClearPreferences(keys = CLEAR_PREFERENCE_KEYS) {
  const raw = localStorage.getItem(CLEAR_PREFERENCES_RECOVERY_KEY);
  if (raw === null) return;
  const { before, after } = JSON.parse(raw);
  if (!CLEAR_PREFERENCE_KEYS.every(key => [before?.[key], after?.[key]].every(value =>
    value === null || typeof value === "string"))) {
    throw new Error("A browser preferences recovery copy could not be verified.");
  }
  for (const key of keys) {
    if (localStorage.getItem(key) !== after[key] || before[key] === after[key]) continue;
    if (before[key] === null) localStorage.removeItem(key);
    else localStorage.setItem(key, before[key]);
  }
  localStorage.removeItem(CLEAR_PREFERENCES_RECOVERY_KEY);
}

async function recoverInterruptedClearPreferences() {
  const pending = JSON.parse(localStorage.getItem(CLEAR_PREFERENCES_RECOVERY_KEY) || "null");
  if (!pending) return;
  if (pending.id) {
    const db = await openEntityDb();
    const committed = await new Promise((resolve, reject) => {
      const request = db.transaction(ENTITY_DB_STORE, "readonly").objectStore(ENTITY_DB_STORE).get(CLEAR_PREFERENCES_COMMIT_KEY);
      request.onsuccess = () => resolve(request.result?.value === pending.id);
      request.onerror = () => reject(request.error);
    });
    if (committed) {
      localStorage.removeItem(CLEAR_PREFERENCES_RECOVERY_KEY);
      return;
    }
  }
  restoreClearPreferences();
}

function changeEntireEntityStore(...args) {
  return trackEntityWrite(() => changeEntireEntityStoreTracked(...args));
}

async function changeEntireEntityStoreTracked(update, before, after, expectedReceipt) {
  requireHevyRuntime();
  if (typeof navigator === "undefined" || !navigator.locks) {
    throw new Error("This browser cannot safely coordinate Delete All and Undo across tabs.");
  }
  await entityStoreReady;
  const db = await openEntityDb().catch(() => {
    requireWritableEntityStorage();
    throw new Error("Browser storage is unavailable. The full set of records cannot be verified.");
  });
  return withEntityWriteLocks(ENTITY_KEYS, () => captureLegacyBrowserCopies().then(legacyCopies => new Promise((resolve, reject) => {
    const tx = db.transaction(ENTITY_DB_STORE, "readwrite");
    const store = tx.objectStore(ENTITY_DB_STORE);
    const request = store.getAll();
    const receipt = uid();
    let failure;
    let current;
    let next;
    let stagedPreferences = false;
    const changedKeys = [];
    request.onsuccess = () => {
      try {
        requireHevyRuntime();
        assertNoPendingEntityData();
        const verifiedLegacy = verifyLegacyBrowserCopies(request.result, legacyCopies);
        if (localStorage.getItem(CLEAR_PREFERENCES_RECOVERY_KEY) !== null) {
          throw new Error("A browser preferences recovery copy is pending.");
        }
        if (CLEAR_PREFERENCE_KEYS.some(key => localStorage.getItem(key) !== before[key])) {
          throw new Error("Browser preferences or the workout draft changed. The newer values are retained.");
        }
        const latestReceipt = request.result.find(row => row.key === CLEAR_PREFERENCES_COMMIT_KEY)?.value;
        if (expectedReceipt !== undefined && latestReceipt !== expectedReceipt) {
          throw new Error("A newer Delete All or Undo has superseded this deletion.");
        }
        current = request.result.filter(row => !isEntityMetadata(row.key));
        if (current.some(row => !ENTITY_KEYS.includes(row.key) || !Object.hasOwn(row, "value"))) {
          throw new Error("Unrecognized storage records cannot be safely recovered.");
        }
        next = update(current);

        // The receipt distinguishes an interrupted commit from an aborted one.
        localStorage.setItem(CLEAR_PREFERENCES_RECOVERY_KEY, JSON.stringify({ id: receipt, before, after }));
        stagedPreferences = true;
        for (const key of CLEAR_PREFERENCE_KEYS) {
          if (localStorage.getItem(key) !== before[key]) {
            throw new Error("Browser preferences or the workout draft changed. The newer values are retained.");
          }
          if (before[key] === after[key]) continue;
          if (after[key] === null) localStorage.removeItem(key);
          else localStorage.setItem(key, after[key]);
          changedKeys.push(key);
        }
        if (next.length) {
          for (const row of next) store.put(row);
        } else {
          store.clear();
        }
        store.put({ key: CLEAR_PREFERENCES_COMMIT_KEY, value: receipt });
        if (Object.keys(verifiedLegacy).length) store.put({ key: VERIFIED_LEGACY_KEY, value: verifiedLegacy });
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => {
      _entityStoreCache = Object.assign(Object.create(null), Object.fromEntries(next.map(row => [row.key, row.value])));
      rememberWaterReplayStamp([receipt, null]);
      for (const key of MANAGED_ENTITY_KEYS) {
        delete _managedFallbackBase[key];
        managedBaseStamps[key] = [receipt, null];
      }
      try { localStorage.removeItem(CLEAR_PREFERENCES_RECOVERY_KEY); }
      catch { /* The retained copy is safer than an incomplete cleanup. */ }
      resolve({ records: current, receipt, legacyRetained: legacyCopies.length > 0 });
    };
    tx.onabort = () => {
      try {
        if (stagedPreferences) restoreClearPreferences(changedKeys);
        reject(failure || tx.error || new Error("Browser storage transaction was aborted."));
      } catch {
        reject(new Error("Browser storage aborted. The preferences recovery copy is retained."));
      }
    };
  })));
}

function clearEntityStoreWithReceipt(before, after) {
  return changeEntireEntityStore(() => [], before, after);
}

async function restoreClearedEntityStoreWithReceipt(snapshot, before, after) {
  if (typeof snapshot?.receipt !== "string" || !snapshot.receipt) {
    throw new Error("This deletion could not be verified.");
  }
  await changeEntireEntityStore(current => {
    if (current.length) throw new Error("Newer data was saved after Delete All. Undo stopped to preserve it.");
    return snapshot.records;
  }, before, after, snapshot.receipt);
}

// A cached shell may briefly load the previous export script. Its Delete All
// handler clears browser copies even if IndexedDB rejects the operation.
if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener("click", event => {
    if (window.fitOneSafeClearData || !event.target.closest?.("#deleteAllDataBtn, #settingsClearAllDataBtn")) return;
    event.stopImmediatePropagation();
    showToast("Delete All is available after the app update.", "warning");
  }, true);
}

function withWorkoutWriteLock(callback) {
  return typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request("fitone-workout-save", callback)
    : callback();
}

function appendRowsById(current, incoming) {
  const ids = new Set(current.map(row => row.id));
  return current.concat(incoming.filter(row => !ids.has(row.id)));
}

// Read and update the current records in the same transaction, including across tabs.
function updateEntityRecords(...args) {
  return trackEntityWrite(() => updateEntityRecordsTracked(...args));
}

function updateEntityRecordsTracked(db, keys, update, { changedOnly = false, undoGuard, invalidate = [], replayedUndo, managedReplayBase, readClearReceipt = false } = {}) {
  const managedKeys = keys.filter(key => MANAGED_CHANGE_KEYS[key]);
  const readsWater = keys.includes(KEYS.water);
  const readKeys = undoGuard || invalidate.length || replayedUndo || managedKeys.length || readClearReceipt || readsWater
    ? [...keys, CLEAR_PREFERENCES_COMMIT_KEY, UNDO_GENERATIONS_KEY] : keys;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ENTITY_DB_STORE, "readwrite");
    const store = tx.objectStore(ENTITY_DB_STORE);
    const values = {};
    const present = new Set();
    let remaining = readKeys.length;
    let failure;
    let result;
    let stamp;
    let waterStamp;
    const managedStamps = {};
    for (const key of readKeys) {
      const request = store.get(key);
      request.onsuccess = () => {
        if (request.result) present.add(key);
        values[key] = request.result ? request.result.value : [];
        if (--remaining) return;
        try {
          const generations = values[UNDO_GENERATIONS_KEY] || {};
          const clearReceipt = values[CLEAR_PREFERENCES_COMMIT_KEY] || null;
          const readStamp = () => [clearReceipt, ...(undoGuard.scope || keys).map(key => generations[key]?.generation || null)];
          if (undoGuard?.stamp && !sameEntityRecords(undoGuard.stamp, readStamp())) throw staleRecordUndo();
          if (undoGuard?.era && generations[keys[0]]?.journalEra !== undoGuard.era) throw staleRecordUndo();
          for (const key of managedKeys) managedStamps[key] = managedStoreStamp(values, key);
          if (managedReplayBase && !sameEntityRecords(managedReplayBase, managedStamps[keys[0]])) {
            throw new Error("This dataset was deleted or replaced. Pending offline records are retained.");
          }
          if (readsWater) waterStamp = readWaterReplayStamp(values, present);
          delete values[CLEAR_PREFERENCES_COMMIT_KEY];
          delete values[UNDO_GENERATIONS_KEY];
          const previous = changedOnly ? { ...values } : null;
          result = update(values, present, present.has(CLEAR_PREFERENCES_COMMIT_KEY), waterStamp);
          if (undoGuard) stamp = readStamp();
          // Data Studio creates or consumes a pre-Replace snapshot in the same
          // transaction. The primary dataset is affected even when already empty.
          const savedRecovery = previous ? values[KEYS.importRecovery]?.[0] : undefined;
          const priorRecovery = previous?.[KEYS.importRecovery]?.[0];
          const importScope = savedRecovery?.id !== priorRecovery?.id
            ? ((savedRecovery || priorRecovery).keys || []).filter((key, index) =>
                keys.includes(key) && (index === 0 || values[key] !== previous[key]))
            : [];
          const affected = [...invalidate, ...importScope];
          if (affected.length || replayedUndo) {
            const next = { ...generations };
            for (const key of affected) next[key] = { generation: uid() };
            if (replayedUndo) {
              const [key, journalEra] = replayedUndo;
              next[key] = { ...next[key], journalEra };
            }
            for (const key of managedKeys) managedStamps[key][1] = next[key]?.generation || null;
            if (waterStamp) waterStamp[1] = next[KEYS.water]?.generation ?? null;
            store.put({ key: UNDO_GENERATIONS_KEY, value: next });
          }
          for (const entityKey of keys) {
            if (previous && previous[entityKey] === values[entityKey]) continue;
            store.put({ key: entityKey, value: values[entityKey], updatedAt: Date.now() });
          }
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    }
    tx.oncomplete = () => {
      if (undoGuard && !undoGuard.stamp) undoGuard.stamp = stamp;
      Object.assign(managedBaseStamps, managedStamps);
      if (readsWater) rememberWaterReplayStamp(waterStamp);
      resolve({ values, result });
    };
    tx.onabort = () => reject(failure || tx.error || new Error("Record storage transaction aborted"));
  });
}

function staleRecordUndo() {
  const error = new Error("Undo stopped because newer data was deleted or replaced, or its deletion could no longer be verified.");
  error.name = "StaleRecordUndo";
  return error;
}

// Without IndexedDB, only a live journal can verify an offline deletion.
function checkUndoJournal(guard, era) {
  if (!guard?.era || guard.era !== era) throw staleRecordUndo();
}

function getWorkoutJournalEra(fallback) {
  return JSON.parse(fallback.stored[WORKOUT_CHANGES_KEY] || "[]")[0]?.[2];
}

function workoutFallbackKeys() {
  return [WORKOUT_DELETIONS_KEY, ...WORKOUT_ENTITY_KEYS, WORKOUT_CHANGES_KEY];
}

function readWorkoutFallback() {
  const stored = Object.fromEntries(workoutFallbackKeys().map(key => [key, entityFallback.getItem(key)]));
  return {
    stored,
    pendingId: JSON.parse(entityFallback.getItem(WORKOUT_PENDING_KEY) || "null")?.entry.id,
  };
}

function applyWorkoutFallbackChanges(workouts, stored) {
  // A v15 delete that left its row behind failed before completing both writes.
  const localIds = new Set(JSON.parse(stored[KEYS.workouts] || "[]").map(row => row.id));
  const deleted = new Set(JSON.parse(stored[WORKOUT_DELETIONS_KEY] || "[]").filter(id => !localIds.has(id)));
  const changes = new Map(JSON.parse(stored[WORKOUT_CHANGES_KEY] || "[]"));
  const surviving = workouts.filter(row => !deleted.has(row.id) && changes.get(row.id) !== null);
  return appendRowsById(surviving, [...changes.values()].filter(row => row !== null));
}

function mergeWorkoutFallback(values, { stored, pendingId }) {
  for (const key of WORKOUT_ENTITY_KEYS) {
    const localRows = JSON.parse(stored[key] || "[]");
    const complete = localRows.filter(row => !pendingId || (key === KEYS.workouts
      ? row.id !== pendingId
      : row.workout_id !== pendingId));
    values[key] = appendRowsById(values[key], complete);
  }
  values[KEYS.workouts] = applyWorkoutFallbackChanges(values[KEYS.workouts], stored);
}

function clearReconciledWorkoutFallback(fallback) {
  const entries = Object.entries(fallback.stored);
  if (entries.some(([key, value]) => entityFallback.getItem(key) !== value)) {
    throw new Error("Workout fallback changed during reconciliation");
  }
  for (const [key, value] of entries) {
    if (value !== null) entityFallback.removeItem(key);
  }
}

// Under the workout write lock, replay before clearing raw rows, and clear the
// operation log last. A crash or cleanup error can safely replay the same work.
async function reconcileWorkoutFallback(db, fallback) {
  if (Object.values(fallback.stored).every(value => value === null)) return;
  const era = getWorkoutJournalEra(fallback);
  const { values } = await updateEntityRecords(db, WORKOUT_ENTITY_KEYS, rows => mergeWorkoutFallback(rows, fallback), {
    replayedUndo: era ? [KEYS.workouts, era] : undefined,
  });
  Object.assign(_entityStoreCache, values);
  // The pending-save journal also contains any rows excluded from this replay.
  clearReconciledWorkoutFallback(fallback);
}

function withLogWriteLock(key, callback) {
  return typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request("fitone-log-" + key, callback)
    : callback();
}

function readLogChanges(raw) {
  const value = JSON.parse(raw || "[]");
  // v17 stored the change entries as a bare array.
  return Array.isArray(value)
    ? { replace: false, changes: new Map(value) }
    : { replace: value.replace === true, changes: new Map(value.entries), era: value.era };
}

function applyLogChanges(rows, { replace, changes }) {
  if (replace) rows = [];
  const existing = new Set(rows.map(row => row.id));
  const updated = rows.map(row => changes.has(row.id) ? changes.get(row.id) : row);
  const additions = [...changes].filter(([id]) => !existing.has(id)).map(([, row]) => row);
  return updated.concat(additions).filter(row => row !== null);
}

async function replayLogChanges(db, key) {
  const storageKey = LOG_CHANGE_KEYS[key];
  const raw = entityFallback.getItem(storageKey);
  if (raw === null) return;
  const changes = readLogChanges(raw);
  const legacy = entityFallback.getItem(key);
  const { values } = await updateEntityRecords(db, [key], current => {
    const rows = appendRowsById(current[key], JSON.parse(legacy || "[]"));
    current[key] = applyLogChanges(rows, changes);
  }, {
    invalidate: changes.replace ? [key] : [],
    replayedUndo: changes.era ? [key, changes.era] : undefined,
  });
  _entityStoreCache[key] = values[key];
  // Keep operations until the database commits and any raw fallback is retired.
  if (entityFallback.getItem(storageKey) !== raw || entityFallback.getItem(key) !== legacy) {
    throw new Error("Log changed during recovery");
  }
  if (legacy !== null) entityFallback.removeItem(key);
  entityFallback.removeItem(storageKey);
}

function changeLogEntries(...args) {
  return trackEntityWrite(() => changeLogEntriesTracked(...args));
}

async function changeLogEntriesTracked(key, update, { replace = false, undoGuard, restoring = false } = {}) {
  await entityStoreReady;
  const db = await openEntityDb().catch(() => null);
  requireWritableEntityStorage();
  return withLogWriteLock(key, async () => {
    const storageKey = LOG_CHANGE_KEYS[key];
    const journal = readLogChanges(entityFallback.getItem(storageKey));
    if (restoring && !db) checkUndoJournal(undoGuard, journal.era);
    if (db) {
      await replayLogChanges(db, key);
      const { values } = await updateEntityRecords(db, [key], current => {
        current[key] = update(current[key]);
      }, { undoGuard, invalidate: replace ? [key] : [] });
      _entityStoreCache[key] = values[key];
      return;
    }
    if (undoGuard && !navigator.locks) throw staleRecordUndo();
    const current = applyLogChanges(JSON.parse(entityFallback.getItem(key) || "[]"), journal);
    const next = update(current);
    const changes = replace ? new Map() : journal.changes;
    if (!replace) {
      const remaining = new Set(next.map(row => row.id));
      for (const row of current) if (!remaining.has(row.id)) changes.set(row.id, null);
    }
    const previous = new Map(current.map(row => [row.id, row]));
    for (const row of next) if (replace || previous.get(row.id) !== row) changes.set(row.id, row);
    // Keep Replace and subsequent writes together, even while IndexedDB is unavailable.
    const entries = [...changes];
    const era = replace ? undefined : (journal.era || (undoGuard ? uid() : undefined));
    entityFallback.setItem(storageKey, JSON.stringify(replace || journal.replace || era
      ? { replace: replace || journal.replace, entries, era } : entries));
    if (undoGuard) undoGuard.era = era;
    _entityStoreCache[key] = next;
  });
}

function sameEntityRecords(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) return false;
  if (left instanceof Date) return Object.is(+left, +right);
  if (!Array.isArray(left) && Object.getPrototypeOf(left) !== Object.prototype) return false;
  if (Array.isArray(left) && left.length !== right.length) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every(key => Object.hasOwn(right, key) && sameEntityRecords(left[key], right[key]));
}

function managedRowChanges(before, after) {
  const previous = new Map(before.map(row => [row.id, row]));
  const next = new Map(after.map(row => [row.id, row]));
  return [...new Set([...previous.keys(), ...next.keys()])].flatMap(id => {
    const from = previous.get(id) ?? null;
    const to = next.get(id) ?? null;
    return sameEntityRecords(from, to) ? [] : [[id, from, to]];
  });
}

function applyManagedRowChanges(rows, changes) {
  const current = new Map(rows.map(row => [row.id, row]));
  if (current.size !== rows.length) throw new Error("Records have conflicting IDs. No changes were applied.");
  for (const [id, from, to] of changes) {
    const actual = current.get(id) ?? null;
    if (sameEntityRecords(actual, to) || sameEntityRecords(from, to)) continue;
    if (!sameEntityRecords(actual, from)) {
      throw new Error("This record changed in another tab. Pending changes are retained.");
    }
    if (to === null) current.delete(id);
    else current.set(id, to);
  }
  return [...current.values()];
}

async function reconcileManagedFallback(db, key) {
  const journalKey = MANAGED_CHANGE_KEYS[key];
  const raw = entityFallback.getItem(journalKey);
  const legacy = entityFallback.getItem(key);
  if (raw === null && legacy === null) return;
  const changes = JSON.parse(raw || "[]");
  const digest = await matchingLegacyDigest(key, legacy);
  const keys = digest ? [key, VERIFIED_LEGACY_KEY] : [key];
  const { values } = await updateEntityRecords(db, keys, (rows, present) => {
    if (legacy !== null) {
      const local = JSON.parse(legacy);
      if (!Array.isArray(local) || (present.has(key) && !sameEntityRecords(rows[key], local))) {
        // A legacy full copy has no base. Missing rows could be deletes or unseen records.
        throw new Error("An older browser copy conflicts with stored records. Both copies are retained. Import and restore are paused for this dataset.");
      }
      rows[key] = local;
    }
    if (raw !== null) rows[key] = applyManagedRowChanges(rows[key], changes);
    rememberLegacyCopy(rows, key, legacy, digest);
  }, { managedReplayBase: Array.isArray(changes[0]?.[3]) ? changes[0][3] : undefined });
  _entityStoreCache[key] = values[key];
  if (entityFallback.getItem(journalKey) !== raw || entityFallback.getItem(key) !== legacy) {
    throw new Error("Pending browser records changed during recovery. Try again.");
  }
  // Retire the legacy copy first. A surviving journal can be replayed by ID.
  if (legacy !== null) entityFallback.removeItem(key);
  if (raw !== null) entityFallback.removeItem(journalKey);
  delete _managedFallbackBase[key];
}

function changeManagedEntries(...args) {
  return trackEntityWrite(() => changeManagedEntriesTracked(...args));
}

async function changeManagedEntriesTracked(key, update, fallbackBase, { undoGuard, restoring = false } = {}) {
  await entityStoreReady;
  const db = await openEntityDb().catch(() => null);
  requireWritableEntityStorage();
  return withLogWriteLock(key, async () => {
    const journalKey = MANAGED_CHANGE_KEYS[key];
    const prior = JSON.parse(entityFallback.getItem(journalKey) || "[]");
    if (restoring && (!db || !undoGuard?.stamp)) throw staleRecordUndo();
    if (db) {
      await reconcileManagedFallback(db, key);
      const { values } = await updateEntityRecords(db, [key], current => {
        current[key] = update(current[key]);
      }, { undoGuard });
      _entityStoreCache[key] = values[key];
      delete _managedFallbackBase[key];
      return values[key];
    }
    if (typeof navigator === "undefined" || !navigator.locks) {
      throw new Error("This browser cannot safely save these changes while storage is unavailable.");
    }
    const legacy = entityFallback.getItem(key);
    if (legacy !== null) throw new Error("An older browser copy is pending recovery. Your records are retained.");
    const base = _managedFallbackBase[key] ??= cloneStoreValue(fallbackBase ?? _entityStoreCache[key] ?? []);
    const current = applyManagedRowChanges(base, prior);
    const next = update(current);
    const combined = new Map(prior.map(([id, from, to]) => [id, [id, from, to]]));
    for (const [id, from, to] of managedRowChanges(current, next)) {
      const original = combined.has(id) ? combined.get(id)[1] : from;
      if (sameEntityRecords(original, to)) combined.delete(id);
      else combined.set(id, [id, original, to]);
    }
    const entries = [...combined.values()];
    if (entries.length) {
      // Keep the first observed durable generation for the entire pending batch.
      const baseStamp = prior.length ? prior[0][3] : managedBaseStamps[key];
      if (Array.isArray(baseStamp)) entries[0].push(baseStamp);
      entityFallback.setItem(journalKey, JSON.stringify(entries));
    } else {
      entityFallback.removeItem(journalKey);
    }
    if (undoGuard) undoGuard.offline = true;
    _entityStoreCache[key] = next;
    return next;
  });
}

const _managedFallbackBase = Object.create(null);

// Data Studio requires a complete view and one durable transaction. During
// an IndexedDB outage, ordinary logging still uses its existing fallback.
function transactImportRecords(...args) {
  return trackEntityWrite(() => transactImportRecordsTracked(...args));
}

async function transactImportRecordsTracked(keys, update, { readOnly = false, undoGuard, invalidate = [], requireCompleteWorkout = false } = {}) {
  if (keys.some(key => WORKOUT_ENTITY_KEYS.includes(key) || key === KEYS.importRecovery)) requireHevyRuntime();
  await entityStoreReady;
  const db = await openEntityDb().catch(() => {
    requireWritableEntityStorage();
    throw new Error("Import storage is unavailable. Reopen FitOne when browser storage is available.");
  });
  const run = async () => {
    if (keys.some(key => WORKOUT_ENTITY_KEYS.includes(key) || key === KEYS.importRecovery)) requireHevyRuntime();
    for (const key of keys) {
      if (key === KEYS.water) {
        await reconcileRawFallback(db, key);
        await recoverWater(db);
      }
      if (LOG_CHANGE_KEYS[key]) await replayLogChanges(db, key);
      if (MANAGED_CHANGE_KEYS[key]) await reconcileManagedFallback(db, key);
    }
    if (keys.some(key => WORKOUT_ENTITY_KEYS.includes(key))) {
      const pending = readWorkoutFallback();
      if (requireCompleteWorkout && pending.pendingId != null) {
        throw new Error("Finish saving the pending workout before importing.");
      }
      await reconcileWorkoutFallback(db, pending);
    }
    if (keys.some(key => entityFallback.getItem(key) !== null)) {
      throw new Error("Pending browser records are retained. Import and restore are paused for this dataset.");
    }
    if (readOnly) {
      const rows = await loadEntityRecords();
      return update(Object.fromEntries(keys.map(key => [key, rows.find(row => row.key === key)?.value || []])));
    }
    const { values, result } = await updateEntityRecords(db, keys, update, { changedOnly: true, undoGuard, invalidate });
    Object.assign(_entityStoreCache, values);
    return result;
  };
  return withEntityWriteLocks(keys, run);
}

function withEntityWriteLocks(keys, run) {
  const runWithWorkoutLock = () => keys.some(key => WORKOUT_ENTITY_KEYS.includes(key)) ? withWorkoutWriteLock(run) : run();
  const lockKeys = keys.filter(key => !WORKOUT_ENTITY_KEYS.includes(key)).sort();
  const locked = lockKeys.reduceRight((callback, key) => () => withLogWriteLock(key, callback), runWithWorkoutLock);
  return locked();
}

function appendLogEntries(key, entries) {
  return changeLogEntries(key, current => appendRowsById(current, entries));
}

async function reconcileRawFallback(db, key) {
  const raw = entityFallback.getItem(key);
  if (raw === null) return;
  const snapshot = JSON.parse(raw);
  if ((snapshot !== null && typeof snapshot !== "object") ||
      ([KEYS.water, KEYS.recipes, ...Object.keys(LOG_CHANGE_KEYS)].includes(key) && !Array.isArray(snapshot))) {
    throw new Error("Pending browser records are unreadable.");
  }
  const digest = await matchingLegacyDigest(key, raw);
  const keys = digest ? [key, VERIFIED_LEGACY_KEY] : [key];
  const { values } = await updateEntityRecords(db, keys, (current, present, hasClearReceipt) => {
    if (present.has(key)) {
      if (!sameEntityRecords(current[key], snapshot)) throw new Error("Pending browser records conflict with durable records. Both copies are retained.");
    } else {
      if (hasClearReceipt) throw new Error("Pending browser records could predate a deletion. Both copies are retained.");
      current[key] = snapshot;
    }
    rememberLegacyCopy(current, key, raw, digest);
  }, { changedOnly: true, readClearReceipt: true });
  _entityStoreCache[key] = values[key];
  if (entityFallback.getItem(key) === raw) entityFallback.removeItem(key);
}

class AmbiguousWaterQueue extends Error {}

function queuedWater(raw) {
  let saved;
  try { saved = JSON.parse(raw || "null"); }
  catch { throw new AmbiguousWaterQueue("Pending water entries could not be read. The browser copy is retained."); }
  const rows = raw === null ? [] : (Array.isArray(saved) ? saved : saved?.rows);
  const base = isWaterReplayStamp(saved?.base) ? saved.base : null;
  if (!Array.isArray(rows) || rows.some(row => typeof row?.id !== "string" ||
      typeof row.date !== "string" || !Number.isFinite(row.amount) || row.amount <= 0) ||
      new Set(rows.map(row => row.id)).size !== rows.length) {
    throw new AmbiguousWaterQueue("Pending water entries could not be verified. The browser copy is retained.");
  }
  return { base, rows };
}

function verifiedWaterQueue(raw, stamp) {
  const { base, rows } = queuedWater(raw);
  // v27 stored bare arrays. They lack evidence tying them to a durable state.
  if (raw !== null && (!base || !stamp || !sameEntityRecords(base, stamp))) {
    throw new AmbiguousWaterQueue("Pending water entries could predate a deletion or replacement. The browser copy is retained for recovery.");
  }
  return rows;
}

function appendWaterRows(current, pending) {
  const byId = new Map(current.filter(row => row.id != null).map(row => [row.id, row]));
  for (const row of pending) {
    if (byId.has(row.id) && !sameEntityRecords(byId.get(row.id), row)) {
      throw new AmbiguousWaterQueue("A pending water entry conflicts with durable data. Both copies are retained.");
    }
  }
  return appendRowsById(current, pending);
}

// Held separately from entity backups, automatic replay and bulk deletion.
function readWaterRecovery() {
  const raw = entityFallback.getItem(WATER_RECOVERY_KEY);
  const copies = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(copies) || copies.some(copy => typeof copy !== "string")) {
    throw new Error("Retained water copies could not be read.");
  }
  return { raw, copies };
}

function retainWaterQueue(raw, recovery) {
  try {
    if (!recovery.copies.includes(raw)) {
      const next = JSON.stringify([...recovery.copies, raw]);
      entityFallback.setItem(WATER_RECOVERY_KEY, next);
      if (entityFallback.getItem(WATER_RECOVERY_KEY) !== next) throw new Error("Copy changed");
    }
    if (entityFallback.getItem(WATER_PENDING_KEY) === raw) entityFallback.removeItem(WATER_PENDING_KEY);
    if (entityFallback.getItem(WATER_PENDING_KEY) !== null) throw new Error("Queue changed");
  } catch {
    throw new Error("Could not separate pending water safely. Its browser copy is retained. Try again when browser storage is available.");
  }
}

function dismissWaterRecovery(...args) {
  return trackEntityWrite(() => dismissWaterRecoveryTracked(...args));
}

async function dismissWaterRecoveryTracked(reviewed) {
  requireWritableEntityStorage();
  if (!navigator.locks) throw new Error("This browser cannot safely coordinate water recovery.");
  await withLogWriteLock(KEYS.water, () => {
    const current = readWaterRecovery();
    if (current.raw !== reviewed.raw || current.copies.includes(entityFallback.getItem(WATER_PENDING_KEY))) {
      throw new Error("The retained water changed or is still pending. Review it again before dismissing.");
    }
    entityFallback.removeItem(WATER_RECOVERY_KEY);
  });
}

async function recoverWater(db) {
  const raw = entityFallback.getItem(WATER_PENDING_KEY);
  if (raw === null) return;
  let recovery;
  try { recovery = readWaterRecovery(); }
  catch { throw new Error("Could not verify the water recovery copies. The pending queue is unchanged."); }
  if (recovery.copies.includes(raw)) {
    retainWaterQueue(raw, recovery);
    return;
  }
  let values;
  try {
    ({ values } = await updateEntityRecords(db, [KEYS.water], (current, _present, _hasReceipt, stamp) => {
      current[KEYS.water] = appendWaterRows(current[KEYS.water], verifiedWaterQueue(raw, stamp));
    }));
  } catch (error) {
    if (!(error instanceof AmbiguousWaterQueue)) throw error;
    retainWaterQueue(raw, recovery);
    return;
  }
  _entityStoreCache[KEYS.water] = values[KEYS.water];
  if (entityFallback.getItem(WATER_PENDING_KEY) === raw) entityFallback.removeItem(WATER_PENDING_KEY);
}

function appendWaterEntry(...args) {
  return trackEntityWrite(() => appendWaterEntryTracked(...args));
}

async function appendWaterEntryTracked(entry) {
  await entityStoreReady;
  const db = await openEntityDb().catch(() => null);
  requireWritableEntityStorage();
  if (!navigator.locks) throw new Error("This browser cannot safely coordinate water saves.");
  return withLogWriteLock(KEYS.water, async () => {
    if (db) {
      await reconcileRawFallback(db, KEYS.water);
      await recoverWater(db);
      const { values } = await updateEntityRecords(db, [KEYS.water], current => {
        current[KEYS.water] = appendWaterRows(current[KEYS.water], [entry]);
      });
      _entityStoreCache[KEYS.water] = values[KEYS.water];
      return "committed";
    }
    const raw = entityFallback.getItem(WATER_PENDING_KEY);
    const base = lastWaterReplayStamp();
    if (raw !== null && readWaterRecovery().copies.includes(raw)) {
      throw new Error("Water recovery needs browser storage. Your retained copy is safe.");
    }
    const pending = appendWaterRows(verifiedWaterQueue(raw, base), [entry]);
    entityFallback.setItem(WATER_PENDING_KEY, JSON.stringify({ base, rows: pending }));
    if (!base) return "retained";
    _entityStoreCache[KEYS.water] = appendWaterRows(loadData(KEYS.water), pending);
    return "queued";
  });
}

function visiblePendingWater() {
  const raw = entityFallback.getItem(WATER_PENDING_KEY);
  if (raw === null || readWaterRecovery().copies.includes(raw)) return [];
  return verifiedWaterQueue(raw, lastWaterReplayStamp());
}

function hydrateEntityStoreFromIndexedDb() {
  return openEntityDb().then(async () => {
    if (localStorage.getItem(CLEAR_PREFERENCES_RECOVERY_KEY) !== null) {
      await withEntityWriteLocks(ENTITY_KEYS, async () => {
        await recoverInterruptedClearPreferences();
        updateSettings(loadSettings());
      }).catch(() => { /* Keep unreadable or unwritable recovery data. */ });
    }
    await withWorkoutWriteLock(async () => {
      const fallback = readWorkoutFallback();
      if (Object.values(fallback.stored).every(value => value === null)) return;
      await reconcileWorkoutFallback(await openEntityDb(), fallback);
    });
  }).catch(() => { /* a failed transaction leaves the fallback intact */ })
    .then(async () => {
      await Promise.all(Object.entries(LOG_CHANGE_KEYS).map(([key, storageKey]) =>
        withLogWriteLock(key, async () => {
          if (entityFallback.getItem(storageKey) !== null) await replayLogChanges(await openEntityDb(), key);
        }).catch(() => { /* keep fallback for retry */ })
      ));
      await Promise.all(MANAGED_ENTITY_KEYS.map(key =>
        withLogWriteLock(key, async () => {
          if (entityFallback.getItem(key) !== null || entityFallback.getItem(MANAGED_CHANGE_KEYS[key]) !== null) {
            await reconcileManagedFallback(await openEntityDb(), key);
          }
        }).catch(() => { /* Keep both copies if recovery cannot finish safely. */ })
      ));
      const db = await openEntityDb();
      await Promise.all(ENTITY_KEYS.map(key => {
        if (MANAGED_CHANGE_KEYS[key] || WORKOUT_ENTITY_KEYS.includes(key)) return;
        return withLogWriteLock(key, async () => {
          if (LOG_CHANGE_KEYS[key] && entityFallback.getItem(LOG_CHANGE_KEYS[key]) !== null) return;
          if (key === KEYS.water) await recoverWater(db);
          await reconcileRawFallback(db, key);
        }).catch(() => { /* Keep pending data when recovery cannot be verified. */ });
      }));
      return loadEntityRecords({ rememberManagedBases: true });
    })
    .then(function (rows) {
      seedEntityCacheFromLocalStorage();
      const dbMap = Object.create(null);
      rows.forEach(function (row) {
        if (!row || !row.key) return;
        dbMap[row.key] = row.value;
      });

      // If reconciliation failed, expose both copies without discarding the fallback.
      const fallback = readWorkoutFallback();
      const workouts = Object.fromEntries(WORKOUT_ENTITY_KEYS.map(key => [key, dbMap[key] || []]));
      mergeWorkoutFallback(workouts, fallback);
      Object.assign(dbMap, workouts);

      for (const [key, storageKey] of Object.entries(LOG_CHANGE_KEYS)) {
        const raw = entityFallback.getItem(storageKey);
        if (raw === null) continue;
        const rows = appendRowsById(dbMap[key] || [], JSON.parse(entityFallback.getItem(key) || "[]"));
        dbMap[key] = applyLogChanges(rows, readLogChanges(raw));
      }

      Object.assign(_entityStoreCache, Object.fromEntries(
        Object.entries(dbMap).map(([key, value]) => [key, cloneStoreValue(value)])
      ));
      try {
        _entityStoreCache[KEYS.water] = appendWaterRows(loadData(KEYS.water), visiblePendingWater());
      } catch { /* Keep the browser copy while showing authoritative water records. */ }
      if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new CustomEvent("fitone:entityStoreReady", { detail: { source: "indexeddb" } }));
      }
    })
    .catch(function () {
      try {
        _entityStoreCache[KEYS.water] = appendWaterRows(loadData(KEYS.water), visiblePendingWater());
      } catch { /* Keep an unreadable water queue intact. */ }
      try { Object.assign(_entityStoreCache, readLocalWorkouts()); } catch { /* retain the seeded cache */ }
      for (const [key, storageKey] of Object.entries(LOG_CHANGE_KEYS)) {
        try {
          const changes = readLogChanges(entityFallback.getItem(storageKey));
          _entityStoreCache[key] = applyLogChanges(_entityStoreCache[key] || [], changes);
        } catch { /* retain the seeded rows */ }
      }
      for (const key of MANAGED_ENTITY_KEYS) {
        try {
          const prior = JSON.parse(entityFallback.getItem(MANAGED_CHANGE_KEYS[key]) || "[]");
          const base = _managedFallbackBase[key] = cloneStoreValue(_entityStoreCache[key] || []);
          // Seed the expected values for edits committed during a previous outage.
          for (const [id, from] of prior) {
            if (from !== null && !base.some(row => row.id === id)) base.push(from);
          }
          _entityStoreCache[key] = applyManagedRowChanges(base, prior);
        } catch { /* Keep an unreadable or conflicting journal intact. */ }
      }
      if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new CustomEvent("fitone:entityStoreReady", { detail: { source: "localstorage" } }));
      }
    });
}

seedEntityCacheFromLocalStorage();
const entityStoreReady = hydrateEntityStoreFromIndexedDb();

// ========== STORAGE READ/WRITE ==========
function loadData(key) {
  if (isEntityKey(key)) {
    const value = _entityStoreCache[key];
    if (typeof value === "undefined") return [];
    return cloneStoreValue(value);
  }

  try {
    return JSON.parse(localStorage.getItem(key)) || [];
  } catch {
    return [];
  }
}

function saveData(key, data) {
  if (isEntityKey(key) && (!hasCurrentStorageShell || entityUpgradeError)) {
    if (typeof showToast === "function") showToast(entityUpgradeError?.message || "Reload FitOne to use the updated storage.", "error");
    return;
  }
  if (MANAGED_CHANGE_KEYS[key] && Array.isArray(data)) {
    // Legacy callers submit a whole list. Persist only their actual changes.
    const before = _entityStoreCache[key] || [];
    const next = cloneStoreValue(data);
    const changes = managedRowChanges(before, next);
    _entityStoreCache[key] = next;
    return changeManagedEntries(key, current => applyManagedRowChanges(current, changes), before).catch(error => {
      if (_entityStoreCache[key] === next) _entityStoreCache[key] = before;
      showToast(error.message || "Changes could not be saved.", "error");
      emitDataChange({ source: "data", reason: "saveFailed" });
    });
  }
  if (isEntityKey(key)) {
    const previous = _entityStoreCache[key];
    const payload = cloneStoreValue(data);
    _entityStoreCache[key] = payload;

    void trackEntityWrite(() => entityStoreReady.then(() => withEntityWriteLocks([key], async () => {
      const db = await openEntityDb().catch(() => null);
      requireWritableEntityStorage();
      if (entityFallback.getItem(key) !== null) {
        if (!db) throw new Error("Pending browser records are retained. Try again when storage is available.");
        await reconcileRawFallback(db, key);
      }
      try {
        if (!db) throw new Error("IndexedDB unavailable");
        await writeEntityRecord(key, payload);
        _entityStoreCache[key] = payload;
      } catch (error) {
        requireWritableEntityStorage();
        if (entityFallback.getItem(key) !== null) throw error;
        entityFallback.setItem(key, JSON.stringify(payload));
        _entityStoreCache[key] = payload;
      }
    }))).catch(error => {
      if (_entityStoreCache[key] === payload) _entityStoreCache[key] = previous;
      showToast(error.message || "Changes could not be saved.", "error");
    });
    return;
  }

  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) {
    // Imported dynamically to avoid circular deps — showToast is in ui.js
    showToast("Storage full! Clear old data.", "error");
  }
}

// Workout rows and their related records share one durable commit.
function commitWorkoutRecords(...args) {
  return trackEntityWrite(() => commitWorkoutRecordsTracked(...args));
}

async function commitWorkoutRecordsTracked(records) {
  await entityStoreReady;
  const db = await openEntityDb().catch(() => null);
  requireWritableEntityStorage();
  return withWorkoutWriteLock(async () => {
    const pending = JSON.parse(entityFallback.getItem(WORKOUT_PENDING_KEY) || "null");
    if (pending && pending.entry.id !== records.entry.id) {
      throw new Error("Finish saving the pending workout first");
    }
    const { entry, sets, cardio } = pending || records;
    const draftIsCurrent = () => {
      const draft = JSON.parse(localStorage.getItem(WORKOUT_DRAFT_KEY) || "null");
      return draft && draft.id === entry.id && draft.revision === records.revision;
    };
    const incoming = {
      [KEYS.workouts]: [entry],
      [KEYS.strengthSets]: sets,
      [KEYS.cardios]: cardio ? [cardio] : [],
    };
    const append = (values) => {
      for (const key of WORKOUT_ENTITY_KEYS) values[key] = appendRowsById(values[key], incoming[key]);
    };

    if (!db) {
      const values = Object.fromEntries(WORKOUT_ENTITY_KEYS.map(key => [key, JSON.parse(entityFallback.getItem(key) || "[]")]));
      const fallback = readWorkoutFallback();
      const exists = applyWorkoutFallbackChanges(values[KEYS.workouts], fallback.stored).some(row => row.id === entry.id);
      if (!pending && !exists && !draftIsCurrent()) return { stale: true };
      if (pending || !exists) {
        entityFallback.setItem(WORKOUT_PENDING_KEY, JSON.stringify({ entry, sets, cardio }));
        append(values);
        for (const key of WORKOUT_ENTITY_KEYS) entityFallback.setItem(key, JSON.stringify(values[key]));
        entityFallback.removeItem(WORKOUT_PENDING_KEY);
      }
      values[KEYS.workouts] = applyWorkoutFallbackChanges(values[KEYS.workouts], fallback.stored);
      Object.assign(_entityStoreCache, values);
      return { added: !exists || !!pending, entry };
    }

    const fallback = readWorkoutFallback();
    const era = getWorkoutJournalEra(fallback);
    const { values, result } = await updateEntityRecords(db, WORKOUT_ENTITY_KEYS, next => {
      mergeWorkoutFallback(next, fallback);
      const exists = next[KEYS.workouts].some(row => row.id === entry.id);
      if (!pending && !exists && !draftIsCurrent()) return { stale: true };
      if (pending || !exists) append(next);
      return { added: !exists || !!pending, entry };
    }, { replayedUndo: era ? [KEYS.workouts, era] : undefined });
    Object.assign(_entityStoreCache, values);
    if (pending) {
      entityFallback.removeItem(WORKOUT_PENDING_KEY);
      try { clearReconciledWorkoutFallback(fallback); } catch { /* retry cleanup after the durable save */ }
    }
    return result;
  });
}

const importedActivityUndo = new WeakMap();
const workoutRecordUndo = new WeakMap();

function updateImportedActivity(values, id, restore, undoGuard) {
  const existing = values[KEYS.workouts].find(row => row.id === id);
  if (restore) {
    if (existing) return existing; // An intentional reimport supersedes the old Undo.
    values[KEYS.workouts] = values[KEYS.workouts].concat(restore);
    const linked = importedActivityUndo.get(restore);
    for (const key of [KEYS.strengthSets, KEYS.cardios]) {
      values[key] = appendRowsById(values[key], linked?.[key] || []);
    }
    return restore;
  }
  if (!existing) return;
  const linked = {};
  for (const key of [KEYS.strengthSets, KEYS.cardios]) {
    linked[key] = values[key].filter(row => row.workout_id === id);
    values[key] = values[key].filter(row => row.workout_id !== id);
  }
  values[KEYS.workouts] = values[KEYS.workouts].filter(row => row.id !== id);
  undoGuard.scope = [KEYS.workouts, ...Object.keys(linked).filter(key => linked[key].length)];
  importedActivityUndo.set(existing, linked);
  return existing;
}

function changeWorkoutRecord(...args) {
  return trackEntityWrite(() => changeWorkoutRecordTracked(...args));
}

async function changeWorkoutRecordTracked(id, restore) {
  await entityStoreReady;
  const db = await openEntityDb().catch(() => null);
  requireWritableEntityStorage();
  return withWorkoutWriteLock(async () => {
    const fallback = readWorkoutFallback();
    const entries = JSON.parse(fallback.stored[WORKOUT_CHANGES_KEY] || "[]");
    const era = entries[0]?.[2];
    const undoGuard = restore ? workoutRecordUndo.get(restore) : {};
    if (restore && !undoGuard) throw staleRecordUndo();
    if (restore && !db) checkUndoJournal(undoGuard, era);
    if (fallback.pendingId === id) throw new Error("Finish the pending save before changing this workout");
    if (typeof id === "string" && /^import-activity-[0-9a-f]{64}$/.test(id)) {
      // The complete imported pair may only be visible in IndexedDB.
      if (!db) throw new Error("Activity storage is unavailable. No records were changed.");
      await reconcileWorkoutFallback(db, fallback);
      const { values, result } = await updateEntityRecords(db, WORKOUT_ENTITY_KEYS,
        current => updateImportedActivity(current, id, restore, undoGuard), { changedOnly: true, undoGuard });
      if (!restore && result) workoutRecordUndo.set(result, undoGuard);
      Object.assign(_entityStoreCache, values);
      return result;
    }
    const update = values => {
      const current = values[KEYS.workouts];
      const item = current.find(row => row.id === id);
      values[KEYS.workouts] = restore
        ? appendRowsById(current, [restore])
        : current.filter(row => row.id !== id);
      return item;
    };
    if (db) {
      // Retire all older fallback operations before accepting a newer mutation.
      // If cleanup fails, the new mutation has not happened and can be retried.
      await reconcileWorkoutFallback(db, fallback);
      const { values, result } = await updateEntityRecords(db, [KEYS.workouts], update, { undoGuard });
      if (!restore && result) workoutRecordUndo.set(result, undoGuard);
      Object.assign(_entityStoreCache, values);
      return result;
    }
    const values = readLocalWorkouts(fallback);
    const item = update(values);
    if (!restore && !item) return;
    if (!navigator.locks) throw staleRecordUndo();
    const changes = new Map(entries);
    changes.set(id, restore || null);
    const next = [...changes];
    const journalEra = era || uid();
    next[0].push(journalEra);
    // This single atomic write is the fallback commit point for Delete and Undo.
    entityFallback.setItem(WORKOUT_CHANGES_KEY, JSON.stringify(next));
    if (!restore) workoutRecordUndo.set(item, { era: journalEra });
    Object.assign(_entityStoreCache, values);
    return item;
  });
}

function readLocalWorkouts(fallback = readWorkoutFallback()) {
  const values = Object.fromEntries(WORKOUT_ENTITY_KEYS.map(key => [key, []]));
  mergeWorkoutFallback(values, fallback);
  return values;
}

async function refreshCommittedWorkouts() {
  await entityStoreReady;
  const rows = await loadEntityRecords().catch(() => null);
  if (!rows) {
    Object.assign(_entityStoreCache, readLocalWorkouts());
    return;
  }
  const values = Object.fromEntries(WORKOUT_ENTITY_KEYS.map(key => [key, rows.find(row => row.key === key)?.value || []]));
  mergeWorkoutFallback(values, readWorkoutFallback());
  Object.assign(_entityStoreCache, values);
}

function emitDataChange(detail) {
  if (typeof window.notifyDataChanged === "function") {
    window.notifyDataChanged(detail || {});
  }
}

function appendEntityItem(key, item) {
  const rows = loadData(key);
  rows.push(item);
  saveData(key, rows);
  return rows;
}

function replaceEntityItems(key, items) {
  const rows = Array.isArray(items) ? items : [];
  saveData(key, rows);
  return rows;
}

if (typeof window !== "undefined") {
  window.fitOneDataApi = Object.assign(window.fitOneDataApi || {}, {
    loadData,
    saveData,
    emitDataChange,
    appendEntityItem,
    replaceEntityItems,
    changeManagedEntries,
  });
  window.loadData = loadData;
  window.KEYS = KEYS;
}

function defaultSettings() {
  const nowIso = new Date().toISOString();
  return {
    calorieGoal: 2000,
    proteinGoal: 150,
    carbsGoal: 250,
    fatGoal: 65,
    goalDayProfile: "training",
    goalMacroProfiles: null,
    lastGoalSyncAt: 0,
    lastGoalSyncConfidence: 0,
    lastGoalSyncTDEE: 0,
    workoutGoal: 4,
    waterGoal: 2000,
    weightUnit: "kg",
    measureUnit: "cm",
    darkMode: true,
    experienceLevel: "beginner",
    uiComplexityMode: "auto",
    accentColor: "#8B5CF6",
    hapticsEnabled: true,
    bodyGoal: "maintain",
    localOnlyMode: true,
    localOnlyStrictMode: true,
    uxLockEnabled: true,
    subscriptionFreeForever: true,
    monetizationNotes:
      "Core tracking will remain free; if monetization is added, it will be optional and transparent.",
    monetizationHistory: [
      { date: nowIso, version: "1.0.0", note: "Initial release. No paid features." },
    ],
    uxTelemetryEnabled: false,
    aiModulesEnabled: false,
    socialEnabled: false,
    disableCooldownSuggestions: false,
    pwaInstallPromptEnabled: true,
    pwaUpdateAutoApply: false,
    autoBackupEnabled: false,
    autoBackupFrequencyDays: 7,
    autoBackupLastRunAt: 0,
    webhookEnabled: false,
    webhookUrl: "",
    webhookEvents: ["food_logged", "workout_logged", "body_logged", "water_logged", "goal_completed", "wellness_saved"],
    connectedWearables: [],
    competitionName: "",
    competitionDate: "",
    competitionDivision: "",
    plannerDefaultProtocolId: "",
    gyms: [],
    // W15.1 Profile Identity
    displayName: "",
    bio: "",
    avatar: "",
    age: "",
    height: "",
    // W16 Workout Settings
    defaultRestTime: 90,
    defaultCompoundRestTime: 150,
    defaultIsolationRestTime: 75,
    plateSystem: "kg",
    autoLock: false,
    autoLockActiveOnly: true,
    autoAdvance: false,
    focusMode: false,
    voiceCountdown: false,
    pushNotifications: false,
    emailSummaries: false,
    streakActiveRule: "any-log",
    streakFreezesPerWeek: 2,
    streakRestProtection: true,
  };
}

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(KEYS.settings));
    return s ? { ...defaultSettings(), ...s } : defaultSettings();
  } catch {
    return defaultSettings();
  }
}

// Mutable settings state — shared across modules
let settings = loadSettings();

function updateSettings(newSettings) {
  settings = newSettings;
}

// ========== TDEE DATA ==========
function loadTDEEData() {
  const value = loadData(KEYS.tdee);
  if (!value || Array.isArray(value)) return null;
  return value;
}

function saveTDEEData(data) {
  saveData(KEYS.tdee, data || null);
}

function ensureRoutineMigrations() {
  const protocols = loadData(KEYS.protocols);
  let changed = false;
  const migrated = protocols.map((p) => {
    const next = { ...p };
    if (typeof next.version !== "number") {
      next.version = 1;
      changed = true;
    }
    if (!next.createdAt) {
      next.createdAt = next.timestamp || Date.now();
      changed = true;
    }
    if (typeof next.baseRoutineId === "undefined") {
      next.baseRoutineId = null;
      changed = true;
    }
    if (!Array.isArray(next.plannedSets)) {
      next.plannedSets = [];
      changed = true;
    }
    return next;
  });
  if (changed) saveData(KEYS.protocols, migrated);
}

ensureRoutineMigrations();

function coerceMicronutrient(value, decimals) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  const d = Number.isFinite(Number(decimals)) ? Math.max(0, Number(decimals)) : 0;
  if (d === 0) return Math.round(n);
  const factor = Math.pow(10, d);
  return Math.round(n * factor) / factor;
}

function normalizeMicronutrientFields(entry) {
  const source = entry || {};
  const fiber = coerceMicronutrient(source.fiber, 1);
  const sugar = coerceMicronutrient(source.sugar, 1);
  const sodium = coerceMicronutrient(source.sodium, 0);

  const rawFiber = Number(source.fiber);
  const rawSugar = Number(source.sugar);
  const rawSodium = Number(source.sodium);

  const changed =
    !Number.isFinite(rawFiber) || rawFiber !== fiber || String(source.fiber).trim() === "" ||
    !Number.isFinite(rawSugar) || rawSugar !== sugar || String(source.sugar).trim() === "" ||
    !Number.isFinite(rawSodium) || rawSodium !== sodium || String(source.sodium).trim() === "";

  return {
    changed,
    value: {
      ...source,
      fiber,
      sugar,
      sodium,
    },
  };
}

function ensureFoodSchemaMigrations() {
  const migrateList = function (key) {
    const rows = loadData(key);
    if (!Array.isArray(rows) || !rows.length) return;

    let changed = false;
    const normalized = rows.map(function (row) {
      const next = normalizeMicronutrientFields(row);
      if (next.changed) changed = true;
      return next.value;
    });
    if (changed) saveData(key, normalized);
  };

  migrateList(KEYS.food);
  migrateList(KEYS.foodItems);
  migrateList(KEYS.favorites);

  const templates = loadData(KEYS.mealTemplates);
  if (Array.isArray(templates) && templates.length) {
    let changed = false;
    const normalizedTemplates = templates.map(function (tpl) {
      const template = tpl || {};
      const items = Array.isArray(template.items) ? template.items : [];
      let templateChanged = false;
      const nextItems = items.map(function (item) {
        const next = normalizeMicronutrientFields(item);
        if (next.changed) templateChanged = true;
        return next.value;
      });
      if (templateChanged) {
        changed = true;
        return {
          ...template,
          items: nextItems,
        };
      }
      return template;
    });
    if (changed) saveData(KEYS.mealTemplates, normalizedTemplates);
  }
}

ensureFoodSchemaMigrations();

function getPrimaryBodyweight() {
  const body = loadData(KEYS.body)
    .filter((b) => typeof b.weight === "number")
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  return body.length ? body[0].weight : 0;
}

function computeEffectiveLoad(exercise, set, userBodyweight) {
  const rawWeight = Number(set && set.weight) || 0;
  if (!exercise || !exercise.isAssistedBodyweight) return rawWeight;
  const bw = Number(userBodyweight) || 0;
  return Math.max(0, bw - rawWeight);
}

function calculate1RM(weight, reps) {
  const w = Number(weight);
  const r = Number(reps);
  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(r) || r <= 0) return 0;
  if (r === 1) return Math.round(w * 10) / 10;
  return Math.round(w * (1 + r / 30) * 10) / 10;
}

function calculateExerciseEstimated1RM(exercise) {
  if (!exercise) return 0;
  if (Array.isArray(exercise.sets) && exercise.sets.length) {
    return exercise.sets.reduce((best, set) => {
      return Math.max(best, calculate1RM(set && set.weight, set && set.reps));
    }, 0);
  }
  return calculate1RM(exercise.weight, exercise.reps);
}

function trackUXTelemetry(path) {
  if (!settings.uxTelemetryEnabled || !path) return;
  const telemetry = loadUXTelemetry();
  const parts = path.split(".");
  let ref = telemetry;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (!ref[key] || typeof ref[key] !== "object") ref[key] = {};
    ref = ref[key];
  }
  const leaf = parts[parts.length - 1];
  ref[leaf] = (Number(ref[leaf]) || 0) + 1;
  saveData(KEYS.uxTelemetry, telemetry);
}

function defaultUXTelemetry() {
  return {
    logging: {
      undoCount: 0,
      deletedEntryImmediately: 0,
    },
    navigation: {
      backWithin2sOfNavigate: 0,
    },
  };
}

function loadUXTelemetry() {
  const telemetry = loadData(KEYS.uxTelemetry);
  if (Array.isArray(telemetry)) {
    return defaultUXTelemetry();
  }
  return { ...defaultUXTelemetry(), ...(telemetry || {}) };
}

function resetUXTelemetry() {
  saveData(KEYS.uxTelemetry, defaultUXTelemetry());
}

function getMachineSetupsByExercise(exerciseName) {
  const normalized = (exerciseName || "").trim().toLowerCase();
  if (!normalized) return [];
  return loadData(KEYS.machineSetups)
    .filter((s) => (s.exerciseId || "").toLowerCase() === normalized)
    .sort((a, b) => (b.lastUsed || "").localeCompare(a.lastUsed || ""));
}

function upsertMachineSetup(exerciseName, gymName, notes) {
  const normalized = (exerciseName || "").trim().toLowerCase();
  if (!normalized || !notes.trim()) return null;
  const setups = loadData(KEYS.machineSetups);
  const idx = setups.findIndex(
    (s) =>
      (s.exerciseId || "").toLowerCase() === normalized &&
      (s.gymName || "") === (gymName || "") &&
      (s.notes || "").trim().toLowerCase() === notes.trim().toLowerCase()
  );
  const now = new Date().toISOString();
  if (idx >= 0) {
    setups[idx] = { ...setups[idx], lastUsed: now, notes: notes.trim() };
    saveData(KEYS.machineSetups, setups);
    return setups[idx];
  }
  const next = {
    id: uid(),
    exerciseId: normalized,
    gymName: gymName || null,
    notes: notes.trim(),
    lastUsed: now,
  };
  setups.push(next);
  saveData(KEYS.machineSetups, setups);
  return next;
}

async function updateRoutineWithWorkoutChanges(routineId, workoutExercises) {
  let updated = null;
  await changeManagedEntries(KEYS.protocols, routines => {
    const current = routines.find(r => r.id === routineId);
    if (!current) throw new Error("Routine no longer exists.");
    updated = { ...current, exercises: workoutExercises, version: (current.version || 1) + 1, updatedAt: Date.now() };
    return routines.map(r => r.id === routineId ? updated : r);
  });
  return updated;
}

async function createRoutineVariantFromWorkout(routineId, workoutName, workoutExercises) {
  const variantId = uid();
  let variant;
  await changeManagedEntries(KEYS.protocols, routines => {
    const base = routines.find(r => r.id === routineId);
    if (!base) throw new Error("Routine no longer exists.");
    variant = { ...base, id: variantId, name: (workoutName || base.name || "Routine") + " (Variant)",
      exercises: workoutExercises, version: 1, baseRoutineId: base.id, createdAt: Date.now() };
    return routines.concat(variant);
  });
  return variant;
}

function estimateLocalStorageSize() {
  let total = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    const value = localStorage.getItem(key) || "";
    total += key.length + value.length;
  }
  return total;
}

function getRecentActivity(limit) {
  const maxItems = Number(limit) > 0 ? Number(limit) : 60;
  const timeline = [];
  const weightUnit = String(settings.weightUnit || "kg").toUpperCase();
  const proteinGoal = Math.max(0, Number(settings.proteinGoal) || 0);

  const workouts = loadData(KEYS.workouts);
  workouts.forEach((w) => {
    const exCount = Array.isArray(w.exercises) ? w.exercises.length : 0;
    const volume = (w.exercises || []).reduce(function (sum, ex) {
      if (Array.isArray(ex.sets)) {
        return sum + ex.sets.reduce(function (s, set) {
          return s + (Number(set.weight) || 0) * (Number(set.reps) || 0);
        }, 0);
      }
      return sum + (Number(ex.weight) || 0) * (Number(ex.reps) || 0) * (Number(ex.sets) || 0);
    }, 0);
    timeline.push({
      id: w.id ?? uid(),
      type: "workout",
      icon: "fitness_center",
      title: (w.name || "Workout") + " completed",
      subtitle: exCount + " exercises • " + (w.duration || 0) + " min • " + Math.round(volume).toLocaleString() + " kg",
      context: "FitOne",
      tone: "workout",
      kpis: [
        exCount + " exercises",
        (w.duration || 0) + " min",
        Math.round(volume).toLocaleString() + " kg",
      ],
      actionLabel: "Open workout",
      date: w.date,
      timestamp: Number(w.timestamp) || 0,
      ts: Number(w.timestamp) || new Date((w.date || today()) + "T00:00:00").getTime(),
    });
  });

  const foodLogs = loadData(KEYS.food);
  const foodByDate = {};
  foodLogs.forEach((f) => {
    const d = f.date || today();
    if (!foodByDate[d]) {
      foodByDate[d] = { calories: 0, protein: 0, count: 0, ts: Number(f.timestamp) || 0 };
    }
    foodByDate[d].calories += Number(f.calories) || 0;
    foodByDate[d].protein += Number(f.protein) || 0;
    foodByDate[d].count += 1;
    foodByDate[d].ts = Math.max(foodByDate[d].ts, Number(f.timestamp) || 0);
  });
  Object.keys(foodByDate).forEach((d) => {
    const entry = foodByDate[d];
    timeline.push({
      id: "food-" + d,
      type: "food",
      icon: "restaurant",
      title: "Nutrition logged",
      subtitle: Math.round(entry.calories) + " kcal • " + Math.round(entry.protein) + "g protein • " + entry.count + " entries",
      context: "FitOne",
      tone: entry.protein >= proteinGoal && proteinGoal > 0 ? "fuel" : "food",
      kpis: [
        Math.round(entry.protein) + "g protein",
        Math.round(entry.calories) + " kcal",
        entry.count + " logs",
      ],
      actionLabel: "Open nutrition log",
      date: d,
      timestamp: entry.ts,
      ts: entry.ts || new Date(d + "T12:00:00").getTime(),
    });
  });

  const body = loadData(KEYS.body);
  body.forEach((b) => {
    const wt = Number(b.weight);
    timeline.push({
      id: b.id || ("body-" + (b.date || today())),
      type: "body",
      icon: "straighten",
      title: "Body metrics updated",
      subtitle: Number.isFinite(wt) ? (wt + " " + weightUnit) : "Measurement logged",
      context: "FitOne",
      tone: "body",
      kpis: Number.isFinite(wt) ? [wt + " " + weightUnit, "Recovery logged"] : ["Measurement logged"],
      actionLabel: "Open body log",
      date: b.date,
      timestamp: Number(b.timestamp) || 0,
      ts: Number(b.timestamp) || new Date((b.date || today()) + "T12:00:00").getTime(),
    });
  });

  let prList = [];
  if (typeof loadPRs === "function") {
    prList = loadPRs();
  } else {
    try { prList = JSON.parse(localStorage.getItem("ft_personal_records")) || []; } catch { prList = []; }
  }
  prList.forEach((pr) => {
    const unit = pr.type === "reps" ? "reps" : weightUnit;
    timeline.push({
      id: pr.id || uid(),
      type: "pr",
      icon: "bolt",
      title: "PR: " + (pr.exercise || "Exercise"),
      subtitle: (pr.value || "--") + " " + unit + " • " + String((pr.type || "weight")).toUpperCase() + "",
      context: "FitOne",
      badge: "ELITE PERFORMANCE",
      hot: true,
      tone: "hot",
      kpis: [
        (pr.value || "--") + " " + unit,
        String(pr.type || "weight").toUpperCase(),
      ],
      actionLabel: "Open deep dive",
      exercise: pr.exercise || "",
      date: pr.date,
      timestamp: Number(pr.timestamp) || 0,
      ts: Number(pr.timestamp) || new Date((pr.date || today()) + "T12:00:00").getTime(),
    });
  });

  try {
    const unlocked = JSON.parse(localStorage.getItem("ft_achievements")) || {};
    const defs = typeof ACHIEVEMENT_DEFS !== "undefined" ? ACHIEVEMENT_DEFS : [];
    Object.keys(unlocked).forEach((id) => {
      const meta = unlocked[id] || {};
      const def = defs.find(function (d) { return d.id === id; });
      timeline.push({
        id: "ach-" + id,
        type: "achievement",
        icon: def && typeof achievementIcon === "function" ? achievementIcon(def.category) : "emoji_events",
        title: "Achievement unlocked",
        subtitle: def && def.name ? def.name : id,
        context: "FitOne",
        tone: "achievement",
        kpis: ["Milestone", "Profile reward"],
        actionLabel: "Open profile",
        date: meta.date || today(),
        timestamp: Number(meta.unlockedAt) || 0,
        ts: Number(meta.unlockedAt) || new Date((meta.date || today()) + "T12:00:00").getTime(),
      });
    });
  } catch {}

  const streak = calculateStreak();
  if (streak >= 3) {
    timeline.push({
      id: "streak-" + streak,
      type: "streak",
      icon: "local_fire_department",
      title: "Streak milestone",
      subtitle: streak + " days active in a row",
      context: "FitOne",
      tone: "streak",
      kpis: [streak + " day run", "Momentum protected"],
      actionLabel: "Open profile",
      date: today(),
      timestamp: Date.now() - 60 * 1000,
      ts: Date.now() - 60 * 1000,
    });
  }

  return timeline
    .sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); })
    .slice(0, maxItems);
}

function getWorkoutVolume(workout) {
  if (typeof HevyCsv !== "undefined" && HevyCsv.isHevy(workout)) return HevyCsv.volumeKg(workout);
  return (workout && workout.exercises ? workout.exercises : []).reduce(function (sum, ex) {
    if (Array.isArray(ex.sets) && ex.sets.length) {
      return sum + ex.sets.reduce(function (setSum, set) {
        return setSum + (Number(set.weight) || 0) * (Number(set.reps) || 0);
      }, 0);
    }
    return sum + (Number(ex.weight) || 0) * (Number(ex.reps) || 0) * Math.max(1, Number(ex.sets) || 1);
  }, 0);
}

function calculateWeeklyStats(referenceDate, { workouts, cardios, food, body }) {
  // Move by local calendar days. A week containing a clock change still has seven dates.
  const reference = new Date(referenceDate + "T12:00:00");
  const mondayOffset = (reference.getDay() + 6) % 7;
  const dateOffset = days => {
    const date = new Date(reference);
    date.setDate(date.getDate() + days);
    return localDateStr(date);
  };
  const elapsedDays = mondayOffset + 1;

  // Linked cardio rows are workout details, including those left after deleting a workout.
  const standaloneCardio = cardios.filter(row => row.workout_id == null || row.workout_id === "");

  function summarize(endOffset) {
    const startOffset = endOffset - mondayOffset;
    const dates = new Set(Array.from({ length: elapsedDays }, (_, index) => dateOffset(startOffset + index)));
    const includes = row => dates.has(row.date);
    const sessions = rows => new Set(rows.filter(includes).map(row => row.id === "" ? row : row.id ?? row)).size;

    const proteinByDay = new Map();
    for (const row of food.filter(includes)) {
      const protein = Number(row.protein);
      const grams = Number.isFinite(protein) && protein > 0 ? protein : 0;
      proteinByDay.set(row.date, (proteinByDay.get(row.date) || 0) + grams);
    }
    const proteinDays = proteinByDay.size;
    const proteinAverage = proteinDays
      ? [...proteinByDay.values()].reduce((sum, grams) => sum + grams, 0) / proteinDays
      : null;

    // Use the latest comparable measurement on each day, so repeat weigh-ins
    // don't give that day more influence on the average.
    const recordedWeight = body.filter(includes).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    const weightByDay = new Map();
    let unknownWeightUnits = 0;
    for (const row of recordedWeight) {
      const weight = Number(row.weight);
      if (!Number.isFinite(weight) || weight <= 0) continue;
      const unit = String(row.weightUnit || "").toLowerCase().trim();
      if (unit === "kg") weightByDay.set(row.date, weight);
      else if (unit === "lbs" || unit === "lb") weightByDay.set(row.date, weight * 0.45359237);
      else unknownWeightUnits++;
    }
    const weightDays = weightByDay.size;
    return {
      start: dateOffset(startOffset), end: dateOffset(endOffset),
      sessions: sessions(workouts) + sessions(standaloneCardio),
      proteinAverage, proteinDays, weightDays, unknownWeightUnits,
      averageWeightKg: weightDays
        ? [...weightByDay.values()].reduce((sum, kg) => sum + kg, 0) / weightDays
        : null,
    };
  }

  const current = summarize(0);
  const previous = summarize(-7);
  const weightDeltaKg = current.weightDays >= 2 && previous.weightDays >= 2
    ? current.averageWeightKg - previous.averageWeightKg
    : null;
  return { current, previous, elapsedDays, weightDeltaKg };
}

function getWeeklyPerformanceSummary(referenceDate) {
  const anchor = referenceDate || today();
  const dayMs = 24 * 60 * 60 * 1000;
  const anchorDate = new Date(anchor + "T12:00:00");
  const currentStart = new Date(anchorDate.getTime() - (6 * dayMs));
  const previousEnd = new Date(currentStart.getTime() - dayMs);
  const previousStart = new Date(previousEnd.getTime() - (6 * dayMs));

  const inRange = function (date, start, end) {
    if (!date) return false;
    return date >= localDateStr(start) && date <= localDateStr(end);
  };

  const workouts = loadData(KEYS.workouts);
  const currentVolume = workouts
    .filter(function (w) { return inRange(w.date, currentStart, anchorDate); })
    .reduce(function (sum, w) { return sum + getWorkoutVolume(w); }, 0);
  const previousVolume = workouts
    .filter(function (w) { return inRange(w.date, previousStart, previousEnd); })
    .reduce(function (sum, w) { return sum + getWorkoutVolume(w); }, 0);

  let changePct = 0;
  if (previousVolume > 0) {
    changePct = Math.round(((currentVolume - previousVolume) / previousVolume) * 100);
  } else if (currentVolume > 0) {
    changePct = 100;
  }

  return {
    currentVolume,
    previousVolume,
    changePct,
    generatedAt: Date.now(),
  };
}

const MUSCLE_VOLUME_WEEKLY_LANDMARKS = {
  chest: { label: "Chest", mev: 8, mrv: 22 },
  back: { label: "Back", mev: 8, mrv: 24 },
  lats: { label: "Lats", mev: 6, mrv: 22 },
  shoulders: { label: "Shoulders", mev: 6, mrv: 20 },
  biceps: { label: "Biceps", mev: 6, mrv: 18 },
  triceps: { label: "Triceps", mev: 6, mrv: 18 },
  quads: { label: "Quads", mev: 8, mrv: 24 },
  hamstrings: { label: "Hamstrings", mev: 6, mrv: 18 },
  glutes: { label: "Glutes", mev: 6, mrv: 20 },
  calves: { label: "Calves", mev: 6, mrv: 16 },
  abs: { label: "Abs", mev: 6, mrv: 20 },
};

function getFallbackMuscleTags(exerciseName) {
  const name = String(exerciseName || "").toLowerCase();
  if (!name) return { primary: [], secondary: [] };

  if (name.includes("bench") || name.includes("fly") || name.includes("dip") || name.includes("push-up")) {
    return { primary: ["chest"], secondary: ["triceps", "shoulders"] };
  }
  if (name.includes("row") || name.includes("pull-up") || name.includes("pulldown") || name.includes("chin-up")) {
    return { primary: ["back", "lats"], secondary: ["biceps"] };
  }
  if (name.includes("squat") || name.includes("lunge") || name.includes("leg press") || name.includes("leg extension")) {
    return { primary: ["quads", "glutes"], secondary: ["hamstrings"] };
  }
  if (name.includes("deadlift") || name.includes("rdl") || name.includes("hip thrust") || name.includes("leg curl")) {
    return { primary: ["hamstrings", "glutes"], secondary: ["back"] };
  }
  if (name.includes("curl")) {
    return { primary: ["biceps"], secondary: [] };
  }
  if (name.includes("tricep") || name.includes("pushdown") || name.includes("skull")) {
    return { primary: ["triceps"], secondary: [] };
  }
  if (name.includes("press") || name.includes("raise") || name.includes("shoulder")) {
    return { primary: ["shoulders"], secondary: ["triceps"] };
  }
  if (name.includes("calf")) {
    return { primary: ["calves"], secondary: [] };
  }
  if (name.includes("plank") || name.includes("crunch") || name.includes("ab") || name.includes("core")) {
    return { primary: ["abs"], secondary: [] };
  }
  return { primary: [], secondary: [] };
}

function resolveExerciseMuscleTags(exerciseName) {
  const info = typeof getExerciseInfo === "function" ? getExerciseInfo(exerciseName) : null;
  const primary = Array.isArray(info && info.primary)
    ? info.primary.filter((m) => MUSCLE_VOLUME_WEEKLY_LANDMARKS[m])
    : [];
  const secondary = Array.isArray(info && info.secondary)
    ? info.secondary.filter((m) => MUSCLE_VOLUME_WEEKLY_LANDMARKS[m] && !primary.includes(m))
    : [];

  if (primary.length || secondary.length) {
    return { primary, secondary };
  }

  return getFallbackMuscleTags(exerciseName);
}

function classifyMuscleVolumeStatus(setCount, mev, mrv) {
  if (setCount > mrv) return "over";
  if (setCount < mev) return "under";
  return "in-range";
}

function getWeeklyMuscleVolumeStats(weeksBack) {
  const back = Math.max(0, Number(weeksBack) || 0);
  const weekStart = new Date();
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - weekStart.getDay() - back * 7);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);

  const startDate = localDateStr(weekStart);
  const endExclusive = localDateStr(weekEnd);
  const endDisplay = localDateStr(new Date(weekEnd.getTime() - 24 * 60 * 60 * 1000));

  const muscles = {};
  Object.keys(MUSCLE_VOLUME_WEEKLY_LANDMARKS).forEach((key) => {
    muscles[key] = 0;
  });

  const workouts = loadData(KEYS.workouts).filter((w) => w.date >= startDate && w.date < endExclusive);
  let totalSetEntries = 0;

  workouts.forEach((workout) => {
    (workout.exercises || []).forEach((exercise) => {
      const setCount = Array.isArray(exercise.sets)
        ? exercise.sets.length
        : Math.max(0, Number(exercise.sets) || 0);
      if (setCount <= 0) return;

      const tags = resolveExerciseMuscleTags(exercise.name);
      let primary = (tags.primary || []).filter((m) => MUSCLE_VOLUME_WEEKLY_LANDMARKS[m]);
      let secondary = (tags.secondary || []).filter((m) => MUSCLE_VOLUME_WEEKLY_LANDMARKS[m] && !primary.includes(m));

      if (!primary.length && secondary.length) {
        primary = [secondary[0]];
        secondary = secondary.slice(1);
      }
      if (!primary.length && !secondary.length) return;

      totalSetEntries += setCount;
      primary.forEach((muscle) => {
        muscles[muscle] = (muscles[muscle] || 0) + setCount;
      });
      secondary.forEach((muscle) => {
        muscles[muscle] = (muscles[muscle] || 0) + setCount * 0.5;
      });
    });
  });

  const rows = Object.keys(MUSCLE_VOLUME_WEEKLY_LANDMARKS)
    .map((muscle) => {
      const landmark = MUSCLE_VOLUME_WEEKLY_LANDMARKS[muscle];
      const sets = Math.round((muscles[muscle] || 0) * 10) / 10;
      const status = classifyMuscleVolumeStatus(sets, landmark.mev, landmark.mrv);
      const pctOfMrv = landmark.mrv > 0 ? Math.min(100, (sets / landmark.mrv) * 100) : 0;
      return {
        key: muscle,
        label: landmark.label,
        sets,
        mev: landmark.mev,
        mrv: landmark.mrv,
        status,
        pctOfMrv,
      };
    })
    .sort((a, b) => b.sets - a.sets);

  const activeRows = rows.filter((row) => row.sets > 0);
  const overCount = activeRows.filter((row) => row.status === "over").length;
  const underCount = activeRows.filter((row) => row.status === "under").length;

  let statusTone = "neutral";
  let statusMessage = "Log weighted sets to unlock weekly muscle volume guidance.";
  if (totalSetEntries > 0) {
    if (overCount > 0) {
      statusTone = "over";
      statusMessage = overCount + " active muscle group" + (overCount === 1 ? "" : "s") + " above MRV this week.";
    } else if (underCount > 0) {
      statusTone = "under";
      statusMessage = underCount + " active muscle group" + (underCount === 1 ? "" : "s") + " below MEV this week.";
    } else {
      statusTone = "in-range";
      statusMessage = "Active muscle groups are inside the MEV-MRV weekly target zone.";
    }
  }

  return {
    startDate,
    endDate: endDisplay,
    workouts: workouts.length,
    totalSetEntries,
    muscles: rows,
    statusTone,
    statusMessage,
  };
}

function getNotifications(limit) {
  const maxItems = Number(limit) > 0 ? Number(limit) : 24;
  const notifications = [];
  const now = Date.now();

  const recentActivity = getRecentActivity(80);
  recentActivity
    .filter(function (item) { return item.type === "pr"; })
    .slice(0, 8)
    .forEach(function (item) {
      notifications.push({
        id: "notif-pr-" + String(item.id || uid()),
        type: "pr",
        icon: "military_tech",
        title: "New PR Set",
        description: item.title + " • " + (item.subtitle || "Elite performance unlocked."),
        timestamp: Number(item.timestamp) || Number(item.ts) || now,
        ts: Number(item.ts) || Number(item.timestamp) || now,
      });
    });

  try {
    const unlocked = JSON.parse(localStorage.getItem("ft_achievements")) || {};
    const defs = typeof ACHIEVEMENT_DEFS !== "undefined" ? ACHIEVEMENT_DEFS : [];
    Object.keys(unlocked).forEach(function (id) {
      const meta = unlocked[id] || {};
      const def = defs.find(function (d) { return d.id === id; });
      const ts = Number(meta.unlockedAt) || new Date((meta.date || today()) + "T12:00:00").getTime();
      notifications.push({
        id: "notif-ach-" + id,
        type: "achievement",
        icon: "emoji_events",
        title: "Achievement Unlocked",
        description: (def && def.name) ? def.name : "New badge unlocked.",
        timestamp: ts,
        ts,
      });
    });
  } catch {
    // ignore malformed achievement payloads
  }

  const streak = calculateStreak();
  if (streak >= 3) {
    notifications.push({
      id: "notif-streak-" + streak,
      type: "streak",
      icon: "local_fire_department",
      title: "Streak Milestone",
      description: "Don't lose your " + streak + "-day streak!",
      timestamp: now - (5 * 60 * 1000),
      ts: now - (5 * 60 * 1000),
    });
  }

  const todaysFood = loadData(KEYS.food).filter(function (f) { return f.date === today(); });
  const calories = todaysFood.reduce(function (sum, f) { return sum + (Number(f.calories) || 0); }, 0);
  const protein = todaysFood.reduce(function (sum, f) { return sum + (Number(f.protein) || 0); }, 0);
  const water = getWaterToday();
  const completedGoals = [];
  if (Number(settings.calorieGoal) > 0 && calories >= Number(settings.calorieGoal)) completedGoals.push("calorie");
  if (Number(settings.proteinGoal) > 0 && protein >= Number(settings.proteinGoal)) completedGoals.push("protein");
  if (Number(settings.waterGoal) > 0 && water >= Number(settings.waterGoal)) completedGoals.push("water");

  if (completedGoals.length) {
    notifications.push({
      id: "notif-goals-" + today() + "-" + completedGoals.join("-"),
      type: "goal",
      icon: "task_alt",
      title: "Goal Completed",
      description: "You hit your " + completedGoals.join(", ") + " goal" + (completedGoals.length > 1 ? "s" : "") + " today.",
      timestamp: now - (2 * 60 * 1000),
      ts: now - (2 * 60 * 1000),
    });
  }

  return notifications
    .sort(function (a, b) { return (Number(b.ts) || 0) - (Number(a.ts) || 0); })
    .slice(0, maxItems);
}

// ========== STREAK ==========
function calculateStreak() {
  const food = loadData(KEYS.food);
  const workouts = loadData(KEYS.workouts);
  const body = loadData(KEYS.body);
  const wellness = loadData(KEYS.wellness);
  const foodDates = new Set(food.map((f) => f.date));
  const workoutDates = new Set(workouts.map((w) => w.date));
  const bodyDates = new Set(body.map((b) => b.date));
  const wellnessDates = new Set(wellness.map((w) => w.date));

  const rule = String(settings.streakActiveRule || "any-log");
  const freezeLimit = Math.max(0, Math.min(2, Number(settings.streakFreezesPerWeek) || 0));
  const restProtection = settings.streakRestProtection !== false;

  function isDayCounted(dateStr) {
    const hasFood = foodDates.has(dateStr);
    const hasWorkout = workoutDates.has(dateStr);
    const hasRecoveryLog = bodyDates.has(dateStr) || wellnessDates.has(dateStr);

    let active = false;
    if (rule === "workout-only") {
      active = hasWorkout;
    } else if (rule === "food-workout") {
      active = hasFood && hasWorkout;
    } else {
      active = hasFood || hasWorkout;
    }

    if (!active && restProtection && hasRecoveryLog) {
      active = true;
    }
    return active;
  }

  function weekKey(dateObj) {
    const start = new Date(dateObj);
    start.setHours(12, 0, 0, 0);
    const day = start.getDay();
    start.setDate(start.getDate() - (day === 0 ? 6 : day - 1));
    return localDateStr(start);
  }

  let streak = 0;
  const freezeUsage = {};
  const d = new Date();

  // If today has no activity yet, start from yesterday (tolerance)
  if (!isDayCounted(localDateStr(d))) {
    d.setDate(d.getDate() - 1);
  }

  while (true) {
    const dateStr = localDateStr(d);
    if (isDayCounted(dateStr)) {
      streak++;
      d.setDate(d.getDate() - 1);
      continue;
    }

    const wKey = weekKey(d);
    const used = Number(freezeUsage[wKey] || 0);
    if (freezeLimit > 0 && used < freezeLimit) {
      freezeUsage[wKey] = used + 1;
      streak++;
      d.setDate(d.getDate() - 1);
      continue;
    }
    break;
  }
  return streak;
}

function calculateLongestStreak() {
  const food = loadData(KEYS.food);
  const workouts = loadData(KEYS.workouts);
  const allDates = [
    ...new Set([...food.map((f) => f.date), ...workouts.map((w) => w.date)]),
  ].sort();
  if (!allDates.length) return 0;
  let maxStreak = 1,
    current = 1;
  for (let i = 1; i < allDates.length; i++) {
    const prev = new Date(allDates[i - 1] + "T12:00:00");
    const curr = new Date(allDates[i] + "T12:00:00");
    const diff = Math.round((curr - prev) / (1000 * 60 * 60 * 24));
    if (diff === 1) {
      current++;
      maxStreak = Math.max(maxStreak, current);
    } else if (diff > 1) current = 1;
  }
  return maxStreak;
}

// ========== WATER TRACKER ==========
function getWaterToday() {
  const data = loadData(KEYS.water);
  return data
    .filter((w) => w.date === today())
    .reduce((a, w) => a + (w.amount || 0), 0);
}

// ========== WELLNESS ==========
function loadWellnessToday() {
  return loadData(KEYS.wellness).find((w) => w.date === today()) || null;
}

// ========== READINESS ==========
let _readinessCache = { key: "", result: null };

function calculateReadiness() {
  const cacheKey = today() + "_" + Date.now().toString(36).slice(0, -3);
  if (_readinessCache.key === cacheKey && _readinessCache.result)
    return _readinessCache.result;

  const now = new Date();
  const workouts = loadData(KEYS.workouts);
  const food = loadData(KEYS.food);
  const wellness = loadData(KEYS.wellness);

  let acuteLoad = 0,
    chronicLoad = 0;
  for (let i = 0; i < 28; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const dateStr = localDateStr(d);
    const dayWorkouts = workouts.filter((w) => w.date === dateStr);
    let dayStress = 0;
    dayWorkouts.forEach((w) => {
      const typeFactor =
        { strength: 1.2, cardio: 1.0, flexibility: 0.4, sport: 0.9, other: 0.7 }[
          w.type
        ] || 0.8;
      const exCount = (w.exercises || []).length || 1;
      const dur = w.duration || 30;
      dayStress += (dur / 30) * typeFactor * Math.sqrt(exCount);
    });
    acuteLoad += dayStress * Math.exp(-i / 7);
    chronicLoad += dayStress * Math.exp(-i / 28);
  }

  const freshness = chronicLoad - acuteLoad;
  const freshnessFactor = Math.max(-15, Math.min(15, freshness * 5));

  let wellnessBonus = 0;
  const todayWellness = wellness.find((w) => w.date === today());
  if (todayWellness) {
    wellnessBonus = Math.max(
      -20,
      Math.min(
        20,
        (todayWellness.sleep - 3) * 8 +
          (todayWellness.soreness - 3) * 4 +
          (todayWellness.energy - 3) * 6
      )
    );
  }

  let recoveryBonus = 0;
  const todayFood = food.filter((f) => f.date === today());
  const todayCals = todayFood.reduce((a, f) => a + (f.calories || 0), 0);
  const todayPro = todayFood.reduce((a, f) => a + (f.protein || 0), 0);
  if (todayCals > 0) {
    const calAdherence =
      1 - Math.abs(todayCals - settings.calorieGoal) / settings.calorieGoal;
    recoveryBonus += Math.max(-5, calAdherence * 7);
  }
  if (todayPro > 0) {
    recoveryBonus += Math.min(todayPro / settings.proteinGoal, 1.2) * 5;
  }
  const waterTotal = getWaterToday();
  if (waterTotal >= (settings.waterGoal || 2000)) recoveryBonus += 3;
  recoveryBonus = Math.max(-15, Math.min(15, recoveryBonus));

  const score = Math.max(
    0,
    Math.min(
      100,
      Math.round(50 + wellnessBonus + recoveryBonus + freshnessFactor)
    )
  );
  const result = {
    score,
    acuteLoad,
    chronicLoad,
    freshness,
    wellnessBonus,
    recoveryBonus,
    freshnessFactor,
  };
  _readinessCache = { key: cacheKey, result };
  return result;
}

function calculateReadinessForDate(dateStr) {
  const workouts = loadData(KEYS.workouts);
  const wellness = loadData(KEYS.wellness);
  const targetDate = new Date(dateStr + "T12:00:00");

  let acuteLoad = 0,
    chronicLoad = 0;
  for (let i = 0; i < 28; i++) {
    const d = new Date(targetDate);
    d.setDate(d.getDate() - i);
    const ds = localDateStr(d);
    const dayWorkouts = workouts.filter((w) => w.date === ds);
    let dayStress = 0;
    dayWorkouts.forEach((w) => {
      const typeFactor =
        { strength: 1.2, cardio: 1.0, flexibility: 0.4, sport: 0.9, other: 0.7 }[
          w.type
        ] || 0.8;
      const exCount = (w.exercises || []).length || 1;
      const dur = w.duration || 30;
      dayStress += (dur / 30) * typeFactor * Math.sqrt(exCount);
    });
    acuteLoad += dayStress * Math.exp(-i / 7);
    chronicLoad += dayStress * Math.exp(-i / 28);
  }

  const freshness = chronicLoad - acuteLoad;
  const freshnessFactor = Math.max(-15, Math.min(15, freshness * 5));
  let wellnessBonus = 0;
  const dayWellness = wellness.find((w) => w.date === dateStr);
  if (dayWellness) {
    wellnessBonus = Math.max(
      -20,
      Math.min(
        20,
        (dayWellness.sleep - 3) * 8 +
          (dayWellness.soreness - 3) * 4 +
          (dayWellness.energy - 3) * 6
      )
    );
  }
  return Math.max(
    0,
    Math.min(100, Math.round(50 + wellnessBonus + freshnessFactor))
  );
}

// ========== ADAPTIVE TDEE ==========
function calculateAdaptiveTDEE() {
  const food = loadData(KEYS.food);
  const body = loadData(KEYS.body)
    .filter((b) => b.weight)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (body.length < 2)
    return {
      status: "insufficient",
      message: "Need at least 2 weight measurements",
      dataPoints: body.length,
      needed: 2,
    };

  const firstWeighIn = new Date(body[0].date + "T12:00:00");
  const lastWeighIn = new Date(body[body.length - 1].date + "T12:00:00");
  const daysBetween = Math.max(
    1,
    Math.round((lastWeighIn - firstWeighIn) / (1000 * 60 * 60 * 24))
  );

  if (daysBetween < 7)
    return {
      status: "insufficient",
      message: "Need weight data spanning at least 7 days",
      dataPoints: daysBetween,
      needed: 7,
    };

  const startDate = body[0].date;
  const endDate = body[body.length - 1].date;
  const foodInRange = food.filter(
    (f) => f.date >= startDate && f.date <= endDate
  );
  const foodDays = new Set(foodInRange.map((f) => f.date));
  const daysWithFood = foodDays.size;

  if (daysWithFood < 7)
    return {
      status: "insufficient",
      message: "Need at least 7 days of food logging",
      dataPoints: daysWithFood,
      needed: 7,
    };

  const totalCalories = foodInRange.reduce(
    (a, f) => a + (f.calories || 0),
    0
  );
  const avgDailyCalories = totalCalories / daysWithFood;
  const weightChangeKg = body[body.length - 1].weight - body[0].weight;
  const weightChangeInKg =
    settings.weightUnit === "lbs"
      ? weightChangeKg * 0.453592
      : weightChangeKg;
  const tdeeRaw =
    avgDailyCalories + (weightChangeInKg * 7700) / daysBetween;

  const saved = loadTDEEData();
  let tdee;
  if (saved && saved.estimatedTDEE > 0) {
    tdee = Math.round(0.3 * tdeeRaw + 0.7 * saved.estimatedTDEE);
  } else {
    tdee = Math.round(tdeeRaw);
  }

  const timeFactor = Math.min(daysBetween / 28, 1);
  const dataFactor = Math.min(daysWithFood / 21, 1);
  const confidence =
    Math.round((timeFactor * 0.5 + dataFactor * 0.5) * 100) / 100;

  return {
    status: "ready",
    estimatedTDEE: Math.max(1000, Math.min(5000, tdee)),
    confidence,
    dataPoints: daysWithFood,
    daySpan: daysBetween,
    avgCalories: Math.round(avgDailyCalories),
    weightChange: weightChangeKg,
    rawTDEE: Math.round(tdeeRaw),
  };
}

function getBodyweightKgForGoalPlanning() {
  const raw = Number(getPrimaryBodyweight()) || 0;
  const fallback = (settings.weightUnit || "kg") === "lbs" ? 154 : 70;
  const base = raw > 0 ? raw : fallback;
  const kg = (settings.weightUnit || "kg") === "lbs" ? base * 0.453592 : base;
  return Math.max(40, Math.min(220, kg));
}

function normalizeCompeteDayProfile(value) {
  const raw = String(value || "").toLowerCase().trim();
  if (raw === "rest" || raw === "rest-day" || raw === "rest day") return "rest";
  if (raw === "carb-up" || raw === "carbup" || raw === "carb up") return "carb-up";
  if (raw === "peak-week" || raw === "peakweek" || raw === "peak week") return "peak-week";
  return "training";
}

function calculateMacroTargetsForProfile(estimatedTDEE, bodyweightKg, profile) {
  const p = profile || {};
  const calories = Math.max(1200, Math.min(6000, Math.round(Number(estimatedTDEE || 0) + Number(p.delta || 0))));
  const proteinPerKg = Number.isFinite(Number(p.proteinPerKg)) ? Number(p.proteinPerKg) : 2;
  const fatPerKg = Number.isFinite(Number(p.fatPerKg)) ? Number(p.fatPerKg) : 0.8;
  const minCarbs = Math.max(40, Number(p.minCarbs) || 40);

  let protein = Math.max(60, Math.min(360, Math.round(Number(bodyweightKg || 70) * proteinPerKg)));
  let fat = Math.max(35, Math.min(180, Math.round(Number(bodyweightKg || 70) * fatPerKg)));
  let carbs = Math.round((calories - protein * 4 - fat * 9) / 4);

  if (carbs < minCarbs) {
    carbs = minCarbs;
    fat = Math.round((calories - protein * 4 - carbs * 4) / 9);
  }
  if (fat < 35) {
    fat = 35;
    carbs = Math.round((calories - protein * 4 - fat * 9) / 4);
  }

  return {
    calories,
    protein,
    carbs: Math.max(minCarbs, carbs),
    fat,
  };
}

function calculateCompeteMacroProfilesFromTDEE(estimatedTDEE, bodyweightKg) {
  const templates = {
    training: { delta: -220, proteinPerKg: 2.6, fatPerKg: 0.7, minCarbs: 140 },
    rest: { delta: -450, proteinPerKg: 2.8, fatPerKg: 0.9, minCarbs: 80 },
    "carb-up": { delta: 180, proteinPerKg: 2.2, fatPerKg: 0.55, minCarbs: 220 },
    "peak-week": { delta: -80, proteinPerKg: 2.4, fatPerKg: 0.65, minCarbs: 180 },
  };

  const profiles = {};
  Object.keys(templates).forEach((key) => {
    profiles[key] = calculateMacroTargetsForProfile(estimatedTDEE, bodyweightKg, templates[key]);
  });
  return profiles;
}

function calculateGoalMacroTargetsFromTDEE(estimatedTDEE, goal, bodyweightKg, options) {
  const g = String(goal || "maintain").toLowerCase();
  const opts = options || {};

  if (g === "compete") {
    const profiles = calculateCompeteMacroProfilesFromTDEE(estimatedTDEE, bodyweightKg);
    const dayType = normalizeCompeteDayProfile(opts.dayType || settings.goalDayProfile || "training");
    const selected = profiles[dayType] || profiles.training;
    const result = {
      ...selected,
      dayType,
    };
    if (opts.includeProfiles) {
      result.profiles = profiles;
    }
    return result;
  }

  const profiles = {
    lose: { delta: -400, proteinPerKg: 2.4, fatPerKg: 0.8, minCarbs: 60 },
    maintain: { delta: 0, proteinPerKg: 2.0, fatPerKg: 0.9, minCarbs: 60 },
    gain: { delta: 300, proteinPerKg: 2.0, fatPerKg: 0.8, minCarbs: 80 },
    performance: { delta: 200, proteinPerKg: 2.0, fatPerKg: 0.8, minCarbs: 90 },
  };
  return calculateMacroTargetsForProfile(
    estimatedTDEE,
    bodyweightKg,
    profiles[g] || profiles.maintain
  );
}

function syncGoalToAdaptiveTDEE(options) {
  const opts = options || {};
  const minConfidence = Number.isFinite(Number(opts.minConfidence)) ? Number(opts.minConfidence) : 0.65;
  const force = !!opts.force;
  const tdeeResult = calculateAdaptiveTDEE();

  if (!tdeeResult || tdeeResult.status !== "ready") {
    return {
      status: "insufficient",
      tdeeResult,
      message: tdeeResult && tdeeResult.message ? tdeeResult.message : "Not enough data",
    };
  }

  const confidence = Number(tdeeResult.confidence) || 0;
  if (!force && confidence < minConfidence) {
    return {
      status: "low-confidence",
      tdeeResult,
      minConfidence,
    };
  }

  const bodyweightKg = getBodyweightKgForGoalPlanning();
  const goal = settings.bodyGoal || "maintain";
  const targets = calculateGoalMacroTargetsFromTDEE(
    tdeeResult.estimatedTDEE,
    goal,
    bodyweightKg,
    {
      dayType: settings.goalDayProfile || "training",
      includeProfiles: goal === "compete",
    }
  );

  const next = {
    ...settings,
    calorieGoal: targets.calories,
    proteinGoal: targets.protein,
    carbsGoal: targets.carbs,
    fatGoal: targets.fat,
    goalDayProfile: targets.dayType || normalizeCompeteDayProfile(settings.goalDayProfile || "training"),
    goalMacroProfiles: targets.profiles || null,
    lastGoalSyncAt: Date.now(),
    lastGoalSyncConfidence: confidence,
    lastGoalSyncTDEE: tdeeResult.estimatedTDEE,
  };

  updateSettings(next);
  try {
    localStorage.setItem(KEYS.settings, JSON.stringify(next));
  } catch {
    // silent
  }

  return {
    status: "ready",
    tdeeResult,
    targets,
    dayType: next.goalDayProfile,
    profiles: next.goalMacroProfiles,
    settings: next,
  };
}

// ========== PLATEAU DETECTION ==========
function detectPlateau() {
  const plateaus = [];
  const body = loadData(KEYS.body)
    .filter((b) => b.weight)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (body.length >= 3) {
    const last = body[body.length - 1];
    const twoWeeksAgo = new Date();
    twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14);
    const twoWeeksStr = localDateStr(twoWeeksAgo);
    const oldEntries = body.filter((b) => b.date <= twoWeeksStr);
    if (oldEntries.length > 0) {
      const oldWeight = oldEntries[oldEntries.length - 1].weight;
      const weightDiff = Math.abs(last.weight - oldWeight);
      const threshold = settings.weightUnit === "lbs" ? 0.5 : 0.2;
      if (weightDiff < threshold) {
        plateaus.push({
          type: "weight",
          message:
            "Weight unchanged (\u00b1" +
            weightDiff.toFixed(1) +
            " " +
            settings.weightUnit +
            ") for 2+ weeks",
        });
      }
    }
  }

  // Workout stagnation
  const workouts = loadData(KEYS.workouts).filter(
    (w) => w.exercises && w.exercises.length > 0
  );
  const exerciseHistory = {};
  workouts
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((w) => {
      w.exercises.forEach((ex) => {
        const key = ex.name.toLowerCase().trim();
        if (!key) return;
        if (!exerciseHistory[key]) exerciseHistory[key] = [];
        if (ex.weight > 0)
          exerciseHistory[key].push({
            date: w.date,
            weight: ex.weight,
            reps: ex.reps,
            sets: ex.sets,
          });
      });
    });

  Object.entries(exerciseHistory).forEach(([name, history]) => {
    if (history.length >= 3) {
      const last3 = history.slice(-3);
      const sameWeight = last3.every((h) => h.weight === last3[0].weight);
      const sameReps = last3.every((h) => h.reps === last3[0].reps);
      if (sameWeight && sameReps) {
        const displayName = name.charAt(0).toUpperCase() + name.slice(1);
        plateaus.push({
          type: "strength",
          message:
            displayName +
            ": same weight (" +
            last3[0].weight +
            ") \u00d7 " +
            last3[0].reps +
            " for " +
            last3.length +
            " sessions",
        });
      }
    }
  });

  return plateaus;
}

// ========== MEAL TIMING ANALYSIS ==========
function analyzeMealTiming() {
  const food = loadData(KEYS.food);
  const workouts = loadData(KEYS.workouts);
  const days = {};

  food.forEach((f) => {
    if (!f.timestamp) return;
    if (!days[f.date]) days[f.date] = [];
    const dt = new Date(f.timestamp);
    const hour = dt.getHours() + dt.getMinutes() / 60;
    days[f.date].push({ ...f, hour });
  });

  // Eating windows
  const windows = [];
  const last14 = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    last14.push(localDateStr(d));
  }
  last14.forEach((date) => {
    const meals = days[date];
    if (!meals || !meals.length) return;
    const hours = meals.map((m) => m.hour).sort((a, b) => a - b);
    windows.push({
      date,
      firstMeal: hours[0],
      lastMeal: hours[hours.length - 1],
      window: hours[hours.length - 1] - hours[0],
      mealCount: meals.length,
    });
  });

  // Macro distribution by time period
  const periods = {
    morning: { label: "Morning", range: [5, 12], cal: 0, pro: 0, carb: 0, fat: 0 },
    afternoon: { label: "Afternoon", range: [12, 17], cal: 0, pro: 0, carb: 0, fat: 0 },
    evening: { label: "Evening", range: [17, 22], cal: 0, pro: 0, carb: 0, fat: 0 },
    lateNight: { label: "Late Night", range: [22, 5], cal: 0, pro: 0, carb: 0, fat: 0 },
  };

  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    last7.push(localDateStr(d));
  }

  last7.forEach((date) => {
    (days[date] || []).forEach((f) => {
      const h = f.hour;
      let period;
      if (h >= 5 && h < 12) period = "morning";
      else if (h >= 12 && h < 17) period = "afternoon";
      else if (h >= 17 && h < 22) period = "evening";
      else period = "lateNight";
      periods[period].cal += f.calories || 0;
      periods[period].pro += f.protein || 0;
      periods[period].carb += f.carbs || 0;
      periods[period].fat += f.fat || 0;
    });
  });

  // Pre/post workout analysis
  const workoutNutrition = [];
  last7.forEach((date) => {
    const dayWorkouts = workouts.filter(
      (w) => w.date === date && w.timestamp
    );
    const dayMeals = days[date] || [];
    dayWorkouts.forEach((w) => {
      const wDt = new Date(w.timestamp);
      const wHour = wDt.getHours() + wDt.getMinutes() / 60;
      const preWorkout = dayMeals.filter(
        (m) => m.hour >= wHour - 2 && m.hour < wHour
      );
      const postWorkout = dayMeals.filter(
        (m) => m.hour > wHour && m.hour <= wHour + 2
      );
      workoutNutrition.push({
        date,
        workoutHour: wHour,
        workoutName: w.name,
        hasPre: preWorkout.length > 0,
        hasPost: postWorkout.length > 0,
        postProtein: postWorkout.reduce((a, m) => a + (m.protein || 0), 0),
      });
    });
  });

  return { windows, periods, workoutNutrition, days };
}

// ========== RECOMMENDATIONS ==========
function generateRecommendations(tdeeResult, plateaus) {
  const recs = [];
  const goal = settings.bodyGoal || "maintain";
  if (tdeeResult.status !== "ready") return recs;

  const tdee = tdeeResult.estimatedTDEE;
  const calGoal = settings.calorieGoal;
  const diff = calGoal - tdee;

  if (goal === "lose" || goal === "compete") {
    if (diff > -200)
      recs.push({
        text:
          "Calorie goal (" + calGoal + ") is close to your TDEE (" + tdee +
          "). For loss, aim for " + (tdee - 500) + "\u2013" + (tdee - 300) + " cal/day.",
      });
    else if (diff < -700)
      recs.push({
        text:
          "Large deficit (" + Math.abs(diff) + " cal below TDEE). May cause muscle loss. Consider " +
          (tdee - 500) + " cal/day.",
      });
  } else if (goal === "gain") {
    if (diff < 200)
      recs.push({
        text:
          "Calorie goal (" + calGoal + ") too close to TDEE (" + tdee +
          "). For gains, aim for " + (tdee + 200) + "\u2013" + (tdee + 400) + " cal/day.",
      });
    else if (diff > 600)
      recs.push({
        text:
          "Large surplus (" + diff + " cal above TDEE). May cause excess fat gain. Consider " +
          (tdee + 300) + " cal/day.",
      });
  } else {
    if (Math.abs(diff) > 300)
      recs.push({
        text:
          "Calorie goal (" + calGoal + ") is " + Math.abs(diff) + " cal " +
          (diff > 0 ? "above" : "below") + " your TDEE (" + tdee +
          "). Adjust to ~" + tdee + " for maintenance.",
      });
  }

  if (plateaus.some((p) => p.type === "weight")) {
    if (goal === "lose" || goal === "compete")
      recs.push({
        text: "Weight plateau detected. Try: reduce intake by 150\u2013200 cal, add 1 cardio session, or eat at TDEE for 1\u20132 weeks (diet break).",
      });
    else if (goal === "gain")
      recs.push({
        text: "Weight plateau detected. Increase intake by 200\u2013250 cal and ensure progressive overload.",
      });
  }
  if (plateaus.some((p) => p.type === "strength")) {
    recs.push({
      text: "Strength plateau detected. Try: deload week (reduce weight 40%), change rep ranges, or add exercise variation.",
    });
  }
  return recs;
}

// ========== DATE HELPERS ==========
function getLast14Days() {
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push(localDateStr(d));
  }
  return days;
}

// ========== EXPERIENCE + HAPTICS ==========
function normalizeExperienceLevel(value) {
  const raw = String(value || "").toLowerCase().trim();
  if (raw === "intermediate" || raw === "advanced" || raw === "competitor") return raw;
  return "beginner";
}

function getEffectiveExperienceLevel() {
  const selected = normalizeExperienceLevel(settings.experienceLevel || "beginner");
  const mode = String(settings.uiComplexityMode || "auto").toLowerCase();

  if (mode === "simple") return "beginner";
  if (mode === "full") return selected;

  const workoutsScore = loadData(KEYS.workouts).length * 2;
  const foodScore = Math.floor(loadData(KEYS.food).length / 4);
  const bodyScore = loadData(KEYS.body).length;
  const score = workoutsScore + foodScore + bodyScore;

  if (selected === "competitor" || score >= 240) return "competitor";
  if (selected === "advanced" || score >= 120) return "advanced";
  if (selected === "intermediate" || score >= 40) return "intermediate";
  return "beginner";
}

function triggerHaptic(pattern) {
  if (!settings.hapticsEnabled || !navigator || typeof navigator.vibrate !== "function") return false;

  const map = {
    light: [12],
    success: [20, 30, 20],
    warning: [30, 45, 30],
    heavy: [60, 40, 60],
  };

  const sequence = Array.isArray(pattern) ? pattern : (map[String(pattern || "").toLowerCase()] || map.light);
  try {
    navigator.vibrate(sequence);
    return true;
  } catch {
    return false;
  }
}

// ========== GAMIFICATION ==========
function defaultXpProfile() {
  return {
    level: 1,
    xp: 0,
    totalEarned: 0,
    lastAwardAt: 0,
    history: [],
  };
}

function loadXpProfile() {
  const raw = loadData(KEYS.xpProfile);
  if (!raw || Array.isArray(raw)) return defaultXpProfile();
  return { ...defaultXpProfile(), ...raw };
}

function saveXpProfile(profile) {
  saveData(KEYS.xpProfile, profile || defaultXpProfile());
}

function getXpRequiredForLevel(level) {
  const lv = Math.max(1, Number(level) || 1);
  return Math.round(80 + Math.pow(lv, 1.35) * 40);
}

function grantXP(amount, reason, meta) {
  const gain = Math.max(0, Math.round(Number(amount) || 0));
  if (!gain) {
    return {
      profile: loadXpProfile(),
      gained: 0,
      leveledUp: false,
      levelsGained: 0,
      reason: reason || "",
    };
  }

  const profile = loadXpProfile();
  profile.totalEarned = Math.max(0, Number(profile.totalEarned) || 0) + gain;
  profile.xp = Math.max(0, Number(profile.xp) || 0) + gain;
  profile.lastAwardAt = Date.now();

  let levelsGained = 0;
  while (profile.xp >= getXpRequiredForLevel(profile.level)) {
    profile.xp -= getXpRequiredForLevel(profile.level);
    profile.level += 1;
    levelsGained += 1;
  }

  profile.history = (profile.history || [])
    .concat({
      ts: Date.now(),
      gained: gain,
      reason: String(reason || "activity"),
      meta: meta || null,
    })
    .slice(-80);

  saveXpProfile(profile);
  return {
    profile,
    gained: gain,
    leveledUp: levelsGained > 0,
    levelsGained,
    reason: String(reason || "activity"),
  };
}

function getDailyChallengeSnapshot(dateStr) {
  const day = dateStr || today();
  const food = loadData(KEYS.food).filter((row) => row.date === day);
  const workouts = loadData(KEYS.workouts).filter((row) => row.date === day);
  const water = loadData(KEYS.water)
    .filter((row) => row.date === day)
    .reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  const protein = food.reduce((sum, row) => sum + (Number(row.protein) || 0), 0);

  const challenges = [
    {
      id: "food-3",
      label: "Log 3 meals",
      xp: 20,
      target: 3,
      value: food.length,
    },
    {
      id: "workout-1",
      label: "Complete 1 workout",
      xp: 40,
      target: 1,
      value: workouts.length,
    },
    {
      id: "water-goal",
      label: "Hit hydration goal",
      xp: 25,
      target: Math.max(1, Number(settings.waterGoal) || 2000),
      value: water,
      unit: "ml",
    },
    {
      id: "protein-goal",
      label: "Hit protein goal",
      xp: 30,
      target: Math.max(1, Number(settings.proteinGoal) || 150),
      value: protein,
      unit: "g",
    },
  ];

  const history = loadData(KEYS.challengeHistory);
  const dateKey = "challenge|" + day;
  const existing = Array.isArray(history)
    ? history.find((row) => String(row && row.id) === dateKey)
    : null;

  const completedMap = existing && existing.completed ? existing.completed : {};
  const completedNow = {};
  let awardedXP = 0;

  challenges.forEach((challenge) => {
    const done = Number(challenge.value) >= Number(challenge.target);
    const wasDone = !!completedMap[challenge.id];
    if (done && !wasDone) {
      awardedXP += Number(challenge.xp) || 0;
    }
    completedNow[challenge.id] = done || wasDone;
    challenge.completed = completedNow[challenge.id];
    challenge.progress = Math.min(1, Number(challenge.value) / Math.max(1, Number(challenge.target)));
  });

  if (awardedXP > 0 || !existing) {
    const nextHistory = (Array.isArray(history) ? history.filter((row) => String(row && row.id) !== dateKey) : []).concat({
      id: dateKey,
      date: day,
      completed: completedNow,
      updatedAt: Date.now(),
    });
    saveData(KEYS.challengeHistory, nextHistory);
  }

  if (awardedXP > 0) {
    grantXP(awardedXP, "daily-challenges", { date: day });
  }

  return {
    date: day,
    awardedXP,
    challenges,
  };
}

function getMonthBounds(dateStr) {
  const ref = dateStr ? new Date(dateStr + "T00:00:00") : new Date();
  const start = new Date(ref.getFullYear(), ref.getMonth(), 1);
  const end = new Date(ref.getFullYear(), ref.getMonth() + 1, 0);
  return {
    startDate: localDateStr(start),
    endDate: localDateStr(end),
    monthKey: String(ref.getFullYear()) + "-" + String(ref.getMonth() + 1).padStart(2, "0"),
    monthLabel: ref.toLocaleDateString(undefined, { month: "long", year: "numeric" }),
  };
}

function ensureDeadlineChallenges(dateStr) {
  const bounds = getMonthBounds(dateStr);
  const current = loadData(KEYS.challenges);
  const rows = Array.isArray(current) ? current.slice() : [];

  const defaults = [
    {
      id: "deadline-workouts-" + bounds.monthKey,
      title: "Log 20 workouts in " + bounds.monthLabel,
      metric: "workouts",
      target: 20,
      xp: 180,
      startDate: bounds.startDate,
      endDate: bounds.endDate,
      createdAt: Date.now(),
      completedAt: 0,
      rewarded: false,
    },
    {
      id: "deadline-protein-days-" + bounds.monthKey,
      title: "Hit protein goal on 25 days in " + bounds.monthLabel,
      metric: "protein-days",
      target: 25,
      xp: 220,
      startDate: bounds.startDate,
      endDate: bounds.endDate,
      createdAt: Date.now(),
      completedAt: 0,
      rewarded: false,
    },
  ];

  let changed = false;
  defaults.forEach(function (seed) {
    if (!rows.some(function (row) { return row && row.id === seed.id; })) {
      rows.push(seed);
      changed = true;
    }
  });

  if (changed) saveData(KEYS.challenges, rows);
  return rows;
}

function getRangeWorkoutCount(startDate, endDate) {
  return loadData(KEYS.workouts).filter(function (row) {
    return row && row.date >= startDate && row.date <= endDate;
  }).length;
}

function getRangeProteinGoalDays(startDate, endDate) {
  const proteinGoal = Math.max(1, Number(settings.proteinGoal) || 150);
  const totals = Object.create(null);
  loadData(KEYS.food).forEach(function (row) {
    if (!row || !row.date || row.date < startDate || row.date > endDate) return;
    totals[row.date] = (Number(totals[row.date]) || 0) + (Number(row.protein) || 0);
  });

  return Object.keys(totals).filter(function (dateKey) {
    return Number(totals[dateKey]) >= proteinGoal;
  }).length;
}

function evaluateDeadlineChallenges(dateStr, options) {
  const opts = options || {};
  const allowAward = opts.award !== false;
  const day = dateStr || today();
  const refMs = Date.parse(day + "T00:00:00") || Date.now();
  const rows = ensureDeadlineChallenges(day);

  let changed = false;
  let awardedXP = 0;

  const evaluated = rows.map(function (row) {
    const challenge = { ...(row || {}) };
    const startDate = String(challenge.startDate || day);
    const endDate = String(challenge.endDate || day);

    let value = 0;
    if (challenge.metric === "workouts") {
      value = getRangeWorkoutCount(startDate, endDate);
    } else if (challenge.metric === "protein-days") {
      value = getRangeProteinGoalDays(startDate, endDate);
    }

    const target = Math.max(1, Number(challenge.target) || 1);
    const completed = value >= target;
    const progress = Math.min(1, value / target);

    const endMs = Date.parse(endDate + "T00:00:00");
    const remainingDays = Number.isFinite(endMs)
      ? Math.max(0, Math.ceil((endMs - refMs) / (24 * 60 * 60 * 1000)))
      : 0;

    if (completed && !Number(challenge.completedAt)) {
      challenge.completedAt = Date.now();
      changed = true;
    }

    if (completed && allowAward && !challenge.rewarded) {
      awardedXP += Math.max(0, Number(challenge.xp) || 0);
      challenge.rewarded = true;
      changed = true;
    }

    challenge.value = value;
    challenge.progress = progress;
    challenge.remainingDays = remainingDays;
    challenge.completed = completed || !!challenge.completedAt;

    return challenge;
  });

  if (changed) {
    saveData(KEYS.challenges, evaluated);
  }

  if (awardedXP > 0) {
    grantXP(awardedXP, "deadline-challenges", { date: day });
  }

  return {
    date: day,
    awardedXP: awardedXP,
    challenges: evaluated.sort(function (a, b) {
      const aDone = a && a.completed ? 1 : 0;
      const bDone = b && b.completed ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      return (Number(a.remainingDays) || 0) - (Number(b.remainingDays) || 0);
    }),
  };
}

function getDeadlineChallengeSnapshot(dateStr, options) {
  return evaluateDeadlineChallenges(dateStr, options || {});
}

// ========== WEBHOOKS ==========
function sanitizeWebhookUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function loadWebhookQueue() {
  const queue = loadData(KEYS.webhookQueue);
  return Array.isArray(queue) ? queue : [];
}

function saveWebhookQueue(queue) {
  saveData(KEYS.webhookQueue, Array.isArray(queue) ? queue.slice(-200) : []);
}

function shouldEmitWebhookEvent(eventName) {
  if (!settings.webhookEnabled) return false;
  if (!sanitizeWebhookUrl(settings.webhookUrl)) return false;
  const configured = Array.isArray(settings.webhookEvents) ? settings.webhookEvents : [];
  if (!configured.length) return true;
  return configured.includes(String(eventName || ""));
}

function enqueueWebhookEvent(eventName, payload) {
  const queue = loadWebhookQueue();
  queue.push({
    id: uid(),
    ts: Date.now(),
    event: String(eventName || "event"),
    payload: payload || {},
    retries: 0,
  });
  saveWebhookQueue(queue);
  return queue.length;
}

async function postWebhookPayload(url, body, timeoutMs) {
  const timeout = Math.max(1500, Number(timeoutMs) || 4500);
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl
    ? setTimeout(function () {
        try {
          ctrl.abort();
        } catch {
          /* ignore */
        }
      }, timeout)
    : null;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
      signal: ctrl ? ctrl.signal : undefined,
    });
    return { ok: !!(res && res.ok), status: res ? res.status : 0 };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function flushWebhookQueue() {
  const url = sanitizeWebhookUrl(settings.webhookUrl);
  if (!settings.webhookEnabled || !url) {
    return { sent: 0, pending: loadWebhookQueue().length, skipped: true };
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { sent: 0, pending: loadWebhookQueue().length, offline: true };
  }

  const queue = loadWebhookQueue();
  if (!queue.length) return { sent: 0, pending: 0 };

  let sent = 0;
  const keep = [];

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    const result = await postWebhookPayload(url, {
      id: item.id,
      ts: item.ts,
      event: item.event,
      payload: item.payload,
      source: "fitone",
    });

    if (result.ok) {
      sent += 1;
      continue;
    }

    const retries = Math.max(0, Number(item.retries) || 0) + 1;
    if (retries <= 5) {
      keep.push({ ...item, retries });
    }
  }

  saveWebhookQueue(keep);
  return { sent, pending: keep.length };
}

function emitWebhookEvent(eventName, payload) {
  if (!shouldEmitWebhookEvent(eventName)) {
    return Promise.resolve({ queued: false, sent: 0, pending: loadWebhookQueue().length, skipped: true });
  }
  enqueueWebhookEvent(eventName, payload || {});
  return flushWebhookQueue().then((result) => ({ queued: true, ...result }));
}
