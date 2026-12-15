let hevyImportBusy = false;

// Dedicated append-only route. Generic import/Replace never handles a Hevy file.
function initHevyImport() {
  const panel = $("hevyImport");
  if (!panel) return;
  const file = $("hevyImportFile");
  const zone = $("hevyImportZone");
  const summary = $("hevyImportSummary");
  const confirm = $("hevyImportConfirm");
  const previewButton = $("hevyImportPreview");
  const cases = $("hevyImportCases");
  let generation = 0, selected = null, preview = null, busy = false;
  const separate = new Set();
  zone.placeholder = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London";

  function clearPreview() {
    generation++;
    preview = null;
    confirm.disabled = true;
    cases.replaceChildren();
  }

  const describe = text => {
    const line = document.createElement("p");
    line.textContent = text;
    cases.append(line);
  };

  async function prepare() {
    clearPreview();
    const token = generation;
    if (!selected) return;
    summary.textContent = "Preparing Hevy preview…";
    try {
      requireHevyRuntime();
      if (selected.size > HevyCsv.MAX_BYTES) throw new Error("Choose a Hevy workout CSV of 10 MiB or less.");
      const parsed = await HevyCsv.parse(new TextDecoder("utf-8", { fatal: true }).decode(await selected.arrayBuffer()), {
        zone: zone.value.trim(),
      });
      const guard = { scope: [KEYS.workouts] };
      const before = await transactImportRecords([KEYS.workouts], current => current[KEYS.workouts], {
        undoGuard: guard, requireCompleteWorkout: true,
      });
      if (token !== generation) return;
      const plan = HevyCsv.classify(parsed.candidates, before, separate);
      preview = freezeImportPlan({ before, guard, plan, token });
      const count = plan.ready.reduce((sum, item) => sum + item.exercises.reduce((n, ex) => n + ex.sets.length, 0), 0);
      summary.textContent = plan.ready.length + " workouts and " + count + " sets to import. " +
        plan.duplicates.length + " exact duplicates, " + plan.possible.length + " possible matches, " +
        plan.conflicts.length + " ID conflicts, " + parsed.invalid.length + " invalid workouts. " + parsed.rowCount + " source rows.";
      if (parsed.skippedColumns.length) describe("Skipped columns: " + parsed.skippedColumns.join(", "));
      for (const record of plan.ready.slice(0, 8)) {
        describe(record.name + " · " + record.importSource.source.start + " · " +
          (record.importSource.source.startOffset === null ? record.importSource.zone : "source offset") + " · " +
          record.exercises.length + " exercises");
        const exercise = record.importSource.source.blocks[0];
        const measurements = exercise.sets.slice(0, 4).map(([, type, weight, reps, distance, seconds, rpe]) =>
          [type, weight == null ? "" : weight + " " + record.importSource.source.weightUnit,
            reps == null ? "" : reps + " reps", distance == null ? "" : distance + " " + record.importSource.source.distanceUnit,
            seconds == null ? "" : seconds + " s", rpe == null ? "" : "RPE " + rpe].filter(Boolean).join(" · "));
        describe(exercise.name + ": " + measurements.join(" / "));

      }
      for (const { title, errors } of parsed.invalid.slice(0, 8)) {
        describe(title + " · line " + errors[0].line + " · " + errors[0].reason);
      }
      for (const record of [...plan.possible, ...plan.ready.filter(item => separate.has(item.id))].slice(0, 20)) {
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = separate.has(record.id);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) separate.add(record.id);
          else separate.delete(record.id);
          void prepare();
        });
        label.append(checkbox, " Import as separate workout: " + record.name + " · " + record.date);
        cases.append(label);
      }
      confirm.disabled = !plan.ready.length || busy;
    } catch (error) {
      if (token === generation) summary.textContent = error.message;
    }
  }

  $("hevyImportChoose").addEventListener("click", () => file.click());
  file.addEventListener("change", () => {
    selected = file.files[0] || null;
    file.value = "";
    separate.clear();
    clearPreview();
    summary.textContent = selected ? "Enter the source timezone for offset-free times, then preview." : "";
  });
  zone.addEventListener("input", clearPreview);
  previewButton.addEventListener("click", () => void prepare());
  $("hevyImportCancel").addEventListener("click", () => {
    selected = null;
    separate.clear();
    clearPreview();
    summary.textContent = "Hevy preview cleared.";
  });
  confirm.addEventListener("click", async () => {
    if (busy || !preview?.plan.ready.length) return;
    const approved = preview;
    busy = hevyImportBusy = true;
    confirm.disabled = true;
    try {
      await requireHevyCompatibleTabs();
      await transactImportRecords([KEYS.workouts], current => {
        if (approved.token !== generation || !sameImportRecords(current[KEYS.workouts], approved.before)) {
          throw new Error("Workouts changed. Preview the Hevy file again.");
        }
        current[KEYS.workouts] = current[KEYS.workouts].concat(approved.plan.ready);
      }, { undoGuard: { ...approved.guard }, requireCompleteWorkout: true });
      clearPreview();
      selected = null;
      summary.textContent = "Imported " + approved.plan.ready.length + " workouts. Find the individual sets in Workout history.";
      refreshWorkoutHistory();
      refreshToday();
    } catch (error) {
      clearPreview();
      summary.textContent = "Hevy import was not saved. " + error.message;
    } finally {
      busy = hevyImportBusy = false;
      if (preview) confirm.disabled = !preview.plan.ready.length;
    }
  });
}

if (typeof navigator !== "undefined" && navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener("message", event => {
    if (event.data?.type === "FITONE_HEVY_CAPABILITY") {
      event.ports[0]?.postMessage({ hevyHistory: hevyRuntimeReady() ? 1 : 0, hevyRuntime: HEVY_IMPORT_VIEW_REVISION });
    }
  });
}

async function requireHevyCompatibleTabs() {
  requireHevyRuntime();
  const controller = navigator.serviceWorker?.controller;
  const compatible = controller && await new Promise(resolve => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => { channel.port1.close(); resolve(false); }, 3000);
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(data?.compatible === true && data?.hevyRuntime === HEVY_RUNTIME_REVISION);
    };
    controller.postMessage({ type: "FITONE_HEVY_CHECK", hevyRuntime: HEVY_RUNTIME_REVISION }, [channel.port2]);
  });
  if (!compatible || controller !== navigator.serviceWorker.controller) {
    throw new Error("Reopen FitOne and close or reload older FitOne tabs before importing Hevy history.");
  }
}

// Advertise only after the view script and capability handler are installed.
const HEVY_IMPORT_VIEW_REVISION = 2;
