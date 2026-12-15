// Hevy's Workouts export describes completed sets, not planned/aggregate sets.
const HevyCsv = (() => {
  const MAX_BYTES = 10 * 1024 * 1024;
  const MAX_ROWS = 50000;
  const REQUIRED = ["title", "start_time", "exercise_title", "set_index", "set_type"];
  const METRICS = ["weight_kg", "weight_lbs", "distance_km", "distance_miles", "duration_seconds", "reps", "rpe"];
  const COLUMNS = new Set([...REQUIRED, ...METRICS, "end_time", "description", "exercise_notes", "superset_id"]);
  const TYPES = new Set(["normal", "warmup", "dropset", "failure"]);
  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

  function csv(text) {
    if (typeof text !== "string" || new TextEncoder().encode(text).length > MAX_BYTES) {
      throw new Error("Choose a Hevy workout CSV of 10 MiB or less.");
    }
    if (text.includes("\uFFFD") || text.includes("\0")) throw new Error("Use a UTF-8 Hevy export.");
    text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const records = [];
    let fields = [], field = "", state = "start", line = 1, first = 1;
    const pushField = () => { fields.push(field); field = ""; state = "start"; };
    for (let i = 0; i <= text.length; i++) {
      const ch = text[i];
      if (state === "quoted") {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else state = "closed";
        } else if (ch === undefined) {
          throw new Error("Unclosed quoted field at line " + first + ".");
        } else {
          field += ch;
          if (ch === "\n") line++;
        }
      } else if (ch === "," || ch === "\n" || ch === undefined) {
        pushField();
        if (ch !== ",") {
          if (fields.some(value => value.trim())) records.push({ line: first, fields });
          if (records.length > MAX_ROWS + 1) throw new Error("The export exceeds 50,000 rows.");
          fields = [];
          first = ++line;
        }
      } else if (state === "start" && ch === '"') {
        state = "quoted";
      } else if (state === "closed" || ch === '"') {
        throw new Error("Unexpected quote or text after a quoted field at line " + line + ".");
      } else {
        field += ch;
        state = "bare";
      }
    }
    return records;
  }

  function parseTime(input) {
    const raw = input.trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/.exec(raw);
    const dayFirst = /^(\d{1,2}) ([a-z]{3}) (\d{4}), (\d{1,2}):(\d{2})(?::(\d{2}))?$/i.exec(raw);
    const us = /^([a-z]{3}) (\d{1,2}), (\d{4}), (\d{1,2}):(\d{2})(?::(\d{2}))? (AM|PM)$/i.exec(raw);
    if (!iso && !dayFirst && !us) throw new Error("Unsupported workout time. Use the original English export or explicit ISO time.");
    const named = dayFirst || us;
    let year, month, day, hour, minute, second, offset = null;
    if (iso) {
      [, year, month, day, hour, minute, second = 0, offset = null] = iso;
    } else {
      year = named[3]; month = MONTHS.indexOf(named[dayFirst ? 2 : 1].toLowerCase()) + 1;
      day = named[dayFirst ? 1 : 2]; hour = named[4]; minute = named[5]; second = named[6] || 0;
      if (us) {
        if (+hour < 1 || +hour > 12) throw new Error("Invalid 12-hour clock time.");
        hour = +hour % 12 + (us[7].toUpperCase() === "PM" ? 12 : 0);
      }
    }
    const values = [year, month, day, hour, minute, second].map(Number);
    const [y, m, d, h, min, sec] = values;
    const wall = Date.UTC(y, m - 1, d, h, min, sec);
    const date = new Date(wall);
    if (y < 1000 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 ||
      date.getUTCDate() !== d || h > 23 || min > 59 || sec > 59) throw new Error("Invalid calendar date or time.");
    let offsetMinutes = null;
    if (offset) {
      const hh = offset === "Z" ? 0 : Number(offset.slice(1, 3));
      const mm = offset === "Z" ? 0 : Number(offset.slice(4));
      if (hh > 23 || mm > 59) throw new Error("Invalid UTC offset.");
      offsetMinutes = (hh * 60 + mm) * (offset.startsWith("-") ? -1 : 1) || 0;
    }
    return { wall, offsetMinutes, local: date.toISOString().slice(0, 19) };
  }

  function makeFormatter(zone) {
    return zone ? new Intl.DateTimeFormat("en-GB", {
      timeZone: zone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric",
      minute: "numeric", second: "numeric", hourCycle: "h23",
    }) : null;
  }

  function resolveTime(time, formatter) {
    if (time.offsetMinutes !== null) return time.wall - time.offsetMinutes * 60000;
    if (!formatter) throw new Error("Confirm the source timezone for times without an offset.");
    const wallAt = instant => {
      const parts = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
      return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    };
    const offsets = new Set();
    for (let hours = -36; hours <= 36; hours += 6) {
      const instant = time.wall + hours * 3600000;
      offsets.add(wallAt(instant) - instant);
    }
    const matches = [...offsets].map(offset => time.wall - offset).filter(instant => wallAt(instant) === time.wall);
    if (matches.length !== 1) throw new Error("Ambiguous or nonexistent local time. Provide an explicit UTC offset.");
    return matches[0];
  }

  function numeric(raw, name, { integer = false, min = 0, max = 1e9 } = {}) {
    const text = (raw || "").trim();
    if (!text) return null;
    const value = Number(text);
    if (!/^\d+(?:\.\d+)?$/.test(text) || !Number.isFinite(value) ||
      value < min || value > max || (integer && !Number.isSafeInteger(value))) {
      throw new Error("Invalid " + name + ".");
    }
    return value;
  }

  function bounded(value, name, limit) {
    if (value.length > limit) throw new Error(name + " exceeds " + limit + " characters.");
    return value;
  }

  async function fingerprint(source) {
    const bytes = new TextEncoder().encode(JSON.stringify(source));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
  }

  // Match a complete recurrence of structured blocks, including set positions.
  // Equal loads at new positions and an isolated repeated exercise are valid.
  function repeatsWholeSession(blocks) {
    if (blocks.length < 2) return false;
    const exactPeriod = repeatedPeriod(blocks.map(block => JSON.stringify(block)));
    if (exactPeriod) return true;
    // A global set index recycling an entire exercise sequence is ambiguous
    // even if the second copy's measurements changed.
    const period = repeatedPeriod(blocks.map(block => JSON.stringify([block.name, block.sets.map(set => set[0])])));
    return period > 1 && blocks.slice(1, period).every((block, i) =>
      block.sets[0][0] > blocks[i].sets.at(-1)[0]);
  }

  function repeatedPeriod(signatures) {
    const prefix = new Uint32Array(signatures.length);
    for (let i = 1; i < signatures.length; i++) {
      let matched = prefix[i - 1];
      while (matched && signatures[matched] !== signatures[i]) matched = prefix[matched - 1];
      if (signatures[matched] === signatures[i]) matched++;
      prefix[i] = matched;
    }
    const length = signatures.length - prefix[signatures.length - 1];
    return length < signatures.length && signatures.length % length === 0 ? length : 0;
  }

  async function buildRecord(source, zone, timestamp, end) {
    const digest = await fingerprint(source);
    const id = "import-hevy-v1-" + digest;
    const exercises = source.blocks.map((block, blockIndex) => ({
      name: block.name, notes: block.notes, supersetId: block.superset,
      isAssistedBodyweight: ["Pull Up (Assisted)", "Pull Up (Assisted; Machine)", "Dip (Assisted)"].includes(block.name),
      sets: block.sets.map(([sourceIndex, type, weight, reps, distance, durationSeconds, rpe], setIndex) => ({
        id: id + ":" + blockIndex + ":" + setIndex, sourceIndex, type,
        weight: weight === null ? null : weight * (source.weightUnit === "lbs" ? 0.45359237 : 1),
        reps, rpe, distanceKm: distance === null ? null : distance * (source.distanceUnit === "mi" ? 1.609344 : 1),
        durationSeconds,
      })),
    }));
    return {
      id, timestamp, date: source.start.slice(0, 10), name: source.title, type: "other",
      duration: end === null ? null : (end - timestamp) / 60000, weightUnit: "kg",
      notes: source.notes, exercises, importSource: { kind: "hevy-csv", version: 1, fingerprint: digest,
        sessionKey: JSON.stringify([source.start, source.startOffset, source.title]), zone: zone || null, endTimestamp: end, source },
    };
  }

  async function parse(text, { zone = "" } = {}) {
    const rows = csv(text);
    const header = rows.shift();
    const headers = header?.fields.map(field => field.trim().toLowerCase()) || [];
    if (new Set(headers).size !== headers.length || headers.includes("") ||
      REQUIRED.some(field => !headers.includes(field)) || !METRICS.some(field => headers.includes(field))) {
      throw new Error("Expected a Hevy Workouts CSV with unique workout, exercise, set and measurement columns.");
    }
    if (!rows.length) throw new Error("The Hevy export has no sets.");
    for (const [metric, imperial] of [["weight_kg", "weight_lbs"], ["distance_km", "distance_miles"]]) {
      if (headers.includes(metric) && headers.includes(imperial)) throw new Error("Use one unit column for each measurement.");
    }
    const weightUnit = headers.includes("weight_lbs") ? "lbs" : headers.includes("weight_kg") ? "kg" : null;
    const distanceUnit = headers.includes("distance_miles") ? "mi" : headers.includes("distance_km") ? "km" : null;
    const formatter = makeFormatter(zone);
    const groups = new Map();
    let lastKey;
    for (const { line, fields } of rows) {
      const value = name => fields[headers.indexOf(name)] ?? "";
      const title = value("title");
      if (!title.trim()) throw new Error("Line " + line + " has no workout title. Its session cannot be identified.");
      let start;
      try { start = parseTime(value("start_time")); }
      catch (error) { throw new Error("Line " + line + " cannot be assigned to a workout. " + error.message); }
      const key = JSON.stringify([start.local, start.offsetMinutes, title]);
      if (!groups.has(key)) groups.set(key, { key, title, start, rows: [], errors: [] });
      const group = groups.get(key);
      if (group.rows.length && key !== lastKey) group.errors.push({ line, reason: "Interleaved rows make this workout ambiguous." });
      lastKey = key;
      group.rows.push(line);
      try {
        if (fields.length !== headers.length) throw new Error("Wrong number of columns.");
        bounded(title, "Workout title", 300);
        const end = value("end_time").trim() ? parseTime(value("end_time")) : null;
        const notes = bounded(value("description"), "Workout notes", 16384);
        if (!group.blocks) { group.blocks = []; group.end = end; group.notes = notes; }
        else if (JSON.stringify(group.end) !== JSON.stringify(end) || group.notes !== notes) {
          throw new Error("This workout has inconsistent end times or notes.");
        }
        const name = bounded(value("exercise_title"), "Exercise title", 300);
        if (!name.trim()) throw new Error("Missing exercise title.");
        const index = numeric(value("set_index"), "set index", { integer: true });
        if (index === null) throw new Error("Missing set index.");
        const type = value("set_type").trim();
        if (!TYPES.has(type)) throw new Error("Unsupported set type.");
        const weight = numeric(value(weightUnit === "lbs" ? "weight_lbs" : "weight_kg"), "weight");
        const distance = numeric(value(distanceUnit === "mi" ? "distance_miles" : "distance_km"), "distance");
        const reps = numeric(value("reps"), "reps", { integer: true });
        const seconds = numeric(value("duration_seconds"), "duration");
        const rpe = numeric(value("rpe"), "RPE", { min: 6, max: 10 });
        if (!(reps > 0 || seconds > 0 || distance > 0)) throw new Error("No completed reps, duration or distance.");
        const exerciseNotes = bounded(value("exercise_notes"), "Exercise notes", 16384);
        const superset = numeric(value("superset_id"), "superset ID", { integer: true });
        let block = group.blocks.at(-1);
        const previous = block?.sets.at(-1)?.[0];
        if (!block || block.name !== name || (index === 0 && previous > 0)) {
          block = { name, notes: exerciseNotes, superset, sets: [] };
          group.blocks.push(block);
        } else {
          if (index <= previous) throw new Error("Duplicate or ambiguous set index.");
          if (block.notes !== exerciseNotes || block.superset !== superset) throw new Error("Inconsistent exercise notes or superset ID.");
        }
        block.sets.push([index, type, weight, reps, distance, seconds, rpe]);
      } catch (error) { group.errors.push({ line, reason: error.message }); }
    }

    const candidates = [], invalid = [];
    await Promise.all([...groups.values()].map(async group => {
      try {
        if (group.errors.length) return;
        const timestamp = resolveTime(group.start, formatter);
        const end = group.end ? resolveTime(group.end, formatter) : null;
        if (end !== null && end < timestamp) throw new Error("Workout end precedes its start.");
        const source = {
          title: group.title, start: group.start.local, startOffset: group.start.offsetMinutes,
          end: group.end?.local ?? null, endOffset: group.end?.offsetMinutes ?? null,
          notes: group.notes, weightUnit, distanceUnit, blocks: group.blocks,
        };
        if (repeatsWholeSession(source.blocks)) {
          throw new Error("Repeated session blocks are ambiguous. Review the original Hevy export before importing this workout.");
        }
        group.record = await buildRecord(source, zone, timestamp, end);
      } catch (error) { group.errors.push({ line: group.rows[0], reason: error.message }); }
    }));
    for (const group of groups.values()) {
      if (group.record) candidates.push(group.record);
      else invalid.push({ title: group.title, rows: group.rows.length, errors: group.errors });
    }
    return { candidates, invalid, rowCount: rows.length, skippedColumns: headers.filter(name => !COLUMNS.has(name)) };
  }

  function classify(candidates, existing, allowSeparate = new Set()) {
    const ids = new Map(existing.map(record => [record.id, record]));
    const hevyKeys = new Set(existing.filter(isHevy).map(record => record.importSource.sessionKey));
    const result = { ready: [], duplicates: [], possible: [], conflicts: [] };
    for (const record of candidates) {
      const present = ids.get(record.id);
      if (present) {
        const same = isHevy(present) && present.importSource.fingerprint === record.importSource.fingerprint &&
          JSON.stringify(present.importSource.source) === JSON.stringify(record.importSource.source);
        result[same ? "duplicates" : "conflicts"].push(record);
      } else if (hevyKeys.has(record.importSource.sessionKey) && !allowSeparate.has(record.id)) {
        result.possible.push(record);
      } else {
        result.ready.push(record);
        ids.set(record.id, record);
        hevyKeys.add(record.importSource.sessionKey);
      }
    }
    return result;
  }

  function isHevy(record) {
    return record?.importSource?.kind === "hevy-csv" && record.importSource.version === 1;
  }

  async function rebuildBackup(record) {
    const provenance = record?.importSource;
    const source = provenance?.source;
    const invalid = () => { throw new Error("Invalid Hevy workout backup."); };
    if (!isHevy(record) || !source || !Array.isArray(source.blocks) ||
        !source.blocks.length || source.blocks.length > MAX_ROWS) invalid();

    // The CSV cap applies to an external file. Here the source is already
    // structured, so bound its fields, total text, and number of sets directly.
    let textLength = 0, setCount = 0;
    const text = (value, limit, required = false) => {
      if (typeof value !== "string" || value.length > limit ||
          /[\u0000\uFFFD\r]/.test(value) || (required && !value.trim())) invalid();
      textLength += value.length;
      if (textLength > MAX_BYTES) invalid();
      return value;
    };
    const measure = (value, integer = false, min = 0, max = 1e9) => {
      if (value === null) return null;
      if (!Number.isFinite(value) || value < min || value > max ||
          (integer && !Number.isSafeInteger(value))) invalid();
      return value;
    };
    const time = (local, offset) => {
      const parsed = parseTime(text(local, 19, true));
      if (parsed.local !== local || (offset !== null &&
          (!Number.isInteger(offset) || Math.abs(offset) > 1439))) invalid();
      return { ...parsed, offsetMinutes: offset };
    };
    const title = text(source.title, 300, true);
    const start = time(source.start, source.startOffset);
    const end = source.end === null && source.endOffset === null ? null : time(source.end, source.endOffset);
    const notes = text(source.notes, 16384);
    const { weightUnit, distanceUnit } = source;
    if (![null, "kg", "lbs"].includes(weightUnit) || ![null, "km", "mi"].includes(distanceUnit)) invalid();
    const zone = provenance.zone === null ? null : text(provenance.zone, 255, true);
    const formatter = makeFormatter(zone);
    const timestamp = resolveTime(start, formatter);
    const endTimestamp = end ? resolveTime(end, formatter) : null;
    if (endTimestamp !== null && endTimestamp < timestamp) invalid();

    const blocks = source.blocks.map(block => {
      if (!block || !Array.isArray(block.sets) || !block.sets.length) invalid();
      setCount += block.sets.length;
      if (setCount > MAX_ROWS) invalid();
      const name = text(block.name, 300, true);
      const blockNotes = text(block.notes, 16384);
      const superset = measure(block.superset, true);
      let previous = -1;
      const sets = block.sets.map(set => {
        if (!Array.isArray(set) || set.length !== 7) invalid();
        const [index, type, weight, reps, distance, seconds, rpe] = set;
        if (measure(index, true) === null || index <= previous || !TYPES.has(type) ||
            (!weightUnit && weight !== null) || (!distanceUnit && distance !== null)) invalid();
        previous = index;
        if (!(measure(reps, true) > 0 || measure(seconds) > 0 || measure(distance) > 0)) invalid();
        return [index, type, measure(weight), measure(reps, true), measure(distance), measure(seconds), measure(rpe, false, 6, 10)];
      });
      return { name, notes: blockNotes, superset, sets };
    });
    return buildRecord({
      title, start: start.local, startOffset: start.offsetMinutes,
      end: end?.local ?? null, endOffset: end?.offsetMinutes ?? null,
      notes, weightUnit, distanceUnit, blocks,
    }, zone, timestamp, endTimestamp);
  }

  function knownExternalLoad(exercise) {
    return ["Barbell Bench Press", "Bench Press (Barbell)", "Leg Press (Machine)",
      "Crunch (Weighted)", "Seated Shoulder Press (Machine)"].includes(exercise.name);
  }

  function volumeKg(workout) {
    return workout.exercises.filter(knownExternalLoad).reduce((sum, exercise) =>
      sum + exercise.sets.reduce((volume, set) => volume + (set.weight ?? 0) * (set.reps ?? 0), 0), 0);
  }

  function isReservedId(id) {
    return typeof id === "string" && /^import-hevy-v1-[0-9a-f]{64}$/.test(id);
  }

  return { runtimeRevision: 2, parse, classify, isHevy, isReservedId, rebuildBackup, volumeKg, MAX_BYTES };
})();
