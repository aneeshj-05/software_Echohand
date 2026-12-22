(function () {
  'use strict';

  const $ = id => document.getElementById(id);

  // ── Dataset-derived classifier ────────────────────────────────────────────
  // Delegates to window.EchoHandRecognizer (gestureRecognition.js).
  // That module uses variance-scaled prototypes on 4 working sensors
  // derived from gesture_dataset.csv.
  // flex[0..4] = Thumb, Index, Middle, Ring, Little — normalised 0–1.
  // Little (index 4) is IGNORED because the sensor is broken.

  function classify(flex) {
    if (!flex) return null;
    // Convert normalised 0-1 flex values back to ADC-equivalent counts so
    // EchoHandRecognizer can apply its range checks and scaled distances
    // consistently regardless of whether readings came from the WebSocket
    // or from the demo array.
    const ADC_CEIL = window.EchoHandRecognizer?.adcCeil ?? 1000;
    return window.EchoHandRecognizer?.classify({
      thumb:  flex[0] * ADC_CEIL,
      index:  flex[1] * ADC_CEIL,
      middle: flex[2] * ADC_CEIL,
      ring:   flex[3] * ADC_CEIL,
      // little (flex[4]) deliberately excluded
    }) ?? null;
  }

  function analyze(flex) {
    if (!Array.isArray(flex) || flex.length < 4) return null;
    const ADC_CEIL = window.EchoHandRecognizer?.adcCeil ?? 1000;
    return window.EchoHandRecognizer?.analyze({
      thumb:  flex[0] * ADC_CEIL,
      index:  flex[1] * ADC_CEIL,
      middle: flex[2] * ADC_CEIL,
      ring:   flex[3] * ADC_CEIL,
    }) ?? null;
  }

  // ── Debounce: same gesture must appear N times in a row ──────────────────
  const DEBOUNCE = 4;
  const NEUTRAL_REARM = 4;
  let _lastLabel = null, _count = 0, _spoken = null;
  let _neutralCount = 0;

  function debounce(label) {
    if (!label) {
      _lastLabel = null;
      _count = 0;
      _neutralCount++;
      if (_neutralCount >= NEUTRAL_REARM) _spoken = null;
      return null;
    }

    _neutralCount = 0;
    if (label === _lastLabel) {
      _count++;
    } else {
      _lastLabel = label;
      _count = 1;
    }
    if (_count >= DEBOUNCE && label !== _spoken) {
      _spoken = label;
      return label;
    }
    return null;
  }

  // ── UI helpers ───────────────────────────────────────────────────────────
  function setStatus(text, active) {
    const ind  = $('gloveStatusIndicator');
    const txt  = $('gloveStatusText');
    if (ind) ind.className = 'status-indicator' + (active ? ' is-active' : '');
    if (txt) txt.textContent = text;
  }

  function updateBars(flex) {
    const ids = ['Thumb','Index','Middle','Ring','Little'];
    ids.forEach((f, i) => {
      const bar = $('sensor' + f);
      const val = $('sensor' + f + 'Val');
      const level = Math.max(0, Math.min(1, flex[i] ?? 0));
      const adc = Math.round(level * (window.EchoHandRecognizer?.adcCeil ?? 1000));
      const pct = Math.round(level * 100);
      if (bar) bar.style.width = pct + '%';
      if (val) {
        val.textContent = `${adc} ADC`;
        val.setAttribute('aria-label', `${f}: ${adc} of 1000 ADC-equivalent`);
      }
    });
  }

  function showMatchAnalysis(result) {
    const output = $('gloveMatchStatus');
    if (!output || !result) return;
    const readings = result.values.map(value => Math.round(value)).join(' / ');
    if (result.label) {
      const provisional = window.EchoHandRecognizer?.prototypes?.[result.label]?.provisional
        ? ' (provisional image-based range)'
        : '';
      output.textContent = `Matching ${result.label}${provisional} — sensor readings T / I / M / R: ${readings} ADC.`;
      return;
    }
    const saturated = result.values.every(value => value >= (window.EchoHandRecognizer?.adcCeil ?? 1000));
    const warning = saturated ? 'All four sensors are at the 1000 limit; check ESP32 scaling or wiring. ' : '';
    const fit = result.maxDist == null
      ? 'profile not calibrated with separate trials'
      : `${result.distance.toFixed(2)} / ${result.maxDist.toFixed(2)} held-out fit limit`;
    output.textContent = `${warning}No confident match. Closest: ${result.nearestLabel} (${fit}); T / I / M / R: ${readings} ADC.`;
  }

  function updateProfileDisplay() {
    const recognizer = window.EchoHandRecognizer;
    const status = $('gloveProfileStatus');
    const rows = $('gloveProfileRows');
    if (!recognizer) return;
    if (status) {
      const trialSummary = Object.entries(recognizer.profileStatus.trialCounts || {})
        .map(([label, count]) => `${label}: ${count}`)
        .join(', ');
      const validationSummary = Object.entries(recognizer.profileStatus.validation || {})
        .map(([label, result]) => `${label} ${result.correct}/${result.samples}`)
        .join(', ');
      status.textContent = `${recognizer.profileStatus.message} Distinct trials by word: ${trialSummary || 'not recorded'}. Held-out results: ${validationSummary || 'not enough separate trials'}.`;
    }
    if (!rows || recognizer.profileStatus.source !== 'dataset') return;

    rows.replaceChildren();
    for (const [label, profile] of Object.entries(recognizer.prototypes)) {
      const row = document.createElement('tr');
      const word = document.createElement('th');
      word.textContent = label;
      row.appendChild(word);
      for (const [low, high] of profile.bands) {
        const cell = document.createElement('td');
        cell.textContent = `${Math.round(low)}–${Math.round(high)}`;
        row.appendChild(cell);
      }
      const fitLimit = document.createElement('td');
      fitLimit.textContent = profile.provisional
        ? 'Provisional range'
        : profile.maxDist == null
        ? 'Not calibrated'
        : profile.maxDist.toFixed(2);
      row.appendChild(fitLimit);
      rows.appendChild(row);
    }
  }

  function showGesture(label, triggerHelp = true) {
    const display = $('gloveGestureDisplay');
    const speakBtn = $('gloveSpeakBtn');
    if (display) {
      display.textContent = label || '—';
      display.style.animation = 'none';
      void display.offsetWidth;
      display.style.animation = '';
    }
    if (speakBtn) speakBtn.hidden = !label;
    if (label) window.EchoHandSpeech?.speak(label);
    // Trigger emergency on HELP gesture
    if (triggerHelp && label === 'HELP') window.EchoHandEmergency?.onHelpGesture();
  }

  function showSensors(show) {
    const sensors = $('gloveSensors');
    const waiting = $('gloveWaitingState');
    if (sensors) sensors.hidden = !show;
    if (waiting) waiting.hidden = show;
  }

  // ── Process one incoming reading ─────────────────────────────────────────
  function processReading(data, source, rawValues = null) {
    if (!Array.isArray(data?.flex) || data.flex.length < 4 ||
        data.flex.slice(0, 4).some(value =>
          !Number.isFinite(value) || value < 0 || value > 1
        )) {
      showReadingDiagnostics(source, rawValues, null, null, 'invalid sensor values');
      return false;
    }
    updateBars(data.flex);
    showSensors(true);
    const candidateAnalysis = analyze(data.flex);
    const liveProfilesReady = window.EchoHandRecognizer?.profileStatus?.source === 'dataset';
    const analysis = source === 'LIVE' && !liveProfilesReady
      ? { ...candidateAnalysis, label: null, maxDist: null }
      : candidateAnalysis;
    const raw = analysis?.label ?? null;
    showMatchAnalysis(analysis);
    const rejectionReason = !analysis
      ? 'invalid sensor values'
      : analysis.label
        ? ''
        : analysis.maxDist == null
          ? liveProfilesReady
            ? `${analysis.nearestLabel} profile is not calibrated from held-out trials`
            : 'live CSV is not loaded; example profiles are demo-only'
          : analysis.distance > analysis.maxDist
            ? 'closest profile distance exceeds its held-out limit'
            : `ambiguous match margin ${analysis.margin.toFixed(2)} is below ${analysis.minMargin.toFixed(2)}`;
    showReadingDiagnostics(
      source,
      rawValues,
      analysis?.values,
      analysis,
      rejectionReason
    );
    const committed = debounce(raw);
    if (committed) showGesture(committed);
    else if (!raw && _neutralCount === NEUTRAL_REARM) showGesture(null);
    // External hook — lets other modules observe every committed gesture
    if (committed && typeof window.EchoHandGlove?.onFlex === 'function') {
      window.EchoHandGlove.onFlex(committed, data.flex);
    }
    return true;
  }

  // ── WebSocket connection to ESP32 ────────────────────────────────────────
  let ws = null;
  let _readingTimer = null;
  let _hasLiveReading = false;
  let _mode = 'STOPPED';
  let _sessionId = 0;
  let _lastDiagnosticAt = 0;
  const DIAGNOSTIC_INTERVAL_MS = 250;

  function setDebugText(text, force = false) {
    const output = $('gloveDebugOutput');
    if (!output) return;
    const now = Date.now();
    if (!force && now - _lastDiagnosticAt < DIAGNOSTIC_INTERVAL_MS) return;
    _lastDiagnosticAt = now;
    output.textContent = text;
  }

  function profileDiagnostics() {
    const status = window.EchoHandRecognizer?.profileStatus;
    if (!status) return 'Dataset: recognizer unavailable.';
    if (status.source !== 'dataset') return `Dataset: ${status.message}`;
    const labels = Object.keys(status.sampleCounts || {}).map(label =>
      `${label} ${status.sampleCounts[label]} rows/${status.trialCounts?.[label] ?? 0} trials`
    );
    return [
      `Dataset: ${status.datasetPath} (${status.rowCount} data rows, ${status.validRows} valid gesture rows)`,
      `Samples: ${labels.join('; ') || 'none'}`,
      `Leave-one-trial-out: ${Object.entries(status.validation || {})
        .map(([label, result]) => `${label} ${result.correct}/${result.samples} correct`)
        .join('; ') || 'not enough distinct trials'}`,
      'HELLO live range: provisional 947–1000 / 607–807 / 0–50 / 950–1000 ADC (T / I / M / R)',
      'HELP live range: provisional 950–1000 / 950–1000 / 950–1000 / 950–1000 ADC (T / I / M / R)',
      'SORRY live range: provisional 731–831 / 950–1000 / 950–1000 / 950–1000 ADC (T / I / M / R)',
      `CSV issues: ${status.malformedRows} malformed, ${status.duplicateRows} exact duplicates, ${status.outOfRangeRows} out of range, ${status.ignoredRows} unsupported labels`,
    ].join('\n');
  }

  function showReadingDiagnostics(source, rawValues, normalizedValues, analysis, reason = '', demoLabel = null) {
    const scores = analysis?.scores
      ?.map(item => `${item.label} ${item.distance.toFixed(2)}`)
      .join(' | ') || 'unavailable';
    const rawText = rawValues
      ? rawValues.map(value => Number.isInteger(value) ? String(value) : Number(value).toFixed(3)).join(' / ')
      : 'not supplied';
    const selected = demoLabel
      ? `demo output ${demoLabel} (mock; classifier bypassed)`
      : analysis?.label
      ? `selected ${analysis.label}`
      : `no selection${reason ? `: ${reason}` : ''}`;
    setDebugText([
      `State: ${_mode} | Source: ${source}`,
      `Incoming T/I/M/R: ${rawText}`,
      `Normalized T/I/M/R (0–1000): ${normalizedValues ? normalizedValues.map(value => Math.round(value)).join(' / ') : 'invalid'}`,
      `Distances: ${scores} | ${selected}`,
      profileDiagnostics(),
    ].join('\n'));
  }

  function resetDebounce() {
    _lastLabel = null;
    _count = 0;
    _spoken = null;
    _neutralCount = 0;
  }

  function setMode(mode, statusText, active = false) {
    _mode = mode;
    setStatus(statusText, active);
    const state = $('gloveInputState');
    if (state) state.textContent = mode;
    const stopButton = $('stopGloveBtn');
    if (stopButton) stopButton.hidden = mode === 'STOPPED';
  }

  function setWaitingMessage(title, message) {
    const waiting = $('gloveWaitingState');
    const heading = waiting?.querySelector('strong');
    const detail = $('gloveWaitingMessage');
    if (heading) heading.textContent = title;
    if (detail) detail.textContent = message;
  }

  function clearReadingTimer() {
    if (_readingTimer) {
      clearTimeout(_readingTimer);
      _readingTimer = null;
    }
  }

  function showInputError(title, message) {
    if (_hasLiveReading) return;
    clearReadingTimer();
    setStatus('Connected, invalid sensor data', false);
    setWaitingMessage(title, message);
    setDebugText(`State: ${_mode} | Input rejected: ${title}. ${message}\n${profileDiagnostics()}`, true);
  }

  function buildWebSocketUrl(address) {
    const input = address.trim();
    if (!input) throw new Error('Enter the ESP32 IP address first.');

    const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(input);
    const url = new URL(hasScheme ? input : `ws://${input}`);
    if (!['ws:', 'wss:', 'http:', 'https:'].includes(url.protocol)) {
      throw new Error('Use an ESP32 IP address or a ws:// WebSocket address.');
    }
    if (url.protocol === 'http:') url.protocol = 'ws:';
    if (url.protocol === 'https:') url.protocol = 'wss:';
    if (!url.port) url.port = '81';
    if (!url.pathname || url.pathname === '/') url.pathname = '/ws';
    return url.toString();
  }

  function connectWS(url) {
    stop();
    const sessionId = _sessionId;
    setMode('LIVE', 'Connecting to glove…', false);
    stopDemo();
    clearReadingTimer();
    _hasLiveReading = false;
    setWaitingMessage('Connecting to glove', 'Waiting for the ESP32 WebSocket server to accept the connection.');
    showSensors(false);

    let socket;
    try {
      socket = new WebSocket(url);
    } catch (error) {
      setMode('STOPPED', 'Invalid glove address', false);
      setWaitingMessage('Could not connect to glove', error.message || 'Check the ESP32 IP address and WebSocket URL.');
      return;
    }
    ws = socket;
    let socketError = false;

    socket.onopen = () => {
      if (sessionId !== _sessionId || _mode !== 'LIVE' || ws !== socket) return;
      setStatus('Connected — waiting for readings', true);
      setWaitingMessage('Connected, waiting for sensor data', 'The ESP32 accepted the connection but has not sent a valid flex-sensor reading yet.');
      clearReadingTimer();
      _readingTimer = setTimeout(() => {
        if (sessionId === _sessionId && _mode === 'LIVE' && ws === socket && !_hasLiveReading) {
          setStatus('Connected, no sensor data', false);
          setWaitingMessage('No sensor readings received', 'Check that the ESP32 sends JSON readings to /ws. The connection alone does not provide glove input.');
        }
      }, 5000);
    };

    socket.onmessage = e => {
      if (sessionId !== _sessionId || _mode !== 'LIVE' || ws !== socket) return;
      let data;
      try {
        data = JSON.parse(e.data);
      } catch (_) {
        showInputError('Received unreadable data', 'The ESP32 must send each reading as valid JSON.');
        return;
      }

      // Support two ESP32 message formats:
      // 1. { flex: [t,i,m,r,l] }  — pre-normalised 0-1 (existing format)
      // 2. { thumb, index, middle, ring }  — raw ADC integers
      let rawValues = null;
      if (data && !data.flex && data.thumb != null) {
        const ADC_CEIL = window.EchoHandRecognizer?.adcCeil ?? 1000;
        const adcMax = Number(data.adcMax ?? ADC_CEIL);
        if (!Number.isFinite(adcMax) || adcMax <= 0) {
          showInputError('Invalid sensor scale', 'Set adcMax to the maximum raw ADC value (4095 for raw 12-bit ESP32 readings), or send sensor values on the 0–1000 scale.');
          return;
        }
        rawValues = [data.thumb, data.index, data.middle, data.ring];
        if (rawValues.some(value =>
          !Number.isFinite(value) || value < 0 || value > adcMax
        )) {
          showInputError('Sensor value outside its scale', 'Check the ESP32 readings and adcMax value.');
          return;
        }
        data = {
          flex: [
            rawValues[0] / adcMax,
            rawValues[1] / adcMax,
            rawValues[2] / adcMax,
            rawValues[3] / adcMax,
            0,   // little finger absent — always 0
          ],
        };
      }
      const incomingValues = rawValues || (Array.isArray(data?.flex) ? data.flex.slice(0, 4) : null);
      if (processReading(data, 'LIVE', incomingValues)) {
        _hasLiveReading = true;
        clearReadingTimer();
        setStatus('Glove connected — receiving data', true);
      } else if (!_hasLiveReading) {
        showInputError('Received unsupported sensor data', 'Expected { "flex": [t, i, m, r, l] } values from 0 to 1, or thumb/index/middle/ring ADC values.');
      }
    };

    socket.onerror = () => {
      if (sessionId !== _sessionId || _mode !== 'LIVE' || ws !== socket) return;
      socketError = true;
      clearReadingTimer();
      setStatus('Connection error', false);
      setWaitingMessage('Could not reach the ESP32', 'Check the IP address, Wi-Fi network, WebSocket port 81, and /ws endpoint.');
    };

    socket.onclose = () => {
      if (sessionId !== _sessionId || _mode !== 'LIVE' || ws !== socket) return;
      stop();
      setStatus(socketError ? 'Connection failed' : 'Glove disconnected', false);
      setWaitingMessage('Glove disconnected', 'Check the ESP32 connection and select Connect to try again.');
      setDebugText(`State: STOPPED | ${socketError ? 'Connection failed' : 'Glove disconnected'}; no predictions are being processed.\n${profileDiagnostics()}`, true);
    };
  }

  // ── Demo mode — cycles all supported labels using mock readings ───────────
  // Demo output exercises the interface; it does not run or validate recognition.
  function getDemoReadings() {
    const ceiling = window.EchoHandRecognizer?.adcCeil ?? 1000;
    return window.EchoHandRecognizer?.getDemoProfiles?.().map(profile => ({
      label: profile.label,
      flex: [...profile.center.map(value => value / ceiling), 0],
    })) ?? [];
  }
  let _demoIdx = 0;
  let _demoTimer = null;

  function runDemo() {
    stop();
    const sessionId = _sessionId;
    setMode('DEMO', 'Demo mode active', true);
    _hasLiveReading = false;
    showSensors(true);
    _demoIdx = 0;

    function step() {
      if (_mode !== 'DEMO' || sessionId !== _sessionId) return;
      const readings = getDemoReadings();
      if (!readings.length) {
        setStatus('Demo profiles unavailable', false);
        return;
      }
      const reading = readings[_demoIdx % readings.length];
      updateBars(reading.flex);
      const analysis = analyze(reading.flex);
      showReadingDiagnostics(
        'DEMO mock output',
        null,
        analysis?.values,
        analysis,
        'mock output; not live recognition',
        reading.label
      );
      setStatus(`Demo mock output: ${reading.label}`, true);
      showGesture(reading.label, false);
      _demoIdx++;
      _demoTimer = setTimeout(step, 2200);
    }
    step();
  }

  function stopDemo() {
    if (_demoTimer) { clearTimeout(_demoTimer); _demoTimer = null; }
  }

  function stop() {
    _sessionId++;
    stopDemo();
    clearReadingTimer();
    const previousSocket = ws;
    ws = null;
    if (previousSocket) previousSocket.close();
    _hasLiveReading = false;
    resetDebounce();
    window.EchoHandSpeech?.stop?.();
    showGesture(null);
    showSensors(false);
    setMode('STOPPED', 'Glove stopped', false);
    setWaitingMessage('Glove detection stopped', 'No glove or demo readings are being processed. Select Connect or Demo to start.');
    const matchStatus = $('gloveMatchStatus');
    if (matchStatus) matchStatus.textContent = 'Stopped — no new predictions are being processed.';
    setDebugText(`State: STOPPED | No new predictions are being processed.\n${profileDiagnostics()}`, true);
  }

  // ── Connect controls ─────────────────────────────────────────────────────
  window.EchoHandRecognizer.onProfilesChanged = updateProfileDisplay;
  document.addEventListener('DOMContentLoaded', () => {
    updateProfileDisplay();
    $('connectGloveBtn')?.addEventListener('click', () => {
      const input = $('gloveIpAddress');
      try {
        const url = buildWebSocketUrl(input?.value || '');
        if (input) localStorage.setItem('echohand_glove_ip', input.value.trim());
        connectWS(url);
      } catch (error) {
        setStatus('Glove address required', false);
        setWaitingMessage('Enter the ESP32 address', error.message);
        input?.focus();
      }
    });

    const ipInput = $('gloveIpAddress');
    if (ipInput) {
      ipInput.value = localStorage.getItem('echohand_glove_ip') || '';
      ipInput.addEventListener('keydown', event => {
        if (event.key === 'Enter') $('connectGloveBtn')?.click();
      });
    }
    $('gloveDemoBtn')?.addEventListener('click', runDemo);
    $('stopGloveBtn')?.addEventListener('click', stop);

    $('gloveSpeakBtn')?.addEventListener('click', () => {
      const txt = $('gloveGestureDisplay')?.textContent;
      if (_mode !== 'STOPPED' && txt && txt !== '—') window.EchoHandSpeech?.speak(txt);
    });
  });

  // ── Stop everything when modal closes ───────────────────────────────────
  window.EchoHandGlove = {
    initialize: stop,
    stop,
    get mode() { return _mode; },
    // Optional callback — set this to receive every committed gesture label.
    // Signature: onFlex(label: string, flex: number[5])
    // Example: window.EchoHandGlove.onFlex = (label, flex) => console.log(label);
    onFlex: null,
  };

})();
