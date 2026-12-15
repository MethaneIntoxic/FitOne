// ========== MAIN.JS ==========
// App bootstrap: initialize data store, render views, handle tabs, register SW


// ========== TAB SWITCHING ==========
function refreshCurrentTab(tab) {
  if (tab === "today") refreshToday();
  else if (tab === "log") { refreshLog(); if (typeof refreshPhotos === 'function') refreshPhotos(); }
  else if (tab === "analytics") refreshAnalytics();
  else if (tab === "protocols") refreshProtocols();
  else if (tab === "settings") { if (typeof renderAchievementGallery === 'function') renderAchievementGallery(); }
}
let _navState = { tab: "today", at: Date.now() };
const NOTIFICATIONS_LAST_SEEN_KEY = "ft_notifications_last_seen";
const REMINDER_STATE_KEY = "ft_reminder_state";
let _reminderIntervalId = null;

function getLastSeenNotificationTs() {
  const raw = Number(localStorage.getItem(NOTIFICATIONS_LAST_SEEN_KEY));
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

function setLastSeenNotificationTs(ts) {
  safeSetItem(NOTIFICATIONS_LAST_SEEN_KEY, String(Number(ts) || Date.now()));
}

function getNotificationItems() {
  if (typeof getNotifications !== "function") return [];
  return getNotifications(60);
}

function updateNotificationBadge() {
  const badge = $("bellBadge");
  if (!badge) return;
  const items = getNotificationItems();
  const lastSeen = getLastSeenNotificationTs();
  const unread = items.filter(function (item) {
    const ts = Number(item.ts) || Number(item.timestamp) || 0;
    return ts > lastSeen;
  }).length;

  badge.textContent = unread > 99 ? "99+" : String(unread);
  badge.classList.toggle("hidden", unread <= 0);
}

function loadReminderState() {
  try {
    const raw = JSON.parse(localStorage.getItem(REMINDER_STATE_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function saveReminderState(state) {
  try {
    localStorage.setItem(REMINDER_STATE_KEY, JSON.stringify(state || {}));
  } catch {
    /* ignore */
  }
}

function sendLocalReminder(reminderId, title, body, routeHash) {
  if (!settings.pushNotifications) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;

  const payload = {
    body: body,
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    tag: String(reminderId || "fitone-reminder"),
    data: { route: routeHash || "#today" },
  };

  if (navigator.serviceWorker && navigator.serviceWorker.ready) {
    navigator.serviceWorker.ready
      .then(function (reg) {
        if (reg && typeof reg.showNotification === "function") {
          return reg.showNotification(title, payload);
        }
        return new Notification(title, payload);
      })
      .catch(function () {
        try {
          new Notification(title, payload);
        } catch {
          /* ignore */
        }
      });
    return;
  }

  try {
    new Notification(title, payload);
  } catch {
    /* ignore */
  }
}

function runReminderChecks() {
  if (!settings.pushNotifications) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;

  const now = new Date();
  const day = today();
  const hour = now.getHours();
  const reminderState = loadReminderState();

  const todayFood = loadData(KEYS.food).filter(function (row) {
    return row && row.date === day;
  });
  const todayWorkouts = loadData(KEYS.workouts).filter(function (row) {
    return row && row.date === day;
  });
  const todayWater = getWaterToday();

  const hasLunchLog = todayFood.some(function (row) {
    const meal = String((row && row.meal) || "").toLowerCase();
    return meal === "lunch";
  });
  if (!hasLunchLog && hour >= 12 && hour <= 14 && reminderState.lunchDay !== day) {
    sendLocalReminder(
      "fitone-reminder-lunch-" + day,
      "Time to log lunch",
      "Add your midday meal to keep macros and micronutrients on track.",
      "#log"
    );
    reminderState.lunchDay = day;
  }

  const hasWorkoutPlan = loadData(KEYS.dayPlans).some(function (row) {
    return row && row.date === day && routineIdPresent(routineReference(row));
  });
  if (hasWorkoutPlan && !todayWorkouts.length && hour >= 18 && hour <= 21 && reminderState.workoutDay !== day) {
    sendLocalReminder(
      "fitone-reminder-workout-" + day,
      "Workout scheduled today",
      "Your planned workout is still open. Start your session when ready.",
      "#log"
    );
    reminderState.workoutDay = day;
  }

  const waterGoal = Math.max(1200, Number(settings.waterGoal) || 2000);
  const waterSlot = day + "-" + String(Math.floor(hour / 2));
  if (hour >= 9 && hour <= 22 && todayWater < waterGoal * 0.6 && reminderState.waterSlot !== waterSlot) {
    sendLocalReminder(
      "fitone-reminder-water-" + waterSlot,
      "Drink water",
      "Hydration check: you are below your daily water target.",
      "#today"
    );
    reminderState.waterSlot = waterSlot;
  }

  saveReminderState(reminderState);
}

function initReminderScheduler() {
  runReminderChecks();
  if (_reminderIntervalId) {
    clearInterval(_reminderIntervalId);
  }
  _reminderIntervalId = window.setInterval(runReminderChecks, 15 * 60 * 1000);
}

function openPulseCenter() {
  if (typeof showPulseCenterView !== "function") {
    showToast("Pulse Center is loading...", "info");
    return;
  }

  const mostRecentTs = getNotificationItems().reduce(function (maxTs, item) {
    const ts = Number(item.ts) || Number(item.timestamp) || 0;
    return Math.max(maxTs, ts);
  }, 0);

  showPulseCenterView({
    onOpen: function () {
      setLastSeenNotificationTs(Math.max(Date.now(), mostRecentTs));
      updateNotificationBadge();
    },
    onClose: function () {
      updateNotificationBadge();
    },
  });
}

function tabFromHash(hash) {
  const clean = (hash || "").replace(/^#/, "").toLowerCase();
  const map = {
    today: "today",
    dashboard: "today",
    log: "log",
    workouts: "log",
    analytics: "analytics",
    stats: "analytics",
    settings: "settings",
    profile: "settings",
    protocols: "protocols",
    library: "protocols",
    data: "data",
    export: "data",
  };
  return map[clean] || null;
}

function hashForTab(tab) {
  const map = {
    today: "#today",
    log: "#log",
    analytics: "#analytics",
    settings: "#settings",
    protocols: "#protocols",
    data: "#data",
  };
  return map[tab] || "#today";
}

window.notifyDataChanged = function (detail) {
  window.dispatchEvent(new CustomEvent("fitone:dataChanged", { detail: detail || {} }));
};

function webhookEventForReason(reason) {
  const key = String(reason || "").toLowerCase();
  if (key === "logfood" || key === "duplicatefood" || key === "quickfood" || key === "quickaddfavorite") return "food_logged";
  if (key === "logworkout" || key === "quickworkout") return "workout_logged";
  if (key === "logbody" || key === "quickbodyweight") return "body_logged";
  if (key === "addwater") return "water_logged";
  if (key === "savewellness") return "wellness_saved";
  return "";
}

function awardXPFromDataChange(detail) {
  if (typeof grantXP !== "function") return;
  const reason = String((detail && detail.reason) || "").toLowerCase();
  const xpMap = {
    logfood: 10,
    duplicatefood: 8,
    quickfood: 8,
    quickaddfavorite: 8,
    logworkout: 40,
    logbody: 16,
    quickbodyweight: 10,
    addwater: 3,
    savewellness: 6,
  };
  const gain = Number(xpMap[reason]) || 0;
  let result = null;
  if (gain > 0) result = grantXP(gain, reason, { source: detail && detail.source ? detail.source : "unknown" });

  if (typeof getDailyChallengeSnapshot === "function") {
    const challenge = getDailyChallengeSnapshot(today());
    if (challenge && challenge.awardedXP > 0) {
      showToast("Daily challenge XP +" + challenge.awardedXP, "success");
    }
  }

  if (typeof getDeadlineChallengeSnapshot === "function") {
    const deadlines = getDeadlineChallengeSnapshot(today(), { award: true });
    if (deadlines && Number(deadlines.awardedXP) > 0) {
      showToast("Deadline challenge XP +" + deadlines.awardedXP, "success");
    }
  }

  if (result && result.leveledUp) {
    showToast("Level up! You are now Lv." + result.profile.level, "success");
    if (typeof triggerHaptic === "function") triggerHaptic("heavy");
  }
}

window.addEventListener("fitone:dataChanged", (event) => {
  const detail = event && event.detail ? event.detail : {};

  if (typeof enqueueSyncOperation === "function") {
    enqueueSyncOperation(detail.reason || "mutation", detail);
  }

  const webhookEvent = webhookEventForReason(detail.reason);
  if (webhookEvent && typeof emitWebhookEvent === "function") {
    emitWebhookEvent(webhookEvent, {
      reason: detail.reason || "mutation",
      source: detail.source || "app",
      at: Date.now(),
    });
  }

  awardXPFromDataChange(detail);

  refreshLog();
  refreshToday();
  populateProtocolSelect();
  refreshFavorites();
  updateNotificationBadge();
  runReminderChecks();
  const activeMain = document.querySelector(".tab-btn.active");
  if (!activeMain) return;
  if (activeMain.dataset.tab === "analytics") refreshAnalytics();
  if (activeMain.dataset.tab === "protocols") refreshProtocols();
  // Check achievements on any data change
  if (typeof checkAchievements === 'function') setTimeout(checkAchievements, 500);
});

window.addEventListener("fitone:entityStoreReady", () => {
  refreshToday();
  refreshLog();
  refreshWorkoutHistory();
  updateNotificationBadge();
});

function activateMainTab(tab, options) {
  const now = Date.now();
  const shouldScroll = !(options && options.scroll === false);
  const shouldUpdateHash = !(options && options.updateHash === false);
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.remove("active");
    b.setAttribute("aria-selected", "false");
  });
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
  const targetBtn = document.querySelector('[data-tab="' + tab + '"]');
  const targetPanel = $("panel-" + tab);
  if (!targetPanel) return;
  if (targetBtn) {
    targetBtn.classList.add("active");
    targetBtn.setAttribute("aria-selected", "true");
  }
  targetPanel.classList.add("active");
  // Opening the main Log destination is not a request to resume a workout.
  // Explicit Workout routes select that subtab after activating Log.
  if (tab === "log" && targetPanel.querySelector("#log-workout.active")) {
    activatePanelSubTab("panel-log", "log-food");
  }
  if (typeof refreshWorkoutTimerLock === "function") refreshWorkoutTimerLock();
  _navState = { tab, at: now };
  if (shouldUpdateHash) {
    const nextHash = hashForTab(tab);
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, "", nextHash);
    }
  }
  if (shouldScroll) window.scrollTo({ top: 0, behavior: "smooth" });
  refreshCurrentTab(tab);
  updateNotificationBadge();
  const fab = $("fabBtn");
  const fabMenu = $("fabMenu");
  if (fab) fab.classList.toggle("fab-hidden", tab === "log");
  if (fabMenu) fabMenu.classList.toggle("fab-hidden", tab === "log");
  closeFabMenu();
}

// Expose for settings to call
window._refreshCurrentTab = refreshCurrentTab;

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const now = Date.now();
    if (_navState.tab && _navState.tab !== btn.dataset.tab && now - _navState.at < 2000) {
      trackUXTelemetry("navigation.backWithin2sOfNavigate");
    }
    activateMainTab(btn.dataset.tab);
  });
});

window.addEventListener("hashchange", () => {
  const requested = tabFromHash(window.location.hash);
  if (!requested || requested === _navState.tab) return;
  activateMainTab(requested, { scroll: false, updateHash: false });
});

// ========== SUB-TABS ==========
document.querySelectorAll(".tab-panel .sub-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.subtab === "log-workout") rememberWorkoutReturn();
    const parent = btn.parentElement;
    parent.querySelectorAll(".sub-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const panel = btn.closest(".tab-panel");
    panel.querySelectorAll(".sub-panel").forEach((p) => p.classList.remove("active"));
    const target = $(btn.dataset.subtab);
    if (target) target.classList.add("active");
    refreshSubTab(btn.dataset.subtab);
  });
});

function refreshSubTab(subtabId) {
  if (typeof refreshWorkoutTimerLock === "function") refreshWorkoutTimerLock();
  if (subtabId === "library-list" && typeof refreshLibrary === "function") {
    refreshLibrary();
  } else if (subtabId === "protocols-list" && typeof refreshProtocols === "function") {
    refreshProtocols();
  } else if (subtabId === "log-food" && typeof refreshLog === "function") {
    refreshLog();
  } else if (subtabId === "log-workout" && typeof refreshLogWorkout === "function") {
    // refreshLogWorkout(); // if needed
  } else if (subtabId && subtabId.indexOf("analytics-") === 0 && typeof refreshAnalyticsSubTab === "function") {
    refreshAnalyticsSubTab(subtabId);
  }
}

// ========== NAV HELPERS ==========
function activatePanelSubTab(panelId, subtabId) {
  const panel = $(panelId);
  const targetPanel = $(subtabId);
  if (!panel || !targetPanel) return false;

  const targetBtn = panel.querySelector('[data-subtab="' + subtabId + '"]');
  if (!targetBtn) return false;

  panel.querySelectorAll(".sub-tab").forEach((btn) => btn.classList.remove("active"));
  panel.querySelectorAll(".sub-panel").forEach((subPanel) => subPanel.classList.remove("active"));

  targetBtn.classList.add("active");
  targetPanel.classList.add("active");
  refreshSubTab(subtabId);
  return true;
}

function focusSoon(elementId, delay) {
  setTimeout(() => {
    const target = $(elementId);
    if (target && typeof target.focus === "function") {
      target.focus();
    }
  }, Number(delay) || 80);
}

function focusLogField(id) {
  const field = $(id);
  if (!field) return;
  field.focus({ preventScroll: true });
  field.scrollIntoView({ block: "center", behavior: "instant" });
}

// Browser focus scrolling can leave a field underneath the fixed tab bar.
$("panel-log")?.addEventListener("focusin", event => {
  const field = event.target;
  if (!field.matches("#foodName, #bodyWeight")) return;
  requestAnimationFrame(() => {
    if (document.activeElement !== field || !field.getClientRects().length) return;
    const rect = field.getBoundingClientRect();
    const header = document.querySelector(".app > .header").getBoundingClientRect();
    const tabs = document.querySelector(".tab-bar").getBoundingClientRect();
    if (rect.top < header.bottom || rect.bottom > tabs.top) field.scrollIntoView({block:"center", behavior:"instant"});
  });
});

function goToLog() {
  activateMainTab("log", { scroll: false });
  activatePanelSubTab("panel-log", "log-food");
  focusLogField("foodName");
}

let workoutReturn = null;

function rememberWorkoutReturn() {
  const panel = document.querySelector(".tab-panel.active");
  if (!panel || panel.querySelector("#log-workout.active")) return;
  workoutReturn = {
    tab: panel.id.replace("panel-", ""),
    subtab: panel.querySelector(".sub-panel.active")?.id,
    opener: document.activeElement,
    scroll: window.scrollY,
  };
  const label = {today:"Today", log:"Log", protocols:"Workout library", settings:"Profile", analytics:"Stats"}[workoutReturn.tab] || "previous screen";
  document.querySelector('[data-action="workoutBack"]').setAttribute("aria-label", "Back to " + label);
}

function leaveWorkout() {
  const target = workoutReturn;
  workoutReturn = null;
  document.querySelector('[data-action="workoutBack"]').setAttribute("aria-label", "Back to Today");
  const tab = target?.tab && $("panel-" + target.tab) ? target.tab : "today";
  activateMainTab(tab, { scroll: false });
  if (target?.subtab) activatePanelSubTab("panel-" + tab, target.subtab);
  window.scrollTo({top: target?.scroll || 0, behavior:"instant"});
  const opener = target?.opener;
  const fallback = $("panel-" + tab)?.querySelector(".sub-tab.active, button.btn-primary") || document.querySelector('[data-tab="' + tab + '"]');
  (opener?.isConnected && opener.getClientRects().length ? opener : fallback)?.focus({preventScroll:true});
}

function goToLogWorkout(protocol, scheduled) {
  rememberWorkoutReturn();
  const resumed = !!readWorkoutDraft();
  openWorkoutDraft(protocol, scheduled);
  activateMainTab("log", { scroll: false });
  activatePanelSubTab("panel-log", "log-workout");
  window.scrollTo(0, 0);
  if (protocol || resumed) $("workoutHeading")?.focus({preventScroll:true});
  else $("workoutName")?.focus();
}

function goToLogBody() {
  activateMainTab("log", { scroll: false });
  activatePanelSubTab("panel-log", "log-body");
  focusLogField("bodyWeight");
}

let routineLibraryReturn = null;
function goToWorkoutLibrary() {
  const current = document.querySelector(".tab-panel.active");
  if (current && current.id !== "panel-protocols") {
    routineLibraryReturn = {
      tab: current.id.replace("panel-", ""),
      subtab: current.querySelector(".sub-panel.active")?.id,
      opener: document.activeElement,
      scroll: window.scrollY,
    };
  }
  activateMainTab("protocols", { scroll: false });
  activatePanelSubTab("panel-protocols", "library-list");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

$("routineLibraryBack")?.addEventListener("click", () => {
  const target = routineLibraryReturn;
  routineLibraryReturn = null;
  const tab = target?.tab || "today";
  activateMainTab(tab, {scroll:false});
  if (target?.subtab) activatePanelSubTab("panel-" + tab, target.subtab);
  window.scrollTo({ top: target?.scroll || 0, behavior: "instant" });
  if (target?.opener?.isConnected && target.opener.getClientRects().length) target.opener.focus({preventScroll:true});
  else document.querySelector('[data-tab="' + tab + '"]')?.focus();
});

function openProfileSettings() {
  activateMainTab("settings", { scroll: false });
  if ($("profileEditDetails")) $("profileEditDetails").open = true;
  focusSoon("settingDisplayName", 120);
}

function bindDirectAction(controlId, handler) {
  const control = $(controlId);
  if (!control || control.dataset.bound) return;
  control.dataset.bound = "1";
  control.addEventListener("click", (event) => {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    handler();
  });
}

function setAppInteractionReady(isReady) {
  const app = $("app");
  if (!app) return;
  app.classList.toggle("app-loading", !isReady);
  app.dataset.appReady = isReady ? "1" : "0";
}

window.activateMainTab = activateMainTab;
window.goToWorkoutLibrary = goToWorkoutLibrary;
window.goToLogWorkout = goToLogWorkout;
window.leaveWorkout = leaveWorkout;

// Set nav callbacks for todayView
setNavCallbacks(goToLog, goToLogWorkout);

// Set loadSettingsUI callback for exportView
setLoadSettingsUICallback(loadSettingsUI);

// ========== FAB SPEED DIAL ==========
function toggleFabMenu() {
  const menu = document.querySelector(".fab-menu");
  const backdrop = document.querySelector(".fab-backdrop");
  if (!menu || !backdrop) return;
  const isOpen = menu.classList.contains("open");
  if (isOpen) {
    closeFabMenu();
  } else {
    menu.classList.add("open");
    backdrop.classList.add("open");
  }
}

function closeFabMenu() {
  const menu = document.querySelector(".fab-menu");
  const backdrop = document.querySelector(".fab-backdrop");
  if (menu) menu.classList.remove("open");
  if (backdrop) backdrop.classList.remove("open");
}

function closeQuickModal() {
  if (typeof closeModal === "function") {
    closeModal();
    return;
  }
  const modalContainer = $("modalContainer");
  if (modalContainer) modalContainer.innerHTML = "";
}

function notifyQuickLogSaved(reason) {
  if (typeof window.notifyDataChanged === "function") {
    window.notifyDataChanged({ source: "quick-log", reason: reason || "mutation" });
    return;
  }
  refreshLog();
  refreshToday();
}

function openQuickAddFoodModal() {
  const modalContainer = $("modalContainer");
  if (!modalContainer) return;

  modalContainer.innerHTML =
    '<div class="modal-overlay" id="quickFoodOverlay">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="quickFoodTitle">' +
        '<div class="modal-title" id="quickFoodTitle">Quick Add <button class="modal-close" id="quickFoodCloseBtn" aria-label="Close quick add">×</button></div>' +
        '<form id="quickFoodForm">' +
          '<div class="form-group">' +
            '<label for="quickFoodName">Food name</label>' +
            '<input type="text" id="quickFoodName" placeholder="e.g., Greek yogurt" autocomplete="off" required>' +
          '</div>' +
          '<div class="stat-row">' +
            '<div class="form-group" style="flex:1">' +
              '<label for="quickFoodCalories">Calories</label>' +
              '<input type="number" id="quickFoodCalories" min="0" step="1" placeholder="0" required>' +
            '</div>' +
            '<div class="form-group" style="flex:1">' +
              '<label for="quickFoodMeal">Meal</label>' +
              '<select id="quickFoodMeal">' +
                '<option value="breakfast">Breakfast</option>' +
                '<option value="lunch">Lunch</option>' +
                '<option value="dinner">Dinner</option>' +
                '<option value="snack" selected>Snack</option>' +
              '</select>' +
            '</div>' +
          '</div>' +
          '<div class="form-group"><label for="quickFoodDate">Log date</label>' +
            '<div class="log-date-controls"><input type="date" id="quickFoodDate" required>' +
            '<button class="btn btn-outline btn-sm" type="button" id="quickFoodYesterday">Yesterday</button></div></div>' +
          '<button class="btn btn-primary btn-block" type="submit">Done</button>' +
        '</form>' +
      '</div>' +
    '</div>';

  const overlay = $("quickFoodOverlay");
  const closeBtn = $("quickFoodCloseBtn");
  $("quickFoodDate").value = $("foodDate").value || today();
  $("quickFoodYesterday").addEventListener("click", () => setLogYesterday("quickFoodDate"));
  const form = $("quickFoodForm");
  const nameInput = $("quickFoodName");

  if (overlay) {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeQuickModal();
    });
  }
  if (closeBtn) closeBtn.addEventListener("click", closeQuickModal);

  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = (nameInput && nameInput.value ? nameInput.value : "").trim();
      const caloriesRaw = $("quickFoodCalories") ? $("quickFoodCalories").value : "";
      const calories = parseInt(caloriesRaw, 10);
      const meal = $("quickFoodMeal") ? $("quickFoodMeal").value : "snack";

      if (!name) {
        showToast("Enter a food name", "warning");
        if (nameInput) nameInput.focus();
        return;
      }
      if (!Number.isFinite(calories) || calories < 0) {
        showToast("Calories must be 0 or higher", "error");
        if ($("quickFoodCalories")) $("quickFoodCalories").focus();
        return;
      }

      const date = readLogDate("quickFoodDate");
      const submit = form.querySelector('[type="submit"]');
      if (!date || submit.disabled) return;
      const entry = {
        id: uid(),
        date,
        name,
        calories,
        protein: 0,
        carbs: 0,
        fat: 0,
        serving: "",
        meal,
        timestamp: Date.now(),
      };
      submit.disabled = true;
      const saved = await saveLogChange(KEYS.food, current => current.concat(entry));
      submit.disabled = false;
      if (!saved) return;
      if (form.isConnected) closeQuickModal();
      notifyQuickLogSaved("quickFood");
      showToast("Quick food logged", "success");
    });
  }

  setTimeout(() => {
    if (nameInput) nameInput.focus();
  }, 20);
}

function openQuickBodyweightModal() {
  const modalContainer = $("modalContainer");
  if (!modalContainer) return;

  modalContainer.innerHTML =
    '<div class="modal-overlay" id="quickBodyOverlay">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="quickBodyTitle">' +
        '<div class="modal-title" id="quickBodyTitle">Quick Bodyweight <button class="modal-close" id="quickBodyCloseBtn" aria-label="Close bodyweight modal">×</button></div>' +
        '<form id="quickBodyForm">' +
          '<div class="form-group">' +
            '<label for="quickBodyWeight">Weight (' + esc(settings.weightUnit || "kg") + ')</label>' +
            '<input type="number" id="quickBodyWeight" min="0" step="0.1" placeholder="0.0" required>' +
          '</div>' +
          '<div class="form-group"><label for="quickBodyDate">Log date</label>' +
            '<div class="log-date-controls"><input type="date" id="quickBodyDate" required>' +
            '<button class="btn btn-outline btn-sm" type="button" id="quickBodyYesterday">Yesterday</button></div></div>' +
          '<button class="btn btn-primary btn-block" type="submit">Done</button>' +
        '</form>' +
      '</div>' +
    '</div>';

  const overlay = $("quickBodyOverlay");
  const closeBtn = $("quickBodyCloseBtn");
  $("quickBodyDate").value = $("bodyDate").value || today();
  $("quickBodyYesterday").addEventListener("click", () => setLogYesterday("quickBodyDate"));
  const form = $("quickBodyForm");
  const weightInput = $("quickBodyWeight");

  if (overlay) {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeQuickModal();
    });
  }
  if (closeBtn) closeBtn.addEventListener("click", closeQuickModal);

  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const weightRaw = weightInput ? weightInput.value : "";
      const weight = parseFloat(weightRaw);

      if (!Number.isFinite(weight) || weight <= 0) {
        showToast("Enter a valid bodyweight", "warning");
        if (weightInput) weightInput.focus();
        return;
      }

      const date = readLogDate("quickBodyDate");
      const submit = form.querySelector('[type="submit"]');
      if (!date || submit.disabled) return;
      const entry = {
        id: uid(),
        date,
        weight,
        weightUnit: settings.weightUnit || "kg",
        bodyFat: null,
        waist: null,
        chest: null,
        arms: null,
        legs: null,
        notes: "",
        timestamp: Date.now(),
      };
      submit.disabled = true;
      const saved = await saveLogChange(KEYS.body, current => current.concat(entry));
      submit.disabled = false;
      if (!saved) return;
      if (form.isConnected) closeQuickModal();
      notifyQuickLogSaved("quickBodyweight");
      showToast("Bodyweight logged", "success");
    });
  }

  setTimeout(() => {
    if (weightInput) weightInput.focus();
  }, 20);
}

function mapLegacyFabLabelToAction(label) {
  if (label === "Log food") return "log-food";
  if (label === "Log workout") return "log-workout";
  if (label === "Log body measurements") return "log-body";
  if (label === "Add water") return "add-water";
  return "";
}

function handleFabAction(action) {
  if (action === "quick-food") openQuickAddFoodModal();
  else if (action === "log-food") goToLog();
  else if (action === "log-workout") goToLogWorkout();
  else if (action === "quick-bodyweight") openQuickBodyweightModal();
  else if (action === "log-body") goToLogBody();
  else if (action === "add-water") addWater(250);
}

document.querySelectorAll("[data-training-quick]").forEach(button => {
  button.addEventListener("click", () => handleFabAction(button.dataset.trainingQuick));
});

// FAB events
const fabBtnEl = $("fabBtn");
const fabBackdropEl = $("fabBackdrop");
if (fabBtnEl) fabBtnEl.addEventListener("click", toggleFabMenu);
if (fabBackdropEl) fabBackdropEl.addEventListener("click", closeFabMenu);

// FAB menu option events
const fabMenu = $("fabMenu");
if (fabMenu) {
  fabMenu.addEventListener("click", (e) => {
    const option = e.target.closest(".fab-option[data-fab-action]");
    if (!option) return;
    const action = option.dataset.fabAction || mapLegacyFabLabelToAction(option.getAttribute("aria-label"));
    closeFabMenu();
    handleFabAction(action);
  });
}

// ========== COLLAPSIBLE CARDS ==========
function restoreCollapseState() {
  let collapsed = {};
  try { collapsed = JSON.parse(localStorage.getItem("ft_collapsed") || "{}"); } catch (e) { /* ignore */ }
  Object.keys(collapsed).forEach((section) => {
    if (!collapsed[section]) return;
    const card = document.querySelector('[data-section="' + section + '"]');
    if (!card) return;
    const body = card.querySelector(".card-body-collapsible");
    if (body) body.classList.add("collapsed");
    const icon = card.querySelector(".card-header-toggle .collapse-icon");
    if (icon) icon.textContent = "▲";
  });
}

// ========== SWIPE GESTURES ==========
function initSwipeGestures() {
  const panels = document.querySelectorAll(".tab-panel");
  panels.forEach((panel) => {
    let startX = 0, startY = 0, isDragging = false;
    panel.addEventListener("touchstart", function (e) {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      isDragging = true;
    }, { passive: true });

    panel.addEventListener("touchend", function (e) {
      if (!isDragging) return;
      isDragging = false;
      const endX = e.changedTouches[0].clientX;
      const endY = e.changedTouches[0].clientY;
      const dx = endX - startX;
      const dy = endY - startY;
      if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx)) return;

      const activeSubs = panel.querySelectorAll(".sub-tab.active");
      if (!activeSubs.length) return;
      const allSubs = Array.from(panel.querySelectorAll(".sub-tab"));
      if (allSubs.length < 2) return;
      const activeIdx = allSubs.indexOf(activeSubs[0]);
      let newIdx;
      if (dx < 0) { newIdx = Math.min(activeIdx + 1, allSubs.length - 1); }
      else { newIdx = Math.max(activeIdx - 1, 0); }
      if (newIdx !== activeIdx) allSubs[newIdx].click();
    }, { passive: true });
  });
}

// ========== INIT ==========
function shouldShowWelcomeScreen() {
  return !localStorage.getItem("ft_onboarding_complete");
}

function setWelcomeUiState(isActive) {
  document.body.classList.toggle("welcome-active", !!isActive);
}

function populateWelcomeStats() {
  const workouts = loadData(KEYS.workouts);
  const workoutCountEl = $("welcomeWorkoutCount");
  const dayCountEl = $("welcomeDayCount");
  const statsRow = workoutCountEl?.closest(".welcome-stats-row");
  if (statsRow) statsRow.classList.toggle("hidden", workouts.length === 0);
  if (workoutCountEl) workoutCountEl.textContent = String(workouts.length);
  if (dayCountEl) {
    const uniqueDays = new Set(workouts.map((w) => w.date).filter(Boolean));
    dayCountEl.textContent = String(uniqueDays.size);
  }
}

function showWelcomeScreen() {
  const welcome = $("welcomeScreen");
  const app = $("app");
  if (!welcome || !app) return;
  populateWelcomeStats();
  setWelcomeUiState(true);
  welcome.classList.remove("hidden");
  app.classList.add("app-hidden");

  const startBtn = $("welcomeGetStarted");
  const importBtn = $("welcomeImportData");

  if (startBtn && !startBtn.dataset.bound) {
    startBtn.dataset.bound = "1";
    startBtn.addEventListener("click", () => {
      welcome.classList.add("welcome-fade-out");
      setTimeout(() => {
        welcome.classList.add("hidden");
        welcome.classList.remove("welcome-fade-out");
        app.classList.remove("app-hidden");
        setWelcomeUiState(false);
        if (typeof showOnboardingWizard === "function") showOnboardingWizard();
      }, 320);
    });
  }

  if (importBtn && !importBtn.dataset.bound) {
    importBtn.dataset.bound = "1";
    importBtn.addEventListener("click", () => {
      if (!$("dataImportType")) {
        showToast("Import tools are loading. Try again in a moment.", "warning");
        return;
      }
      welcome.classList.add("hidden");
      app.classList.remove("app-hidden");
      setWelcomeUiState(false);
      const returnToSetup = $("importReturnToSetupBtn");
      if (returnToSetup) {
        returnToSetup.hidden = false;
        returnToSetup.onclick = () => {
          returnToSetup.hidden = true;
          showWelcomeScreen();
          startBtn?.focus();
        };
      }
      activateMainTab("data", { scroll: false });
      window.scrollTo({ top: 0, behavior: "instant" });
      $("dataImportType").focus({ preventScroll: true });
    });
  }
}

function init() {
  document.fonts?.load('24px "FitOne Symbols"').then((fonts) => {
    if (fonts.length) document.documentElement.classList.add("symbols-ready");
  }).catch(() => {});

  setAppInteractionReady(false);
  $("headerDate").textContent = new Date().toLocaleDateString(undefined, {
    weekday: "long", month: "long", day: "numeric",
  });
  loadSettingsUI();
  const td = today();
  if ($("foodDate")) $("foodDate").value = td;
  if ($("workoutDate")) $("workoutDate").value = td;
  if ($("bodyDate")) $("bodyDate").value = td;
  updateBodyLabels();

  const bellBtn = $("headerBell");
  if (bellBtn && !bellBtn.dataset.bound) {
    bellBtn.dataset.bound = "1";
    bellBtn.addEventListener("click", openPulseCenter);
  }

  bindDirectAction("headerAvatar", openProfileSettings);
  bindDirectAction("igniteSessionBtn", goToLogWorkout);
  bindDirectAction("todayLogFoodBtn", goToLog);
  bindDirectAction("enterFoodBtn", () => focusLogField("foodName"));
  bindDirectAction("todayLogWeightBtn", goToLogBody);
  bindDirectAction("viewAllRoutines", goToWorkoutLibrary);

  // Initialize events for each view
  initTodayEvents();
  initLogEvents();
  initProtocolEvents();
  initExportEvents();
  initSettingsEvents();
  initAnalyticsResize();
  if (typeof hydrateExerciseDatabase === 'function') {
    setTimeout(() => {
      hydrateExerciseDatabase();
    }, 0);
  }

  // Initial render
  refreshToday();
  refreshLog();
  populateProtocolSelect();
  refreshFavorites();
  updateNotificationBadge();
  restoreCollapseState();
  initSwipeGestures();

  // Init photos & achievements
  if (typeof initPhotoEvents === 'function') initPhotoEvents();
  if (typeof refreshPhotos === 'function') refreshPhotos();
  if (typeof renderAchievementGallery === 'function') renderAchievementGallery();
  if (typeof checkAchievements === 'function') setTimeout(checkAchievements, 1000);

  if (typeof runScheduledBackupIfDue === "function") {
    Promise.resolve(runScheduledBackupIfDue()).then(result => {
      if (result?.ok) showToast("Scheduled browser snapshot saved", "info");
    });
  }

  if (typeof getDeadlineChallengeSnapshot === "function") {
    const deadlines = getDeadlineChallengeSnapshot(today(), { award: true });
    if (deadlines && Number(deadlines.awardedXP) > 0) {
      showToast("Deadline challenge XP +" + deadlines.awardedXP, "success");
    }
  }

  initReminderScheduler();

  if (typeof flushWebhookQueue === "function") {
    flushWebhookQueue();
  }
  window.addEventListener("online", () => {
    if (typeof flushWebhookQueue === "function") flushWebhookQueue();
  });

  setAppInteractionReady(true);

  // First-launch flow: welcome screen -> onboarding
  if (shouldShowWelcomeScreen()) {
    showWelcomeScreen();
    return;
  }

  setWelcomeUiState(false);

  // Backward-compatible onboarding check for users who skipped older flow
  if (typeof shouldShowOnboarding === 'function' && shouldShowOnboarding()) {
    setTimeout(() => showOnboardingWizard(), 250);
  }

  const requestedTab = tabFromHash(window.location.hash) || "today";
  activateMainTab(requestedTab, { scroll: false, updateHash: false });
  restoreUpdateRoute(requestedTab);
}

init();

// ========== PWA INSTALL + SERVICE WORKER UPDATES ==========
window._deferredInstallPrompt = null;
window._swRegistration = null;

function publishPwaInstallAvailability() {
  window.dispatchEvent(
    new CustomEvent("fitone:pwaInstallAvailability", {
      detail: { available: !!window._deferredInstallPrompt },
    })
  );
}

window.addEventListener("beforeinstallprompt", (event) => {
  if (settings.pwaInstallPromptEnabled === false) return;
  event.preventDefault();
  window._deferredInstallPrompt = event;
  publishPwaInstallAvailability();
});

window.addEventListener("appinstalled", () => {
  window._deferredInstallPrompt = null;
  publishPwaInstallAvailability();
  showToast("FitOne installed", "success");
});

window.promptPwaInstall = async function () {
  if (settings.pwaInstallPromptEnabled === false) {
    return { installed: false, disabled: true };
  }
  const promptEvent = window._deferredInstallPrompt;
  if (!promptEvent) return { installed: false, unavailable: true };

  promptEvent.prompt();
  const choice = await promptEvent.userChoice;
  const accepted = !!(choice && choice.outcome === "accepted");
  window._deferredInstallPrompt = null;
  publishPwaInstallAvailability();
  return {
    installed: accepted,
    dismissed: !accepted,
  };
};

// Store navigation only, never the contents of unfinished forms.
function restoreUpdateRoute(tab) {
  let route;
  try {
    route = JSON.parse(sessionStorage.getItem("ft_update_route") || "null");
    sessionStorage.removeItem("ft_update_route");
  } catch { return; }
  if (!route || route.tab !== tab || Number(document.documentElement.dataset.fitoneRelease) < route.release) return;
  const panel = $("panel-" + tab);
  if (route.subtab && panel?.querySelectorAll(".sub-tab").length &&
      [...panel.querySelectorAll(".sub-tab")].some(button => button.dataset.subtab === route.subtab)) {
    activatePanelSubTab(panel.id, route.subtab);
  }
  requestAnimationFrame(() => {
    window.scrollTo({top: Number(route.scroll) || 0, behavior: "instant"});
    const field = route.focus && $(route.focus);
    if (field?.getClientRects().length && !field.disabled) field.focus({preventScroll:true});
  });
}

const updateShellRelease = Number(document.documentElement.dataset.fitoneRelease);
let updateActivity = 0;
let updateIntent = null;
let updatePending = null;
let updateApplying = false;
let updateReloading = false;
let updateProbe = 0;
let updateAutoTried = false;
let updateRequestTimer;
let updateNoticeMessage = "";
let updateHydrated = false;
Promise.resolve(entityStoreReady).finally(() => { updateHydrated = true; });
for (const type of ["pointerdown", "keydown", "input", "change", "click"]) {
  document.addEventListener(type, () => { updateActivity++; }, true);
}

function updateBlockReason() {
  if (!updateHydrated || pendingEntityWrites > 0 ||
      (typeof savingWorkout !== "undefined" && savingWorkout) ||
      (typeof savingRepeatFood !== "undefined" && savingRepeatFood) ||
      (typeof _importBusy !== "undefined" && _importBusy) ||
      (typeof hevyImportBusy !== "undefined" && hevyImportBusy)) {
    return "A save or storage operation is in progress. Wait for it to finish.";
  }
  if (typeof readWorkoutDraft === "function" && readWorkoutDraft() ||
      $("log-workout")?.getClientRects().length && $("log-workout")?.classList.contains("active")) {
    return "Finish or discard the workout, then return to the update.";
  }
  if (document.querySelector(".confirm-overlay, dialog[open], #modalContainer > *, #postWorkoutOverlay:not(.hidden), #timerOverlay:not(.hidden)")) {
    return "Close the open dialog before applying the update.";
  }
  return "";
}

function askWorker(worker, message, timeout = 5000) {
  return new Promise(resolve => {
    if (!worker) return resolve(null);
    const channel = new MessageChannel();
    const done = result => { clearTimeout(timer); channel.port1.close(); resolve(result); };
    const timer = setTimeout(() => done(null), timeout);
    channel.port1.onmessage = event => done(event.data);
    try { worker.postMessage(message, [channel.port2]); } catch { done(null); }
  });
}

async function workerRelease(worker) {
  const value = await askWorker(worker, {type:"FITONE_RELEASE"});
  return /^fitone-v[0-9]+$/.test(value || "") ? Number(value.slice(8)) : 0;
}

function renderUpdateNotice(message) {
  const notice = $("appUpdateNotice");
  if (!notice) return;
  const visible = !!updatePending && !updateReloading;
  notice.classList.toggle("hidden", !visible);
  if (!visible) return;
  if (message !== undefined) updateNoticeMessage = message;
  $("appUpdateStatus").textContent = updateNoticeMessage || (updatePending.active
    ? "Update installed. Apply when your work is saved."
    : "An app update is ready. Apply when your work is saved.");
  $("applyAppUpdateBtn").disabled = updateApplying;
  $("applyAppUpdateBtn").textContent = updateApplying ? "Applying…" : "Apply update";
}

function reloadForUpdate(release) {
  if (updateReloading || !updateIntent || updateIntent.activity !== updateActivity || updateBlockReason()) return false;
  const panel = document.querySelector(".tab-panel.active");
  const tab = panel?.id.replace("panel-", "") || "today";
  const route = { release, tab, subtab:panel?.querySelector(".sub-panel.active")?.id,
    scroll:window.scrollY, focus:updateIntent.focus };
  try { sessionStorage.setItem("ft_update_route", JSON.stringify(route)); }
  catch { renderUpdateNotice("Save your work and close and reopen FitOne to apply the update."); return false; }
  updateReloading = true;
  updateIntent = null;
  clearTimeout(updateRequestTimer);
  renderUpdateNotice();
  window.location.reload();
  return true;
}

async function inspectUpdate() {
  const probe = ++updateProbe;
  const reg = window._swRegistration;
  const controller = navigator.serviceWorker.controller;
  const waiting = reg?.waiting;
  const [activeRelease, waitingRelease] = await Promise.all([workerRelease(controller), workerRelease(waiting)]);
  if (probe !== updateProbe || updateReloading) return;
  if (activeRelease > updateShellRelease) {
    const changed = !updatePending?.active || updatePending.release !== activeRelease;
    updatePending = {release:activeRelease, active:true};
    if (reloadForUpdate(activeRelease)) return;
    if (changed) updateNoticeMessage = updateBlockReason() || "Update installed. Save your work and apply it when ready.";
    updateIntent = null;
    updateApplying = false;
    clearTimeout(updateRequestTimer);
    renderUpdateNotice();
  } else if (waiting && waitingRelease > updateShellRelease) {
    const changed = updatePending?.release !== waitingRelease;
    updatePending = {release:waitingRelease, worker:waiting};
    if (changed) { updateAutoTried = false; updateNoticeMessage = ""; }
    renderUpdateNotice();
    // Opt-in automatic apply is intentionally conservative: once the user
    // has interacted, only an explicit confirmation may discard form state.
    if (!updateAutoTried && settings.pwaUpdateAutoApply && updateActivity === 0 && !updateBlockReason()) {
      updateAutoTried = true;
      void applyPendingUpdate(false);
    }
  } else if (activeRelease === updateShellRelease && !waiting && !updateApplying) {
    updatePending = null;
    renderUpdateNotice();
  }
}

async function applyPendingUpdate(manual, focus) {
  if (updateApplying || updateReloading || !updatePending) return;
  const blocked = updateBlockReason();
  if (blocked) { renderUpdateNotice(blocked); showToast(blocked, "warning"); return; }
  if (!manual && updateActivity !== 0) return;
  const intent = {activity:updateActivity, focus};
  updateIntent = intent;
  const pending = updatePending;
  if (pending.active) {
    if (!reloadForUpdate(pending.release)) updateIntent = null;
    return;
  }
  updateApplying = true;
  renderUpdateNotice("");
  const result = await askWorker(pending.worker, {type:"FITONE_APPLY_UPDATE", shell:updateShellRelease});
  if (updateReloading || updateIntent !== intent) return;
  if (!result?.accepted) {
    updateIntent = null;
    updateApplying = false;
    renderUpdateNotice(result?.reason === "other-tabs"
      ? "Close other FitOne tabs, then apply the update here."
      : "Save your work and close and reopen FitOne to apply the update.");
    return;
  }
  // Some browsers acknowledge skipWaiting before actually activating. A
  // bounded retry is safe only while the original consent still holds.
  const finishWaiting = () => {
    updateApplying = false;
    updateIntent = null;
    renderUpdateNotice("Update pending. Try again or save your work and close and reopen FitOne.");
    void inspectUpdate();
  };
  updateRequestTimer = setTimeout(async () => {
    if (updateReloading || updateIntent !== intent) return;
    if (updateActivity !== intent.activity || updateBlockReason() ||
        window._swRegistration?.waiting !== pending.worker) {
      finishWaiting();
      return;
    }
    const retry = await askWorker(pending.worker, {type:"FITONE_APPLY_UPDATE", shell:updateShellRelease});
    if (updateReloading || updateIntent !== intent) return;
    if (!retry?.accepted) {
      finishWaiting();
      return;
    }
    updateRequestTimer = setTimeout(finishWaiting, 8000);
    void inspectUpdate();
  }, 4200);
  void inspectUpdate();
}

$("applyAppUpdateBtn")?.addEventListener("click", () => {
  if (!updatePending || updateApplying) return;
  const blocked = updateBlockReason();
  if (blocked) { renderUpdateNotice(blocked); showToast(blocked, "warning"); return; }
  const focus = document.activeElement?.id;
  showConfirmModal("Apply app update", "FitOne will reload. Save or cancel any unfinished forms first. Confirm only if you are ready to leave any unsaved input behind.", () => {
    void applyPendingUpdate(true, focus === "applyAppUpdateBtn" ? null : focus);
  });
});

window.checkForAppUpdate = async function () {
  const reg = window._swRegistration;
  if (!reg) return {updated:false, reason:"no-registration"};
  await inspectUpdate();
  if (updatePending) return {updated:true};
  try { await reg.update(); } catch { return {updated:false, reason:"unavailable"}; }
  await inspectUpdate();
  return {updated:!!updatePending, checking:!!reg.installing};
};

function bindServiceWorkerUpdateLifecycle(registration) {
  function watch(worker) {
    if (!worker) return;
    worker.addEventListener("statechange", () => { void inspectUpdate(); });
  }
  watch(registration.installing);
  watch(registration.waiting);
  registration.addEventListener("updatefound", () => watch(registration.installing));
  void inspectUpdate();
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (event) => {
    const data = event && event.data ? event.data : {};
    if (data.type !== "OPEN_ROUTE") return;
    const route = String(data.route || "#today");
    const tab = tabFromHash(route);
    if (tab) {
      activateMainTab(tab);
      return;
    }
    window.location.hash = route;
  });

  window.addEventListener("load", () => {
    const swUrl = new URL("./sw.js", window.location.href);
    const swScope = new URL("./", window.location.href).pathname;

    navigator.serviceWorker
      .register(swUrl.pathname, { scope: swScope })
      .then((reg) => {
        window._swRegistration = reg;
        bindServiceWorkerUpdateLifecycle(reg);
      })
      .catch((err) => {
        console.error("FitOne service worker registration failed", err);
      });
  });

  navigator.serviceWorker.addEventListener("controllerchange", () => { void inspectUpdate(); });
  window.addEventListener("pageshow", () => { void inspectUpdate(); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void inspectUpdate();
  });
}
