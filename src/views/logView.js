// ========== LOG VIEW ==========
// Food, workout, body logging and recent lists


let exerciseRowCount = 0;
let _recentFoodQuery = "";
let _recentWorkoutQuery = "";
let _allFood = [];
let _allWorkouts = [];
let _allBody = [];
const MICRONUTRIENT_DAILY_TARGETS = {
  fiber: 30,
  sugar: 50,
  sodium: 2300,
};

function parseMicronutrientValue(raw, decimals) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const d = Number.isFinite(Number(decimals)) ? Math.max(0, Number(decimals)) : 0;
  if (d === 0) return Math.round(n);
  const factor = Math.pow(10, d);
  return Math.round(n * factor) / factor;
}

function formatMicronutrientDelta(value, target, unit, capMode) {
  const delta = (Number(target) || 0) - (Number(value) || 0);
  const pretty = unit === "mg" ? String(Math.round(Math.abs(delta))) : Math.abs(delta).toFixed(1).replace(/\.0$/, "");
  if (delta > 0) return pretty + unit + " left";
  if (delta < 0) return pretty + unit + " over";
  return capMode ? "at cap" : "on target";
}

function formatMicronutrientInline(entry) {
  const row = entry || {};
  const fiber = parseMicronutrientValue(row.fiber, 1);
  const sugar = parseMicronutrientValue(row.sugar, 1);
  const sodium = parseMicronutrientValue(row.sodium, 0);
  if (!fiber && !sugar && !sodium) return "";
  return " • Fi" + fiber + "g" + " Su" + sugar + "g" + " Na" + sodium + "mg";
}

function refreshMicronutrientHints() {
  const fiberHint = $("fiberHint");
  const sugarHint = $("sugarHint");
  const sodiumHint = $("sodiumHint");
  if (!fiberHint && !sugarHint && !sodiumHint) return;

  const selectedDate = ($("foodDate") && $("foodDate").value) || today();
  const dayFood = loadData(KEYS.food).filter((f) => f.date === selectedDate);
  const totals = dayFood.reduce(
    (acc, row) => {
      acc.fiber += Number(row.fiber) || 0;
      acc.sugar += Number(row.sugar) || 0;
      acc.sodium += Number(row.sodium) || 0;
      return acc;
    },
    { fiber: 0, sugar: 0, sodium: 0 }
  );

  if (fiberHint) {
    fiberHint.textContent = "(" + formatMicronutrientDelta(totals.fiber, MICRONUTRIENT_DAILY_TARGETS.fiber, "g", false) + ")";
  }
  if (sugarHint) {
    sugarHint.textContent = "(" + formatMicronutrientDelta(totals.sugar, MICRONUTRIENT_DAILY_TARGETS.sugar, "g", true) + ")";
  }
  if (sodiumHint) {
    sodiumHint.textContent = "(" + formatMicronutrientDelta(totals.sodium, MICRONUTRIENT_DAILY_TARGETS.sodium, "mg", true) + ")";
  }
}

function getGymOptions() {
  return (settings.gyms || []).map((g) => '<option value="' + escAttr(g) + '">' + esc(g) + "</option>").join("");
}

function getSetupSelectOptions(exerciseName) {
  const setups = getMachineSetupsByExercise(exerciseName);
  const opts = setups.map((s) => {
    const label = (s.gymName || "Gym") + " • " + (s.notes || "").slice(0, 42);
    return '<option value="' + escAttr(s.id) + '">' + esc(label) + "</option>";
  });
  return ['<option value="">Last setup suggestion</option>'].concat(opts).join("");
}

const EXERCISE_GROUP_TYPES = [
  { value: "superset", label: "Superset" },
  { value: "circuit", label: "Circuit" },
  { value: "giant", label: "Giant Set" },
  { value: "drop", label: "Drop Set" },
  { value: "rest-pause", label: "Rest-Pause" },
];

function getExerciseGroupTypeLabel(type) {
  const match = EXERCISE_GROUP_TYPES.find((opt) => opt.value === String(type || "").toLowerCase());
  return match ? match.label : "Superset";
}

function getExerciseGroupTypeOptionsHtml(selectedType) {
  const selected = String(selectedType || "superset").toLowerCase();
  return EXERCISE_GROUP_TYPES
    .map((opt) => {
      const sel = opt.value === selected ? " selected" : "";
      return '<option value="' + opt.value + '"' + sel + ">" + opt.label + "</option>";
    })
    .join("");
}

function getExerciseRowIndex(row) {
  if (!row || !row.id) return 0;
  return Number(String(row.id).replace("exrow_", "")) || 0;
}

function getAdjacentExerciseRow(row, direction) {
  if (!row) return null;
  let cursor = direction > 0 ? row.nextElementSibling : row.previousElementSibling;
  while (cursor) {
    if (cursor.id && cursor.id.indexOf("exrow_") === 0) return cursor;
    cursor = direction > 0 ? cursor.nextElementSibling : cursor.previousElementSibling;
  }
  return null;
}

function getExerciseRowName(row) {
  const input = row ? row.querySelector('[id^="exname_"]') : null;
  return (input && input.value ? String(input.value) : "").trim();
}

function isExerciseRowLinkedWithNext(row) {
  const input = row ? row.querySelector('[id^="exlinknext_"]') : null;
  return !!(input && input.checked);
}

function getExerciseRowGroupType(row) {
  const select = row ? row.querySelector('[id^="exgrouptype_"]') : null;
  const raw = (select && select.value ? String(select.value) : "superset").toLowerCase();
  if (EXERCISE_GROUP_TYPES.some((opt) => opt.value === raw)) return raw;
  return "superset";
}

function getExerciseGroupContext(row) {
  if (!row) return null;

  let startRow = row;
  while (startRow) {
    const prev = getAdjacentExerciseRow(startRow, -1);
    if (!prev) break;
    if (!isExerciseRowLinkedWithNext(prev)) break;
    if (!getExerciseRowName(prev) || !getExerciseRowName(startRow)) break;
    startRow = prev;
  }

  let endRow = row;
  while (endRow) {
    const next = getAdjacentExerciseRow(endRow, 1);
    if (!next) break;
    if (!isExerciseRowLinkedWithNext(endRow)) break;
    if (!getExerciseRowName(endRow) || !getExerciseRowName(next)) break;
    endRow = next;
  }

  const rows = [];
  let cursor = startRow;
  while (cursor) {
    rows.push(cursor);
    if (cursor === endRow) break;
    cursor = getAdjacentExerciseRow(cursor, 1);
  }

  const isGrouped = rows.length > 1;
  const groupType = getExerciseRowGroupType(startRow);

  return {
    isGrouped,
    isGroupStart: isGrouped && row === startRow,
    isGroupEnd: isGrouped && row === endRow,
    groupType,
    groupLabel: getExerciseGroupTypeLabel(groupType),
    rows,
    startRow,
    endRow,
    startIndex: getExerciseRowIndex(startRow),
    endIndex: getExerciseRowIndex(endRow),
  };
}

function focusNextExerciseRow(row) {
  const nextRow = getAdjacentExerciseRow(row, 1);
  if (!nextRow) return false;
  const nextName = nextRow.querySelector('[id^="exname_"]');
  if (!nextName) return false;
  nextName.focus();
  nextName.scrollIntoView({ block: "center", behavior: "smooth" });
  return true;
}

function getGroupedRestSeconds(groupContext) {
  if (!groupContext || !groupContext.isGrouped || !Array.isArray(groupContext.rows)) return 0;
  let best = 0;
  groupContext.rows.forEach((memberRow) => {
    const name = getExerciseRowName(memberRow);
    if (!name) return;
    best = Math.max(best, getRestTimerSecondsForExercise(name));
  });
  return best;
}

function refreshExerciseGroupVisuals() {
  const root = $("exerciseRows");
  if (!root) return;
  const rows = Array.from(root.querySelectorAll('.stat-row[id^="exrow_"]'));

  rows.forEach((row) => {
    row.classList.remove(
      "exercise-group-linked",
      "exercise-group-member",
      "exercise-group-start",
      "exercise-group-middle",
      "exercise-group-end"
    );
    row.removeAttribute("data-group-type");
    const badge = row.querySelector('[id^="exgroupbadge_"]');
    if (badge) {
      badge.textContent = "";
      badge.classList.add("hidden");
    }
  });

  rows.forEach((row) => {
    const linkToggle = row.querySelector('[id^="exlinknext_"]');
    const typeSelect = row.querySelector('[id^="exgrouptype_"]');

    if (typeSelect) {
      typeSelect.disabled = !(linkToggle && linkToggle.checked);
    }
  });

  rows.forEach((row) => {
    const context = getExerciseGroupContext(row);
    if (!context || !context.isGrouped) return;

    row.classList.add("exercise-group-member");
    row.dataset.groupType = context.groupType;

    if (context.isGroupStart) row.classList.add("exercise-group-start");
    else if (context.isGroupEnd) row.classList.add("exercise-group-end");
    else row.classList.add("exercise-group-middle");

    if (isExerciseRowLinkedWithNext(row)) row.classList.add("exercise-group-linked");

    const badge = row.querySelector('[id^="exgroupbadge_"]');
    if (badge) {
      badge.textContent = context.groupLabel;
      badge.classList.remove("hidden");
    }
  });
}

function getRestTimerSecondsForExercise(exerciseName) {
  const base = Math.max(30, Number(settings.defaultRestTime) || 90);
  const compound = Math.max(60, Number(settings.defaultCompoundRestTime) || Math.max(base, 150));
  const isolation = Math.max(30, Number(settings.defaultIsolationRestTime) || Math.max(30, Math.min(base, 90)));

  const info = typeof getExerciseInfo === "function" ? getExerciseInfo(exerciseName) : null;
  if (info && info.category === "compound") return compound;
  if (info && info.category === "isolation") return isolation;

  if (!info && typeof getSmartRestTime === "function") {
    const smart = Number(getSmartRestTime(exerciseName)) || 0;
    if (smart > 0) return smart;
  }

  return base;
}

function completeWorkoutRow(row, trigger) {
  if (!row) return;
  const rowId = String(row.id || "");
  const rowIndex = Number(rowId.replace("exrow_", "")) || 0;
  if (!rowIndex) return;

  const nameInput = row.querySelector('[id^="exname_"]');
  const setsInput = row.querySelector('[id^="exsets_"]');
  const repsInput = row.querySelector('[id^="exreps_"]');
  const exerciseName = (nameInput && nameInput.value ? String(nameInput.value) : "").trim();
  const sets = Number(setsInput && setsInput.value) || 0;
  const reps = Number(repsInput && repsInput.value) || 0;
  const weight = row.querySelector('[id^="exwt_"]')?.value;
  if (!exerciseName || sets <= 0 || reps <= 0 ||
      weight == null || weight === "" || !Number.isFinite(Number(weight)) || Number(weight) < 0) return;

  const groupContext = getExerciseGroupContext(row);
  if (groupContext && groupContext.isGrouped && !groupContext.isGroupEnd) {
    if (focusNextExerciseRow(row)) {
      showToast(groupContext.groupLabel + " linked. Finish the group before resting.", "info");
      return true;
    }
    return false;
  }

  const now = Date.now();
  const lastTs = Number(row.dataset.autoRestTs || 0);
  if (now - lastTs < 900) return true;
  row.dataset.autoRestTs = String(now);

  const restSeconds = groupContext && groupContext.isGrouped
    ? (getGroupedRestSeconds(groupContext) || getRestTimerSecondsForExercise(exerciseName))
    : getRestTimerSecondsForExercise(exerciseName);
  const timerRowIndex = groupContext && groupContext.isGrouped ? groupContext.endIndex : rowIndex;
  openFocusedWorkoutRest(restSeconds, exerciseName, timerRowIndex, trigger);
  return true;
}

function bindExerciseInputShortcuts(row) {
  const numberInputs = row.querySelectorAll('input[type="number"]');
  Array.from(numberInputs).forEach((input) => {
    input.addEventListener("keydown", (e) => {
      const fields = Array.from(row.querySelectorAll('input[type="number"]')).filter((el) => el.offsetParent !== null);
      const idx = fields.indexOf(input);
      if (e.key === "Enter") {
        e.preventDefault();
        const next = fields[idx + 1];
        if (next) {
          next.focus();
        } else if (input.id.startsWith("exsets_")) {
          completeWorkoutRow(row, input);
        }
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        const step = input.id.includes("wt_") || input.id.includes("targetwt_") ? 2.5 : 1;
        const sign = e.key === "ArrowUp" ? 1 : -1;
        const val = Number(input.value || 0) + sign * step;
        input.value = String(Math.max(0, Math.round(val * 10) / 10));
        input.dispatchEvent(new Event("input", { bubbles: true }));
        e.preventDefault();
      }
    });

  });

  let startX = 0;
  row.addEventListener("touchstart", (e) => {
    startX = e.changedTouches[0].clientX;
  }, { passive: true });
  row.addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - startX;
    if (dx > 70) {
      const prev = row.previousElementSibling;
      if (prev) {
        const prevName = prev.querySelector('[id^="exname_"]');
        const thisName = row.querySelector('[id^="exname_"]');
        const prevSets = prev.querySelector('[id^="exsets_"]');
        const thisSets = row.querySelector('[id^="exsets_"]');
        const prevReps = prev.querySelector('[id^="exreps_"]');
        const thisReps = row.querySelector('[id^="exreps_"]');
        const prevWt = prev.querySelector('[id^="exwt_"]');
        const thisWt = row.querySelector('[id^="exwt_"]');
        if (thisName && prevName) thisName.value = prevName.value;
        if (thisSets && prevSets) thisSets.value = prevSets.value;
        if (thisReps && prevReps) thisReps.value = prevReps.value;
        if (thisWt && prevWt) thisWt.value = prevWt.value;
        showToast("Previous exercise values copied");
      }
    } else if (dx < -70) {
      showConfirmModal("Remove exercise", "Remove this exercise from the workout?", () => {
        row.remove();
        trackUXTelemetry("logging.deletedEntryImmediately");
      });
    }
  }, { passive: true });
}

function renderTargetChip(exercise) {
  const targets = [];
  if (exercise.targetReps) targets.push("reps " + exercise.targetReps);
  if (exercise.targetWeight) targets.push("wt " + exercise.targetWeight);
  if (exercise.targetRPE) targets.push("RPE " + exercise.targetRPE);
  if (!targets.length) return "";
  let cls = "target-match";
  if ((exercise.reps || 0) < (exercise.targetReps || 0) || (exercise.weight || 0) < (exercise.targetWeight || 0)) cls = "target-below";
  else if ((exercise.reps || 0) > (exercise.targetReps || 0) || (exercise.weight || 0) > (exercise.targetWeight || 0)) cls = "target-above";
  return '<div class="target-chip ' + cls + '">Target: ' + targets.join(" • ") + "</div>";
}

function summarizeExerciseSets(exercise) {
  if (!exercise) return "";
  if (Array.isArray(exercise.sets) && exercise.sets.length) {
    const rows = exercise.sets
      .map((set) => ({ weight: Number(set && set.weight) || 0, reps: Number(set && set.reps) || 0 }))
      .filter((set) => set.weight > 0 || set.reps > 0);
    if (!rows.length) return "";
    const bestSet = rows.reduce((best, set) => {
      const bestScore = typeof calculate1RM === "function" ? calculate1RM(best.weight, best.reps) : best.weight;
      const nextScore = typeof calculate1RM === "function" ? calculate1RM(set.weight, set.reps) : set.weight;
      return nextScore > bestScore ? set : best;
    }, rows[0]);
    if (bestSet.weight > 0 && bestSet.reps > 0) {
      return rows.length + " sets • best " + bestSet.weight + "x" + bestSet.reps;
    }
    return rows.length + " sets";
  }

  const setCount = Math.max(1, parseInt(exercise.sets, 10) || 1);
  const reps = Number(exercise.reps) || 0;
  const weight = Number(exercise.weight) || 0;
  if (weight > 0 && reps > 0) return setCount + "x" + reps + " @ " + weight;
  if (reps > 0) return setCount + "x" + reps;
  if (weight > 0) return setCount + " sets @ " + weight;
  return setCount + " sets";
}

function getExercise1RMForDisplay(exercise) {
  if (!exercise) return 0;
  const existing = Number(exercise.est1RM);
  if (Number.isFinite(existing) && existing > 0) return existing;
  if (typeof calculateExerciseEstimated1RM === "function") {
    return calculateExerciseEstimated1RM(exercise);
  }
  if (typeof calculate1RM !== "function") return 0;
  if (Array.isArray(exercise.sets) && exercise.sets.length) {
    return exercise.sets.reduce((best, set) => {
      return Math.max(best, calculate1RM(set && set.weight, set && set.reps));
    }, 0);
  }
  return calculate1RM(exercise.weight, exercise.reps);
}

function renderWorkoutSetPreview(workout) {
  const exercises = workout && Array.isArray(workout.exercises) ? workout.exercises : [];
  if (!exercises.length) return "";

  const imported = typeof HevyCsv !== "undefined" && HevyCsv.isHevy(workout);
  const unit = settings.weightUnit || "kg";
  const lines = exercises
    .map((ex) => {
      const name = (ex && ex.name ? String(ex.name) : "").trim();
      if (!name) return "";
      const setSummary = imported ? ex.sets.length + " recorded sets" : summarizeExerciseSets(ex);
      const est1RM = imported ? 0 : getExercise1RMForDisplay(ex);
      if (!setSummary && est1RM <= 0) return "";
      const detail = setSummary + (est1RM > 0 ? " • 1RM " + est1RM.toFixed(1) + " " + unit : "");
      return '<div class="workout-set-line"><span class="workout-set-name">' + esc(name) + '</span><span class="workout-set-detail">' + esc(detail) + "</span></div>";
    })
    .filter(Boolean);

  if (!lines.length) return "";

  const visible = lines.slice(0, 2).join("");
  const more = lines.length > 2
    ? '<div class="workout-set-more">+' + (lines.length - 2) + " more exercise" + (lines.length - 2 === 1 ? "" : "s") + "</div>"
    : "";
  return '<div class="workout-set-preview">' + visible + "</div>" + more;
}

function getLogDataApi() {
  return window.fitOneDataApi || {};
}

function notifyDataChangedFromLog(reason) {
  const api = getLogDataApi();
  if (typeof api.emitDataChange === "function") {
    api.emitDataChange({ source: "log", reason: reason || "mutation" });
    return;
  }
  if (typeof window.notifyDataChanged === "function") {
    window.notifyDataChanged({ source: "log", reason: reason || "mutation" });
    return;
  }
  refreshLog();
  refreshToday();
}

function updateExerciseGuideForRow(index) {
  const slot = $("exguide_" + index);
  const nameEl = $("exname_" + index);
  if (!slot) return;
  if (!nameEl || !nameEl.value || typeof renderExerciseGuideInline !== "function") {
    slot.innerHTML = '<div class="exercise-guide-empty text-xs">Select an exercise to view target muscles and form cues.</div>';
    return;
  }
  slot.innerHTML = renderExerciseGuideInline(nameEl.value, { openByDefault: false });
}

function getExerciseRowHtml(index, seed, planned) {
  const ex = seed || {};
  const ps = planned || {};
  const level = typeof getEffectiveExperienceLevel === "function"
    ? getEffectiveExperienceLevel()
    : ((settings && settings.experienceLevel) || "beginner");
  const beginnerMode = level === "beginner";
  const linkWithNext = !!ex.linkWithNext;
  const groupType = ex.groupType || "superset";
  return '' +
    '<div class="exercise-row-heading">' +
      '<div class="form-group exercise-name-field"><label class="training-sr-only" for="exname_' + index + '">Exercise</label><input type="text" placeholder="Exercise name" id="exname_' + index + '" value="' + escAttr(ex.name || "") + '"></div>' +
    '</div>' +
    '<div class="exercise-last"><span class="exercise-value-label">Last</span><div class="workout-last-set" id="exprg_' + index + '"></div></div>' +
    '<div class="exercise-values">' +
      '<div class="form-group"><label for="exwt_' + index + '">Weight</label><input type="number" inputmode="decimal" id="exwt_' + index + '" value="' + (ex.weight ?? "") + '"></div>' +
      '<div class="form-group"><label for="exreps_' + index + '">Reps</label><input type="number" inputmode="numeric" id="exreps_' + index + '" value="' + (ex.reps || "") + '"></div>' +
      '<div class="form-group"><label for="exsets_' + index + '">Sets</label><input type="number" inputmode="numeric" id="exsets_' + index + '" value="' + (ex.sets || "") + '"></div>' +
    '<button type="button" class="btn btn-outline exercise-done" data-action="workoutDone" data-row-index="' + index + '" aria-label="Done editing ' + escAttr(ex.name || "exercise") + '">Done</button>' +
    '</div>' +
      '<details class="exercise-row-more"><summary>Exercise options</summary><div class="exercise-row-tools" role="group" aria-label="Exercise actions">' +
        '<button type="button" class="btn btn-outline btn-sm exercise-drag-handle" data-drag-handle aria-label="Drag to reorder" title="Drag to reorder" draggable="false"><svg class="app-icon" aria-hidden="true" focusable="false"><use href="#fitone-icon-swap_vert"></use></svg></button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-move-row="up" aria-label="Move exercise up">Up</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-move-row="down" aria-label="Move exercise down">Down</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-browse-row="' + index + '" aria-label="Browse exercises">Browse</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-action="workoutExerciseInfo" data-row-index="' + index + '" aria-label="Exercise info"><svg class="app-icon" aria-hidden="true" focusable="false"><use href="#fitone-icon-info"></use></svg></button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-remove-row aria-label="Remove exercise row"><svg class="app-icon" aria-hidden="true" focusable="false"><use href="#fitone-icon-close"></use></svg></button>' +
      '</div>' +
    '<div class="exercise-options-section">Setup and grouping</div>' +
    '<div class="dense-col-12 exercise-guide-slot" id="exguide_' + index + '"></div>' +
    '<div class="dense-col-12 exercise-grouping-row">' +
      '<label class="exercise-group-link" for="exlinknext_' + index + '">' +
        '<input type="checkbox" id="exlinknext_' + index + '"' + (linkWithNext ? ' checked' : '') + '>' +
        '<span>Link with next</span>' +
      '</label>' +
      '<select aria-label="Group type" id="exgrouptype_' + index + '" class="exercise-group-type"' + (linkWithNext ? '' : ' disabled') + '>' + getExerciseGroupTypeOptionsHtml(groupType) + '</select>' +
      '<span class="exercise-group-badge hidden" id="exgroupbadge_' + index + '"></span>' +
    '</div>' +
    '<div class="dense-col-12 exercise-advanced-toggle-wrap" style="display:flex; justify-content:space-between; align-items:center;">' +
      (beginnerMode
        ? '<span class="text-xs" style="color:var(--text2)">Beginner mode: advanced targets are hidden</span>'
        : '<button class="btn btn-outline btn-sm exercise-advanced-toggle" data-action="toggle-ex-advanced" aria-expanded="false">Advanced targets and setup</button>') +
      '<button type="button" class="btn btn-outline btn-sm" data-action="workoutRest" data-row-index="' + index + '">Rest</button>' +
    '</div>' +
    '<div class="dense-col-12 exercise-advanced' + (beginnerMode ? ' hidden' : ' hidden') + '" id="exadv_' + index + '">' +
      '<div class="stat-row stat-row-dense exercise-advanced-grid">' +
        '<div class="form-group dense-col-2"><label for="exrpe_' + index + '">RPE</label><input type="number" placeholder="RPE" id="exrpe_' + index + '" value="' + (ex.rpe || ps.targetRPE || "") + '"></div>' +
        '<div class="form-group dense-col-2"><label for="extargetreps_' + index + '">Target reps</label><input type="number" placeholder="T.Reps" id="extargetreps_' + index + '" value="' + (ex.targetReps || ps.targetReps || "") + '"></div>' +
        '<div class="form-group dense-col-2"><label for="extargetwt_' + index + '">Target weight</label><input type="number" placeholder="T.Wt" id="extargetwt_' + index + '" value="' + (ex.targetWeight || ps.targetWeight || "") + '"></div>' +
        '<div class="form-group dense-col-2"><label for="extargetrpe_' + index + '">Target RPE</label><input type="number" placeholder="T.RPE" id="extargetrpe_' + index + '" value="' + (ex.targetRPE || ps.targetRPE || "") + '"></div>' +
        '<div class="form-group dense-col-3" style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="exassist_' + index + '" style="width:auto"' + (ex.isAssistedBodyweight ? " checked" : "") + '><label for="exassist_' + index + '" class="text-xs">Assisted</label></div>' +
        '<div class="form-group dense-col-3"><label for="exgym_' + index + '">Gym</label><select id="exgym_' + index + '"><option value="">Gym (optional)</option>' + getGymOptions() + '</select></div>' +
        '<div class="form-group dense-col-3"><label for="exsetup_' + index + '">Setup</label><select id="exsetup_' + index + '">' + getSetupSelectOptions(ex.name || "") + '</select></div>' +
        '<div class="form-group dense-col-6"><label for="exsetupnotes_' + index + '">Setup notes</label><input type="text" placeholder="Machine setup notes (seat/pin/grip)" id="exsetupnotes_' + index + '" value="' + escAttr(ex.machineSetupNotes || "") + '"></div>' +
      '</div>' +
    '</div></details>';
}

function bindExerciseRowAdvancedToggle(row, index) {
  const toggleBtn = row.querySelector('[data-action="toggle-ex-advanced"]');
  const advanced = $("exadv_" + index);
  if (!toggleBtn || !advanced) return;
  toggleBtn.addEventListener("click", () => {
    const isHidden = advanced.classList.contains("hidden");
    advanced.classList.toggle("hidden", !isHidden);
    toggleBtn.setAttribute("aria-expanded", isHidden ? "true" : "false");
    toggleBtn.textContent = isHidden ? "Hide advanced" : "Advanced targets and setup";
  });
}

function bindExerciseGroupingControls(row, index) {
  const linkToggle = $("exlinknext_" + index);
  const typeSelect = $("exgrouptype_" + index);
  const nameInput = $("exname_" + index);
  const update = () => refreshExerciseGroupVisuals();

  if (linkToggle) linkToggle.addEventListener("change", update);
  if (typeSelect) typeSelect.addEventListener("change", update);
  if (nameInput) {
    nameInput.addEventListener("input", update);
    nameInput.addEventListener("change", update);
  }
}

function bindExerciseRowSetupHandlers(index) {
  const nameInput = $("exname_" + index);
  if (nameInput) {
    nameInput.addEventListener("change", () => {
      const setupSel = $("exsetup_" + index);
      if (setupSel) setupSel.innerHTML = getSetupSelectOptions(nameInput.value);
    });
  }
  const setupSel = $("exsetup_" + index);
  if (setupSel) {
    setupSel.addEventListener("change", () => {
      const setupId = setupSel.value;
      if (!setupId) return;
      const setup = loadData(KEYS.machineSetups).find((s) => s.id === setupId);
      const notes = $("exsetupnotes_" + index);
      if (setup && notes) notes.value = setup.notes || "";
    });
  }
}

function enableExerciseRowDragAndDrop(row) {
  if (!row) return;
  row.setAttribute("draggable", "true");
  function moveBefore(reference) {
    row.parentElement.insertBefore(row, reference);
    refreshExerciseGroupVisuals();
    captureWorkoutDraft();
    refreshWorkoutHistory();
  }
  row.querySelectorAll("[data-move-row]").forEach(button => button.addEventListener("click", () => {
    const sibling = button.dataset.moveRow === "up" ? row.previousElementSibling : row.nextElementSibling;
    if (!sibling) return;
    moveBefore(button.dataset.moveRow === "up" ? sibling : sibling.nextSibling);
    button.focus({preventScroll:true});
  }));

  row.addEventListener("dragstart", (event) => {
    row.classList.add("is-dragging");
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", row.id || "");
    }
  });

  row.addEventListener("dragend", () => {
    row.classList.remove("is-dragging");
    document.querySelectorAll("#exerciseRows .is-drag-over").forEach((el) => el.classList.remove("is-drag-over"));
    refreshExerciseGroupVisuals();
  });

  row.addEventListener("dragover", (event) => {
    event.preventDefault();
    row.classList.add("is-drag-over");
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  });

  row.addEventListener("dragleave", () => {
    row.classList.remove("is-drag-over");
  });

  row.addEventListener("drop", (event) => {
    event.preventDefault();
    row.classList.remove("is-drag-over");
    const sourceId = event.dataTransfer ? event.dataTransfer.getData("text/plain") : "";
    if (!sourceId || sourceId === row.id) return;

    const container = $("exerciseRows");
    const sourceRow = $(sourceId);
    if (!container || !sourceRow) return;

    const bounds = row.getBoundingClientRect();
    const after = event.clientY > bounds.top + bounds.height / 2;
    if (after) {
      container.insertBefore(sourceRow, row.nextSibling);
    } else {
      container.insertBefore(sourceRow, row);
    }
    refreshExerciseGroupVisuals();
    captureWorkoutDraft();
    refreshWorkoutHistory();
  });
}

// ========== FAVORITES ==========
function repeatFoodChoices(source) {
  if (source === "favorites") return loadData(KEYS.favorites);
  if (source === "meals") return loadData(KEYS.mealTemplates);
  const seen = new Set();
  return loadData(KEYS.food).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).filter(row => {
    const key = JSON.stringify([String(row.name || "").trim().toLowerCase(), row.serving || ""]);
    if (!row.name || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
}

let showMoreRepeatFoods = false;

function refreshRepeatFoodPicker() {
  const source = $("repeatFoodSource");
  if (!source) return; // Older cached shells do not have the picker.
  const kind = source.value;
  const choices = repeatFoodChoices(kind).filter(row => typeof row.id === "string" || typeof row.id === "number");
  const empty = { recent: "No recent foods yet.", favorites: "No favourites yet.", meals: "No saved meals yet." };
  const list = $("repeatFoodList");
  const visible = showMoreRepeatFoods ? choices : choices.slice(0, 3);
  const more = $("repeatFoodMore");
  if (more) { more.hidden = choices.length <= 3; more.textContent = showMoreRepeatFoods ? "Fewer foods" : "More foods (" + (choices.length - 3) + ")"; more.setAttribute("aria-expanded",String(showMoreRepeatFoods)); }
  const markup = visible.map(row => {
    const itemInfo = kind === "meals" ? (row.items?.length || 0) + " items" :
      [row.serving, (Number(row.calories) || 0) + " kcal"].filter(Boolean).join(" · ");
    const remove = kind === "favorites" ?
      '<button type="button" class="btn btn-outline btn-sm repeat-food-remove" data-remove-fav="' +
      escAttr(JSON.stringify(row.id)) + '" aria-label="Remove ' + escAttr(row.name) + ' from favourites">Remove</button>' : "";
    return '<div class="repeat-food-row"><button type="button" class="btn btn-outline repeat-food-choice" data-repeat-food="' +
      escAttr(JSON.stringify(row.id)) + '"><strong>' + esc(row.name) + '</strong><span>' + esc(itemInfo) + '</span></button>' + remove + '</div>';
  }).join("") || '<p class="text-sm">' + empty[kind] + '</p>';
  if (list.innerHTML !== markup) list.innerHTML = markup;
}

// Older cached main.js files still call this during startup.
function refreshFavorites() {
  refreshRepeatFoodPicker();
}

function saveFavorite(entry) {
  const favs = loadData(KEYS.favorites);
  const fav = {
    id: uid(), name: entry.name, calories: entry.calories, protein: entry.protein,
    carbs: entry.carbs, fat: entry.fat,
    fiber: parseMicronutrientValue(entry.fiber, 1),
    sugar: parseMicronutrientValue(entry.sugar, 1),
    sodium: parseMicronutrientValue(entry.sodium, 0),
    serving: entry.serving, meal: entry.meal,
  };
  favs.push(fav);
  saveData(KEYS.favorites, favs);
}

function removeFavorite(id) {
  const favs = loadData(KEYS.favorites).filter((f) => f.id !== id);
  saveData(KEYS.favorites, favs);
  refreshRepeatFoodPicker();
  $("repeatFoodSource")?.focus();
  showToast("Favorite removed");
}

function mealLabelFromKey(mealKey) {
  return ({ breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack" }[mealKey] || "Meal");
}

function getMealTemplateItemsFromCurrentMeal(selectedDate) {
  const selectedMeal = ($("foodMeal") && $("foodMeal").value) || "breakfast";
  const fromLog = loadData(KEYS.food)
    .filter((f) => f.date === selectedDate && f.meal === selectedMeal)
    .map((f) => ({
      name: f.name || "",
      calories: Number(f.calories) || 0,
      protein: Number(f.protein) || 0,
      carbs: Number(f.carbs) || 0,
      fat: Number(f.fat) || 0,
      fiber: parseMicronutrientValue(f.fiber, 1),
      sugar: parseMicronutrientValue(f.sugar, 1),
      sodium: parseMicronutrientValue(f.sodium, 0),
      serving: f.serving || "",
    }))
    .filter((f) => f.name);

  if (fromLog.length) return fromLog;

  const name = ($("foodName") && $("foodName").value.trim()) || "";
  if (!name) return [];
  const pro = parseFloat($("foodProtein").value) || 0;
  const carb = parseFloat($("foodCarbs").value) || 0;
  const fat = parseFloat($("foodFat").value) || 0;
  const fiber = parseMicronutrientValue($("foodFiber") ? $("foodFiber").value : 0, 1);
  const sugar = parseMicronutrientValue($("foodSugar") ? $("foodSugar").value : 0, 1);
  const sodium = parseMicronutrientValue($("foodSodium") ? $("foodSodium").value : 0, 0);
  const caloriesInput = parseInt($("foodCalories").value) || 0;
  return [{
    name,
    calories: caloriesInput || Math.round(pro * 4 + carb * 4 + fat * 9),
    protein: pro,
    carbs: carb,
    fat,
    fiber,
    sugar,
    sodium,
    serving: ($("foodServing") && $("foodServing").value.trim()) || "",
  }];
}

function saveMealTemplate() {
  const meal = ($("foodMeal") && $("foodMeal").value) || "breakfast";
  const date = readLogDate("foodDate");
  if (!date) return;
  const items = getMealTemplateItemsFromCurrentMeal(date);
  if (!items.length) {
    showToast("Log a meal or fill the form before saving a template", "info");
    return;
  }

  const suggested = mealLabelFromKey(meal) + " Template";
  const name = (window.prompt("Template name", suggested) || "").trim();
  if (!name) return;

  const templates = loadData(KEYS.mealTemplates);
  const existing = templates.find((tpl) => (tpl.name || "").toLowerCase() === name.toLowerCase());
  const next = {
    id: existing ? existing.id : uid(),
    name,
    meal,
    items,
    updatedAt: Date.now(),
    createdAt: existing && existing.createdAt ? existing.createdAt : Date.now(),
  };

  if (existing) {
    const idx = templates.findIndex((tpl) => tpl.id === existing.id);
    templates[idx] = next;
    showToast("Template updated", "success");
  } else {
    templates.push(next);
    showToast("Meal template saved", "success");
  }

  saveData(KEYS.mealTemplates, templates);
  if ($("repeatFoodSource")) $("repeatFoodSource").value = "meals";
  refreshRepeatFoodPicker();
}

const repeatFoodNutrients = {
  calories: ["kcal", 0],
  protein: ["g protein", 1],
  carbs: ["g carbs", 1],
  fat: ["g fat", 1],
  fiber: ["g fibre", 1],
  sugar: ["g sugar", 1],
  sodium: ["mg sodium", 0],
};
let repeatFoodPreview;
let savingRepeatFood = false;

function repeatFoodPortions() {
  const field = $("repeatFoodPortion");
  return field.validity.valid ? Number(field.value) : null;
}

function repeatFoodRows(portions) {
  return repeatFoodPreview.items.map((item, index) => ({
    id: item.id,
    name: item.name,
    ...(item.recipeId ? { recipeId: item.recipeId } : {}),
    date: $("repeatFoodDate").value,
    meal: $("repeatFoodMeal").value,
    serving: portions === 1 ? item.serving || "" : (item.serving || "serving") + " × " + portions,
    timestamp: repeatFoodPreview.timestamp + index,
    ...Object.fromEntries(Object.entries(repeatFoodNutrients).map(([key, [, digits]]) =>
      [key, parseMicronutrientValue((Number(item[key]) || 0) * portions, digits)])),
  }));
}

function refreshRepeatFoodPreview() {
  const portions = repeatFoodPortions();
  const rows = portions === null ? [] : repeatFoodRows(portions);
  $("repeatFoodItems").replaceChildren(...rows.map(row => {
    const li = document.createElement("li");
    li.textContent = row.name + (row.serving ? " · " + row.serving : "") + " · " + row.calories + " kcal";
    return li;
  }));
  $("repeatFoodNutrition").textContent = rows.length ? Object.entries(repeatFoodNutrients).map(([key, [unit, digits]]) =>
    Number(rows.reduce((total, row) => total + row[key], 0).toFixed(digits)) + " " + unit
  ).join(" · ") : "";
  $("repeatFoodSave").disabled = portions === null;
}

function openRepeatFoodPreview(source, id) {
  const dialog = $("repeatFoodDialog");
  if (!dialog || dialog.open) return;
  const entry = repeatFoodChoices(source).find(row => row.id === id) ||
    (source === "recent" ? loadData(KEYS.food).find(row => row.id === id) : null);
  const items = (source === "meals" ? entry?.items : entry ? [entry] : []) || [];
  if (!items.length) return showToast("This selection has no food to log.", "info");
  const reason = { recent: "duplicateFood", favorites: "quickAddFavorite", meals: "applyMealTemplate" }[source];
  repeatFoodPreview = { items: items.map(row => ({ ...row, id: uid() })), timestamp: Date.now(), reason };
  $("repeatFoodTitle").textContent = entry.name;
  $("repeatFoodPortion").value = "1";
  $("repeatFoodDate").value = $("foodDate").value;
  const meal = $("repeatFoodMeal");
  meal.replaceChildren(...Array.from($("foodMeal").options, option => option.cloneNode(true)));
  meal.value = entry.meal || $("foodMeal").value;
  if (!meal.value) meal.value = $("foodMeal").value;
  $("repeatFoodError").textContent = "";
  $("repeatFoodSave").textContent = source === "meals" ? "Log meal" : "Log food";
  refreshRepeatFoodPreview();
  dialog.showModal();
}

async function confirmRepeatFood(event) {
  event.preventDefault();
  const portions = repeatFoodPortions();
  if (savingRepeatFood || !repeatFoodPreview || portions === null || !readLogDate("repeatFoodDate")) return;
  const rows = repeatFoodRows(portions);
  const { reason } = repeatFoodPreview;
  savingRepeatFood = true;
  const controls = Array.from($("repeatFoodForm").elements);
  controls.forEach(control => { control.disabled = true; });
  $("repeatFoodError").textContent = "";
  try {
    await appendLogEntries(KEYS.food, rows);
  } catch {
    $("repeatFoodError").textContent = "Could not save. Your selection is still here. Try again.";
    $("repeatFoodError").focus();
    return;
  } finally {
    savingRepeatFood = false;
    controls.forEach(control => { control.disabled = false; });
  }
  $("repeatFoodDialog").close();
  repeatFoodPreview = null;
  notifyDataChangedFromLog(reason);
  if (document.activeElement === document.body) $("repeatFoodSource").focus();
  showToast(rows.length === 1 ? "Food logged" : "Meal logged", "success");
}

// ========== RECIPES ==========
function parseRecipeServings(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0.25, Math.min(24, Math.round(n * 100) / 100));
}

function normalizeRecipeIngredient(raw) {
  const row = raw || {};
  return {
    name: String(row.name || "").trim(),
    serving: String(row.serving || "").trim(),
    calories: Math.max(0, Math.round(Number(row.calories) || 0)),
    protein: parseMicronutrientValue(row.protein, 1),
    carbs: parseMicronutrientValue(row.carbs, 1),
    fat: parseMicronutrientValue(row.fat, 1),
    fiber: parseMicronutrientValue(row.fiber, 1),
    sugar: parseMicronutrientValue(row.sugar, 1),
    sodium: parseMicronutrientValue(row.sodium, 0),
  };
}

function calculateRecipeTotals(ingredients) {
  return (ingredients || []).reduce(
    (acc, item) => {
      const row = normalizeRecipeIngredient(item);
      acc.calories += row.calories;
      acc.protein += row.protein;
      acc.carbs += row.carbs;
      acc.fat += row.fat;
      acc.fiber += row.fiber;
      acc.sugar += row.sugar;
      acc.sodium += row.sodium;
      return acc;
    },
    { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 }
  );
}

function getRecipePerServing(recipe) {
  const row = recipe || {};
  const servings = parseRecipeServings(row.servings || 1);
  const totals = calculateRecipeTotals(row.ingredients || []);
  const divide = function (value, decimals) {
    const base = servings > 0 ? Number(value || 0) / servings : 0;
    return parseMicronutrientValue(base, decimals);
  };
  return {
    servings,
    calories: Math.max(0, Math.round((Number(totals.calories) || 0) / servings)),
    protein: divide(totals.protein, 1),
    carbs: divide(totals.carbs, 1),
    fat: divide(totals.fat, 1),
    fiber: divide(totals.fiber, 1),
    sugar: divide(totals.sugar, 1),
    sodium: divide(totals.sodium, 0),
  };
}

function getFoodFormIngredientSeed() {
  const name = ($("foodName") && $("foodName").value.trim()) || "";
  if (!name) return null;
  return normalizeRecipeIngredient({
    name,
    serving: ($("foodServing") && $("foodServing").value.trim()) || "",
    calories: ($("foodCalories") && $("foodCalories").value) || 0,
    protein: ($("foodProtein") && $("foodProtein").value) || 0,
    carbs: ($("foodCarbs") && $("foodCarbs").value) || 0,
    fat: ($("foodFat") && $("foodFat").value) || 0,
    fiber: ($("foodFiber") && $("foodFiber").value) || 0,
    sugar: ($("foodSugar") && $("foodSugar").value) || 0,
    sodium: ($("foodSodium") && $("foodSodium").value) || 0,
  });
}

function getRecipeIngredientRowHtml(seed) {
  const row = normalizeRecipeIngredient(seed || {});
  const rowId = uid();
  return (
    '<div class="recipe-ingredient-row" data-recipe-ingredient-row="' + rowId + '">' +
      '<div class="recipe-ingredient-row-top">' +
        '<div class="form-group"><label>Ingredient</label><input type="text" class="recipe-ingredient-name" placeholder="e.g., Chicken breast" value="' + escAttr(row.name) + '"></div>' +
        '<div class="form-group"><label>Serving</label><input type="text" class="recipe-ingredient-serving" placeholder="e.g., 150g" value="' + escAttr(row.serving) + '"></div>' +
        '<button class="btn btn-delete btn-sm recipe-ingredient-remove" data-remove-recipe-ingredient="' + rowId + '" title="Remove ingredient">✕</button>' +
      '</div>' +
      '<div class="recipe-ingredient-macros">' +
        '<div class="form-group"><label>Cal</label><input type="number" class="recipe-ingredient-calories" min="0" step="1" value="' + escAttr(String(row.calories)) + '"></div>' +
        '<div class="form-group"><label>P (g)</label><input type="number" class="recipe-ingredient-protein" min="0" step="0.1" value="' + escAttr(String(row.protein)) + '"></div>' +
        '<div class="form-group"><label>C (g)</label><input type="number" class="recipe-ingredient-carbs" min="0" step="0.1" value="' + escAttr(String(row.carbs)) + '"></div>' +
        '<div class="form-group"><label>F (g)</label><input type="number" class="recipe-ingredient-fat" min="0" step="0.1" value="' + escAttr(String(row.fat)) + '"></div>' +
        '<div class="form-group"><label>Fi (g)</label><input type="number" class="recipe-ingredient-fiber" min="0" step="0.1" value="' + escAttr(String(row.fiber)) + '"></div>' +
        '<div class="form-group"><label>Su (g)</label><input type="number" class="recipe-ingredient-sugar" min="0" step="0.1" value="' + escAttr(String(row.sugar)) + '"></div>' +
        '<div class="form-group"><label>Na (mg)</label><input type="number" class="recipe-ingredient-sodium" min="0" step="1" value="' + escAttr(String(row.sodium)) + '"></div>' +
      '</div>' +
    '</div>'
  );
}

function collectRecipeModalIngredients() {
  return Array.from(document.querySelectorAll("#recipeIngredientRows [data-recipe-ingredient-row]")).map((row) => {
    return normalizeRecipeIngredient({
      name: row.querySelector(".recipe-ingredient-name") ? row.querySelector(".recipe-ingredient-name").value : "",
      serving: row.querySelector(".recipe-ingredient-serving") ? row.querySelector(".recipe-ingredient-serving").value : "",
      calories: row.querySelector(".recipe-ingredient-calories") ? row.querySelector(".recipe-ingredient-calories").value : 0,
      protein: row.querySelector(".recipe-ingredient-protein") ? row.querySelector(".recipe-ingredient-protein").value : 0,
      carbs: row.querySelector(".recipe-ingredient-carbs") ? row.querySelector(".recipe-ingredient-carbs").value : 0,
      fat: row.querySelector(".recipe-ingredient-fat") ? row.querySelector(".recipe-ingredient-fat").value : 0,
      fiber: row.querySelector(".recipe-ingredient-fiber") ? row.querySelector(".recipe-ingredient-fiber").value : 0,
      sugar: row.querySelector(".recipe-ingredient-sugar") ? row.querySelector(".recipe-ingredient-sugar").value : 0,
      sodium: row.querySelector(".recipe-ingredient-sodium") ? row.querySelector(".recipe-ingredient-sodium").value : 0,
    });
  }).filter((row) => row.name);
}

function refreshRecipeBuilderSummary() {
  const summary = $("recipeBuilderSummary");
  if (!summary) return;
  const servings = parseRecipeServings($("recipeBuilderServings") ? $("recipeBuilderServings").value : 1);
  const ingredients = collectRecipeModalIngredients();
  const totals = calculateRecipeTotals(ingredients);
  const perServing = getRecipePerServing({ servings, ingredients });

  summary.innerHTML =
    '<div class="recipe-summary-card">' +
      '<div class="recipe-summary-label">Recipe Totals</div>' +
      '<div class="recipe-summary-value">' + totals.calories + ' kcal</div>' +
      '<div class="recipe-summary-sub">P' + totals.protein + ' C' + totals.carbs + ' F' + totals.fat + ' • Fi' + totals.fiber + ' Su' + totals.sugar + ' Na' + totals.sodium + 'mg</div>' +
    '</div>' +
    '<div class="recipe-summary-card">' +
      '<div class="recipe-summary-label">Per Serving (' + servings + ')</div>' +
      '<div class="recipe-summary-value">' + perServing.calories + ' kcal</div>' +
      '<div class="recipe-summary-sub">P' + perServing.protein + ' C' + perServing.carbs + ' F' + perServing.fat + ' • Fi' + perServing.fiber + ' Su' + perServing.sugar + ' Na' + perServing.sodium + 'mg</div>' +
    '</div>';
}

function appendRecipeIngredientRow(seed) {
  const root = $("recipeIngredientRows");
  if (!root) return;
  const currentCount = root.querySelectorAll("[data-recipe-ingredient-row]").length;
  if (currentCount >= 24) {
    showToast("Recipe limit reached (24 ingredients)", "warning");
    return;
  }
  root.insertAdjacentHTML("beforeend", getRecipeIngredientRowHtml(seed || {}));
  refreshRecipeBuilderSummary();
}

function upsertFoodItemFromRecipe(items, row) {
  const per = getRecipePerServing(row);
  items = items.slice();
  const existingIndex = items.findIndex((item) => String(item.sourceRecipeId || "") === String(row.id));
  const saved = {
    id: existingIndex >= 0 ? (items[existingIndex].id ?? uid()) : uid(),
    timestamp: Date.now(),
    name: row.name,
    serving: "1 serving",
    calories: per.calories,
    protein: per.protein,
    carbs: per.carbs,
    fat: per.fat,
    fiber: per.fiber,
    sugar: per.sugar,
    sodium: per.sodium,
    sourceRecipeId: row.id,
  };

  if (existingIndex >= 0) items[existingIndex] = saved;
  else items.push(saved);
  return items;
}

async function saveRecipeFromModal() {
  const nameInput = $("recipeBuilderName");
  const servingsInput = $("recipeBuilderServings");
  if (!nameInput || !servingsInput) return;

  const recipeName = nameInput.value.trim();
  if (!recipeName) {
    showToast("Recipe name is required", "warning");
    nameInput.focus();
    return;
  }

  const servings = parseRecipeServings(servingsInput.value);
  const ingredients = collectRecipeModalIngredients();
  if (!ingredients.length) {
    showToast("Add at least one ingredient", "warning");
    return;
  }

  const modal = $("recipeBuilderModal");
  const save = modal.querySelector('[data-action="saveRecipeBuilder"]');
  if (save.disabled) return;
  const editId = $("recipeBuilderId").value;
  const id = editId || uid();
  save.disabled = true;
  try {
    await transactImportRecords([KEYS.recipes, KEYS.foodItems], current => {
      const recipes = current[KEYS.recipes].slice();
      const index = recipes.findIndex(recipe => recipe.id === id);
      const existing = recipes[index];
      if (editId && !sameEntityRecords(existing, modal.recipeBeforeEdit)) {
        throw new Error("This recipe changed in another tab. Reopen it before saving.");
      }
      const now = Date.now();
      const recipe = { id, name: recipeName, servings, ingredients, updatedAt: now, createdAt: existing?.createdAt ?? now };
      if (index < 0) recipes.push(recipe);
      else recipes[index] = recipe;
      current[KEYS.recipes] = recipes;
      current[KEYS.foodItems] = upsertFoodItemFromRecipe(current[KEYS.foodItems], recipe);
    });
  } catch (error) {
    save.disabled = false;
    showToast(esc(error.message || "Recipe could not be saved."), "error");
    return;
  }
  if (!modal.isConnected) return;
  closeModal();
  refreshRecipeQuickList();
  notifyDataChangedFromLog("saveRecipe");
  showToast(editId ? "Recipe updated" : "Recipe saved", "success");
}

function openRecipeBuilderModal(recipeId) {
  const recipes = loadData(KEYS.recipes);
  const existing = recipeId ? recipes.find((row) => row.id === recipeId) : null;
  const seedIngredient = getFoodFormIngredientSeed();
  const seedRows = existing && Array.isArray(existing.ingredients) && existing.ingredients.length
    ? existing.ingredients
    : (seedIngredient ? [seedIngredient] : [{}]);

  const modal = $("modalContainer");
  if (!modal) return;

  modal.innerHTML =
    '<div class="modal-overlay" id="recipeBuilderOverlay">' +
      '<div class="modal recipe-builder-modal" id="recipeBuilderModal">' +
        '<div class="modal-drag-handle"></div>' +
        '<div class="recipe-builder-head mb-8">' +
          '<div class="modal-title">Recipe Builder</div>' +
          '<button class="modal-close" id="recipeBuilderClose" aria-label="Close">✕</button>' +
        '</div>' +
        '<input type="hidden" id="recipeBuilderId" value="' + escAttr(existing ? existing.id : "") + '">' +
        '<div class="form-group">' +
          '<label>Recipe Name</label>' +
          '<input type="text" id="recipeBuilderName" placeholder="e.g., Chicken rice bowl" value="' + escAttr(existing ? existing.name : "") + '">' +
        '</div>' +
        '<div class="recipe-builder-top-row">' +
          '<div class="form-group" style="flex:0 0 140px">' +
            '<label>Total Servings</label>' +
            '<input type="number" id="recipeBuilderServings" min="0.25" max="24" step="0.25" value="' + escAttr(String(existing ? parseRecipeServings(existing.servings) : 1)) + '">' +
          '</div>' +
          '<div class="recipe-builder-top-actions">' +
            '<button class="btn btn-outline btn-sm" data-action="recipeAddFromForm">+ Add From Food Form</button>' +
            '<button class="btn btn-outline btn-sm" data-action="recipeAddIngredient">+ Add Ingredient</button>' +
          '</div>' +
        '</div>' +
        '<div id="recipeIngredientRows" class="recipe-ingredients-wrap"></div>' +
        '<div id="recipeBuilderSummary" class="recipe-builder-summary"></div>' +
        '<div class="recipe-builder-actions">' +
          '<button class="btn btn-outline" data-action="cancelRecipeBuilder">Cancel</button>' +
          '<button class="btn btn-primary" data-action="saveRecipeBuilder">Save Recipe</button>' +
        '</div>' +
      '</div>' +
    '</div>';

  const modalBody = $("recipeBuilderModal");
  modalBody.recipeBeforeEdit = existing;

  if (typeof bindModalClose === "function") {
    bindModalClose("recipeBuilderOverlay", "recipeBuilderClose", closeModal);
  } else {
    const overlay = $("recipeBuilderOverlay");
    if (overlay) {
      overlay.addEventListener("click", function (e) {
        if (e.target === overlay) closeModal();
      });
    }
    const closeBtn = $("recipeBuilderClose");
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
  }

  if (modalBody) {
    modalBody.addEventListener("click", function (e) {
      const actionEl = e.target.closest("[data-action]");
      if (actionEl && actionEl.dataset.action === "cancelRecipeBuilder") {
        closeModal();
        return;
      }
      if (actionEl && actionEl.dataset.action === "saveRecipeBuilder") {
        saveRecipeFromModal();
        return;
      }
      if (actionEl && actionEl.dataset.action === "recipeAddIngredient") {
        appendRecipeIngredientRow({});
        return;
      }
      if (actionEl && actionEl.dataset.action === "recipeAddFromForm") {
        const seed = getFoodFormIngredientSeed();
        if (!seed || !seed.name) {
          showToast("Fill the food form first", "info");
          return;
        }
        appendRecipeIngredientRow(seed);
        return;
      }
      const removeBtn = e.target.closest("[data-remove-recipe-ingredient]");
      if (removeBtn) {
        const row = removeBtn.closest("[data-recipe-ingredient-row]");
        if (row) row.remove();
        if (!document.querySelector("#recipeIngredientRows [data-recipe-ingredient-row]")) appendRecipeIngredientRow({});
        refreshRecipeBuilderSummary();
      }
    });

    modalBody.addEventListener("input", function (e) {
      if (e.target && (e.target.id === "recipeBuilderServings" || e.target.closest("[data-recipe-ingredient-row]"))) {
        refreshRecipeBuilderSummary();
      }
    });
  }

  seedRows.forEach((seed) => appendRecipeIngredientRow(seed));
  refreshRecipeBuilderSummary();
  setTimeout(function () {
    if ($("recipeBuilderName")) $("recipeBuilderName").focus();
  }, 80);
}

function deleteRecipe(recipeId) {
  const id = String(recipeId || "").trim();
  if (!id) return;
  showConfirmModal("Delete Recipe", "Remove this recipe and its reusable food item? You can undo for 5 seconds.", async () => {
    const undoGuard = {};
    let removedRecipe;
    let removedItems;
    try {
      await transactImportRecords([KEYS.recipes, KEYS.foodItems], current => {
        removedRecipe = current[KEYS.recipes].find(row => row.id === id);
        removedItems = current[KEYS.foodItems].filter(row => String(row.sourceRecipeId || "") === id);
        undoGuard.scope = removedItems.length ? [KEYS.recipes, KEYS.foodItems] : [KEYS.recipes];
        if (removedRecipe) current[KEYS.recipes] = current[KEYS.recipes].filter(row => row.id !== id);
        if (removedItems.length) current[KEYS.foodItems] = current[KEYS.foodItems].filter(row => String(row.sourceRecipeId || "") !== id);
      }, { undoGuard });
    } catch {
      showToast("Recipe could not be safely deleted. Try again when browser storage is available.", "error");
      return;
    }
    refreshRecipeQuickList();
    notifyDataChangedFromLog("deleteRecipe");
    if (!undoGuard.stamp || (!removedRecipe && !removedItems.length)) return;
    showUndoToast("Recipe deleted", async () => {
      try {
        await transactImportRecords(undoGuard.scope, current => {
          if (removedRecipe) current[KEYS.recipes] = appendRowsById(current[KEYS.recipes], [removedRecipe]);
          if (removedItems.length) current[KEYS.foodItems] = appendRowsById(current[KEYS.foodItems], removedItems);
        }, { undoGuard });
      } catch (error) {
        showToast(error.name === "StaleRecordUndo" ? error.message : "Recipe could not be restored.", "error");
        return;
      }
      refreshRecipeQuickList();
      notifyDataChangedFromLog("undoDeleteRecipe");
    });
  });
}

async function quickAddRecipe(recipeId) {
  const recipe = loadData(KEYS.recipes).find((row) => row.id === recipeId);
  if (!recipe) return;
  const per = getRecipePerServing(recipe);
  const selectedDate = readLogDate("foodDate");
  if (!selectedDate) return;
  const selectedMeal = ($("foodMeal") && $("foodMeal").value) || "snack";

  const entry = {
    id: uid(),
    date: selectedDate,
    meal: selectedMeal,
    name: recipe.name,
    calories: per.calories,
    protein: per.protein,
    carbs: per.carbs,
    fat: per.fat,
    fiber: per.fiber,
    sugar: per.sugar,
    sodium: per.sodium,
    serving: "1 serving",
    recipeId: recipe.id,
    timestamp: Date.now(),
  };

  if (!await saveLogChange(KEYS.food, current => current.concat(entry))) return;
  notifyDataChangedFromLog("quickAddRecipe");
  showToast(recipe.name + " added from recipe", "success");
}

function refreshRecipeQuickList() {
  const list = $("recipeQuickList");
  const meta = $("recipeBuilderMeta");
  if (!list || !meta) return;

  const recipes = loadData(KEYS.recipes)
    .slice()
    .sort((a, b) => Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0));

  if (!recipes.length) {
    list.innerHTML = "";
    meta.textContent = "Create home-cooked recipes with per-serving macros and reuse them anytime.";
    return;
  }

  list.innerHTML = recipes.slice(0, 10).map((recipe) => {
    const per = getRecipePerServing(recipe);
    return (
      '<span class="fav-chip recipe-chip" data-recipe-id="' + recipe.id + '" title="Quick add one serving">' +
        '<span class="recipe-chip-title">' + esc(recipe.name || "Recipe") + '</span>' +
        '<span class="fav-chip-cal">' + per.calories + 'cal</span>' +
        '<button class="fav-chip-remove" data-edit-recipe="' + recipe.id + '" title="Edit recipe" aria-label="Edit recipe"><svg class="app-icon" aria-hidden="true" focusable="false"><use href="#fitone-icon-edit"></use></svg></button>' +
        '<button class="fav-chip-remove" data-remove-recipe="' + recipe.id + '" title="Delete recipe">✕</button>' +
      '</span>'
    );
  }).join("");

  meta.textContent = recipes.length + " recipes saved • tap a chip to quick add one serving";
}

// ========== LOG FOOD ==========
async function saveLogChange(key, update, options) {
  if (typeof changeLogEntries !== "function") {
    showToast("Reload FitOne to save with the updated log.", "info");
    return false;
  }
  try {
    await changeLogEntries(key, update, options);
    return true;
  } catch (error) {
    showToast(error.name === "StaleRecordUndo" ? error.message : "Could not save the change. Try again.", "error");
    return false;
  }
}

async function logFood() {
  const button = $("foodSubmitBtn");
  if (button.disabled) return;
  clearFormErrors();
  const name = $("foodName").value.trim();
  if (!name) { showFormError("foodName", "foodNameError"); return; }
  const cal = parseInt($("foodCalories").value) || 0;
  const pro = parseFloat($("foodProtein").value) || 0;
  const carb = parseFloat($("foodCarbs").value) || 0;
  const fat = parseFloat($("foodFat").value) || 0;
  const fiberRaw = $("foodFiber") ? $("foodFiber").value : "";
  const sugarRaw = $("foodSugar") ? $("foodSugar").value : "";
  const sodiumRaw = $("foodSodium") ? $("foodSodium").value : "";
  if (cal < 0 || pro < 0 || carb < 0 || fat < 0 || Number(fiberRaw) < 0 || Number(sugarRaw) < 0 || Number(sodiumRaw) < 0) {
    showToast("Values cannot be negative", "error");
    return;
  }
  const fiber = parseMicronutrientValue(fiberRaw, 1);
  const sugar = parseMicronutrientValue(sugarRaw, 1);
  const sodium = parseMicronutrientValue(sodiumRaw, 0);

  const date = readLogDate("foodDate");
  if (!date) return;
  const editId = JSON.parse($("foodEditId").value || "null");

  const entry = {
    id: editId ?? uid(), date, name,
    calories: cal || Math.round(pro * 4 + carb * 4 + fat * 9),
    protein: pro, carbs: carb, fat,
    fiber, sugar, sodium,
    serving: $("foodServing").value.trim(),
    meal: $("foodMeal").value,
    timestamp: Date.now(),
  };

  button.disabled = true;
  const saved = await saveLogChange(KEYS.food, current => {
    if (editId === null) return current.concat(entry);
    if (!current.some(row => row.id === editId)) throw new Error("Food no longer exists");
    return current.map(row => row.id === editId ? { ...row, ...entry } : row);
  });
  button.disabled = false;
  if (!saved) return;
  if (editId !== null) cancelEditFood();
  else if ($("foodFavorite").checked) {
    saveFavorite(entry);
    $("foodFavorite").checked = false;
  }
  showToast(editId !== null ? "Food updated!" : "Food logged!");
  ["foodName", "foodCalories", "foodProtein", "foodCarbs", "foodFat", "foodFiber", "foodSugar", "foodSodium", "foodServing"].forEach((id) => ($(id).value = ""));
  $("foodCalories").dataset.manualEntry = "";
  refreshCalorieGuidance();
  refreshMicronutrientHints();
  const card = $("foodFormCard");
  if (card) { card.classList.add("log-success"); setTimeout(() => card.classList.remove("log-success"), 600); }
  notifyDataChangedFromLog("logFood");
  if (typeof triggerHaptic === "function") triggerHaptic("success");
  // Do not steal focus from a subsequent entry or another screen after an async save.
}

function clearTodayFood() {
  showConfirmModal("Clear Today's Food", "This will remove all food entries for today. You can always log them again.", async () => {
    const date = today();
    const undoGuard = {};
    let removed;
    const saved = await saveLogChange(KEYS.food, current => {
      removed = current.filter(row => row.date === date);
      return current.filter(row => row.date !== date);
    }, { undoGuard });
    if (!saved) return;
    notifyDataChangedFromLog("clearTodayFood");
    if (!undoGuard.stamp && !undoGuard.era) return;
    showUndoToast("Today's food cleared", async () => {
      if (removed.length && await saveLogChange(KEYS.food, current => appendRowsById(current, removed), { undoGuard, restoring: true })) {
        notifyDataChangedFromLog("undoClearTodayFood");
      }
    });
  });
}

function deleteFood(id) {
  if (id == null) return;
  const item = loadData(KEYS.food).find(row => row.id === id);
  if (!item) return;
  showConfirmModal("Delete Food Entry", 'Remove "' + esc(item.name || "this food entry") + '"? You can still undo it right after.', async () => {
    const undoGuard = {};
    let removed;
    const saved = await saveLogChange(KEYS.food, current => {
      removed = current.find(row => row.id === id);
      return current.filter(row => row.id !== id);
    }, { undoGuard });
    if (!saved || !removed) return;
    if (removed.timestamp && Date.now() - removed.timestamp < 2 * 60 * 1000) trackUXTelemetry("logging.deletedEntryImmediately");
    notifyDataChangedFromLog("deleteFood");
    if (!undoGuard.stamp && !undoGuard.era) return;
    showUndoToast(esc(removed.name || "Food") + " deleted", async () => {
      if (await saveLogChange(KEYS.food, current => appendRowsById(current, [removed]), { undoGuard, restoring: true })) {
        trackUXTelemetry("logging.undoCount");
        notifyDataChangedFromLog("undoDeleteFood");
      }
    });
  });
}

function editFood(id) {
  if (id == null) return;
  const food = loadData(KEYS.food).find((f) => f.id === id);
  if (!food) return;
  $("foodName").value = food.name;
  $("foodCalories").value = food.calories || "";
  $("foodCalories").dataset.manualEntry = food.calories ? "1" : "";
  $("foodProtein").value = food.protein || "";
  $("foodCarbs").value = food.carbs || "";
  $("foodFat").value = food.fat || "";
  if ($("foodFiber")) $("foodFiber").value = parseMicronutrientValue(food.fiber, 1) || "";
  if ($("foodSugar")) $("foodSugar").value = parseMicronutrientValue(food.sugar, 1) || "";
  if ($("foodSodium")) $("foodSodium").value = parseMicronutrientValue(food.sodium, 0) || "";
  $("foodServing").value = food.serving || "";
  $("foodMeal").value = food.meal || "breakfast";
  $("foodDate").value = food.date || today();
  $("foodEditId").value = JSON.stringify(id);
  $("foodFormTitle").textContent = "Edit Food";
  $("foodSubmitBtn").textContent = "Update Food";
  $("foodCancelEdit").classList.remove("hidden");
  document.querySelectorAll("#panel-log .sub-tab").forEach((b) => b.classList.remove("active"));
  document.querySelectorAll("#panel-log .sub-panel").forEach((p) => p.classList.remove("active"));
  document.querySelector('[data-subtab="log-food"]').classList.add("active");
  $("log-food").classList.add("active");
  refreshMicronutrientHints();
  // Focus synchronously with the edit action, never after the user begins typing.
  $("foodName").focus({ preventScroll: true });
  $("foodName").scrollIntoView({ block: "center", behavior: "instant" });
}

function cancelEditFood() {
  $("foodEditId").value = "";
  $("foodFormTitle").textContent = "Log Food";
  $("foodSubmitBtn").textContent = "Log Food";
  $("foodCancelEdit").classList.add("hidden");
  ["foodName", "foodCalories", "foodProtein", "foodCarbs", "foodFat", "foodFiber", "foodSugar", "foodSodium", "foodServing"].forEach((id) => ($(id).value = ""));
  $("foodCalories").dataset.manualEntry = "";
  refreshCalorieGuidance();
  refreshMicronutrientHints();
}

function duplicateFood(id) {
  if (id == null) return;
  openRepeatFoodPreview("recent", id);
}

// ========== AUTO-CALC CALORIES ==========
function refreshCalorieGuidance() {
  const p = parseFloat($("foodProtein").value) || 0;
  const c = parseFloat($("foodCarbs").value) || 0;
  const f = parseFloat($("foodFat").value) || 0;
  const est = Math.round(p * 4 + c * 4 + f * 9);
  const hint = $("autoCalcHint");
  const guide = $("autoCalcGuide");
  const calInput = $("foodCalories");
  const hasMacros = p || c || f;
  const manual = !!(calInput && calInput.dataset.manualEntry);

  if (hint) {
    if (manual) hint.textContent = "(manual override)";
    else if (hasMacros) hint.textContent = "(auto: " + est + " kcal)";
    else hint.textContent = "";
  }

  if (guide) {
    guide.textContent = manual
      ? "Manual calories are used. Clear Calories to return to macro auto-calc."
      : "Leave Calories empty to auto-calculate from Protein, Carbs, and Fat.";
  }
}

function autoCalcCalories() {
  const p = parseFloat($("foodProtein").value) || 0;
  const c = parseFloat($("foodCarbs").value) || 0;
  const f = parseFloat($("foodFat").value) || 0;
  const est = Math.round(p * 4 + c * 4 + f * 9);
  const calInput = $("foodCalories");
  if (p || c || f) {
    if (calInput && !calInput.dataset.manualEntry) calInput.value = est;
  } else {
    if (calInput && !calInput.dataset.manualEntry) calInput.value = "";
  }
  refreshCalorieGuidance();
}

// ========== LOG WORKOUT ==========
const WORKOUT_FIELDS = [
  "workoutName", "workoutType", "workoutDate", "workoutDuration", "workoutCalories",
  "workoutDistanceKm", "workoutPaceMinKm", "workoutNotes", "workoutProtocol", "workoutRouteData",
];
const WORKOUT_ROW_FIELDS = [
  "exname", "exsets", "exreps", "exwt", "exrpe", "extargetreps", "extargetwt", "extargetrpe",
  "exassist", "exgym", "exsetup", "exsetupnotes", "exlinknext", "exgrouptype",
];
let workoutDraft = null;
let restoringWorkout = false;
let savingWorkout = false;
let workoutRowsObserver;
let routineIdentityReady = false;
if (typeof entityStoreReady !== "undefined") Promise.resolve(entityStoreReady).then(() => {
  routineIdentityReady = true;
  if (workoutDraft && !workoutDraft.routineIdTyped) populateProtocolSelect();
});

function validLogDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00");
  return Number.isFinite(date.getTime()) && localDateStr(date) === value;
}

function validWorkoutDate(value) {
  return validLogDate(value);
}

function setLogYesterday(id) {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  const field = $(id);
  field.value = localDateStr(date);
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

function readLogDate(id) {
  const field = $(id);
  if (validLogDate(field.value)) return field.value;
  if ($(id + "Error")) {
    showFormError(id, id + "Error");
  } else {
    field.setCustomValidity("Choose a valid log date");
    field.reportValidity();
    field.setCustomValidity("");
  }
  field.focus();
  return null;
}

function readWorkoutDraft() {
  try {
    const saved = JSON.parse(localStorage.getItem(WORKOUT_DRAFT_KEY) || "null");
    return saved?.version === 1 && saved.id && saved.fields && Array.isArray(saved.rows) ? saved : null;
  } catch {
    return null;
  }
}

function workoutDraftSupported() {
  return !!$("startWorkoutLabel") && !!$("workoutDraftStatus") &&
    typeof WORKOUT_DRAFT_KEY !== "undefined" && typeof commitWorkoutRecords === "function" &&
    typeof routineControlValue === "function";
}

function lockPendingWorkoutFields() {
  let pending = false;
  try { pending = !!(typeof entityFallback === "undefined" ? localStorage : entityFallback).getItem(WORKOUT_PENDING_KEY); } catch { /* storage unavailable */ }
  for (const section of $("workoutFormCard").children) {
    if (section.hasAttribute("data-workout-toolbar")) {
      for (const control of section.children) {
        const canLeaveOrRetry = control.id === "saveWorkoutBtn" || control.dataset.action === "workoutBack";
        if (!canLeaveOrRetry) control.inert = pending;
      }
    } else if (section.id !== "saveWorkoutBtn" && !section.classList.contains("workout-draft-actions")) {
      section.inert = pending;
    }
  }
  return pending;
}

function updateWorkoutDraftUi() {
  const draft = workoutDraft || readWorkoutDraft();
  $("startWorkoutLabel").textContent = draft ? "Resume workout" : "Start workout";
  const summary = $("todayDraftSummary");
  if (summary) {
    const date = draft?.fields.workoutDate;
    summary.textContent = draft
      ? (String(draft.fields.workoutName || "").trim() || "Unfinished workout") + (validLogDate(date) ? " · " + fmtDate(date) : "")
      : "";
    summary.hidden = !draft;
  }
  $("discardWorkoutBtn").classList.toggle("hidden", !draft);
  $("workoutWeightUnit").textContent = "Weights in " + (draft?.weightUnit || settings.weightUnit || "kg");
}

// Old drafts stored the select's string value, before the UI preserved ID type.
function draftRoutineNeedsChoice(draft) {
  const id = draft?.fields?.workoutProtocol;
  if (draft?.routineIdTyped || typeof id !== "string" || !id) return false;
  // Hydration may complete after the shell has rendered the draft. An empty
  // pre-hydration cache cannot prove that the old untyped value is unambiguous.
  return !routineIdentityReady || loadData(KEYS.protocols).some(row => typeof row.id === "number" && String(row.id) === id);
}
function workoutRoutineControl(draft) {
  return draftRoutineNeedsChoice(draft) ? "?" : routineControlValue(draft?.fields?.workoutProtocol);
}

function captureWorkoutDraft() {
  if (!workoutDraftSupported() || restoringWorkout || savingWorkout) return;
  const saved = readWorkoutDraft();
  const previous = workoutDraft || saved;
  if (previous && (
    (saved?.id !== previous.id && previous.revision > 0) ||
    (saved && saved.id === previous.id && saved.revision > previous.revision)
  )) {
    $("workoutDraftStatus").textContent = "Workout changed in another tab. Reopen the draft to continue.";
    return;
  }
  const selectedRoutine = routineIdFromControl($("workoutProtocol").value);
  const unresolvedRoutine = $("workoutProtocol").value === "?";
  workoutDraft = {
    ...previous,
    version: 1,
    id: previous?.id || uid(),
    weightUnit: previous?.weightUnit || settings.weightUnit || "kg",
    revision: (previous?.revision || 0) + 1,
    routineIdTyped: !unresolvedRoutine,
    fields: { ...Object.fromEntries(WORKOUT_FIELDS.map(id => [id, $(id).value])),
      workoutProtocol: unresolvedRoutine ? previous?.fields?.workoutProtocol : selectedRoutine ?? "" },
    rows: Array.from($("exerciseRows").children, row => {
      const index = getExerciseRowIndex(row);
      return Object.fromEntries(WORKOUT_ROW_FIELDS.map(field => {
        const input = $(field + "_" + index);
        return [field, input.type === "checkbox" ? input.checked : input.value];
      }));
    }),
  };
  try {
    localStorage.setItem(WORKOUT_DRAFT_KEY, JSON.stringify(workoutDraft));
    $("workoutDraftStatus").textContent = "Draft saved on this device";
  } catch {
    // A failed write must not advance the last durable revision.
    workoutDraft.revision = saved?.revision || 0;
    $("workoutDraftStatus").textContent = "Draft could not be saved. Keep this tab open.";
  }
  updateWorkoutDraftUi();
}

function restoreWorkoutDraft(draft) {
  if (!workoutDraftSupported()) return;
  if (_timerInterval && workoutDraft?.id !== draft?.id) stopTimer();
  restoringWorkout = true;
  workoutDraft = draft;
  if (_gpsWatchId != null) stopGpsTracking();
  $("exerciseRows").replaceChildren();
  exerciseRowCount = 0;
  populateProtocolSelect();
  for (const id of WORKOUT_FIELDS) {
    if (id === "workoutProtocol") { $(id).value = workoutRoutineControl(draft); continue; }
    $(id).value = draft?.fields[id] ?? ({ workoutDate: today(), workoutType: "strength", workoutRouteData: "[]" }[id] || "");
  }
  try {
    _gpsRoutePoints = JSON.parse($("workoutRouteData").value || "[]");
  } catch {
    _gpsRoutePoints = [];
  }
  updateGpsTrackingStatus(_gpsRoutePoints.length ? "GPS stopped" : "GPS idle");
  for (const fields of draft?.rows || []) {
    addExerciseRow({ name: fields.exname, gymName: fields.exgym });
    for (const field of WORKOUT_ROW_FIELDS) {
      const input = $(field + "_" + exerciseRowCount);
      if (input.type === "checkbox") input.checked = !!fields[field];
      else input.value = fields[field] ?? "";
    }
    updateExerciseGuideForRow(exerciseRowCount);
  }
  workoutRowsObserver?.takeRecords();
  restoringWorkout = false;
  refreshExerciseGroupVisuals();
  refreshWorkoutHistory();
  $("workoutDraftStatus").textContent = lockPendingWorkoutFields()
    ? "Retry Save to finish the pending workout."
    : draft ? "Draft saved on this device" : "";
  if ($("workoutDetails") && $("workoutType").value === "cardio") $("workoutDetails").open = true;
  updateWorkoutDraftUi();
}

function openWorkoutDraft(protocol, scheduled) {
  if (!workoutDraftSupported()) return;
  const saved = readWorkoutDraft();
  if (saved && (!workoutDraft || saved.id !== workoutDraft.id || saved.revision > workoutDraft.revision)) {
    restoreWorkoutDraft(saved);
  }
  if (protocol && workoutDraft) {
    if (!draftRoutineNeedsChoice(workoutDraft) && workoutDraft.fields.workoutProtocol === protocol.id &&
        (workoutDraft.scheduled?.id ?? null) === (scheduled?.id ?? null)) return;
    showToast("Resume or discard your current draft before starting another routine.", "info");
    return;
  }
  if (!workoutDraft) {
    restoreWorkoutDraft(null);
    if (protocol) {
      $("workoutName").value = protocol.name;
      $("workoutProtocol").value = routineControlValue(protocol.id);
      for (const exercise of protocol.exercises || []) {
        const planned = (protocol.plannedSets || []).find(row => row.exerciseName === exercise.name);
        addExerciseRow(exercise, planned);
      }
    }
    if (scheduled) workoutDraft = { scheduled };
    captureWorkoutDraft();
  }
  refreshWorkoutHistory();
  refreshCommittedWorkouts().then(refreshWorkoutHistory).catch(() => {});
}

function refreshWorkoutHistory() {
  if (!workoutDraftSupported()) return;
  const normalize = value => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  const rows = Array.from($("exerciseRows").children);
  if (!rows.length) return;
  const date = $("workoutDate").value;
  const workouts = loadData(KEYS.workouts)
    .filter(entry => (typeof HevyCsv === "undefined" || !HevyCsv.isHevy(entry)) && entry.id !== workoutDraft?.id && validLogDate(String(entry.date)) && (!date || entry.date <= date))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.timestamp || 0) - (a.timestamp || 0));
  const ordinals = new Map();
  for (const row of rows) {
    const index = getExerciseRowIndex(row);
    const name = normalize($("exname_" + index).value);
    const gym = normalize($("exgym_" + index).value);
    const assisted = $("exassist_" + index).checked;
    const setupId = $("exsetup_" + index).value;
    const identity = JSON.stringify([name, gym, assisted, setupId]);
    const ordinal = ordinals.get(identity) || 0;
    const slot = $("exprg_" + index);
    slot.replaceChildren();
    if (!name) continue;
    ordinals.set(identity, ordinal + 1);

    const matches = entry => (entry.exercises || []).filter(ex =>
      normalize(ex.name) === name && normalize(ex.gymName) === gym &&
      !!ex.isAssistedBodyweight === assisted && String(ex.machineSetupId || "") === setupId
    );
    const session = workouts.find(entry => matches(entry).length);
    const exercise = session && matches(session)[ordinal];
    if (!exercise) {
      slot.textContent = "No comparable set history";
      continue;
    }
    const sets = Array.isArray(exercise.sets) ? exercise.sets : [exercise];
    const setsWithValues = sets.filter(set => Number.isFinite(set.weight) && Number(set.reps) > 0);
    if (!setsWithValues.length) {
      slot.textContent = "No recorded reps and weight for this set";
      continue;
    }
    const unit = exercise.weightUnit || session.weightUnit;
    const knownUnit = unit === "kg" || unit === "lbs";
    const hint = document.createElement("span");
    const values = setsWithValues.map(set => set.weight + (knownUnit ? " " + unit : "") + " × " + set.reps);
    hint.textContent = fmtDate(session.date) + " · " + values.join(" / ") +
      (!Array.isArray(exercise.sets) && exercise.sets > 1 ? " · " + exercise.sets + " sets" : "") +
      (knownUnit ? "" : " · unit unrecorded");
    const targetReps = $("extargetreps_" + index).value;
    const targetWeight = $("extargetwt_" + index).value;
    if (targetReps) {
      const target = document.createElement("span");
      target.className = "workout-target-summary";
      target.textContent = "Target: " + (targetWeight ? targetWeight + " " + (workoutDraft?.weightUnit || settings.weightUnit) + " × " : "") + targetReps;
      slot.append(hint, target);
    }
    if (!hint.isConnected) slot.append(hint);
    const distinct = Array.from(new Set(values));
    distinct.forEach((value, choice) => {
      const set = setsWithValues[values.indexOf(value)];
      const use = document.createElement("button");
      use.type = "button";
      use.className = "btn btn-outline btn-sm";
      use.dataset.action = "useLastWorkoutSet";
      use.dataset.rowIndex = String(index);
      use.dataset.weight = set.weight;
      use.dataset.reps = set.reps;
      use.dataset.unit = knownUnit ? unit : "";
      use.dataset.historyKey = JSON.stringify([session.id, session.date, identity, ordinal, value]);
      use.textContent = distinct.length === 1 ? "Use last" : "Use last: " + value;
      slot.append(use);
      if (choice !== 0 || distinct.length !== 1 || !knownUnit || assisted) return;
      const targetUnit = workoutDraft?.weightUnit || settings.weightUnit || "kg";
      const suggested = getSuggestedProgression(name, { ...set, weight: convertWorkoutWeight(set.weight, unit, targetUnit) });
      if (suggested) {
        const guidance = document.createElement("span");
        guidance.className = "text-xs exercise-progression";
        guidance.textContent = "Suggested progression: " + suggested.weight + " " + targetUnit + " × " + suggested.reps;
        slot.append(guidance);
      }
    });
  }
}

function convertWorkoutWeight(weight, sourceUnit, targetUnit) {
  const converted = sourceUnit === targetUnit ? weight :
    sourceUnit === "kg" ? weight / 0.45359237 : weight * 0.45359237;
  return Math.round(converted * 100) / 100;
}

function useLastWorkoutSet(button) {
  const index = button.dataset.rowIndex;
  const apply = async (sourceUnit) => {
    const draftId = workoutDraft?.id;
    const row = $("exrow_" + index);
    try {
      await refreshCommittedWorkouts();
    } catch {
      showToast("Could not verify the previous set.", "warning");
      return;
    }
    if (workoutDraft?.id !== draftId || $("exrow_" + index) !== row) return;
    refreshWorkoutHistory();
    const options = $("exprg_" + index).querySelectorAll("[data-history-key]");
    if (!Array.from(options).some(option => option.dataset.historyKey === button.dataset.historyKey)) {
      showToast("Set history changed. Review the latest values first.", "info");
      return;
    }
    const targetUnit = workoutDraft?.weightUnit || settings.weightUnit || "kg";
    $("extargetwt_" + index).value = convertWorkoutWeight(Number(button.dataset.weight), sourceUnit, targetUnit);
    $("extargetreps_" + index).value = button.dataset.reps;
    captureWorkoutDraft();
    refreshWorkoutHistory();
    $("exprg_" + index).querySelector("button")?.focus();
    showToast("Targets filled. Enter your actual set when you’re ready.", "info");
  };
  if (button.dataset.unit) apply(button.dataset.unit);
  else {
    showConfirmModal("Confirm previous weight unit", "Was the original weight recorded in kilograms?", () => apply("kg"));
    const confirm = $("confirmOk");
    confirm.textContent = "Use kg";
    const pounds = document.createElement("button");
    pounds.type = "button";
    pounds.className = "btn btn-outline";
    pounds.textContent = "Use lbs";
    confirm.before(pounds);
    pounds.addEventListener("click", () => {
      $("confirmCancel").click();
      apply("lbs");
    });
  }
}

function discardWorkoutDraft() {
  if (!workoutDraft || savingWorkout) return;
  showConfirmModal("Discard workout draft", "Remove this unfinished session from this browser?", () => {
    try {
      if ((typeof entityFallback === "undefined" ? localStorage : entityFallback).getItem(WORKOUT_PENDING_KEY)) {
        showToast("Finish saving the pending workout before discarding it.", "warning");
        return;
      }
      const saved = readWorkoutDraft();
      if (saved && (saved.id !== workoutDraft.id || saved.revision > workoutDraft.revision)) {
        restoreWorkoutDraft(saved);
        showToast("Draft changed in another tab. Review it before discarding.", "info");
        return;
      }
      localStorage.removeItem(WORKOUT_DRAFT_KEY);
      restoreWorkoutDraft(null);
      $("workoutName").focus();
    } catch {
      showToast("The draft could not be discarded.", "error");
    }
  });
}

function addExerciseRow(seed, planned) {
  exerciseRowCount++;
  const row = document.createElement("div");
  row.className = "stat-row stat-row-dense mb-8";
  row.id = "exrow_" + exerciseRowCount;
  row.innerHTML = getExerciseRowHtml(exerciseRowCount, seed, planned);
  $("exerciseRows").appendChild(row);
  enableExerciseRowDragAndDrop(row);
  bindExerciseInputShortcuts(row);
  bindExerciseRowAdvancedToggle(row, exerciseRowCount);
  bindExerciseGroupingControls(row, exerciseRowCount);
  bindExerciseRowSetupHandlers(exerciseRowCount);
  if (seed?.gymName) $("exgym_" + exerciseRowCount).value = seed.gymName;
  // Wire exercise autocomplete
  if (typeof createExerciseAutocomplete === 'function') {
    createExerciseAutocomplete('exname_' + exerciseRowCount, exerciseRowCount);
  }
  updateExerciseGuideForRow(exerciseRowCount);
  refreshExerciseGroupVisuals();
  refreshWorkoutHistory();
}

function openExerciseBrowserForRow(rowIndex, opener) {
  let targetRowIndex = Number(rowIndex || 0);
  if (!targetRowIndex) {
    addExerciseRow();
    targetRowIndex = exerciseRowCount;
  }
  if (typeof showExerciseBrowserModal === "function") {
    showExerciseBrowserModal(targetRowIndex, opener);
    return;
  }
  showToast("Exercise browser is unavailable", "warning");
}

let _gpsWatchId = null;
let _gpsRoutePoints = [];

function updateGpsTrackingStatus(text) {
  const status = $("gpsTrackStatus");
  if (status) status.textContent = text;
}

function routeDistanceKm(points) {
  const rows = Array.isArray(points) ? points : [];
  if (rows.length < 2) return 0;

  function toRad(deg) {
    return (Number(deg) || 0) * Math.PI / 180;
  }

  let total = 0;
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1];
    const b = rows[i];
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const dLat = lat2 - lat1;
    const dLng = toRad(b.lng) - toRad(a.lng);
    const sinDLat = Math.sin(dLat / 2);
    const sinDLng = Math.sin(dLng / 2);
    const hav = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
    const c = 2 * Math.atan2(Math.sqrt(hav), Math.sqrt(1 - hav));
    total += 6371 * c;
  }
  return total;
}

function startGpsTracking() {
  if (!navigator.geolocation) {
    showToast("GPS is not supported on this device", "warning");
    return;
  }
  if (_gpsWatchId != null) {
    showToast("GPS tracking already running", "info");
    return;
  }

  _gpsRoutePoints = [];
  updateGpsTrackingStatus("GPS acquiring...");
  _gpsWatchId = navigator.geolocation.watchPosition(
    (position) => {
      const coords = position && position.coords ? position.coords : null;
      if (!coords) return;
      _gpsRoutePoints.push({
        lat: Number(coords.latitude) || 0,
        lng: Number(coords.longitude) || 0,
        acc: Number(coords.accuracy) || 0,
        ts: Date.now(),
      });
      $("workoutRouteData").value = JSON.stringify(_gpsRoutePoints);
      captureWorkoutDraft();
      const dist = routeDistanceKm(_gpsRoutePoints);
      updateGpsTrackingStatus("Tracking • " + _gpsRoutePoints.length + " points • " + dist.toFixed(2) + " km");
    },
    () => {
      updateGpsTrackingStatus("GPS error");
      showToast("GPS permission denied or unavailable", "warning");
    },
    {
      enableHighAccuracy: true,
      maximumAge: 3000,
      timeout: 15000,
    }
  );

  showToast("GPS tracking started", "success");
}

function stopGpsTracking() {
  if (_gpsWatchId != null && navigator.geolocation) {
    navigator.geolocation.clearWatch(_gpsWatchId);
  }
  _gpsWatchId = null;

  const routeInput = $("workoutRouteData");
  if (routeInput) routeInput.value = JSON.stringify(_gpsRoutePoints);

  const distanceKm = routeDistanceKm(_gpsRoutePoints);
  if ($("workoutDistanceKm") && !_gpsRoutePoints.length) {
    updateGpsTrackingStatus("GPS idle");
    return;
  }

  if ($("workoutDistanceKm") && (!$("workoutDistanceKm").value || Number($("workoutDistanceKm").value) <= 0)) {
    $("workoutDistanceKm").value = distanceKm > 0 ? distanceKm.toFixed(2) : "";
  }
  updateGpsTrackingStatus(_gpsRoutePoints.length
    ? "GPS stopped • " + _gpsRoutePoints.length + " points • " + distanceKm.toFixed(2) + " km"
    : "GPS idle");
  showToast("GPS tracking stopped", "info");
}

async function logWorkout() {
  if (!workoutDraftSupported()) {
    showToast("Reload FitOne to use the updated workout form.", "info");
    return;
  }
  if (savingWorkout) return;
  clearFormErrors();
  const name = $("workoutName").value.trim();
  if (!name) { showFormError("workoutName", "workoutNameError"); $("workoutName").focus(); return; }
  const dur = parseInt($("workoutDuration").value) || 0;
  const burned = parseInt($("workoutCalories").value) || 0;
  const distanceInput = parseFloat($("workoutDistanceKm") ? $("workoutDistanceKm").value : "") || 0;
  const paceInput = parseFloat($("workoutPaceMinKm") ? $("workoutPaceMinKm").value : "") || 0;
  if (dur < 0 || burned < 0 || distanceInput < 0 || paceInput < 0) {
    if ($("workoutDetails")) $("workoutDetails").open = true;
    const invalidInput = [ ["workoutDuration", dur], ["workoutCalories", burned],
      ["workoutDistanceKm", distanceInput], ["workoutPaceMinKm", paceInput] ].find(([, value]) => value < 0);
    $(invalidInput[0]).focus();
    showToast("Values cannot be negative", "error");
    return;
  }

  if (_gpsWatchId != null) {
    stopGpsTracking();
  }

  const date = $("workoutDate").value;
  if (!validLogDate(date)) {
    showFormError("workoutDate", "workoutDateError");
    $("workoutDate").focus();
    return;
  }
  if (routineIdFromControl($("workoutProtocol").value) === undefined || draftRoutineNeedsChoice(workoutDraft)) {
    $("workoutDetails").open = true;
    $("workoutProtocol").focus();
    showToast("Choose the intended routine or None before saving this legacy draft.", "warning");
    return;
  }
  captureWorkoutDraft();
  const draft = workoutDraft;
  const current = readWorkoutDraft();
  if ((current && (draft.id !== current.id || draft.revision !== current.revision)) || (!current && draft.revision > 0)) {
    showToast("Reopen the current draft before saving.", "warning");
    return;
  }
  let routePoints = [];
  try {
    routePoints = JSON.parse($("workoutRouteData") ? $("workoutRouteData").value || "[]" : "[]");
  } catch {
    routePoints = [];
  }
  const routeKm = routeDistanceKm(routePoints);
  const distanceKm = Math.max(distanceInput, routeKm);
  const avgPaceMinPerKm = paceInput > 0 ? paceInput : (distanceKm > 0 && dur > 0 ? dur / distanceKm : 0);

  const exercises = [];
  const userBodyweight = getPrimaryBodyweight();
  const groupIdByStartRow = {};
  let groupCounter = 0;
  const exerciseRows = Array.from(document.querySelectorAll("#exerciseRows .stat-row[id^='exrow_']"));
  exerciseRows.forEach((row) => {
    const i = Number(String(row.id || "").replace("exrow_", "")) || 0;
    if (!i) return;
    const el = $("exname_" + i);
    if (!el) return;
    const eName = el.value.trim();
    if (!eName) return;
    const groupContext = row ? getExerciseGroupContext(row) : null;
    const linkWithNext = row ? isExerciseRowLinkedWithNext(row) : false;
    let groupId = null;
    let groupRole = null;
    let groupType = null;
    if (groupContext && groupContext.isGrouped) {
      const startKey = groupContext.startRow && groupContext.startRow.id ? groupContext.startRow.id : "";
      if (startKey) {
        if (!groupIdByStartRow[startKey]) {
          groupCounter++;
          groupIdByStartRow[startKey] = "grp_" + groupCounter;
        }
        groupId = groupIdByStartRow[startKey];
      }
      groupType = groupContext.groupType;
      if (groupContext.isGroupStart) groupRole = "start";
      else if (groupContext.isGroupEnd) groupRole = "end";
      else groupRole = "middle";
    }
    const exObj = {
      name: eName,
      sets: parseInt($("exsets_" + i).value) || 0,
      reps: parseInt($("exreps_" + i).value) || 0,
      weight: parseFloat($("exwt_" + i).value) || 0,
      rpe: parseFloat($("exrpe_" + i).value) || null,
      targetReps: $("extargetreps_" + i) ? parseFloat($("extargetreps_" + i).value) || null : null,
      targetWeight: $("extargetwt_" + i) ? parseFloat($("extargetwt_" + i).value) || null : null,
      targetRPE: $("extargetrpe_" + i) ? parseFloat($("extargetrpe_" + i).value) || null : null,
      isAssistedBodyweight: !!($("exassist_" + i) && $("exassist_" + i).checked),
      gymName: $("exgym_" + i) ? $("exgym_" + i).value || null : null,
      machineSetupId: $("exsetup_" + i) ? $("exsetup_" + i).value || null : null,
      machineSetupNotes: $("exsetupnotes_" + i) ? $("exsetupnotes_" + i).value.trim() : "",
      linkWithNext,
      groupType,
      groupId,
      groupRole,
    };
    exObj.effectiveLoad = computeEffectiveLoad(exObj, exObj, userBodyweight);
    exObj.est1RM = typeof calculateExerciseEstimated1RM === "function"
      ? calculateExerciseEstimated1RM(exObj)
      : (typeof calculate1RM === "function" ? calculate1RM(exObj.weight, exObj.reps) : 0);
    exercises.push(exObj);

  });

  let entry = {
    id: draft.id, date, name, weightUnit: draft.weightUnit,
    ...(draft.scheduled ? { dayPlanId: draft.scheduled.id, scheduledDate: draft.scheduled.date } : {}),
    type: $("workoutType").value,
    duration: dur, caloriesBurned: burned,
    distanceKm: Number(distanceKm.toFixed(3)),
    avgPaceMinPerKm: avgPaceMinPerKm > 0 ? Number(avgPaceMinPerKm.toFixed(2)) : 0,
    routePoints: Array.isArray(routePoints) ? routePoints : [],
    exercises, notes: $("workoutNotes").value.trim(),
    protocolId: routineIdFromControl($("workoutProtocol").value),
    timestamp: Date.now(),
  };

  const flatSets = [];
  exercises.forEach((ex, idx) => {
    flatSets.push({
      id: entry.id + ":set:" + (idx + 1),
      timestamp: entry.timestamp,
      date,
      workout_id: entry.id,
      exercise_name: ex.name,
      set_index: idx + 1,
      reps: ex.reps || 0,
      weight_kg: ex.weight || 0,
      weightUnit: entry.weightUnit,
      target_reps: ex.targetReps || null,
      target_weight: ex.targetWeight || null,
      target_rpe: ex.targetRPE || null,
      is_assisted_bodyweight: ex.isAssistedBodyweight ? "true" : "false",
      effective_load: ex.effectiveLoad || 0,
      est_1rm: ex.est1RM || 0,
      group_type: ex.groupType || null,
      group_id: ex.groupId || null,
      group_role: ex.groupRole || null,
      link_with_next: ex.linkWithNext ? "true" : "false",
    });
  });
  let cardio = null;
  if (entry.type === "cardio" || entry.distanceKm > 0 || entry.avgPaceMinPerKm > 0) {
    cardio = {
      id: entry.id + ":cardio",
      timestamp: entry.timestamp,
      date: entry.date,
      workout_id: entry.id,
      name: entry.name,
      duration_min: entry.duration || 0,
      distance_km: entry.distanceKm || 0,
      calories_burned: entry.caloriesBurned || 0,
      avg_pace_min_per_km: entry.avgPaceMinPerKm || 0,
      source: entry.routePoints && entry.routePoints.length ? "gps" : "manual",
      route_points: entry.routePoints || [],
    };
  }

  const saveButton = $("saveWorkoutBtn");
  const formCard = $("workoutFormCard");
  savingWorkout = true;
  formCard.inert = true;
  saveButton.disabled = true;
  let result;
  try {
    result = await commitWorkoutRecords({ entry, sets: flatSets, cardio, revision: draft.revision });
  } catch {
    lockPendingWorkoutFields();
    $("workoutDraftStatus").textContent = "Workout could not be saved. Retry to keep the same session.";
    showToast("Workout could not be saved. Your draft is still open.", "error");
    return;
  } finally {
    savingWorkout = false;
    formCard.inert = false;
    saveButton.disabled = false;
  }
  if (result.stale) {
    restoreWorkoutDraft(readWorkoutDraft());
    showToast("Draft changed or was discarded before saving.", "info");
    return;
  }
  if (_timerInterval) stopTimer();
  const storedDraft = readWorkoutDraft();
  if (storedDraft?.id === entry.id && (storedDraft.revision === draft.revision || !result.added)) {
    try { localStorage.removeItem(WORKOUT_DRAFT_KEY); } catch { /* already committed */ }
  }
  restoreWorkoutDraft(readWorkoutDraft());
  if (!result.added) {
    refreshToday();
    refreshLog();
    showToast("Workout already saved", "info");
    return;
  }

  entry = result.entry;
  const savedExercises = entry.exercises;
  for (const ex of savedExercises) {
    if (ex.machineSetupNotes) upsertMachineSetup(ex.name, ex.gymName, ex.machineSetupNotes);
  }
  const prs = typeof checkWorkoutForPRs === "function"
    ? checkWorkoutForPRs(savedExercises, entry.date, entry.id, entry.weightUnit)
    : [];
  const card = $("workoutFormCard");
  if (card) { card.classList.add("log-success"); setTimeout(() => card.classList.remove("log-success"), 600); }
  notifyDataChangedFromLog("logWorkout");
  if (typeof triggerHaptic === "function") triggerHaptic("success");
  // Check for personal records
  if (typeof checkWorkoutForPRs === 'function') {
    if (prs.length > 0 && typeof celebratePRs === 'function') {
      celebratePRs(prs);
    } else {
      showToast("Workout logged!");
    }
    // W8.6 — Show post-workout summary overlay
    if (typeof showPostWorkoutSummary === 'function') {
      // Convert exercises to include sets array for the summary view
      const summaryEntry = { ...entry };
      summaryEntry.exercises = savedExercises.map(function (ex) {
        const setCount = Math.max(1, ex.sets || 1);
        const setRows = [];
        for (let si = 0; si < setCount; si++) {
          setRows.push({ weight: ex.weight, reps: ex.reps, rpe: ex.rpe });
        }
        return {
          name: ex.name,
          sets: setRows,
          setsCount: setCount,
          reps: ex.reps,
          weight: ex.weight,
          linkWithNext: !!ex.linkWithNext,
          groupType: ex.groupType || null,
          groupId: ex.groupId || null,
          groupRole: ex.groupRole || null,
        };
      });
      setTimeout(function () { showPostWorkoutSummary(summaryEntry, prs); }, prs.length > 0 ? 2500 : 800);
    }
    // Always offer share if module available
    if (typeof showShareCardModal === 'function') {
      setTimeout(() => {
        const shareBtn = document.createElement('button');
        shareBtn.className = 'btn btn-outline btn-sm share-workout-btn';
        shareBtn.textContent = 'Share Workout';
        shareBtn.addEventListener('click', () => { showShareCardModal(entry, prs || []); shareBtn.remove(); });
        const card = $('workoutFormCard');
        if (card) card.appendChild(shareBtn);
        setTimeout(() => shareBtn.remove(), 10000);
      }, prs.length > 0 ? 2000 : 500);
    }
  } else {
    showToast("Workout logged!");
    // W8.6 — Show post-workout summary even without PR tracker
    if (typeof showPostWorkoutSummary === 'function') {
      const summaryEntry = { ...entry };
      summaryEntry.exercises = savedExercises.map(function (ex) {
        const setCount = Math.max(1, ex.sets || 1);
        const setRows = [];
        for (let si = 0; si < setCount; si++) {
          setRows.push({ weight: ex.weight, reps: ex.reps, rpe: ex.rpe });
        }
        return {
          name: ex.name,
          sets: setRows,
          setsCount: setCount,
          reps: ex.reps,
          weight: ex.weight,
          linkWithNext: !!ex.linkWithNext,
          groupType: ex.groupType || null,
          groupId: ex.groupId || null,
          groupRole: ex.groupRole || null,
        };
      });
      setTimeout(function () { showPostWorkoutSummary(summaryEntry, []); }, 800);
    }
  }
  if (routineIdPresent(entry.protocolId)) {
    const base = loadData(KEYS.protocols).find((p) => p.id === entry.protocolId);
    if (base && JSON.stringify((base.exercises || []).map((e) => e.name + "|" + e.sets + "|" + e.reps + "|" + e.weight)) !== JSON.stringify(savedExercises.map((e) => e.name + "|" + e.sets + "|" + e.reps + "|" + e.weight))) {
      $("modalContainer").innerHTML =
        '<div class="modal-overlay" id="routineChangeOverlay"><div class="modal"><div class="modal-title">Routine change detected <button class="modal-close" id="routineChangeCloseBtn" aria-label="Close modal">×</button></div><p class="text-sm mb-12">How should FitOne handle these workout changes?</p>' +
        '<button class="btn btn-primary btn-block mb-8" id="routineUpdateBaseBtn">Update base routine</button>' +
        '<button class="btn btn-outline btn-block mb-8" id="routineVariantBtn">Save as new variant</button>' +
        '<button class="btn btn-outline btn-block" id="routineUseOnceBtn">Use once</button></div></div>';
      if (typeof bindModalClose === "function") {
        bindModalClose("routineChangeOverlay", "routineChangeCloseBtn", closeModal);
      } else {
        if ($("routineChangeOverlay")) {
          $("routineChangeOverlay").addEventListener("click", (e) => {
            if (e.target === $("routineChangeOverlay")) closeModal();
          });
        }
        if ($("routineChangeCloseBtn")) {
          $("routineChangeCloseBtn").addEventListener("click", closeModal);
        }
      }
      const routineOverlay = $("routineChangeOverlay");
      const chooseRoutineChange = async (update, message) => {
        const buttons = [...routineOverlay.querySelectorAll("button")];
        if (buttons.some(button => button.disabled)) return;
        buttons.forEach(button => button.disabled = true);
        try {
          await update();
          if (routineOverlay.isConnected) closeModal();
          refreshProtocols();
          refreshLibrary();
          showToast(message);
        } catch (error) {
          showToast(error.message || "Routine could not be saved.", "error");
          buttons.forEach(button => button.disabled = false);
        }
      };
      $("routineUpdateBaseBtn").addEventListener("click", () =>
        chooseRoutineChange(() => updateRoutineWithWorkoutChanges(base.id, savedExercises), "Base routine updated"));
      $("routineVariantBtn").addEventListener("click", () =>
        chooseRoutineChange(() => createRoutineVariantFromWorkout(base.id, entry.name, savedExercises), "Routine variant created"));
      $("routineUseOnceBtn").addEventListener("click", () => closeModal());
    }
  }
  const routineChange = $("routineChangeOverlay");
  if (routineChange) {
    const container = $("modalContainer");
    const observer = new MutationObserver(() => {
      if (routineChange.isConnected) return;
      observer.disconnect();
      if (!container.firstElementChild) showWorkoutCooldownSuggestions(savedExercises);
    });
    observer.observe(container, {childList:true});
  } else showWorkoutCooldownSuggestions(savedExercises);
  setTimeout(() => { if ($("workoutName") && !$("routineChangeOverlay")) $("workoutName").focus(); }, 300);
}

function showWorkoutCooldownSuggestions(savedExercises) {
  if (!settings.disableCooldownSuggestions && savedExercises.length) {
    const groups = {
      legs: ["squat", "lunge", "leg press", "deadlift"],
      push: ["bench", "press", "dip"],
      pull: ["row", "pull-up", "lat pull"],
    };
    const recs = new Set();
    savedExercises.forEach((ex) => {
      const n = ex.name.toLowerCase();
      if (groups.legs.some((k) => n.includes(k))) {
        recs.add("Hip flexor stretch");
        recs.add("Hamstring stretch");
      }
      if (groups.push.some((k) => n.includes(k))) {
        recs.add("Chest doorway stretch");
        recs.add("Thoracic spine rotation");
      }
      if (groups.pull.some((k) => n.includes(k))) {
        recs.add("Lat stretch");
        recs.add("Scapular wall slides");
      }
    });
    const list = Array.from(recs);
    if (list.length) {
      $("modalContainer").innerHTML =
        '<div class="modal-overlay" id="cooldownOverlay"><div class="modal"><div class="modal-title">Cooldown suggestions <button class="modal-close" id="cooldownCloseBtn" aria-label="Close modal">×</button></div><ul class="cooldown-list">' +
        list.map((r) => '<li><label><input type="checkbox" style="width:auto"> ' + esc(r) + "</label></li>").join("") +
        '</ul><button class="btn btn-primary btn-block mt-12" id="cooldownDoneBtn">Mark complete</button></div></div>';
      if (typeof bindModalClose === "function") {
        bindModalClose("cooldownOverlay", "cooldownCloseBtn", closeModal);
      } else {
        if ($("cooldownOverlay")) {
          $("cooldownOverlay").addEventListener("click", (e) => {
            if (e.target === $("cooldownOverlay")) closeModal();
          });
        }
        if ($("cooldownCloseBtn")) {
          $("cooldownCloseBtn").addEventListener("click", closeModal);
        }
      }
      $("cooldownDoneBtn").addEventListener("click", () => {
        closeModal();
        showToast("Cooldown logged");
      });
    }
  }
}

function deleteWorkout(id) {
  if (id == null) return;
  const data = loadData(KEYS.workouts);
  const item = data.find((w) => w.id === id);
  if (!item) return;
  const removeWorkout = async () => {
    let removed;
    try {
      removed = await changeWorkoutRecord(id);
    } catch {
      showToast("Workout could not be deleted.", "error");
      return;
    }
    if (!removed) return;
    if (removed.timestamp && Date.now() - removed.timestamp < 2 * 60 * 1000) trackUXTelemetry("logging.deletedEntryImmediately");
    notifyDataChangedFromLog("deleteWorkout");
    if (typeof staleRecordUndo !== "function") return;
    showUndoToast((removed.name || "Workout") + " deleted", async () => {
      try {
        await changeWorkoutRecord(id, removed);
        trackUXTelemetry("logging.undoCount");
        notifyDataChangedFromLog("undoDeleteWorkout");
      } catch (error) {
        showToast(error.name === "StaleRecordUndo" ? error.message : "Workout could not be restored.", "error");
      }
    });
  };

  if (typeof showConfirmModal === "function") {
    showConfirmModal("Delete Workout", 'Remove "' + String(item.name || "this workout") + '"? You can still undo it right after.', removeWorkout);
    return;
  }

  removeWorkout();
}

// ========== LOG BODY ==========
async function logBody() {
  const button = $("bodySubmitBtn") || $("bodyFormCard").querySelector('[data-action="logBody"]');
  if (button.disabled) return;
  clearFormErrors();
  const weight = parseFloat($("bodyWeight").value);
  if (!Number.isFinite(weight) || weight <= 0) { showFormError("bodyWeight", "bodyWeightError"); return; }
  const date = readLogDate("bodyDate");
  if (!date) return;
  const entry = {
    id: uid(), date, weight, weightUnit: settings.weightUnit || "kg",
    bodyFat: parseFloat($("bodyFat").value) || null,
    waist: parseFloat($("bodyWaist").value) || null,
    chest: parseFloat($("bodyChest").value) || null,
    arms: parseFloat($("bodyArms").value) || null,
    legs: parseFloat($("bodyLegs").value) || null,
    notes: $("bodyNotes").value.trim(),
    timestamp: Date.now(),
  };
  button.disabled = true;
  const saved = await saveLogChange(KEYS.body, current => current.concat(entry));
  button.disabled = false;
  if (!saved) return;
  ["bodyWeight", "bodyFat", "bodyWaist", "bodyChest", "bodyArms", "bodyLegs", "bodyNotes"].forEach((id) => ($(id).value = ""));
  if ($("bodyMoreMeasurements")) $("bodyMoreMeasurements").open = false;
  const card = $("bodyFormCard");
  if (card) { card.classList.add("log-success"); setTimeout(() => card.classList.remove("log-success"), 600); }
  notifyDataChangedFromLog("logBody");
  showToast("Body measurements saved!");
  if (typeof triggerHaptic === "function") triggerHaptic("success");
}

async function deleteBody(id) {
  if (id == null) return;
  const item = loadData(KEYS.body).find(row => row.id === id);
  if (!item) return;
  const undoGuard = {};
  let removed;
  const saved = await saveLogChange(KEYS.body, current => {
    removed = current.find(row => row.id === id);
    return current.filter(row => row.id !== id);
  }, { undoGuard });
  if (!saved || !removed) return;
  if (removed.timestamp && Date.now() - removed.timestamp < 2 * 60 * 1000) trackUXTelemetry("logging.deletedEntryImmediately");
  notifyDataChangedFromLog("deleteBody");
  if (!undoGuard.stamp && !undoGuard.era) return;
  showUndoToast("Measurement deleted", async () => {
    if (await saveLogChange(KEYS.body, current => appendRowsById(current, [removed]), { undoGuard, restoring: true })) {
      trackUXTelemetry("logging.undoCount");
      notifyDataChangedFromLog("undoDeleteBody");
    }
  });
}

// ========== W7 REST TIMER LOGIC ==========
let _timerInterval = null;
let _timerRemaining = 0;
let _timerTotal = 0;
let _timerCanvasContext = null;
let _timerEstimatedStartCalories = 0;
let _timerBurnRatePerMin = 0;
let _timerRowIndex = 0;
let _timerLastVoiceSecond = null;
const restInertSiblings = new Set();
let restIsLocked = false;
let restOwnsScrollLock = false;

function refreshWorkoutTimerLock() {
  const timer = $("timerOverlay");
  const locked = !!(settings.autoLock && timer && !timer.classList.contains("hidden") && timer.getClientRects().length);
  if (locked === restIsLocked) return;
  restIsLocked = locked;
  document.body.classList.toggle("timer-locked", locked);
  if (!locked) {
    for (const sibling of restInertSiblings) sibling.inert = false;
    restInertSiblings.clear();
    if (timer?.classList.contains("training-rest")) {
      timer.setAttribute("role", "region");
      timer.removeAttribute("aria-modal");
    }
    return;
  }
  timer.setAttribute("role", "dialog");
  timer.setAttribute("aria-modal", "true");
  $("skipRestBtn")?.focus();
  // Keep the timer and its ancestors interactive while locking every sibling branch.
  for (let node = timer; node && node !== document.body; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling === node || sibling.inert) continue;
      sibling.inert = true;
      restInertSiblings.add(sibling);
    }
  }
}

function clearTimerFocusMode() {
  document.body.classList.remove("workout-focus-mode");
  document.querySelectorAll(".exercise-focus-active").forEach((row) => {
    row.classList.remove("exercise-focus-active");
  });
}

function applyTimerFocusMode(rowIndex) {
  clearTimerFocusMode();
  if (!settings.focusMode) return;
  document.body.classList.add("workout-focus-mode");
  const activeRow = $("exrow_" + Number(rowIndex || 0));
  if (activeRow) activeRow.classList.add("exercise-focus-active");
}

function announceCountdownSecond(sec) {
  if (!settings.voiceCountdown) return;
  if (!("speechSynthesis" in window)) return;
  if (sec === _timerLastVoiceSecond) return;
  _timerLastVoiceSecond = sec;
  const utterance = new SpeechSynthesisUtterance(String(sec));
  utterance.rate = 1.02;
  utterance.pitch = 1;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
}

function autoAdvanceToNextExercise(rowIndex) {
  if (!settings.autoAdvance) return false;
  const current = Number(rowIndex || 0);
  if (!current) return false;
  const nextRow = $("exrow_" + (current + 1));
  if (!nextRow) return false;
  const nextName = $("exname_" + (current + 1));
  if (nextName?.getClientRects().length) {
    nextName.focus();
    nextName.scrollIntoView({ block: "center", behavior: "smooth" });
    return true;
  }
  return false;
}

function getTimerExerciseContext(nextExName, rowIndex) {
  let idx = Number(rowIndex) || 0;
  const normalizedName = (nextExName || "").trim().toLowerCase();

  if (!idx && normalizedName) {
    for (let i = 1; i <= exerciseRowCount; i++) {
      const nameEl = $("exname_" + i);
      if (nameEl && (nameEl.value || "").trim().toLowerCase() === normalizedName) {
        idx = i;
        break;
      }
    }
  }

  const nameEl = idx ? $("exname_" + idx) : null;
  const setsEl = idx ? $("exsets_" + idx) : null;
  const repsEl = idx ? $("exreps_" + idx) : null;
  const wtEl = idx ? $("exwt_" + idx) : null;

  const name = ((nameEl && nameEl.value) || nextExName || "Next Exercise").trim();
  const totalSets = Math.max(1, parseInt((setsEl && setsEl.value) || "1", 10) || 1);
  const reps = parseInt((repsEl && repsEl.value) || "0", 10) || 0;
  const weight = parseFloat((wtEl && wtEl.value) || "0") || 0;

  const info = typeof getExerciseInfo === "function" ? getExerciseInfo(name) : null;
  let tip = "Focus on controlled tempo and strong bracing before your next set.";
  if (info) {
    const firstTip = Array.isArray(info.formTips) && info.formTips.length ? info.formTips[0] : null;
    tip = (firstTip && firstTip.description) || info.tips || tip;
  }

  return {
    name,
    setLabel: "SET 1 OF " + totalSets,
    target: (weight > 0 ? weight + " " + settings.weightUnit : "Bodyweight") + " • " + (reps > 0 ? reps + " reps" : "AMRAP"),
    tip,
  };
}

function renderTimerNextSet(nextExName, rowIndex) {
  const nextSetEl = $("timerNextSet");
  if (!nextSetEl) return;
  const context = getTimerExerciseContext(nextExName, rowIndex);
  if ($("timerOverlay")?.classList.contains("training-rest")) {
    nextSetEl.textContent = rowIndex ? context.name : "";
    $("trainingRestTip").textContent = context.tip;
    return;
  }
  nextSetEl.innerHTML =
    '<div class="timer-next-head"><span class="timer-next-badge">NEXT SET</span><span class="timer-next-count">' + esc(context.setLabel) + "</span></div>" +
    '<div class="timer-next-name"><span class="material-symbols-outlined" aria-hidden="true">fitness_center</span>' + esc(context.name) + "</div>" +
    '<div class="timer-next-target">' + esc(context.target) + "</div>" +
    '<div class="timer-form-tip">' + esc(context.tip) + "</div>";
}

function updateTimerLiveStats() {
  const elapsedSeconds = Math.max(0, _timerTotal - _timerRemaining);
  const estCalories = Math.max(0, _timerEstimatedStartCalories + (elapsedSeconds / 60) * _timerBurnRatePerMin);
  if ($("timerCal")) {
    $("timerCal").textContent = Math.round(estCalories) + " KCAL";
  }
  if ($("timerHR") && !$("timerHR").textContent.trim()) {
    $("timerHR").textContent = "— BPM";
  }
}

function startTimer(seconds, nextExName, rowIndex, trigger = document.activeElement) {
  stopTimer();
  workoutRestTrigger = trigger;
  _timerTotal = seconds || (settings.defaultRestTime || 60);
  _timerRemaining = _timerTotal;
  _timerRowIndex = Number(rowIndex) || 0;
  _timerLastVoiceSecond = null;

  const userBodyweight = getPrimaryBodyweight ? (getPrimaryBodyweight() || 70) : 70;
  _timerBurnRatePerMin = Math.max(3.5, userBodyweight * 0.1);
  const workoutCaloriesInput = parseFloat((($("workoutCalories") && $("workoutCalories").value) || "0")) || 0;
  const durInputVal = parseFloat((($("workoutDuration") && $("workoutDuration").value) || "0")) || 0;
  _timerEstimatedStartCalories = workoutCaloriesInput > 0 ? workoutCaloriesInput : durInputVal * _timerBurnRatePerMin;
  
  const overlay = $("timerOverlay");
  if (overlay) {
    overlay.classList.remove("hidden");
    if (!overlay.classList.contains("training-rest") && !document.body.classList.contains("overlay-open")) {
      document.body.classList.add("overlay-open");
      restOwnsScrollLock = true;
    }
    applyTimerFocusMode(_timerRowIndex);
    renderTimerNextSet(nextExName || ($("workoutName") ? $("workoutName").value : "Next Exercise"), rowIndex);
    updateTimerLiveStats();
    
    if (!$("skipRestBtn").hasAttribute('data-bound')) {
      $("skipRestBtn").addEventListener("click", skipRest);
      $("skipRestBtn").setAttribute('data-bound', 'true');
    }
  }

  const disp = $("timerDisplay");
  if (disp) { disp.className = "timer-display active"; }
  
  updateTimerDisplay();
  
  refreshWorkoutTimerLock();
  _timerInterval = setInterval(() => {
    _timerRemaining--;
    updateTimerDisplay();
    if (_timerRemaining <= 0) {
      finishTimer();
    }
  }, 1000);
}

function updateTimerDisplay() {
  const m = Math.floor(_timerRemaining / 60);
  const s = _timerRemaining % 60;
  const tStr = m + ":" + String(s).padStart(2, "0");
  
  const disp = $("timerDisplay");
  if (disp) disp.textContent = tStr;

  const txt = $("timerCircleText");
  if (txt) txt.textContent = tStr;
  if (_timerRemaining > 0 && _timerRemaining <= 3) announceCountdownSecond(_timerRemaining);
  
  updateTimerLiveStats();
  drawTimerCanvas();
}

function drawTimerCanvas() {
  const canvas = $("timerCircleCanvas");
  if (!canvas) return;
  if (!_timerCanvasContext) _timerCanvasContext = canvas.getContext('2d');
  const ctx = _timerCanvasContext;
  const cw = canvas.width;
  const ch = canvas.height;
  const cx = cw / 2;
  const cy = ch / 2;
  const radius = cx - 15;
  
  ctx.clearRect(0, 0, cw, ch);
  
  // Ring background
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, 2 * Math.PI);
  ctx.strokeStyle = "rgba(255,255,255,0.05)";
  ctx.lineWidth = 14;
  ctx.stroke();
  
  // Ring progress
  if (_timerTotal > 0 && _timerRemaining > 0) {
    const pct = Math.max(0, _timerRemaining / _timerTotal);
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + (pct * 2 * Math.PI);
    
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, endAngle);
    ctx.strokeStyle = "var(--primary)";
    ctx.lineWidth = 14;
    ctx.lineCap = "round";
    ctx.shadowBlur = 12;
    ctx.shadowColor = "var(--primary)";
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
}

function stopTimer() {
  workoutRestTrigger = null;
  if (_timerInterval) { clearInterval(_timerInterval); _timerInterval = null; }
  _timerRemaining = 0;
  _timerTotal = 0;
  _timerLastVoiceSecond = null;
  
  const disp = $("timerDisplay");
  if (disp) { disp.textContent = "0:00"; disp.className = "timer-display"; }
  
  const overlay = $("timerOverlay");
  if (overlay) {
    overlay.classList.add("hidden");
    overlay.removeAttribute("aria-modal");
  }
  refreshWorkoutTimerLock();
  if (restOwnsScrollLock) document.body.classList.remove("overlay-open");
  restOwnsScrollLock = false;

  const nextSetEl = $("timerNextSet");
  if (nextSetEl) nextSetEl.innerHTML = "";
  clearTimerFocusMode();
  _timerRowIndex = 0;
}

let workoutRestTrigger = null;

function startManualWorkoutRest(trigger) {
  const rowIndex = Number(trigger.dataset.rowIndex || 0);
  openFocusedWorkoutRest(settings.defaultRestTime || 60, $("exname_" + rowIndex)?.value, rowIndex, trigger);
}

function openFocusedWorkoutRest(seconds, name, rowIndex, trigger) {
  startTimer(seconds, name, rowIndex, trigger);
  const timer = $("timerOverlay");
  if (timer && !timer.classList.contains("training-rest")) timer.setAttribute("aria-modal", "true");
  $("skipRestBtn")?.focus();
}

function skipRest() {
  const trigger = workoutRestTrigger;
  stopTimer();
  if (trigger?.isConnected && trigger.getClientRects().length) trigger.focus();
  showToast("Rest skipped. Back to work!", "info");
}

function finishTimer() {
  const completedRow = _timerRowIndex;
  const trigger = workoutRestTrigger;
  stopTimer();
  if (typeof triggerHaptic === "function") triggerHaptic("heavy");
  else if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  if (settings.voiceCountdown && "speechSynthesis" in window) {
    const goUtterance = new SpeechSynthesisUtterance("Go");
    goUtterance.rate = 1.08;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(goUtterance);
  }
  if (!autoAdvanceToNextExercise(completedRow) && trigger?.isConnected && trigger.getClientRects().length) trigger.focus();
  showToast("Rest complete! Let's go!", "info");
}

// ========== SEARCH / FILTER ==========
function filterRecentFood() {
  _recentFoodQuery = (($("searchFood") && $("searchFood").value) || "").toLowerCase().trim();
  renderRecentFoodList(_allFood || []);
}

function filterRecentWorkouts() {
  _recentWorkoutQuery = (($("searchWorkout") && $("searchWorkout").value) || "").toLowerCase().trim();
  renderRecentWorkoutList(_allWorkouts || []);
}

function buildRecentFoodItemHtml(f) {
  const time = f.timestamp ? fmtTime(f.timestamp) : "";
  return '<div class="list-item"><div class="list-item-main"><div class="list-item-title">' + esc(f.name) + '<span class="entry-time">' + time + '</span></div><div class="list-item-sub">' + fmtDate(f.date) + " • " + (f.meal || "") + (f.serving ? " • " + esc(f.serving) : "") + " • P" + (f.protein || 0) + " C" + (f.carbs || 0) + " F" + (f.fat || 0) + esc(formatMicronutrientInline(f)) + '</div></div><div class="list-item-right" style="display:flex;flex-direction:column;align-items:flex-end;gap:4px"><div style="font-weight:600">' + f.calories + ' cal</div><div style="display:flex;gap:4px"><button class="btn-icon" data-duplicate-food="' + escAttr(JSON.stringify(f.id ?? null)) + '" title="Log again" aria-label="Log again"><svg class="app-icon" aria-hidden="true" focusable="false"><use href="#fitone-icon-replay"></use></svg></button><button class="btn-icon" data-edit-food="' + escAttr(JSON.stringify(f.id ?? null)) + '" title="Edit" aria-label="Edit"><svg class="app-icon" aria-hidden="true" focusable="false"><use href="#fitone-icon-edit"></use></svg></button><button class="btn-delete" data-delete-food="' + escAttr(JSON.stringify(f.id ?? null)) + '" title="Delete" aria-label="Delete">✕</button></div></div></div>';
}

function buildRecentWorkoutItemHtml(w) {
  const time = w.timestamp ? fmtTime(w.timestamp) : "";
  const setPreview = renderWorkoutSetPreview(w);
  const targetHints = (w.exercises || []).map((ex) => renderTargetChip(ex)).filter(Boolean).slice(0, 2).join("");
  const targetId = escAttr(JSON.stringify(w.id ?? null));
  return '<div class="list-item workout-history-row">' +
    '<button type="button" class="workout-history-open" data-open-workout="' + targetId + '">' +
    '<span class="list-item-title">' + esc(w.name) + '</span>' +
    '<span class="list-item-sub">' + fmtDate(w.date) + ' · ' + esc(w.type) + ' · ' + (w.duration || 0) + ' min' +
    (time ? ' · ' + esc(time) : '') + ' · ' + (w.caloriesBurned || 0) + ' cal</span>' +
    '</button><button type="button" class="btn-delete" data-delete-workout="' + targetId +
    '" aria-label="Delete ' + escAttr(w.name || "workout") + '"><svg class="app-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>' +
    '<div class="workout-history-preview">' + setPreview + targetHints + '</div></div>';
}

function buildRecentBodyItemHtml(b) {
  const time = b.timestamp ? fmtTime(b.timestamp) : "";
  return '<div class="list-item"><div class="list-item-main"><div class="list-item-title">' + b.weight + " " + esc(b.weightUnit || settings.weightUnit) + '<span class="entry-time">' + time + '</span></div><div class="list-item-sub">' + fmtDate(b.date) + (b.bodyFat ? " • BF " + b.bodyFat + "%" : "") + (b.waist ? " • Waist " + b.waist + settings.measureUnit : "") + '</div></div><div class="list-item-right"><button class="btn-delete" data-delete-body="' + escAttr(JSON.stringify(b.id ?? null)) + '" title="Delete">✕</button></div></div>';
}

function renderRecentFoodList(allFood) {
  const source = Array.isArray(allFood) ? allFood : [];
  const q = _recentFoodQuery;
  const visible = q
    ? source.filter((f) => String((f && f.name) || "").toLowerCase().includes(q))
    : source;
  const container = $("recentFood");
  if (!container) return;

  const emptyHtml = '<div class="empty"><div class="empty-text">Ready to fuel your day? Fill the food form above to log your first meal.</div></div>';
  if (!visible.length) {
    container.innerHTML = q
      ? '<div class="empty"><div class="empty-text">No food entries match your search.</div></div>'
      : emptyHtml;
    return;
  }

  const capped = visible.slice(0, 600);
  if (typeof renderVirtualList === "function") {
    renderVirtualList(container, capped, buildRecentFoodItemHtml, { pageSize: 50, emptyHtml: emptyHtml });
  } else {
    container.innerHTML = capped.slice(0, 30).map(buildRecentFoodItemHtml).join("");
  }
}

function renderRecentWorkoutList(allWorkouts) {
  const source = Array.isArray(allWorkouts) ? allWorkouts : [];
  const q = _recentWorkoutQuery;
  const visible = q
    ? source.filter((w) => String((w && w.name) || "").toLowerCase().includes(q))
    : source;
  const container = $("recentWorkouts");
  if (!container) return;

  const emptyHtml = '<div class="empty"><div class="empty-text">Time to move. Use the workout form above to log your first session.</div></div>';
  if (!visible.length) {
    container.innerHTML = q
      ? '<div class="empty"><div class="empty-text">No workout entries match your search.</div></div>'
      : emptyHtml;
    return;
  }

  const capped = visible.slice(0, 600);
  if (typeof renderVirtualList === "function") {
    renderVirtualList(container, capped, buildRecentWorkoutItemHtml, { pageSize: 40, emptyHtml: emptyHtml });
  } else {
    container.innerHTML = capped.slice(0, 30).map(buildRecentWorkoutItemHtml).join("");
  }
}

function renderBodyHistoryList(allBody) {
  const source = Array.isArray(allBody) ? allBody : [];
  const container = $("bodyHistory");
  if (!container) return;

  const emptyHtml = '<div class="empty"><div class="empty-text">Track your progress by adding your first measurement above.</div></div>';
  if (!source.length) {
    container.innerHTML = emptyHtml;
    return;
  }

  const capped = source.slice(0, 600);
  if (typeof renderVirtualList === "function") {
    renderVirtualList(container, capped, buildRecentBodyItemHtml, { pageSize: 45, emptyHtml: emptyHtml });
  } else {
    container.innerHTML = capped.slice(0, 30).map(buildRecentBodyItemHtml).join("");
  }
}

// ========== POPULATE PROTOCOL SELECT ==========
function populateProtocolSelect() {
  const own = loadData(KEYS.protocols);
  const protocols = own.concat((window.STARTER_ROUTINES || []).filter(p => !own.some(item => item.id === p.id)));
  const sel = $("workoutProtocol");
  if (!sel) return;
  if (typeof routineControlValue !== "function") {
    // A genuinely old mixed shell does not understand typed handles. Render
    // only unambiguous string IDs and leave writes to the fully updated shell.
    const selected = sel.value;
    const safeRows = protocols.filter(p => typeof p.id === "string" &&
      !protocols.some(other => typeof other.id === "number" && String(other.id) === p.id));
    sel.innerHTML = '<option value="">None</option>' + safeRows.map(p =>
      '<option value="' + escAttr(p.id) + '">' + esc(p.name) + "</option>").join("");
    sel.value = safeRows.some(p => p.id === selected) ? selected : "";
    return;
  }
  const selected = restoringWorkout || (workoutDraft && !workoutDraft.routineIdTyped) ? workoutRoutineControl(workoutDraft) :
    (sel.options.length ? sel.value : workoutRoutineControl(workoutDraft));
  sel.innerHTML = '<option value="">None</option>' + protocols.map(p => '<option value="' + escAttr(routineControlValue(p.id)) + '">' + esc(p.name) + "</option>").join("");
  if (selected === "?") sel.add(new Option("Select routine — legacy ID ambiguous", "?"));
  else if (selected && !protocols.some(p => routineControlValue(p.id) === selected)) sel.add(new Option("Unavailable routine", selected));
  sel.value = selected;
}

// ========== REFRESH LOG ==========
function refreshLog() {
  const allFood = loadData(KEYS.food).sort((a, b) => b.timestamp - a.timestamp);
  const allWorkouts = loadData(KEYS.workouts).sort((a, b) => b.timestamp - a.timestamp);
  const allBody = loadData(KEYS.body).sort((a, b) => b.timestamp - a.timestamp);
  _allFood = allFood;
  _allWorkouts = allWorkouts;
  _allBody = allBody;

  renderRecentFoodList(allFood);
  renderRecentWorkoutList(allWorkouts);
  renderBodyHistoryList(allBody);
  refreshWorkoutHistory();

  populateProtocolSelect();
  refreshRepeatFoodPicker();
  refreshRecipeQuickList();
  if (typeof syncFoodVisionState === "function") syncFoodVisionState();
  refreshMicronutrientHints();
}

// ========== EVENT DELEGATION ==========
function initLogEvents() {
  const viewport = window.visualViewport;
  if (viewport && $("trainingTodayDate")) {
    const updateWorkoutViewport = () => {
      const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
      document.body.classList.toggle("training-viewport-short", viewport.height < rootFontSize * 36);
    };
    viewport.addEventListener("resize", updateWorkoutViewport);
    updateWorkoutViewport();
  }

  const panel = $("panel-log");
  if (!panel) return;

  ["recentFood", "recentWorkouts", "bodyHistory"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.setAttribute("role", "list");
    el.setAttribute("aria-live", "polite");
  });
  const exRows = $("exerciseRows");
  exRows.setAttribute("aria-label", "Workout exercise rows");
  const workoutCard = $("workoutFormCard");
  const details = $("workoutDetails");
  const restOverlay = $("timerOverlay");
  if (restOverlay) {
    document.addEventListener("pointerdown", event => {
      if (restIsLocked && !restOverlay.contains(event.target)) event.preventDefault();
    }, true);
    document.addEventListener("focusin", event => {
      if (restIsLocked && !restOverlay.contains(event.target)) $("skipRestBtn")?.focus();
    });
  }
  restOverlay?.addEventListener("keydown", event => {
    if (event.key === "Escape" && (workoutRestTrigger || restIsLocked)) {
      event.preventDefault();
      skipRest();
    } else if (event.key === "Tab" && (restIsLocked || (workoutRestTrigger && !event.currentTarget.classList.contains("training-rest")))) {
      event.preventDefault();
      const controls = [...event.currentTarget.querySelectorAll("summary, button")].filter(el => !el.disabled && el.getClientRects().length);
      const current = controls.indexOf(document.activeElement);
      const next = event.shiftKey ? (current <= 0 ? controls.length - 1 : current - 1) : (current + 1) % controls.length;
      controls[next]?.focus();
    }
  });
  if (details) {
    const type = $("workoutType");
    const showCardioDetails = () => { if (type.value === "cardio") details.open = true; };
    type.addEventListener("change", showCardioDetails);
    const header = document.querySelector(".app > .header");
    if (header && typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        workoutCard.style.setProperty("--workout-header-height", header.offsetHeight + "px");
      }).observe(header);
    }
  }
  const changedWorkout = () => {
    captureWorkoutDraft();
    refreshWorkoutHistory();
  };
  workoutCard.addEventListener("input", event => {
    if (event.target.matches("input, textarea, select")) captureWorkoutDraft();
  });
  workoutCard.addEventListener("change", event => {
    if (event.target.matches("input, textarea, select")) {
      captureWorkoutDraft();
      if (/^(exname_|exassist_|exgym_|exsetup_|workoutDate)/.test(event.target.id)) refreshWorkoutHistory();
    }
  });
  workoutRowsObserver = new MutationObserver(() => {
    if (workoutDraft || exRows.childElementCount) changedWorkout();
  });
  workoutRowsObserver.observe(exRows, { childList: true });
  if (workoutDraftSupported()) restoreWorkoutDraft(readWorkoutDraft());
  window.addEventListener("storage", event => {
    if (!workoutDraftSupported() || event.key !== WORKOUT_DRAFT_KEY || savingWorkout) return;
    restoreWorkoutDraft(readWorkoutDraft());
    if ($("panel-today")?.classList.contains("active")) refreshNextWorkout();
    if (!event.newValue) {
      refreshCommittedWorkouts().then(() => {
        refreshToday();
        refreshLog();
      }).catch(() => {});
    }
  });

  panel.addEventListener("click", (e) => {
    const yesterday = e.target.closest("[data-log-yesterday]");
    if (yesterday) { setLogYesterday(yesterday.dataset.logYesterday); return; }
    // data-action buttons
    const actionEl = e.target.closest("[data-action]");
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === "logFood") logFood();
      else if (action === "saveMealTemplate") saveMealTemplate();
      else if (action === "openRecipeBuilder") openRecipeBuilderModal();
      else if (action === "cancelEditFood") cancelEditFood();
      else if (action === "clearTodayFood") clearTodayFood();
      else if (action === "logWorkout") logWorkout();
      else if (action === "discardWorkout") discardWorkoutDraft();
      else if (action === "useLastWorkoutSet") useLastWorkoutSet(actionEl);
      else if (action === "chooseWorkoutExercise") openExerciseBrowserForRow(0, actionEl);
      else if (action === "browseExercises") openExerciseBrowserForRow(exerciseRowCount || 0, actionEl);
      else if (action === "addExerciseRow") addExerciseRow();
      else if (action === "jumpWorkoutHistory") {
        $("searchWorkout")?.focus();
        $("searchWorkout")?.scrollIntoView({block:"center"});
      }
      else if (action === "logBody") logBody();
      else if (action === "workoutBack") {
        window.leaveWorkout();
      }
      else if (action === "workoutDone") {
        const row = $("exrow_" + actionEl.dataset.rowIndex);
        if (!completeWorkoutRow(row, actionEl)) showToast("Enter weight, reps and sets to finish this entry. Use 0 for bodyweight.", "info");
      }
      else if (action === "workoutRest") startManualWorkoutRest(actionEl);
      else if (action === "workoutExerciseInfo" && typeof showExerciseDetailModal === "function") {
        showExerciseDetailModal($("exname_" + actionEl.dataset.rowIndex).value, actionEl);
      }
      else if (action === "startTimer") startTimer(parseInt(actionEl.dataset.seconds) || 60, undefined, undefined, actionEl);
      else if (action === "stopTimer") stopTimer();
      else if (action === "startGpsTracking") startGpsTracking();
      else if (action === "stopGpsTracking") stopGpsTracking();
      else if (action === "focusFood" && $("foodName")) $("foodName").focus();
      else if (action === "focusWorkout" && $("workoutName")) $("workoutName").focus();
      else if (action === "focusBody" && $("bodyWeight")) $("bodyWeight").focus();
      else if (action === "scanBarcode" && typeof showBarcodeScanner === 'function') showBarcodeScanner();
      else if (action === "snapFoodEstimate" && typeof showFoodVisionPicker === "function") showFoodVisionPicker();
      return;
    }

    // Food actions
    const delFood = e.target.closest("[data-delete-food]");
    if (delFood) { deleteFood(JSON.parse(delFood.dataset.deleteFood)); return; }
    const editFoodEl = e.target.closest("[data-edit-food]");
    if (editFoodEl) { editFood(JSON.parse(editFoodEl.dataset.editFood)); return; }
    const dupFood = e.target.closest("[data-duplicate-food]");
    if (dupFood) { duplicateFood(JSON.parse(dupFood.dataset.duplicateFood)); return; }

    // Workout actions
    const delWorkout = e.target.closest("[data-delete-workout]");
    if (delWorkout) { deleteWorkout(JSON.parse(delWorkout.dataset.deleteWorkout)); return; }
    const openWorkout = e.target.closest("[data-open-workout]");
    if (openWorkout && typeof showWorkoutDetailView === "function") {
      showWorkoutDetailView(JSON.parse(openWorkout.dataset.openWorkout));
      return;
    }

    // Body actions
    const delBody = e.target.closest("[data-delete-body]");
    if (delBody) { deleteBody(JSON.parse(delBody.dataset.deleteBody)); return; }

    // Remove exercise row
    const removeRow = e.target.closest("[data-remove-row]");
    if (removeRow) {
      const row = removeRow.closest(".stat-row");
      if (row) row.remove();
      refreshExerciseGroupVisuals();
      return;
    }
    const browseRow = e.target.closest("[data-browse-row]");
    if (browseRow) {
      openExerciseBrowserForRow(Number(browseRow.dataset.browseRow) || 0, browseRow);
      return;
    }

    // Favorites
    const removeFav = e.target.closest("[data-remove-fav]");
    if (removeFav) { e.stopPropagation(); removeFavorite(JSON.parse(removeFav.dataset.removeFav)); return; }
    const repeat = e.target.closest("[data-repeat-food]");
    if (repeat) { openRepeatFoodPreview($("repeatFoodSource").value, JSON.parse(repeat.dataset.repeatFood)); return; }

    // Recipes
    const removeRecipe = e.target.closest("[data-remove-recipe]");
    if (removeRecipe) { e.stopPropagation(); deleteRecipe(removeRecipe.dataset.removeRecipe); return; }
    const editRecipe = e.target.closest("[data-edit-recipe]");
    if (editRecipe) { e.stopPropagation(); openRecipeBuilderModal(editRecipe.dataset.editRecipe); return; }
    const recipeChip = e.target.closest("[data-recipe-id]");
    if (recipeChip && !removeRecipe && !editRecipe) { quickAddRecipe(recipeChip.dataset.recipeId); return; }
  });

  // Auto-calc calories
  $("foodProtein").addEventListener("input", autoCalcCalories);
  $("foodCarbs").addEventListener("input", autoCalcCalories);
  $("foodFat").addEventListener("input", autoCalcCalories);
  const foodFiber = $("foodFiber");
  const foodSugar = $("foodSugar");
  const foodSodium = $("foodSodium");
  const foodDate = $("foodDate");
  if (foodFiber) {
    foodFiber.addEventListener("input", refreshMicronutrientHints);
    foodFiber.addEventListener("change", refreshMicronutrientHints);
  }
  if (foodSugar) {
    foodSugar.addEventListener("input", refreshMicronutrientHints);
    foodSugar.addEventListener("change", refreshMicronutrientHints);
  }
  if (foodSodium) {
    foodSodium.addEventListener("input", refreshMicronutrientHints);
    foodSodium.addEventListener("change", refreshMicronutrientHints);
  }
  if (foodDate) foodDate.addEventListener("change", refreshMicronutrientHints);
  for (const id of ["foodDate", "bodyDate"]) {
    $(id)?.addEventListener("change", () => {
      if (!validLogDate($(id).value)) return;
      $(id).classList.remove("input-error");
      $(id + "Error")?.classList.remove("show");
    });
  }
  // Track manual calorie entry so auto-calc doesn't overwrite
  $("foodCalories").addEventListener("input", function () {
    this.dataset.manualEntry = this.value ? "1" : "";
    refreshCalorieGuidance();
  });
  refreshCalorieGuidance();
  refreshMicronutrientHints();

  // Init food database search
  if (typeof initFoodSearch === 'function') initFoodSearch();
  if (typeof initFoodVision === "function") initFoodVision();
  if (typeof syncFoodVisionState === "function") syncFoodVisionState();

  // Search
  const searchFood = $("searchFood");
  if (searchFood) searchFood.addEventListener("input", filterRecentFood);
  const searchWorkout = $("searchWorkout");
  if (searchWorkout) searchWorkout.addEventListener("input", filterRecentWorkouts);

  $("repeatFoodSource")?.addEventListener("change", () => { showMoreRepeatFoods = false; refreshRepeatFoodPicker(); });
  $("repeatFoodMore")?.addEventListener("click", () => { showMoreRepeatFoods = !showMoreRepeatFoods; refreshRepeatFoodPicker(); });
  $("repeatFoodPortion")?.addEventListener("input", refreshRepeatFoodPreview);
  $("repeatFoodForm")?.addEventListener("submit", confirmRepeatFood);
  $("repeatFoodCancel")?.addEventListener("click", () => $("repeatFoodDialog").close());
  $("repeatFoodDialog")?.addEventListener("cancel", event => {
    if (savingRepeatFood) event.preventDefault();
  });

  const protocolSel = $("workoutProtocol");
  if (protocolSel) {
    protocolSel.addEventListener("change", () => {
      if (typeof routineIdFromControl !== "function") return;
      const id = routineIdFromControl(protocolSel.value);
      if (!routineIdPresent(id)) return;
      const proto = loadData(KEYS.protocols).find((p) => p.id === id);
      if (!proto) return;
      const planned = proto.plannedSets || [];
      for (let i = 1; i <= exerciseRowCount; i++) {
        const nameEl = $("exname_" + i);
        if (!nameEl) continue;
        const ps = planned.find((p) => (p.exerciseName || "").toLowerCase() === nameEl.value.trim().toLowerCase());
        if (!ps) continue;
        if ($("extargetreps_" + i) && ps.targetReps != null) $("extargetreps_" + i).value = ps.targetReps;
        if ($("extargetwt_" + i) && ps.targetWeight != null) $("extargetwt_" + i).value = ps.targetWeight;
        if ($("extargetrpe_" + i) && ps.targetRPE != null) $("extargetrpe_" + i).value = ps.targetRPE;
      }
    });
  }

  const workoutPanel = $("log-workout");
  if (workoutPanel && !$("shortcutHelp")) {
    const note = document.createElement("details");
    note.id = "shortcutHelp";
    note.className = "mini-banner";
    note.innerHTML = "<summary>Workout shortcuts</summary>Enter = next field/submit. Link rows for supersets/circuits. ArrowUp/Down adjusts values. Swipe an exercise row right to copy the previous exercise values, or left to remove that exercise.";
    workoutPanel.appendChild(note);
  }
}


