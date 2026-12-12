// ========== PROTOCOLS VIEW ==========

let _selectedPlanProtocolId = "";
let _planWeeksTouched = false;
let _latestGeneratedPlan = null;
let _plannerWeekOffset = 0;

function getProtocolsDataApi() {
  return window.fitOneDataApi || {};
}

function protocolsEmitDataChange(detail) {
  const api = getProtocolsDataApi();
  if (typeof api.emitDataChange === "function") {
    api.emitDataChange(detail);
    return;
  }
  if (typeof window.notifyDataChanged === "function") {
    window.notifyDataChanged(detail || {});
  }
}

function protocolsAppendEntityItem(key, item) {
  const api = getProtocolsDataApi();
  if (typeof api.appendEntityItem === "function") {
    return api.appendEntityItem(key, item);
  }
  const rows = loadData(key);
  rows.push(item);
  saveData(key, rows);
  return rows;
}

function protocolsReplaceEntityItems(key, items) {
  const api = getProtocolsDataApi();
  if (typeof api.replaceEntityItems === "function") {
    return api.replaceEntityItems(key, items);
  }
  const rows = Array.isArray(items) ? items : [];
  saveData(key, rows);
  return rows;
}

function plannerWeekStartDate(offsetWeeks) {
  const now = new Date();
  const day = (now.getDay() + 6) % 7; // Monday-based week
  now.setHours(0, 0, 0, 0);
  now.setDate(now.getDate() - day + (Number(offsetWeeks) || 0) * 7);
  return now;
}

function plannerDateRange(offsetWeeks) {
  const start = plannerWeekStartDate(offsetWeeks);
  const dates = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    dates.push(localDateStr(d));
  }
  return dates;
}

function plannerProtocolOptions(selectedId) {
  const user = loadData(KEYS.protocols).map(function (p) {
    return { id: p.id, name: p.name, source: "my" };
  });
  const starter = (window.STARTER_ROUTINES || []).map(function (p) {
    return { id: p.id, name: p.name, source: "starter" };
  });
  const merged = user.concat(starter.filter(item => !user.some(p => p.id === item.id)));
  const selected = selectedId;
  const unavailable = routineIdPresent(selected) && !merged.some(item => item.id === selected)
    ? '<option value="' + escAttr(routineControlValue(selected)) + '" selected>Unavailable routine</option>' : "";
  return ['<option value="">Rest / Unscheduled</option>', unavailable]
    .concat(
      merged.map(function (item) {
        const isSelected = item.id === selected ? " selected" : "";
        const source = item.source === "starter" ? "Starter" : "My";
        return '<option value="' + escAttr(routineControlValue(item.id)) + '"' + isSelected + '>[' + source + '] ' + esc(item.name || "Protocol") + "</option>";
      })
    )
    .join("");
}

async function upsertDayPlan(date, protocolId, notes) {
  const day = String(date || "").trim();
  if (!day) return;
  const selected = getPlanProtocolCollection().find(p => p.id === protocolId);
  try {
    await changeManagedEntries(KEYS.dayPlans, rows => {
      const matching = rows.filter(row => String(row?.date || "") === day);
      if (matching.length > 1) throw new Error("Multiple saved plans for this day. Resolve them before changing the schedule.");
      const existing = matching[0];
      const id = routineIdPresent(protocolId) ? protocolId : "";
      const payload = {
        ...existing, id: existing?.id ?? "dayplan|" + day, timestamp: Date.now(), date: day,
        protocolId: id, protocolName: selected?.name || (routineReference(existing) === id ? existing?.protocolName || "" : ""),
        notes: String(notes || "").trim(),
      };
      // Keep legacy aliases consistent if they exist. Clearing a schedule must
      // not let an old alias silently restore its previous routine.
      for (const alias of ["protocol_id","routineId"]) if (existing && Object.hasOwn(existing, alias)) payload[alias] = id;
      if (!routineIdPresent(id) && !payload.notes) return rows.filter(row => row !== existing);
      return existing ? rows.map(row => row === existing ? payload : row) : rows.concat(payload);
    });
    protocolsEmitDataChange({ source: "planner", reason: "dayPlan" });
  } catch (error) {
    showToast(error.message || "Schedule could not be saved.", "error");
    renderWeeklyPlannerCard();
  }
}

function renderWeeklyPlannerCard() {
  const panel = $("protocols-list");
  if (!panel) return;

  let card = $("weeklyPlannerCard");
  if (!card) {
    card = document.createElement("div");
    card.className = "card";
    card.id = "weeklyPlannerCard";
    panel.appendChild(card);
  }

  const dates = plannerDateRange(_plannerWeekOffset);
  const plans = loadData(KEYS.dayPlans);
  const byDate = {};
  plans.forEach(function (row) {
    if (!row || !row.date) return;
    byDate[String(row.date)] = row;
  });

  const startLabel = fmtDate(dates[0]);
  const endLabel = fmtDate(dates[6]);
  const rows = dates.map(function (dateStr) {
    const existing = byDate[dateStr] || {};
    const notes = String(existing.notes || "");
    return (
      '<div class="planner-row">' +
        '<div class="planner-row-date">' + esc(fmtDate(dateStr)) + '</div>' +
        '<div class="planner-row-fields">' +
          '<select data-plan-date="' + escAttr(dateStr) + '" aria-label="Routine for ' + escAttr(fmtDate(dateStr)) + '">' + plannerProtocolOptions(routineReference(existing)) + '</select>' +
          '<input type="text" data-plan-note="' + escAttr(dateStr) + '" value="' + escAttr(notes) + '" aria-label="Notes for ' + escAttr(fmtDate(dateStr)) + '" placeholder="Notes">' +
        '</div>' +
      '</div>'
    );
  }).join("");

  card.innerHTML =
    '<div class="flex-between mb-8">' +
      '<div class="card-title">Weekly Planning</div>' +
      '<div class="text-xs">' + esc(startLabel + " - " + endLabel) + '</div>' +
    '</div>' +
    '<div class="stat-row mb-8">' +
      '<button class="btn btn-outline btn-sm" id="plannerPrevWeekBtn">Previous</button>' +
      '<button class="btn btn-outline btn-sm" id="plannerThisWeekBtn">This Week</button>' +
      '<button class="btn btn-outline btn-sm" id="plannerNextWeekBtn">Next</button>' +
    '</div>' +
    '<div class="planner-list">' + rows + '</div>';
}

function normalizePlanLevelLocal(value) {
  if (typeof window.normalizePlanExperienceLevel === "function") {
    return window.normalizePlanExperienceLevel(value);
  }
  const raw = String(value || "").toLowerCase().trim();
  if (raw === "intermediate" || raw === "advanced" || raw === "competitor") return raw;
  return "beginner";
}

function getDefaultPlanWeeksLocal(level) {
  const normalized = normalizePlanLevelLocal(level);
  if (typeof window.getDefaultPlanWeeksForExperience === "function") {
    return window.getDefaultPlanWeeksForExperience(normalized);
  }
  if (normalized === "competitor") return 16;
  if (normalized === "advanced") return 12;
  if (normalized === "intermediate") return 10;
  return 8;
}

function getPlanProtocolCollection() {
  const userProtocols = loadData(KEYS.protocols).map(function (p) {
    return { ...p, source: "user" };
  });
  const starterProtocols = (window.STARTER_ROUTINES || []).map(function (p) {
    return { ...p, source: "starter" };
  });

  return userProtocols
    .concat(starterProtocols.filter(item => !userProtocols.some(p => p.id === item.id)))
    .filter(function (protocol) {
      return Array.isArray(protocol && protocol.exercises) && protocol.exercises.length > 0;
    });
}

function getPlanProtocolById(protocolId) {
  const id = protocolId;
  if (!routineIdPresent(id)) return null;
  return getPlanProtocolCollection().find(function (protocol) {
    return protocol.id === id;
  }) || null;
}

function getStoredTrainingPlans() {
  const plans = loadData(KEYS.trainingPlan);
  return Array.isArray(plans) ? plans : [];
}

async function saveTrainingPlan(plan) {
  await changeManagedEntries(KEYS.trainingPlan, plans => plans.concat(plan).slice(-60));
}

function getLatestPlanForProtocol(protocolId, level) {
  const id = protocolId;
  const lv = normalizePlanLevelLocal(level);
  return getStoredTrainingPlans()
    .filter(function (plan) {
      return plan && plan.protocolId === id && normalizePlanLevelLocal(plan.experienceLevel) === lv;
    })
    .sort(function (a, b) {
      return Number(b.generatedAt || 0) - Number(a.generatedAt || 0);
    })[0] || null;
}

function formatPlanTarget(exercise, unit) {
  if (!exercise) return "";
  const sets = Math.max(1, Number(exercise.sets) || 1);
  const reps = Math.max(1, Number(exercise.reps) || 1);
  const weight = Number(exercise.weight) || 0;
  const rpe = Number(exercise.targetRPE || exercise.rpe) || 0;

  let text = sets + "x" + reps;
  if (weight > 0) {
    text += " @ " + (Math.abs(weight % 1) > 0 ? weight.toFixed(1) : String(weight)) + " " + (unit || "kg");
  }
  if (rpe > 0) {
    text += " | RPE " + (Math.abs(rpe % 1) > 0 ? rpe.toFixed(1) : String(Math.round(rpe)));
  }
  return text;
}

function renderGeneratedPlanPreview(plan) {
  const output = $("planGeneratorOutput");
  if (!output) return;

  if (!plan || !Array.isArray(plan.weeks) || !plan.weeks.length) {
    output.innerHTML = '<div class="periodized-plan-empty">Generate a plan to preview weekly progression blocks.</div>';
    return;
  }

  const levelLabel = normalizePlanLevelLocal(plan.experienceLevel);
  const weeks = plan.weeks;
  const weekCards = weeks
    .map(function (week) {
      const exercises = Array.isArray(week.exercises) ? week.exercises : [];
      const rows = exercises.slice(0, 5).map(function (exercise) {
        return (
          '<div class="plan-week-ex-row">' +
            '<span class="plan-week-ex-name">' + esc(exercise.name || "Exercise") + '</span>' +
            '<span class="plan-week-ex-target">' + esc(formatPlanTarget(exercise, plan.weightUnit || settings.weightUnit || "kg")) + '</span>' +
          '</div>'
        );
      }).join("");

      const moreCount = Math.max(0, exercises.length - 5);
      const more = moreCount > 0
        ? '<div class="plan-week-more">+' + moreCount + ' more exercise' + (moreCount === 1 ? "" : "s") + '</div>'
        : "";

      return (
        '<div class="plan-week-card">' +
          '<div class="plan-week-head">' +
            '<span class="plan-week-number">W' + esc(String(week.week || "?")) + '</span>' +
            '<span class="plan-week-phase">' + esc(week.phase || "Training") + '</span>' +
            (week.isDeload ? '<span class="plan-week-flag">Deload</span>' : "") +
          '</div>' +
          '<div class="plan-week-focus">' + esc(week.focus || "") + '</div>' +
          '<div class="plan-week-ex-list">' + rows + '</div>' +
          more +
        '</div>'
      );
    })
    .join("");

  output.innerHTML =
    '<div class="periodized-plan-summary">' +
      '<div class="periodized-plan-summary-name">' + esc(plan.protocolName || "Protocol") + '</div>' +
      '<div class="periodized-plan-summary-meta">' +
        '<span>' + esc(levelLabel.toUpperCase()) + '</span>' +
        '<span>' + esc(String(plan.totalWeeks || weeks.length)) + ' weeks</span>' +
        '<span>' + esc(String(plan.deloadWeeks || 0)) + ' deload</span>' +
      '</div>' +
    '</div>' +
    '<div class="plan-week-grid">' + weekCards + '</div>';
}

function renderPlanProtocolOptions(preferredProtocolId) {
  const select = $("planProtocolSelect");
  if (!select) return;

  const protocols = getPlanProtocolCollection();
  if (!protocols.length) {
    select.innerHTML = '<option value="">No protocols available</option>';
    select.disabled = true;
    _selectedPlanProtocolId = "";
    renderGeneratedPlanPreview(null);
    return;
  }

  select.disabled = false;
  select.innerHTML = protocols
    .map(function (protocol) {
      const source = protocol.source === "starter" ? "Starter" : "My";
      return '<option value="' + escAttr(routineControlValue(protocol.id)) + '">[' + source + '] ' + esc(protocol.name || "Protocol") + '</option>';
    })
    .join("");

  const preferred = preferredProtocolId;
  const validPreferred = protocols.some(function (protocol) {
    return protocol.id === preferred;
  });

  if (validPreferred) _selectedPlanProtocolId = preferred;
  if (!routineIdPresent(_selectedPlanProtocolId) || !protocols.some(function (protocol) { return protocol.id === _selectedPlanProtocolId; })) {
    _selectedPlanProtocolId = protocols[0].id;
  }

  select.value = routineControlValue(_selectedPlanProtocolId);
}

function syncPlanWeeksInput(force) {
  const levelSelect = $("planExperienceLevel");
  const weeksInput = $("planWeeksInput");
  if (!levelSelect || !weeksInput) return;

  if (force || !_planWeeksTouched) {
    weeksInput.value = String(getDefaultPlanWeeksLocal(levelSelect.value || settings.experienceLevel || "beginner"));
  }
}

function renderPlanGeneratorCard(preferredProtocolId) {
  const levelSelect = $("planExperienceLevel");
  if (levelSelect && !levelSelect.value) {
    levelSelect.value = normalizePlanLevelLocal(settings.experienceLevel || "beginner");
  }

  renderPlanProtocolOptions(preferredProtocolId);
  syncPlanWeeksInput(true);

  const latest = routineIdPresent(_selectedPlanProtocolId)
    ? getLatestPlanForProtocol(_selectedPlanProtocolId, levelSelect ? levelSelect.value : settings.experienceLevel)
    : null;

  _latestGeneratedPlan = latest || null;
  renderGeneratedPlanPreview(_latestGeneratedPlan);
}

async function generatePeriodizedPlanFromUI(preferredProtocolId) {
  const protocolSelect = $("planProtocolSelect");
  const levelSelect = $("planExperienceLevel");
  const weeksInput = $("planWeeksInput");

  if (!protocolSelect || !levelSelect || !weeksInput) return;
  if (routineIdPresent(preferredProtocolId)) {
    protocolSelect.value = routineControlValue(preferredProtocolId);
  }

  const protocolId = routineIdFromControl(protocolSelect.value);
  if (!routineIdPresent(protocolId)) {
    showToast("Select a protocol first", "warning");
    return;
  }

  const protocol = getPlanProtocolById(protocolId);
  if (!protocol) {
    showToast("Protocol not found", "error");
    return;
  }

  if (typeof window.generatePeriodizedTrainingPlan !== "function") {
    showToast("Plan generator is unavailable", "error");
    return;
  }

  const level = normalizePlanLevelLocal(levelSelect.value || settings.experienceLevel || "beginner");
  const weeks = Math.max(4, Math.min(24, Number(weeksInput.value) || getDefaultPlanWeeksLocal(level)));

  const result = window.generatePeriodizedTrainingPlan(protocol, {
    experienceLevel: level,
    weeks,
    weightUnit: settings.weightUnit || "kg",
  });

  if (!result || result.status !== "ready" || !result.plan) {
    showToast((result && result.message) || "Could not generate plan", "error");
    return;
  }

  try { await saveTrainingPlan(result.plan); }
  catch (error) { showToast(error.message || "Plan could not be saved.", "error"); return; }
  _latestGeneratedPlan = result.plan;
  _selectedPlanProtocolId = protocolId;
  renderGeneratedPlanPreview(result.plan);

  protocolsEmitDataChange({ source: "protocols", reason: "generateTrainingPlan" });

  showToast("Plan generated: " + result.plan.totalWeeks + " weeks", "success");
}

async function quickGeneratePlanForProtocol(protocolId) {
  const id = protocolId;
  if (!routineIdPresent(id)) return;
  renderPlanGeneratorCard(id);
  await generatePeriodizedPlanFromUI(id);
  const tab = document.querySelector('[data-subtab="protocols-list"]');
  if (tab && $("panel-protocols")?.classList.contains("active")) {
    tab.click();
    $("periodizedPlanCard")?.scrollIntoView({block:"start", behavior:"instant"});
    $("generatePlanBtn")?.focus({preventScroll:true});
  }
}

function importStarterProgram(starterId) {
  const id = String(starterId || "").trim();
  if (!id) return;

  const starter = (window.STARTER_ROUTINES || []).find((row) => row.id === id);
  if (!starter) {
    showToast("Starter program not found", "warning");
    return;
  }

  const protocols = loadData(KEYS.protocols);
  const duplicate = protocols.find((row) => row.baseRoutineId === starter.id || row.name === starter.name);
  if (duplicate) {
    showToast("Program already imported", "info");
    return;
  }

  const exercises = (starter.exercises || []).map((ex) => ({
    name: ex.name,
    sets: Number(ex.sets) || 0,
    reps: Number(ex.reps) || 0,
    weight: Number(ex.weight) || 0,
    targetReps: Number(ex.reps) || null,
    targetWeight: Number(ex.weight) || null,
    targetRPE: Number(ex.rpe) || null,
  }));

  const plannedSets = exercises.map((ex, idx) => ({
    id: uid(),
    exerciseId: String(ex.name || "").toLowerCase(),
    exerciseName: ex.name,
    setIndex: idx + 1,
    targetReps: ex.targetReps,
    targetWeight: ex.targetWeight,
    targetRPE: ex.targetRPE,
  }));

  protocols.push({
    id: uid(),
    name: starter.name,
    description: starter.description || "",
    exercises,
    plannedSets,
    createdAt: Date.now(),
    version: 1,
    baseRoutineId: starter.id,
    category: starter.category || "STRENGTH",
    level: starter.level || "Beginner",
    duration: Number(starter.duration) || 45,
  });

  protocolsReplaceEntityItems(KEYS.protocols, protocols);
  refreshProtocols();
  if (typeof refreshLibrary === "function") refreshLibrary();
  protocolsEmitDataChange({ source: "protocols", reason: "importStarterProgram" });
  showToast("Program imported: " + starter.name, "success");
}

function renderRecommendedProgramsHtml() {
  const recommended = (window.STARTER_ROUTINES || []).filter((row) => row && row.isRecommendedProgram).slice(0, 4);
  if (!recommended.length) return "";

  return '<div class="recommended-programs-list">' + recommended.map((row) => {
    const freq = Number(row.daysPerWeek) || 3;
    return '<div class="recommended-program-item">' +
      '<div class="title">' + esc(row.name) + '</div>' +
      '<div class="meta">' + esc(row.level || "Beginner") + ' • ' + freq + ' days/week • ' + Math.max(20, Number(row.duration) || 45) + ' min</div>' +
      '<div class="copy">' + esc(row.description || "") + '</div>' +
      '<button class="btn btn-outline btn-sm mt-8" data-import-starter="' + escAttr(row.id) + '">Import Program</button>' +
    '</div>';
  }).join("") + '</div>';
}


// Optional routine targets are not measured zeroes, and may be absent on
// saved starter or scheduled routines. Keep the original values unchanged.
function formatRoutineExerciseTarget(exercise, withWeight = false) {
  const valid = value => value !== null && value !== undefined && value !== "" &&
    !Array.isArray(value) && Number.isFinite(Number(value));
  const sets = valid(exercise.sets) ? String(exercise.sets) + " sets" : "Sets not set";
  const reps = valid(exercise.reps) ? String(exercise.reps) + " reps" : "Reps not set";
  const weight = withWeight && valid(exercise.weight) ? " · " + exercise.weight + " " + settings.weightUnit : "";
  return sets + " · " + reps + weight;
}

// ========== REFRESH ==========
function refreshProtocols() {
  const protocols = loadData(KEYS.protocols);
  if (!protocols.length) {
    $("protocolList").innerHTML = '<div class="empty"><div class="empty-text">No protocols yet</div><button class="btn btn-primary btn-sm" data-action="newProtocol">Create your first protocol</button></div>' +
      '<div class="card mt-12"><div class="card-title">Recommended Programs</div><div class="text-xs" style="color:var(--text2)">Import a starter template built for beginner and intermediate progression.</div>' +
      renderRecommendedProgramsHtml() +
      '</div>';
    renderWeeklyPlannerCard();
    renderPlanGeneratorCard();
    return;
  }
  $("protocolList").innerHTML = protocols
    .map(
      (p) =>
        '<div class="card"' + (window._highlightRoutineIds && window._highlightRoutineIds.includes(p.id) ? ' style="border-color:var(--accent)"' : "") + '><div class="flex-between mb-8 protocol-card-head"><span class="protocol-card-title">' +
        esc(p.name) +
        ' <span class="text-xs">v' + (p.version || 1) + "</span></span><div class=\"protocol-card-actions\"><button class=\"btn btn-outline btn-sm\" data-use-protocol=\"" + escAttr(routineControlValue(p.id)) + '">Use</button><button class="btn btn-outline btn-sm" data-generate-plan="' + escAttr(routineControlValue(p.id)) + '">Plan</button><button class="btn btn-outline btn-sm" data-delete-protocol="' + escAttr(routineControlValue(p.id)) + '">Delete</button></div></div><div class="text-xs mb-8">' +
        esc(p.description || "") + (routineIdPresent(p.baseRoutineId) ? " • variant" : "") + "</div>" +
        (p.exercises || [])
          .map(
            (e) =>
              '<div class="list-item" style="padding:6px 0"><div class="list-item-main"><div class="list-item-title text-sm">' +
              esc(e.name) + '</div></div><div class="list-item-right text-xs">' +
              esc(formatRoutineExerciseTarget(e, true)) + "</div></div>"
          )
          .join("") +
        '<div class="text-xs mt-8">Planned sets: ' + ((p.plannedSets || []).length || 0) + "</div></div>"
    )
    .join("");
  renderWeeklyPlannerCard();
  renderPlanGeneratorCard();
}

// ========== MODAL ==========
function showProtocolModal(opener = document.activeElement) {
  $("modalContainer").innerHTML =
    '<div class="modal-overlay" id="protoModalOverlay">' +
    '<div class="modal" role="dialog" aria-label="New Protocol">' +
    '<div class="modal-drag-handle"></div>' +
    '<div class="modal-title"><span class="proto-modal-kicker">Routine editor</span><button class="modal-close" id="protoModalClose" aria-label="Close modal"><svg class="app-icon" aria-hidden="true" focusable="false"><use href="#fitone-icon-close"></use></svg></button></div>' +
    '<div class="proto-title-field">' +
    '<label class="proto-title-label" for="protoName">Routine Title</label>' +
    '<input class="proto-title-input" type="text" id="protoName" placeholder="e.g. Upper body">' +
    '</div>' +
    '<div class="form-group"><label for="protoDesc">Description</label><textarea id="protoDesc" placeholder="Describe this workout..."></textarea></div>' +
    '<div class="flex-between mb-8 mt-12"><span class="card-title" style="margin-bottom:0">Exercises</span><button class="btn btn-outline btn-sm" id="protoAddEx">+ Add</button></div>' +
    '<div id="protoExercises"></div>' +
    '<div id="protoSuggestedModules"></div>' +
    '<button class="btn btn-primary btn-block mt-12" id="protoSaveBtn">Save Protocol</button>' +
    "</div></div>";
  window._protoExCount = 0;

  if (typeof bindModalClose === "function") {
    bindModalClose("protoModalOverlay", "protoModalClose", closeModal);
  } else {
    $("protoModalOverlay").addEventListener("click", (e) => {
      if (e.target === $("protoModalOverlay")) closeModal();
    });
    $("protoModalClose").addEventListener("click", closeModal);
  }
  $("protoAddEx").addEventListener("click", addProtoExercise);
  $("protoSaveBtn").addEventListener("click", saveProtocol);
  renderProtocolBuilderEmptyState();
  renderSuggestedModules();

  const modalRoot = $("modalContainer");
  if (modalRoot && !modalRoot.dataset.protoModuleBound) {
    modalRoot.addEventListener("click", onProtocolModalClick);
    modalRoot.dataset.protoModuleBound = "true";
  }

  manageModalFocus($("protoModalOverlay").querySelector("[role=dialog]"), opener, $("protoName"));
}

function onProtocolModalClick(e) {
  const moduleCard = e.target.closest("[data-proto-module]");
  if (!moduleCard) return;
  const moduleId = moduleCard.dataset.protoModule;
  if (moduleId) insertSuggestedModule(moduleId);
}

function renderProtocolBuilderEmptyState() {
  const container = $("protoExercises");
  if (!container) return;

  const hasExerciseRows = container.querySelector(".stat-row");
  const existingEmpty = container.querySelector(".proto-empty-state");

  if (!hasExerciseRows && !existingEmpty) {
    const empty = document.createElement("div");
    empty.className = "proto-empty-state";
    empty.innerHTML =
      '<h4 class="proto-empty-title">No exercises yet</h4>' +
      '<p class="proto-empty-desc">Add exercises to build this routine.</p>';
    container.appendChild(empty);
    return;
  }

  if (hasExerciseRows && existingEmpty) {
    existingEmpty.remove();
  }
}

function renderSuggestedModules() {
  const container = $("protoSuggestedModules");
  if (!container) return;
  const modules = window.STARTER_MODULES || [];
  if (!modules.length) {
    container.innerHTML = "";
    return;
  }

  const cards = modules.slice(0, 3).map(function (m, idx) {
    const order = String(idx + 1).padStart(2, "0");
    return (
      '<button class="proto-module-card" data-proto-module="' + escAttr(m.id) + '" type="button" aria-label="Insert ' + escAttr(m.name || "module") + ' module">' +
        '<div class="proto-module-head"><span class="proto-module-order">' + order + '</span></div>' +
        '<div class="proto-module-name">' + esc((m.name || "Module").toUpperCase()) + '</div>' +
        '<div class="proto-module-desc">' + esc(m.description || "") + '</div>' +
      "</button>"
    );
  }).join("");

  container.innerHTML =
    '<div class="proto-modules-wrap">' +
      '<div class="proto-modules-title">Suggested Modules</div>' +
      '<div class="proto-modules-grid">' + cards + '</div>' +
    "</div>";
}

function insertSuggestedModule(moduleId) {
  const modules = window.STARTER_MODULES || [];
  const mod = modules.find(function (m) { return m.id === moduleId; });
  if (!mod || !Array.isArray(mod.exercises) || !mod.exercises.length) return;

  mod.exercises.forEach(function (ex) {
    addProtoExercise();
    const idx = window._protoExCount;
    const n = $("pexname_" + idx);
    const s = $("pexsets_" + idx);
    const r = $("pexreps_" + idx);
    const w = $("pexwt_" + idx);
    const p = $("pexrpe_" + idx);
    if (n) n.value = ex.name || "";
    if (s) s.value = ex.sets || "";
    if (r) r.value = ex.reps || "";
    if (w) w.value = ex.weight || "";
    if (p && ex.rpe != null) p.value = ex.rpe;
  });

  showToast((mod.name || "Module") + " inserted");
}

function addProtoExercise() {
  window._protoExCount++;
  const n = window._protoExCount;
  const row = document.createElement("div");
  row.className = "stat-row stat-row-dense mb-8";
  row.id = "pex_" + n;
  row.innerHTML =
    '<div class="form-group dense-col-6"><label for="pexname_' + n + '">Exercise</label><input type="text" id="pexname_' + n + '"></div>' +
    '<div class="form-group dense-col-2"><label for="pexsets_' + n + '">Sets</label><input type="number" id="pexsets_' + n + '"></div>' +
    '<div class="form-group dense-col-2"><label for="pexreps_' + n + '">Reps</label><input type="number" id="pexreps_' + n + '"></div>' +
      '<div class="form-group dense-col-2"><label for="pexwt_' + n + '">Weight</label><input type="number" id="pexwt_' + n + '"></div>' +
      '<div class="form-group dense-col-2"><label for="pexrpe_' + n + '">RPE</label><input type="number" id="pexrpe_' + n + '"></div>' +
      '<button type="button" class="btn btn-outline btn-sm dense-col-2" data-remove-row aria-label="Remove exercise">✕</button>';
  $("protoExercises").appendChild(row);
  row.querySelector("[data-remove-row]").addEventListener("click", () => {
    row.remove();
    renderProtocolBuilderEmptyState();
  });
  renderProtocolBuilderEmptyState();
}

async function saveProtocol() {
  const name = $("protoName").value.trim();
  if (!name) { showToast("Enter a protocol name", "error"); return; }
  const exercises = [];
  const plannedSets = [];
  for (let i = 1; i <= window._protoExCount; i++) {
    const el = $("pexname_" + i);
    if (!el) continue;
    const n = el.value.trim();
    if (!n) continue;
    const sets = parseInt($("pexsets_" + i).value) || 0;
    const reps = parseInt($("pexreps_" + i).value) || 0;
    const weight = parseFloat($("pexwt_" + i).value) || 0;
    const rpe = parseFloat($("pexrpe_" + i).value);
    exercises.push({
      name: n,
      sets,
      reps,
      weight,
    });
    plannedSets.push({
      id: uid(),
      exerciseId: n.toLowerCase(),
      exerciseName: n,
      setIndex: i,
      targetReps: reps || null,
      targetWeight: weight || null,
      targetRPE: Number.isFinite(rpe) ? rpe : null,
    });
  }
  const proto = {
    id: uid(), name,
    description: $("protoDesc").value.trim(),
    exercises,
    plannedSets,
    createdAt: Date.now(),
    version: 1,
    baseRoutineId: null,
  };
  const save = $("protoSaveBtn");
  if (save?.disabled) return;
  if (save) save.disabled = true;
  try {
    if (typeof changeManagedEntries === "function") {
      await changeManagedEntries(KEYS.protocols, rows => rows.concat(proto));
    } else {
      protocolsAppendEntityItem(KEYS.protocols, proto);
    }
  } catch (error) {
    if (save) save.disabled = false;
    showToast(error.message || "Routine could not be saved.", "error");
    return;
  }
  closeModal();
  refreshProtocols();
  refreshLibrary();
  protocolsEmitDataChange({ source: "protocols", reason: "saveProtocol" });
  showToast("Protocol saved!");
}

function deleteProtocol(id) {
  if (!routineIdPresent(id)) return;
  const target = loadData(KEYS.protocols).find(row => row.id === id);
  if (!target) return;
  showConfirmModal("Delete Protocol", "Remove " + esc(target.name || "this workout protocol") + "? You will have 5 seconds to undo.", async () => {
    const undoGuard = {};
    let removed;
    let index;
    const update = (rows) => {
      index = rows.findIndex(row => row.id === id);
      if (index < 0) return rows;
      removed = rows[index];
      return rows.filter(row => row.id !== id);
    };
    try {
      if (typeof changeManagedEntries === "function") await changeManagedEntries(KEYS.protocols, update, undefined, { undoGuard });
      else protocolsReplaceEntityItems(KEYS.protocols, update(loadData(KEYS.protocols)));
    } catch (error) {
      showToast(error.message || "Protocol could not be deleted.", "error");
      return;
    }
    if (!removed) return;
    refreshProtocols();
    protocolsEmitDataChange({ source: "protocols", reason: "deleteProtocol" });
    if (undoGuard.offline) showToast("Protocol deletion is pending. Undo is unavailable while browser storage is offline.", "info");
    if (!undoGuard.stamp && !undoGuard.era) return;
    showUndoToast("Protocol deleted", async () => {
      try {
        await changeManagedEntries(KEYS.protocols, current => {
          if (current.some(row => row.id === id)) return current;
          const next = current.slice();
          next.splice(index, 0, removed);
          return next;
        }, undefined, { undoGuard, restoring: true });
      } catch (error) {
        showToast(error.message || "Protocol could not be restored.", "error");
        return;
      }
      refreshProtocols();
      protocolsEmitDataChange({ source: "protocols", reason: "undoDeleteProtocol" });
    });
  });
}

// ========== WORKOUT LIBRARY (W4) ==========
let libraryFilter = "ALL";
let librarySearchQuery = "";

function refreshLibrary() {
  const userProtos = loadData(KEYS.protocols).map(p => ({ ...p, isUser: true }));
  const starterProtos = (window.STARTER_ROUTINES || []).map(p => ({ ...p, isUser: false }));
  
  const availableStarters = starterProtos.filter(item => !userProtos.some(p => p.id === item.id));
  let allRoutines = [...userProtos, ...availableStarters];

  // W4.2 Search
  if (librarySearchQuery) {
    const q = librarySearchQuery.toLowerCase();
    allRoutines = allRoutines.filter(r => 
      r.name.toLowerCase().includes(q) || 
      (r.description && r.description.toLowerCase().includes(q)) ||
      (r.category && r.category.toLowerCase().includes(q))
    );
  }

  // W4.3 Filters
  if (libraryFilter !== "ALL") {
    if (libraryFilter === "SAVED") {
      allRoutines = allRoutines.filter(r => r.isUser);
    } else {
      allRoutines = allRoutines.filter(r => (r.category || "").toUpperCase() === libraryFilter);
    }
  }

  renderFeaturedRoutine([...userProtos, ...availableStarters]);
  renderLibraryCards(allRoutines);
}

function renderFeaturedRoutine(all) {
  const container = $("featuredRoutineContainer");
  if (!container) return;
  
  // Pick one featured (prefer starters for discovery)
  const featured = all.find(r => r.isStarter) || all[0];
  if (!featured) {
    container.innerHTML = "";
    return;
  }

  container.innerHTML = `
    <section class="featured-routine-card" aria-label="Featured routine">
      <div class="featured-routine-name">${esc(featured.name)}</div>
      <div class="featured-routine-metadata">
        <span>${esc(String(featured.duration || 45))} min</span>
        <span>${esc(featured.category || "Full body")}</span>
        <span>${esc(featured.level || "Any level")}</span>
      </div>
      <button type="button" class="btn btn-primary" data-use-protocol="${escAttr(routineControlValue(featured.id))}">Start featured routine</button>
    </section>
  `;
}

function renderLibraryCards(routines) {
  const list = $("libraryRoutineList");
  if (!list) return;

  if (routines.length === 0) {
    list.innerHTML = '<div class="empty"><div class="empty-text">No routines match your search or filters.</div></div>';
    return;
  }

  list.innerHTML = '<div class="routine-list-grid">' + routines.map(r => `
    <button type="button" class="routine-card" data-open-routine="${escAttr(routineControlValue(r.id))}">
      <span class="routine-info">
        <span class="routine-name">${esc(r.name)}</span>
        <span class="routine-desc">${esc(r.description || "Workout routine")}</span>
        <span class="routine-tags">${esc(r.level || "Any level")} · ${esc(r.category || "General")}</span>
      </span>
    </button>
  `).join("") + '</div>';
}

function getRoutineById(id) {
  let routine = loadData(KEYS.protocols).find((p) => p.id === id);
  if (!routine && window.STARTER_ROUTINES) {
    routine = window.STARTER_ROUTINES.find((r) => r.id === id);
  }
  return routine || null;
}

function openRoutineDetail(id, opener = document.activeElement) {
  if (!routineIdPresent(id)) return;
  const routine = getRoutineById(id);
  if (!routine) return;

  const exercises = routine.exercises || [];
  const html =
    '<div class="modal-overlay" id="routineDetailOverlay">' +
    '<div class="modal routine-detail-modal" role="dialog" aria-label="Routine Detail">' +
    '<div class="routine-detail-head">' +
    '<button class="routine-detail-back" id="routineDetailBack" aria-label="Back">' +
    '<svg class="app-icon" aria-hidden="true" focusable="false"><use href="#fitone-icon-arrow_back"></use></svg>' +
    '</button>' +
    '<div>' +
    '' +
    '<h3 class="routine-detail-name">' + esc(routine.name) + '</h3>' +
    '</div>' +
    '</div>' +
    '<p class="routine-detail-desc">' + esc(routine.description || "No description available.") + '</p>' +
    '<div class="routine-detail-meta">' +
    '<span>' + esc(String(routine.duration || 45)) + ' MIN</span>' +
    '<span>' + esc(routine.level || "Any") + '</span>' +
    '<span>' + esc(routine.category || "General") + '</span>' +
    '</div>' +
    '<div class="routine-detail-ex-list">' +
    exercises.map((ex) =>
      '<button class="routine-detail-ex-item" data-open-exercise-detail="' + escAttr(ex.name || "") + '">' +
      '<span class="name">' + esc(ex.name || "Exercise") + '</span>' +
      '<span class="meta">' + esc(formatRoutineExerciseTarget(ex)) + '</span>' +
      '</button>'
    ).join("") +
    '</div>' +
    '<button class="btn btn-primary btn-block mt-12" data-start-routine="' + escAttr(routineControlValue(routine.id)) + '">Start routine</button>' +
    '<button class="btn btn-outline btn-block mt-8" data-generate-plan="' + escAttr(routineControlValue(routine.id)) + '">Generate plan</button>' +
    '</div>' +
    '</div>';

  $("modalContainer").innerHTML = html;
  const overlay = $("routineDetailOverlay");
  const back = $("routineDetailBack");

  if (back) back.addEventListener("click", closeModal);
  if (overlay) {
    manageModalFocus(overlay.querySelector("[role=dialog]"), opener, back);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeModal();
      const exBtn = e.target.closest("[data-open-exercise-detail]");
      if (exBtn) {
        const exName = exBtn.dataset.openExerciseDetail;
        if (typeof showExerciseDetailModal === "function") showExerciseDetailModal(exName, opener);
        return;
      }
      const startBtn = e.target.closest("[data-start-routine]");
      if (startBtn) {
        closeModal();
        useProtocol(routineIdFromControl(startBtn.dataset.startRoutine));
        return;
      }
      const planBtn = e.target.closest("[data-generate-plan]");
      if (planBtn) {
        closeModal();
        quickGeneratePlanForProtocol(routineIdFromControl(planBtn.dataset.generatePlan));
      }
    });
  }
}

function initLibraryEvents() {
  const searchInput = $("searchExercises");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      librarySearchQuery = e.target.value.trim();
      refreshLibrary();
    });
  }

  const filterContainer = $("libraryFilters");
  if (filterContainer) {
    filterContainer.querySelectorAll(".filter-chip").forEach(c => c.setAttribute("aria-pressed", String(c.classList.contains("active"))));
    filterContainer.addEventListener("click", (e) => {
      const chip = e.target.closest(".filter-chip");
      if (!chip) return;
      filterContainer.querySelectorAll(".filter-chip").forEach(c => {
        c.classList.toggle("active", c === chip);
        c.setAttribute("aria-pressed", String(c === chip));
      });
      libraryFilter = chip.dataset.filter;
      refreshLibrary();
    });
  }
}

// ========== EVENT DELEGATION ==========
function initProtocolEvents() {
  const panel = $("panel-protocols");
  if (!panel) return;

  panel.addEventListener("click", (e) => {
    const plannerPrev = e.target.closest("#plannerPrevWeekBtn");
    if (plannerPrev) {
      _plannerWeekOffset -= 1;
      renderWeeklyPlannerCard();
      return;
    }
    const plannerNext = e.target.closest("#plannerNextWeekBtn");
    if (plannerNext) {
      _plannerWeekOffset += 1;
      renderWeeklyPlannerCard();
      return;
    }
    const plannerThis = e.target.closest("#plannerThisWeekBtn");
    if (plannerThis) {
      _plannerWeekOffset = 0;
      renderWeeklyPlannerCard();
      return;
    }

    const openRoutine = e.target.closest("[data-open-routine]");
    if (openRoutine) { openRoutineDetail(routineIdFromControl(openRoutine.dataset.openRoutine), openRoutine); return; }
    const useBtn = e.target.closest("[data-use-protocol]");
    if (useBtn) { useProtocol(routineIdFromControl(useBtn.dataset.useProtocol)); return; }
    const planBtn = e.target.closest("[data-generate-plan]");
    if (planBtn) { quickGeneratePlanForProtocol(routineIdFromControl(planBtn.dataset.generatePlan)); return; }
    const delBtn = e.target.closest("[data-delete-protocol]");
    if (delBtn) { deleteProtocol(routineIdFromControl(delBtn.dataset.deleteProtocol)); return; }
    const importBtn = e.target.closest("[data-import-starter]");
    if (importBtn) { importStarterProgram(importBtn.dataset.importStarter); return; }
    const actionBtn = e.target.closest("[data-action]");
    if (actionBtn && actionBtn.dataset.action === "generatePlan") {
      generatePeriodizedPlanFromUI();
      return;
    }
    if (actionBtn && (actionBtn.dataset.action === "newProtocol" || actionBtn.dataset.action === "showProtocolModal")) {
      showProtocolModal(actionBtn);
      return;
    }
  });

  panel.addEventListener("change", function (e) {
    const target = e.target;
    if (!target) return;

    if (target.hasAttribute("data-plan-date")) {
      const date = target.getAttribute("data-plan-date") || "";
      const noteInput = panel.querySelector('[data-plan-note="' + date + '"]');
      const id = routineIdFromControl(target.value);
      if (id !== undefined) upsertDayPlan(date, id, noteInput ? noteInput.value : "");
      return;
    }

    if (target.hasAttribute("data-plan-note")) {
      const date = target.getAttribute("data-plan-note") || "";
      const select = panel.querySelector('[data-plan-date="' + date + '"]');
      const id = select ? routineIdFromControl(select.value) : undefined;
      if (id !== undefined) upsertDayPlan(date, id, target.value || "");
      return;
    }

    if (!target.id) return;

    if (target.id === "planProtocolSelect") {
      _selectedPlanProtocolId = routineIdFromControl(target.value);
      const latest = routineIdPresent(_selectedPlanProtocolId)
        ? getLatestPlanForProtocol(_selectedPlanProtocolId, $("planExperienceLevel") ? $("planExperienceLevel").value : settings.experienceLevel)
        : null;
      _latestGeneratedPlan = latest || null;
      renderGeneratedPlanPreview(_latestGeneratedPlan);
      return;
    }

    if (target.id === "planExperienceLevel") {
      _planWeeksTouched = false;
      syncPlanWeeksInput(true);
      const latest = routineIdPresent(_selectedPlanProtocolId)
        ? getLatestPlanForProtocol(_selectedPlanProtocolId, target.value)
        : null;
      _latestGeneratedPlan = latest || null;
      renderGeneratedPlanPreview(_latestGeneratedPlan);
    }
  });

  panel.addEventListener("input", function (e) {
    if (e.target && e.target.id === "planWeeksInput") {
      _planWeeksTouched = true;
      return;
    }

    if (e.target && e.target.hasAttribute("data-plan-note")) {
      const date = e.target.getAttribute("data-plan-note") || "";
      const select = panel.querySelector('[data-plan-date="' + date + '"]');
      const id = select ? routineIdFromControl(select.value) : undefined;
      if (id !== undefined) upsertDayPlan(date, id, e.target.value || "");
    }
  });

  initLibraryEvents();
  refreshLibrary();
}

function useProtocol(id, scheduled) {
  if (!routineIdPresent(id)) return;
  const protocol = loadData(KEYS.protocols).find(row => row.id === id)
    || (window.STARTER_ROUTINES || []).find(row => row.id === id);
  if (protocol) window.goToLogWorkout(protocol, scheduled);
}
