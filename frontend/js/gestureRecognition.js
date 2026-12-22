/* =============================================================
   EchoHand — Dataset-Derived Gesture Recognizer
   gestureRecognition.js

   Approach: robust, variance-scaled prototypes over 4 working sensors.
   Prototype medians and per-sensor spreads are loaded from the new,
   glove-specific gesture_dataset_live.csv when it is available.

   Only Thumb / Index / Middle / Ring are used; the broken
   Little-finger sensor is intentionally excluded everywhere.

   How it plugs in:
     - window.EchoHandRecognizer.classify(rawObj)
         rawObj = { thumb, index, middle, ring }  (raw ADC ints)
         returns label string or null

   glove.js calls this inside processReading() in place of its
   own classify().
   ============================================================= */

(function () {
  'use strict';

  // All readings and collected CSV values use this common scale.
  const ADC_CEIL = 1000;

  // These examples keep demo mode working until a live glove CSV is collected.
  const EXAMPLE_PROTOTYPES = {
    'HELLO':     { center: [178, 217, 180, 167], scale: [96, 40, 49, 40], maxDist: 1.15, bands: [[15, 207], [167, 240], [125, 225], [159, 173]] },
    'HELP':      { center: [184, 189, 178, 129], scale: [146, 40, 82, 40], maxDist: 1.08, bands: [[91, 298], [170, 237], [125, 273], [128, 163]] },
    'NO':        { center: [146, 207, 179, 178], scale: [86, 40, 40, 40], maxDist: 1.32, bands: [[70, 169], [199, 217], [166, 207], [146, 192]] },
    'SORRY':     { center: [201, 176, 136, 161], scale: [153, 40, 40, 40], maxDist: 1.05, bands: [[163, 358], [164, 195], [119, 176], [154, 171]] },
    'THANK YOU': { center: [376, 228, 214, 146], scale: [119, 122, 200, 40], maxDist: 1.00, bands: [[278, 433], [211, 247], [195, 267], [135, 196]] },
    'YES':       { center: [207, 210, 230, 125], scale: [124, 40, 44, 40], maxDist: 1.16, bands: [[183, 247], [207, 223], [144, 241], [115, 165]] },
  };
  let PROTOTYPES = { ...EXAMPLE_PROTOTYPES };

  const MIN_MARGIN = 0.08;
  const MIN_SAMPLES_PER_GESTURE = 8;
  const MIN_VALIDATION_MATCHES = 8;
  const SUPPORTED_GESTURES = ['HELLO', 'HELP', 'NO', 'SORRY', 'THANK YOU', 'YES'];
  const LIVE_HELLO_REFERENCE = {
    center: [1000, 606, 51, 1000],
    scale: [100, 100, 100, 100],
    maxDist: 1.05,
    minMargin: MIN_MARGIN,
    bands: [[900, 1000], [506, 706], [0, 151], [900, 1000]],
    acceptanceRange: [[900, 1000], [506, 706], [0, 151], [900, 1000]],
    calibrated: false,
    provisional: true,
  };
  const LIVE_HELP_REFERENCE = {
    center: [1000, 1000, 1000, 1000],
    scale: [50, 50, 50, 50],
    maxDist: 1.05,
    minMargin: MIN_MARGIN,
    bands: [[950, 1000], [950, 1000], [950, 1000], [950, 1000]],
    acceptanceRange: [[950, 1000], [950, 1000], [950, 1000], [950, 1000]],
    calibrated: false,
    provisional: true,
  };
  const LIVE_SORRY_REFERENCE = {
    center: [781, 1000, 1000, 1000],
    scale: [50, 50, 50, 50],
    maxDist: 1.05,
    minMargin: MIN_MARGIN,
    bands: [[731, 831], [950, 1000], [950, 1000], [950, 1000]],
    acceptanceRange: [[731, 831], [950, 1000], [950, 1000], [950, 1000]],
    calibrated: false,
    provisional: true,
  };
  const LIVE_THANK_YOU_REFERENCE = {
    center: [1000, 1000, 133, 1000],
    scale: [100, 100, 100, 100],
    maxDist: 1.05,
    minMargin: MIN_MARGIN,
    bands: [[900, 1000], [900, 1000], [33, 233], [900, 1000]],
    acceptanceRange: [[900, 1000], [900, 1000], [33, 233], [900, 1000]],
    calibrated: false,
    provisional: true,
  };
  const LIVE_YES_REFERENCE = {
    center: [1000, 485, 306, 1000],
    scale: [100, 100, 100, 100],
    maxDist: 1.05,
    minMargin: MIN_MARGIN,
    bands: [[900, 1000], [385, 585], [206, 406], [900, 1000]],
    acceptanceRange: [[900, 1000], [385, 585], [206, 406], [900, 1000]],
    calibrated: false,
    provisional: true,
  };
  let profileStatus = {
    source: 'example',
    message: 'Using example profiles. Collect glove readings to create live profiles.',
    datasetPath: null,
    rowCount: 0,
    sampleCounts: {},
    trialCounts: {},
    malformedRows: 0,
    duplicateRows: 0,
    outOfRangeRows: 0,
  };

  function quantile(values, fraction) {
    const sorted = [...values].sort((a, b) => a - b);
    const position = (sorted.length - 1) * fraction;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
  }

  function createPrototype(rows) {
    const columns = [0, 1, 2, 3].map(index => rows.map(row => row[index]));
    const center = columns.map(column => quantile(column, 0.5));
    const bands = columns.map(column => [
      quantile(column, 0.25),
      quantile(column, 0.75),
    ]);
    const scale = bands.map(([low, high]) => Math.max(20, (high - low) / 1.349));
    return { center, scale, maxDist: null, minMargin: null, bands, calibrated: false };
  }

  function evaluateHeldOutTrials(trialSamples) {
    const validation = {};
    const heldOutDistances = new Map();
    const heldOutMargins = new Map();
    for (const [heldOutLabel, trials] of trialSamples) {
      if (trials.size < 2) continue;
      const result = { trials: trials.size, samples: 0, correct: 0, rejected: 0 };
      for (const [heldOutTrial, heldOutRows] of trials) {
        const candidates = [];
        for (const [label, labelTrials] of trialSamples) {
          const trainingRows = [...labelTrials.entries()]
            .filter(([trial]) => label !== heldOutLabel || trial !== heldOutTrial)
            .flatMap(([, rows]) => rows);
          if (trainingRows.length >= MIN_SAMPLES_PER_GESTURE) {
            candidates.push([label, createPrototype(trainingRows)]);
          }
        }
        if (candidates.length < 2) continue;
        for (const row of heldOutRows) {
          const ranked = candidates.map(([label, prototype]) => ({
            label,
            distance: scaledDistance(row, prototype),
            maxDist: prototype.maxDist,
          })).sort((a, b) => a.distance - b.distance);
          const best = ranked[0];
          const margin = ranked[1].distance - best.distance;
          result.samples++;
          if (best.label === heldOutLabel && margin > 0) {
            result.correct++;
            if (!heldOutDistances.has(heldOutLabel)) {
              heldOutDistances.set(heldOutLabel, []);
              heldOutMargins.set(heldOutLabel, []);
            }
            heldOutDistances.get(heldOutLabel).push(best.distance);
            heldOutMargins.get(heldOutLabel).push(margin);
          } else if (best.label === heldOutLabel) {
            result.rejected++;
          }
        }
      }
      validation[heldOutLabel] = result;
    }
    const thresholds = {};
    for (const [label, distances] of heldOutDistances) {
      if (distances.length < MIN_VALIDATION_MATCHES) continue;
      thresholds[label] = {
        maxDist: quantile(distances, 0.95),
        minMargin: quantile(heldOutMargins.get(label), 0.05),
      };
    }
    return { validation, thresholds };
  }

  function scaledDistance(a, prototype) {
    let s = 0;
    for (let i = 0; i < 4; i++) {
      const d = (a[i] - prototype.center[i]) / prototype.scale[i];
      s += d * d;
    }
    return Math.sqrt(s / 4);
  }

  // classify accepts:
  //   { thumb, index, middle, ring }  -- raw ADC object (preferred)
  //   { flex: [t, i, m, r, l] }      -- existing glove.js wire format (0-1)
  //   [t, i, m, r]                   -- raw ADC array
  // Returns a label string or null.
  function analyze(rawObj) {
    if (!rawObj) return null;

    let values;
    if (Array.isArray(rawObj)) {
      values = rawObj.slice(0, 4);
    } else if (rawObj.flex != null) {
      if (!Array.isArray(rawObj.flex)) return null;
      values = rawObj.flex.slice(0, 4).map(v => v * ADC_CEIL);
    } else {
      values = [rawObj.thumb, rawObj.index, rawObj.middle, rawObj.ring];
    }

    if (values.length !== 4 ||
        values.some(v => !Number.isFinite(v) || v < 0 || v > ADC_CEIL)) {
      return null;
    }

    const rankedCandidates = Object.entries(PROTOTYPES)
      .map(([label, prototype]) => ({
        label,
        distance: scaledDistance(values, prototype),
        maxDist: prototype.maxDist,
        minMargin: prototype.minMargin,
        calibrated: prototype.calibrated ?? true,
      }))
      .sort((a, b) => a.distance - b.distance);
    const helloRangeMatch = values.every((value, index) =>
      value >= LIVE_HELLO_REFERENCE.acceptanceRange[index][0] &&
      value <= LIVE_HELLO_REFERENCE.acceptanceRange[index][1]
    );
    const helpRangeMatch = values.every((value, index) =>
      value >= LIVE_HELP_REFERENCE.acceptanceRange[index][0] &&
      value <= LIVE_HELP_REFERENCE.acceptanceRange[index][1]
    );
    const sorryRangeMatch = values.every((value, index) =>
      value >= LIVE_SORRY_REFERENCE.acceptanceRange[index][0] &&
      value <= LIVE_SORRY_REFERENCE.acceptanceRange[index][1]
    );
    const thankYouRangeMatch = values.every((value, index) =>
      value >= LIVE_THANK_YOU_REFERENCE.acceptanceRange[index][0] &&
      value <= LIVE_THANK_YOU_REFERENCE.acceptanceRange[index][1]
    );
    const yesRangeMatch = values.every((value, index) =>
      value >= LIVE_YES_REFERENCE.acceptanceRange[index][0] &&
      value <= LIVE_YES_REFERENCE.acceptanceRange[index][1]
    );
    const helloScore = {
      label: 'HELLO',
      distance: scaledDistance(values, LIVE_HELLO_REFERENCE),
      maxDist: LIVE_HELLO_REFERENCE.maxDist,
      minMargin: LIVE_HELLO_REFERENCE.minMargin,
      calibrated: false,
      rangeMatch: true,
    };
    const helpScore = {
      label: 'HELP',
      distance: scaledDistance(values, LIVE_HELP_REFERENCE),
      maxDist: LIVE_HELP_REFERENCE.maxDist,
      minMargin: LIVE_HELP_REFERENCE.minMargin,
      calibrated: false,
      rangeMatch: true,
    };
    const sorryScore = {
      label: 'SORRY',
      distance: scaledDistance(values, LIVE_SORRY_REFERENCE),
      maxDist: LIVE_SORRY_REFERENCE.maxDist,
      minMargin: LIVE_SORRY_REFERENCE.minMargin,
      calibrated: false,
      rangeMatch: true,
    };
    const thankYouScore = {
      label: 'THANK YOU',
      distance: scaledDistance(values, LIVE_THANK_YOU_REFERENCE),
      maxDist: LIVE_THANK_YOU_REFERENCE.maxDist,
      minMargin: LIVE_THANK_YOU_REFERENCE.minMargin,
      calibrated: false,
      rangeMatch: true,
    };
    const yesScore = {
      label: 'YES',
      distance: scaledDistance(values, LIVE_YES_REFERENCE),
      maxDist: LIVE_YES_REFERENCE.maxDist,
      minMargin: LIVE_YES_REFERENCE.minMargin,
      calibrated: false,
      rangeMatch: true,
    };
    const rangeScore = helloRangeMatch
      ? helloScore
      : helpRangeMatch
        ? helpScore
        : sorryRangeMatch
          ? sorryScore
          : thankYouRangeMatch
            ? thankYouScore
            : yesRangeMatch
              ? yesScore
              : null;
    const ranked = rangeScore
      ? [rangeScore, ...rankedCandidates.filter(item => item.label !== rangeScore.label)]
      : rankedCandidates;
    if (ranked.length < 2) return null;
    const best = ranked[0];
    const runnerUp = ranked[1];
    const requiredMargin = best.minMargin ?? MIN_MARGIN;
    const matched = rangeScore !== null || (
      best.maxDist != null &&
      best.distance <= best.maxDist &&
      runnerUp.distance - best.distance >= requiredMargin
    );

    return {
      label: matched ? best.label : null,
      nearestLabel: best.label,
      distance: best.distance,
      maxDist: best.maxDist,
      minMargin: requiredMargin,
      margin: runnerUp.distance - best.distance,
      values,
      scores: ranked,
    };
  }

  function classify(rawObj) {
    return analyze(rawObj)?.label ?? null;
  }

  function loadDatasetCsv(csvText, datasetPath = 'provided CSV') {
    const lines = csvText.trim().split(/\r?\n/);
    if (lines.length < 2) throw new Error('The gesture CSV has no sample rows.');

    const headers = lines[0].split(',').map(value => value.trim().replace(/^\uFEFF/, '').toLowerCase());
    const labelIndex = headers.indexOf('gesture');
    const sensorIndexes = ['thumb', 'index', 'middle', 'ring'].map(name => headers.indexOf(name));
    if (labelIndex < 0 || sensorIndexes.some(index => index < 0)) {
      throw new Error('The gesture CSV must contain gesture, thumb, index, middle, and ring columns.');
    }

    const samples = new Map();
    const distinctTrials = new Map();
    const trialSamples = new Map();
    const sampleCounts = {};
    const trialCounts = {};
    const seenRows = new Set();
    let malformedRows = 0;
    let duplicateRows = 0;
    let outOfRangeRows = 0;
    let ignoredRows = 0;
    let supportedRows = 0;
    for (const line of lines.slice(1)) {
      if (!line.trim()) {
        malformedRows++;
        continue;
      }
      const cells = line.split(',');
      if (cells.length !== headers.length) {
        malformedRows++;
        continue;
      }
      const label = (cells[labelIndex] || '').trim().toUpperCase();
      const timestampIndex = headers.indexOf('timestamp');
      const trialIndex = headers.indexOf('trial');
      if (!label || timestampIndex < 0 || !cells[timestampIndex]?.trim() ||
          (trialIndex >= 0 && !cells[trialIndex]?.trim()) ||
          sensorIndexes.some(index => !cells[index]?.trim())) {
        malformedRows++;
        continue;
      }
      if (!Number.isFinite(Number(cells[timestampIndex]))) {
        malformedRows++;
        continue;
      }
      const values = sensorIndexes.map(index => Number(cells[index]));
      if (values.some(value => !Number.isFinite(value))) {
        malformedRows++;
        continue;
      }
      if (values.some(value => value < 0 || value > ADC_CEIL)) {
        outOfRangeRows++;
        continue;
      }
      const signature = cells.join(',');
      if (seenRows.has(signature)) {
        duplicateRows++;
        continue;
      }
      seenRows.add(signature);
      if (!SUPPORTED_GESTURES.includes(label)) {
        ignoredRows++;
        continue;
      }
      if (!samples.has(label)) samples.set(label, []);
      samples.get(label).push(values);
      supportedRows++;
      sampleCounts[label] = (sampleCounts[label] ?? 0) + 1;
      const trial = trialIndex >= 0 && cells[trialIndex].trim()
        ? cells[trialIndex].trim()
        : '__single_trial__';
      if (!trialSamples.has(label)) trialSamples.set(label, new Map());
      const labelTrials = trialSamples.get(label);
      if (!labelTrials.has(trial)) labelTrials.set(trial, []);
      labelTrials.get(trial).push(values);
      if (headers.includes('trial')) {
        if (!distinctTrials.has(label)) distinctTrials.set(label, new Set());
        distinctTrials.get(label).add(trial);
      }
    }

    const trained = {};
    for (const [label, rows] of samples) {
      if (rows.length < MIN_SAMPLES_PER_GESTURE) continue;
      trained[label] = createPrototype(rows);
    }

    if (Object.keys(trained).length < 2) {
      throw new Error(`Need at least ${MIN_SAMPLES_PER_GESTURE} valid readings for each of two gestures.`);
    }

    PROTOTYPES = trained;
    for (const label of Object.keys(trained)) {
      trialCounts[label] = distinctTrials.get(label)?.size ?? (sampleCounts[label] ? 1 : 0);
    }
    const { validation, thresholds } = evaluateHeldOutTrials(trialSamples);
    for (const [label, prototype] of Object.entries(trained)) {
      const threshold = thresholds[label];
      if (!threshold) continue;
      prototype.maxDist = threshold.maxDist;
      prototype.minMargin = threshold.minMargin;
      prototype.calibrated = true;
    }
    const validationSummary = Object.entries(validation)
      .map(([label, result]) => `${label} ${result.correct}/${result.samples}`)
      .join(', ');
    const activeLabels = Object.entries(trained)
      .filter(([, prototype]) => prototype.calibrated)
      .map(([label]) => label);
    const uncalibratedSummary = Object.entries(trained)
      .filter(([, prototype]) => !prototype.calibrated)
      .map(([label]) => {
        const result = validation[label];
        return `${label} ${trialCounts[label]} trial(s), ${result?.correct ?? 0}/${result?.samples ?? 0} held-out matches`;
      })
      .join('; ');
    profileStatus = {
      source: 'dataset',
      message: `Using ${datasetPath} (${supportedRows} valid gesture rows). ${
        activeLabels.length
          ? `Calibrated from separate trials: ${activeLabels.join(', ')}.`
          : 'No gesture has enough correctly matched held-out trials for calibrated recognition.'
      }${uncalibratedSummary ? ` Need more evidence: ${uncalibratedSummary}.` : ''}${validationSummary
        ? ` Leave-one-trial-out nearest matches: ${validationSummary}.`
        : ''} HELLO, HELP, SORRY, THANK YOU, and YES have provisional live ranges based on supplied images; collect separate trials to validate them.`,
      datasetPath,
      rowCount: lines.length - 1,
      validRows: supportedRows,
      sampleCounts,
      trialCounts,
      validation,
      malformedRows,
      duplicateRows,
      outOfRangeRows,
      ignoredRows,
    };
    window.EchoHandRecognizer?.onProfilesChanged?.();
    return Object.keys(trained).length;
  }

  function loadLiveDataset() {
    if (typeof window.fetch !== 'function' || !document.currentScript) return;
    const datasetUrl = new URL('../gesture_dataset_live.csv', document.currentScript.src);
    window.fetch(datasetUrl, { cache: 'no-store' })
      .then(response => {
        if (response.status === 404) {
          profileStatus = {
            ...profileStatus,
            source: 'example',
            message: 'No live CSV yet; using example profiles. Collect glove readings to create live profiles.',
          };
          window.EchoHandRecognizer?.onProfilesChanged?.();
          return null;
        }
        if (!response.ok) throw new Error(`CSV request failed (${response.status}).`);
        return response.text();
      })
      .then(text => {
        if (text !== null) loadDatasetCsv(text, 'frontend/gesture_dataset_live.csv');
      })
      .catch(error => {
        PROTOTYPES = {};
        profileStatus = {
          source: 'error',
          message: `Live CSV could not be loaded; recognition is disabled: ${error.message}`,
          datasetPath: 'frontend/gesture_dataset_live.csv',
          rowCount: 0,
          sampleCounts: {},
          trialCounts: {},
          malformedRows: 0,
          duplicateRows: 0,
          outOfRangeRows: 0,
        };
        window.EchoHandRecognizer?.onProfilesChanged?.();
      });
  }

  window.EchoHandRecognizer = {
    classify,
    analyze,
    loadDatasetCsv,
    getDemoProfiles() {
      return SUPPORTED_GESTURES.map(label => ({
        label,
        center: [...(label === 'HELLO'
          ? LIVE_HELLO_REFERENCE.center
          : label === 'HELP'
            ? LIVE_HELP_REFERENCE.center
            : label === 'SORRY'
              ? LIVE_SORRY_REFERENCE.center
              : label === 'THANK YOU'
                ? LIVE_THANK_YOU_REFERENCE.center
                : label === 'YES'
                  ? LIVE_YES_REFERENCE.center
            : (PROTOTYPES[label] ?? EXAMPLE_PROTOTYPES[label]).center)],
      }));
    },
    get centroids() {
      return Object.fromEntries(
        Object.entries(PROTOTYPES).map(([label, prototype]) => [
          label,
          prototype.center.map(value => value / ADC_CEIL),
        ])
      );
    },
    get prototypes() {
      return {
        ...PROTOTYPES,
        HELLO: { ...LIVE_HELLO_REFERENCE },
        HELP: { ...LIVE_HELP_REFERENCE },
        SORRY: { ...LIVE_SORRY_REFERENCE },
        'THANK YOU': { ...LIVE_THANK_YOU_REFERENCE },
        YES: { ...LIVE_YES_REFERENCE },
      };
    },
    get adcCeil()   { return ADC_CEIL;   },
    get minMargin() { return MIN_MARGIN; },
    get profileStatus() { return profileStatus; },
    onProfilesChanged: null,
  };

  loadLiveDataset();
})();
