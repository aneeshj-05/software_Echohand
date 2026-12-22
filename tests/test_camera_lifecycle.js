const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class Element {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.innerHTML = '';
    this.hidden = false;
    this.style = {};
    this.listeners = {};
    this.readyState = 0;
  }

  addEventListener(event, callback) {
    (this.listeners[event] ||= []).push(callback);
  }

  click() {
    for (const callback of this.listeners.click || []) callback({});
  }
}

const ids = [
  'cameraStatusLabel', 'cameraStatusIndicator', 'cameraPlaceholder', 'cameraFeed',
  'cameraStateTitle', 'cameraStateText', 'startCameraBtn', 'stopCameraBtn',
  'cameraSubtitle', 'cameraSpeakBtn', 'cameraDemoBtn', 'clearCameraBtn',
];
const elements = Object.fromEntries(ids.map(id => [id, new Element(id)]));
let resolveMedia;
let stoppedTracks = 0;
let fetchCalls = [];
const navigatorMock = {
  mediaDevices: {
    getUserMedia: () => new Promise(resolve => { resolveMedia = resolve; }),
  },
};
const documentMock = {
  getElementById: id => elements[id] || null,
  createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => '' }),
  addEventListener(event, callback) {
    if (event === 'DOMContentLoaded') callback();
  },
};
const windowMock = { EchoHandSpeech: { speak() {}, stop() {} }, EchoHandEmergency: {} };
const context = {
  window: windowMock,
  document: documentMock,
  navigator: navigatorMock,
  AbortController,
  fetch: (...args) => {
    fetchCalls.push(args);
    return Promise.resolve({ ok: true, json: async () => ({}) });
  },
  setInterval: () => 1,
  clearInterval() {},
  console,
};

vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, '../frontend/js/camera.js'), 'utf8'),
  context
);

async function run() {
  const starting = windowMock.EchoHandCamera.startCamera();
  windowMock.EchoHandCamera.stopCamera();
  resolveMedia({
    getTracks: () => [{ stop() { stoppedTracks++; } }],
  });
  await starting;
  assert.strictEqual(stoppedTracks, 1);
  assert.strictEqual(fetchCalls.length, 1);
  assert.strictEqual(fetchCalls[0][0], '/api/asl/stop');
  assert.strictEqual(elements.cameraStatusLabel.textContent, 'Camera inactive');
  assert.strictEqual(elements.cameraSpeakBtn.hidden, true);
  console.log('Camera start/stop race test passed.');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
