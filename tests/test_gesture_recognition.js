const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const context = { window: {} };
vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, '../frontend/js/gestureRecognition.js'), 'utf8'),
  context
);

const recognizer = context.window.EchoHandRecognizer;
const expected = {
  HELLO: [178, 217, 180, 167],
  HELP: [184, 189, 178, 129],
  NO: [146, 207, 179, 178],
  SORRY: [201, 176, 135, 161],
  'THANK YOU': [376, 228, 214, 146],
  YES: [206, 210, 230, 124],
};

for (const [label, center] of Object.entries(expected)) {
  assert.strictEqual(recognizer.classify(center), label);
  assert.strictEqual(
    recognizer.classify({ flex: [...center.map(value => value / 1000), 0] }),
    label
  );
  assert.ok(recognizer.prototypes[label].maxDist > 0);
  assert.strictEqual(recognizer.prototypes[label].bands.length, 4);
}

assert.strictEqual(recognizer.classify([0, 0, 0, 0]), null);
assert.strictEqual(recognizer.classify([150, 200, 180, 160]), null);
assert.strictEqual(recognizer.classify([2000, 200, 180, 160]), null);
assert.strictEqual(recognizer.classify([NaN, 200, 180, 160]), null);
assert.strictEqual(recognizer.classify({ thumb: 180, index: 210 }), null);
assert.strictEqual(recognizer.classify({ flex: [0.2, 0.2] }), null);
assert.strictEqual(recognizer.classify([1000, 1000, 1000, 1000]), 'HELP');
assert.strictEqual(recognizer.classify([950, 950, 950, 950]), 'HELP');
assert.notStrictEqual(recognizer.classify([900, 1000, 1000, 1000]), 'HELP');
assert.strictEqual(recognizer.classify([1000, 606, 51, 1000]), 'HELLO');
assert.strictEqual(recognizer.classify([900, 506, 0, 900]), 'HELLO');
assert.strictEqual(recognizer.classify([1000, 706, 151, 1000]), 'HELLO');
assert.notStrictEqual(recognizer.classify([1000, 707, 51, 1000]), 'HELLO');
assert.deepStrictEqual(
  Array.from(recognizer.prototypes.HELLO.bands, band => Array.from(band)),
  [[900, 1000], [506, 706], [0, 151], [900, 1000]]
);
assert.strictEqual(recognizer.prototypes.HELLO.provisional, true);
assert.deepStrictEqual(
  Array.from(recognizer.prototypes.HELP.bands, band => Array.from(band)),
  [[950, 1000], [950, 1000], [950, 1000], [950, 1000]]
);
assert.strictEqual(recognizer.prototypes.HELP.provisional, true);
assert.strictEqual(recognizer.classify([781, 1000, 1000, 1000]), 'SORRY');
assert.strictEqual(recognizer.classify([731, 950, 950, 950]), 'SORRY');
assert.notStrictEqual(recognizer.classify([900, 1000, 1000, 1000]), 'SORRY');
assert.deepStrictEqual(
  Array.from(recognizer.prototypes.SORRY.bands, band => Array.from(band)),
  [[731, 831], [950, 1000], [950, 1000], [950, 1000]]
);
assert.strictEqual(recognizer.prototypes.SORRY.provisional, true);
assert.strictEqual(recognizer.classify([1000, 1000, 133, 1000]), 'THANK YOU');
assert.strictEqual(recognizer.classify([900, 900, 33, 900]), 'THANK YOU');
assert.strictEqual(recognizer.classify([1000, 1000, 233, 1000]), 'THANK YOU');
assert.notStrictEqual(recognizer.classify([1000, 1000, 234, 1000]), 'THANK YOU');
assert.deepStrictEqual(
  Array.from(recognizer.prototypes['THANK YOU'].bands, band => Array.from(band)),
  [[900, 1000], [900, 1000], [33, 233], [900, 1000]]
);
assert.strictEqual(recognizer.prototypes['THANK YOU'].provisional, true);
assert.strictEqual(recognizer.classify([1000, 485, 306, 1000]), 'YES');
assert.strictEqual(recognizer.classify([900, 385, 206, 900]), 'YES');
assert.strictEqual(recognizer.classify([1000, 585, 406, 1000]), 'YES');
assert.notStrictEqual(recognizer.classify([1000, 585, 407, 1000]), 'YES');
assert.deepStrictEqual(
  Array.from(recognizer.prototypes.YES.bands, band => Array.from(band)),
  [[900, 1000], [385, 585], [206, 406], [900, 1000]]
);
assert.strictEqual(recognizer.prototypes.YES.provisional, true);
assert.deepStrictEqual(
  Array.from(recognizer.analyze([0, 1000, 0, 1000]).values),
  [0, 1000, 0, 1000]
);
assert.deepStrictEqual(
  Array.from(recognizer.analyze({ flex: [0, 1, 0.5, 0.25] }).values),
  [0, 1000, 500, 250]
);

const customCsv = [
  'timestamp,trial,gesture,thumb,index,middle,ring',
  ...Array.from({ length: 12 }, (_, index) =>
    `${index},hello-trial,HELLO,${100 + index % 2},200,300,400`
  ),
  ...Array.from({ length: 12 }, (_, index) =>
    `${index},help-trial,HELP,700,600,500,400`
  ),
  '11,help-trial,HELP,700,600,500,400',
  'malformed,row',
  '1,help-trial,HELP,700,600,500,1001',
  '1,unknown-trial,UNKNOWN,200,300,400,500',
].join('\n');
assert.strictEqual(recognizer.loadDatasetCsv(customCsv), 2);
assert.deepStrictEqual(Array.from(recognizer.prototypes.HELLO.center), [1000, 606, 51, 1000]);
assert.strictEqual(recognizer.classify([100, 200, 300, 400]), null);
assert.strictEqual(recognizer.classify([1000, 1000, 1000, 1000]), 'HELP');
assert.strictEqual(recognizer.classify([1000, 1000, 133, 1000]), 'THANK YOU');
assert.strictEqual(recognizer.prototypes.HELLO.maxDist, 1.05);
assert.strictEqual(recognizer.prototypes.HELP.calibrated, false);
assert.strictEqual(recognizer.prototypes.HELP.provisional, true);
assert.strictEqual(recognizer.classify([781, 1000, 1000, 1000]), 'SORRY');
assert.strictEqual(recognizer.prototypes.SORRY.provisional, true);
assert.strictEqual(recognizer.profileStatus.source, 'dataset');
assert.strictEqual(recognizer.profileStatus.sampleCounts.HELLO, 12);
assert.strictEqual(recognizer.profileStatus.duplicateRows, 1);
assert.strictEqual(recognizer.profileStatus.malformedRows, 1);
assert.strictEqual(recognizer.profileStatus.outOfRangeRows, 1);
assert.strictEqual(recognizer.profileStatus.ignoredRows, 1);

const trialCsv = [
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
recognizer.loadDatasetCsv(trialCsv);
assert.strictEqual(recognizer.profileStatus.validation.HELLO.correct, 24);
assert.strictEqual(recognizer.profileStatus.validation.HELP.correct, 24);
assert.strictEqual(recognizer.profileStatus.validation.HELLO.samples, 24);
assert.strictEqual(recognizer.classify([100, 200, 300, 400]), 'HELLO');
assert.strictEqual(recognizer.classify([1000, 606, 51, 1000]), 'HELLO');
assert.strictEqual(recognizer.classify([1000, 1000, 1000, 1000]), 'HELP');
assert.strictEqual(recognizer.classify([700, 600, 500, 400]), 'HELP');
assert.strictEqual(recognizer.prototypes.HELLO.calibrated, false);
assert.strictEqual(recognizer.analyze([1000, 606, 51, 1000]).minMargin, recognizer.prototypes.HELLO.minMargin);
assert.deepStrictEqual(
  Array.from(recognizer.getDemoProfiles(), profile => profile.label),
  ['HELLO', 'HELP', 'NO', 'SORRY', 'THANK YOU', 'YES']
);
assert.deepStrictEqual(
  Array.from(recognizer.getDemoProfiles().find(profile => profile.label === 'THANK YOU').center),
  [1000, 1000, 133, 1000]
);
assert.deepStrictEqual(
  Array.from(recognizer.getDemoProfiles().find(profile => profile.label === 'YES').center),
  [1000, 485, 306, 1000]
);

console.log('Gesture recognizer tests passed.');
