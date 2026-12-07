// ========== ACTIVITY FEED VIEW (W11) ==========
// Personal timeline overlay composed from local logs.

(function () {
  function toTs(item) {
    const ts = Number(item && item.timestamp) || Number(item && item.ts) || 0;
    if (ts > 0) return ts;
    if (item && item.date) {
      const d = new Date(item.date + "T00:00:00");
      return d.getTime();
    }
    return Date.now();
  }

  function timeAgo(ts) {
    const diff = Math.max(0, Date.now() - ts);
    const min = Math.floor(diff / 60000);
    if (min < 1) return "just now";
    if (min < 60) return min + "m ago";
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr + "h ago";
    const days = Math.floor(hr / 24);
    if (days < 30) return days + "d ago";
    const months = Math.floor(days / 30);
    return months + "mo ago";
  }

  function renderStatPill(value) {
    return '<span class="activity-feed-pill">' + esc(value || "") + '</span>';
  }

  function renderFeedSummary(items) {
    if (!items.length) return "";
    const workouts = items.filter(function (item) { return item.type === "workout"; }).length;
    const prs = items.filter(function (item) { return item.type === "pr"; }).length;
    const milestones = items.filter(function (item) {
      return item.type === "achievement" || item.type === "streak";
    }).length;
    const latest = items[0];

    return (
      '<section class="activity-feed-hero">' +
      '<div class="activity-feed-hero-kicker">Latest pulse ' + esc(timeAgo(toTs(latest))) + '</div>' +
      '<div class="activity-feed-hero-title">Momentum across training, recovery, and milestones.</div>' +
      '<div class="activity-feed-hero-stats">' +
      '<div class="activity-feed-hero-stat"><span class="value">' + workouts + '</span><span class="label">Sessions</span></div>' +
      '<div class="activity-feed-hero-stat"><span class="value">' + prs + '</span><span class="label">PRs</span></div>' +
      '<div class="activity-feed-hero-stat"><span class="value">' + milestones + '</span><span class="label">Milestones</span></div>' +
      '</div>' +
      '</section>'
    );
  }

  function renderActivityCard(item) {
    const type = String(item.type || "other");
    const tone = String(item.tone || "neutral").replace(/[^a-z0-9-]/gi, "").toLowerCase();
    const title = esc(item.title || "Activity");
    const context = esc(item.context || "FitOne");
    const subtitle = esc(item.subtitle || "");
    const badge = item.badge ? '<span class="activity-feed-badge">' + esc(item.badge) + "</span>" : "";
    const hot = item.hot ? '<span class="activity-feed-hot">Personal Best!</span>' : "";
    const stats = Array.isArray(item.kpis) && item.kpis.length
      ? '<div class="activity-feed-stats">' + item.kpis.map(renderStatPill).join("") + '</div>'
      : "";
    const action = item.actionLabel
      ? '<div class="activity-feed-action-hint">' + esc(item.actionLabel) + ' <span aria-hidden="true">→</span></div>'
      : "";

    return (
      '<button class="activity-feed-card is-' + tone + '" data-af-type="' + esc(type) + '" data-af-id="' + escAttr(JSON.stringify(item.id ?? null)) + '" data-af-exercise="' + esc(item.exercise || "") + '">' +
      '<div class="activity-feed-card-top">' +
      '<div class="activity-feed-icon">' + symbolIcon(item.icon || "notifications") + '</div>' +
      '<div class="activity-feed-meta">' +
      '<div class="activity-feed-title-row"><div class="activity-feed-title">' + title + '</div>' + badge + '</div>' +
      '<div class="activity-feed-sub">' + esc(timeAgo(toTs(item))) + ' • ' + context + '</div>' +
      '</div>' +
      '</div>' +
      '<div class="activity-feed-copy">' + subtitle + '</div>' +
      stats +
      hot +
      action +
      '</button>'
    );
  }

  function renderFeed(items) {
    if (!items.length) {
      return '<div class="deep-dive-empty">No activity yet. Log workouts, nutrition, and body metrics to build your timeline.</div>';
    }
    return renderFeedSummary(items) + '<div class="activity-feed-list">' + items.map(renderActivityCard).join("") + "</div>";
  }

  function navigateToSubTab(tabId, subTabSelector, subPanelId) {
    if (typeof activateMainTab === "function") activateMainTab(tabId);
    const sub = document.querySelector(subTabSelector);
    if (sub) sub.click();
    if (subPanelId) {
      const panel = document.getElementById(subPanelId);
      if (panel) panel.classList.add("active");
    }
  }

  function handleCardClick(card) {
    const type = card.getAttribute("data-af-type") || "";
    const id = JSON.parse(card.getAttribute("data-af-id"));
    const exercise = card.getAttribute("data-af-exercise") || "";

    if (type === "pr") {
      if (typeof showDeepDiveModal === "function" && exercise) {
        showDeepDiveModal(exercise);
        return;
      }
      if (typeof showExerciseDetailModal === "function" && exercise) {
        showExerciseDetailModal(exercise);
        return;
      }
    }

    if (type === "workout") {
      if (typeof showWorkoutDetailView === "function") {
        showWorkoutDetailView(id);
        return;
      }
      navigateToSubTab("log", '[data-subtab="log-workout"]', "log-workout");
      showToast("Workout detail is coming next. Opened your workout log.", "info");
      closeModal();
      return;
    }

    if (type === "food") {
      navigateToSubTab("log", '[data-subtab="log-food"]', "log-food");
      closeModal();
      return;
    }

    if (type === "body") {
      navigateToSubTab("log", '[data-subtab="log-body"]', "log-body");
      closeModal();
      return;
    }

    if (type === "achievement" || type === "streak") {
      if (typeof activateMainTab === "function") activateMainTab("settings");
      closeModal();
      return;
    }

    closeModal();
  }

  window.showActivityFeedModal = function () {
    const items = typeof getRecentActivity === "function" ? getRecentActivity(80) : [];

    const html =
      '<div class="activity-feed-overlay" id="activityFeedOverlay">' +
      '<section class="activity-feed-panel" role="dialog" aria-label="Activity Feed">' +
      '<header class="activity-feed-header">' +
      '<button class="activity-feed-back" id="activityFeedBack" aria-label="Back"><svg class="app-icon" aria-hidden="true" focusable="false"><use href="assets/ui-icons.svg#arrow_back"></use></svg></button>' +
      '<div>' +
      '<div class="activity-feed-kicker">ALL PERFORMANCE ALERTS AND ACTIVITY</div>' +
      '<h2>Activity Feed</h2>' +
      '</div>' +
      '</header>' +
      '<div class="activity-feed-body">' + renderFeed(items) + '</div>' +
      '</section>' +
      '</div>';

    const modal = $("modalContainer");
    if (!modal) return;
    modal.innerHTML = html;

    const overlay = $("activityFeedOverlay");
    const back = $("activityFeedBack");
    if (back) back.addEventListener("click", closeModal);
    if (overlay) {
      overlay.addEventListener("click", function (e) {
        if (e.target === overlay) closeModal();
      });
    }

    document.querySelectorAll(".activity-feed-card").forEach(function (card) {
      card.addEventListener("click", function () {
        handleCardClick(card);
      });
    });
  };
})();
