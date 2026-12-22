const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class Element {
  constructor(id) {
    this.id = id;
    this.hidden = false;
    this.textContent = '';
    this.style = {};
    this.attributes = {};
    this.listeners = {};
    this.classList = {
      values: new Set(),
      add: value => this.classList.values.add(value),
      remove: value => this.classList.values.delete(value),
      contains: value => this.classList.values.has(value),
    };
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

  removeAttribute(name) {
    delete this.attributes[name];
  }
}

const ids = [
  'dbGreeting', 'dbUserName', 'guestBanner', 'openGloveBtn', 'openCameraBtn',
  'dbLogoutBtn', 'closeCameraModal', 'closeGloveModal', 'closeAslModal',
  'closeEmergencyModal', 'cameraModal', 'gloveModal', 'aslModal',
  'emergencyModal', 'modalBackdrop',
];
const elements = Object.fromEntries(ids.map(id => [id, new Element(id)]));
const documentMock = {
  body: { style: {} },
  getElementById: id => elements[id] || null,
  querySelectorAll(selector) {
    if (selector === '.eh-modal.is-open') {
      return ['cameraModal', 'gloveModal', 'aslModal', 'emergencyModal']
        .map(id => elements[id])
        .filter(element => element.classList.contains('is-open'));
    }
    return [];
  },
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  },
  addEventListener(event, callback) {
    if (event === 'DOMContentLoaded') callback();
  },
};

let gloveStops = 0;
let gloveInitializations = 0;
let cameraStops = 0;
let cameraInitializations = 0;
const windowMock = {
  EchoHandGlove: {
    stop() { gloveStops++; },
    initialize() { gloveInitializations++; },
  },
  EchoHandCamera: {
    stopCamera() { cameraStops++; },
    initialize() { cameraInitializations++; },
  },
};
const context = {
  window: windowMock,
  document: documentMock,
  localStorage: { getItem: () => null, removeItem() {} },
  Date,
};

vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, '../frontend/js/dashboard.js'), 'utf8'),
  context
);

elements.openGloveBtn.click();
assert.strictEqual(gloveInitializations, 1);
elements.openCameraBtn.click();
assert.strictEqual(gloveStops, 1);
assert.strictEqual(cameraInitializations, 1);
elements.closeCameraModal.click();
assert.strictEqual(cameraStops, 1);

elements.openGloveBtn.click();
elements.closeGloveModal.click();
assert.strictEqual(gloveStops, 2);

elements.openCameraBtn.click();
elements.openGloveBtn.click();
assert.strictEqual(cameraStops, 2);
assert.strictEqual(gloveInitializations, 3);

console.log('Dashboard modal input lifecycle tests passed.');
