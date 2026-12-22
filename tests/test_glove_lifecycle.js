const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class Element {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.value = '';
    this.hidden = false;
    this.style = {};
    this.listeners = {};
    this.children = [];
    this.attributes = {};
  }

  addEventListener(event, callback) {
    (this.listeners[event] ||= []).push(callback);
  }

  click() {
    for (const callback of this.listeners.click || []) callback({});
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  replaceChildren() {
    this.children = [];
  }

  appendChild(child) {
    this.children.push(child);
  }
}

const ids = [
  'gloveStatusIndicator', 'gloveStatusText', 'gloveInputState', 'stopGloveBtn',
  'gloveWaitingState', 'gloveWaitingMessage', 'gloveSensors', 'sensorThumb',
  'sensorThumbVal', 'sensorIndex', 'sensorIndexVal', 'sensorMiddle',
  'sensorMiddleVal', 'sensorRing', 'sensorRingVal', 'sensorLittle',
  'sensorLittleVal', 'gloveGestureDisplay', 'gloveSpeakBtn', 'gloveMatchStatus',
  'gloveDebugOutput', 'gloveProfileStatus', 'gloveProfileRows', 'connectGloveBtn',
  'gloveIpAddress', 'gloveDemoBtn',
];
const elements = Object.fromEntries(ids.map(id => [id, new Element(id)]));
elements.gloveWaitingState.querySelector = () => new Element('waitingHeading');

const documentMock = {
  currentScript: null,
  getElementById: id => elements[id] || null,
  createElement: () => new Element('created'),
  addEventListener(event, callback) {
    if (event === 'DOMContentLoaded') callback();
  },
};

let nextTimer = 1;
const timers = new Map();
const cancelledTimers = [];
function fakeSetTimeout(callback) {
  const id = nextTimer++;
  timers.set(id, callback);
  return id;
}
function fakeClearTimeout(id) {
  if (timers.has(id)) {
    cancelledTimers.push(timers.get(id));
    timers.delete(id);
  }
}

const sockets = [];
class FakeWebSocket {
  constructor(url) {
    this.url = url;
    this.closeCount = 0;
    sockets.push(this);
  }

  close() {
    this.closeCount++;
    this.onclose?.();
  }

  send(data) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
}

let speechCount = 0;
let speechStopCount = 0;
let helpEmergencyCount = 0;
let diagnosticClock = 1000;
const windowMock = {
  EchoHandSpeech: {
    speak() { speechCount++; },
    stop() { speechStopCount++; },
  },
  EchoHandEmergency: { onHelpGesture() { helpEmergencyCount++; } },
};
const context = {
  window: windowMock,
  document: documentMock,
  localStorage: { getItem: () => null, setItem() {} },
  WebSocket: FakeWebSocket,
  URL,
  setTimeout: fakeSetTimeout,
  clearTimeout: fakeClearTimeout,
  Date: { now: () => (diagnosticClock += 300) },
  console,
};

vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, '../frontend/js/gestureRecognition.js'), 'utf8'),
  context
);
const testCsv = [
  'timestamp,trial,gesture,thumb,index,middle,ring',
  ...['hello-a', 'hello-b'].flatMap((trial, trialIndex) =>
    Array.from({ length: 12 }, (_, index) =>
      `${trialIndex * 12 + index},${trial},HELLO,100,200,300,400`
    )
  ),
  ...['help-a', 'help-b'].flatMap((trial, trialIndex) =>
    Array.from({ length: 12 }, (_, index) =>
      `${24 + trialIndex * 12 + index},${trial},HELP,700,600,500,400`
    )
  ),
].join('\n');
windowMock.EchoHandRecognizer.loadDatasetCsv(testCsv);
vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, '../frontend/js/glove.js'), 'utf8'),
  context
);

const glove = windowMock.EchoHandGlove;
elements.gloveIpAddress.value = '192.168.1.42';
elements.connectGloveBtn.click();
assert.strictEqual(glove.mode, 'LIVE');
assert.strictEqual(sockets.length, 1);

const help = { thumb: 700, index: 600, middle: 500, ring: 400 };
for (let frame = 0; frame < 4; frame++) sockets[0].send(help);
assert.strictEqual(elements.gloveGestureDisplay.textContent, 'HELP');
assert.strictEqual(speechCount, 1);

elements.connectGloveBtn.click();
assert.strictEqual(sockets.length, 2);
assert.strictEqual(sockets[0].closeCount, 1);
const countBeforeStaleMessage = speechCount;
for (let frame = 0; frame < 4; frame++) sockets[0].send(help);
assert.strictEqual(speechCount, countBeforeStaleMessage);

const fullScale = { thumb: 4095, index: 4095, middle: 4095, ring: 4095, adcMax: 4095 };
sockets[1].send(fullScale);
assert.match(elements.gloveDebugOutput.textContent, /Incoming T\/I\/M\/R: 4095 \/ 4095 \/ 4095 \/ 4095/);
assert.match(elements.gloveDebugOutput.textContent, /Normalized T\/I\/M\/R \(0–1000\): 1000 \/ 1000 \/ 1000 \/ 1000/);

elements.stopGloveBtn.click();
assert.strictEqual(glove.mode, 'STOPPED');
assert.strictEqual(elements.stopGloveBtn.hidden, true);
assert.strictEqual(elements.gloveGestureDisplay.textContent, '—');
assert.match(elements.gloveMatchStatus.textContent, /Stopped/);
assert.ok(speechStopCount > 0);
const speechCountAtStop = speechCount;
for (let frame = 0; frame < 4; frame++) sockets[1].send(help);
assert.strictEqual(speechCount, speechCountAtStop);

elements.gloveDemoBtn.click();
assert.strictEqual(glove.mode, 'DEMO');
const helpEmergencyCountBeforeDemo = helpEmergencyCount;
assert.strictEqual(elements.gloveGestureDisplay.textContent, 'HELLO');
assert.strictEqual(elements.gloveDebugOutput.textContent.includes('Source: DEMO mock output'), true);
assert.strictEqual(elements.gloveDebugOutput.textContent.includes('demo output HELLO (mock; classifier bypassed)'), true);
for (const label of ['HELP', 'NO', 'SORRY', 'THANK YOU', 'YES']) {
  const timerId = [...timers.keys()].at(-1);
  const nextStep = timers.get(timerId);
  timers.delete(timerId);
  nextStep();
  assert.strictEqual(elements.gloveGestureDisplay.textContent, label);
}
assert.strictEqual(helpEmergencyCount, helpEmergencyCountBeforeDemo);
const scheduledDemo = [...timers.values()].at(-1);
elements.gloveDemoBtn.click();
assert.strictEqual(glove.mode, 'DEMO');
assert.strictEqual(timers.size, 1);
elements.stopGloveBtn.click();
assert.strictEqual(glove.mode, 'STOPPED');
const speechCountAfterDemoStop = speechCount;
scheduledDemo();
assert.strictEqual(speechCount, speechCountAfterDemoStop);
assert.strictEqual(glove.mode, 'STOPPED');

elements.gloveDemoBtn.click();
elements.connectGloveBtn.click();
assert.strictEqual(glove.mode, 'LIVE');
assert.strictEqual(timers.size, 0);
assert.strictEqual(sockets.at(-1).closeCount, 0);
glove.stop();

console.log('Glove lifecycle and input-scale tests passed.');
