# EchoHand — Real-Time ASL Sign-to-Speech

Webcam → MediaPipe skeleton → pretrained LSTM → stabilized word → offline TTS.

Built on the pretrained model from [signspeak](https://github.com/UnmannedArchive/signspeak).
No training required.

---

## Model verification

The pretrained `sign_lstm.pt` ships directly from the signspeak repo (3.2 MB).
It was trained on 225 WLASL clips across **18 signs** using a bidirectional LSTM
over MediaPipe Holistic skeleton features. Reported held-out accuracy: **44.1%**
(~8× the 5.6% random baseline).

### Verified vocabulary (18 words — the model's actual labels)

| Label | Notes |
|-------|-------|
| `before` | |
| `candy` | |
| `computer` | |
| `deaf` | reliable per confusion matrix |
| `drink` | reliable |
| `fine` | |
| `finish` | confuses with `computer` |
| `hearing` | reliable |
| `hot` | |
| `kiss` | confuses with `deaf` |
| `like` | |
| `no` | reliable |
| `now` | reliable |
| `orange` | |
| `white` | |
| `who` | |
| `wrong` | |
| `yes` | reliable |

**Why not HELLO, PLEASE, THANK YOU, etc.?**
Those words are not in the pretrained model's label set. Mapping an unrelated
sign to a requested word would produce fabricated results. The 18 labels above
are the only ones the model was trained on.

---

## Ubuntu system packages

```bash
sudo apt-get install -y python3-espeak espeak libespeak1
# pyttsx3 uses espeak as its Linux TTS backend
```

---

## Installation

```bash
git clone <this-repo>
cd echohand_ASL

python3 -m venv .venv
source .venv/bin/activate

pip install -r requirements.txt

# Download pretrained weights + MediaPipe model (~17 MB total)
python setup_assets.py
```

---

## Run

```bash
source .venv/bin/activate
python main.py
```

| Key | Action |
|-----|--------|
| `q` / `Esc` | Quit |
| `r` | Reset stabilizer (clear held sign) |

---

## How it works

```
webcam frame
  → MediaPipe HolisticLandmarker  (holistic_landmarker.task)
  → normalize_landmarks()          (shoulder-anchored, scale-invariant)
  → rolling 32-frame buffer
  → bidirectional LSTM             (sign_lstm.pt)
  → softmax top-1 + confidence
  → Stabilizer                     (8 consistent frames → commit)
  → Speaker (pyttsx3, daemon thread, async)
```

**Stabilizer logic:**
- A word is committed after 8 consecutive frames agree with confidence ≥ 0.50.
- Predictions in the 50–75% confidence range can be spoken; confidence above
  75% is also accepted. The temporal consistency check remains to reduce
  one-frame false detections.
- The same word is not re-spoken while the sign is held.
- After 12 frames with no confident prediction (neutral position), the stabilizer
  re-arms and the same sign can fire again.

---

## Project structure

```
echohand_ASL/
├── main.py                      # entry point
├── setup_assets.py              # downloads model files
├── requirements.txt
├── models/
│   ├── sign_lstm.pt             # pretrained weights (from signspeak)
│   ├── labels.json              # 18 class labels
│   └── holistic_landmarker.task # MediaPipe model
├── src/
│   ├── config.py                # constants (must match training)
│   ├── recognition/
│   │   ├── landmarks.py         # feature extraction (copied from signspeak)
│   │   ├── model.py             # LSTM definition + loader
│   │   └── stabilizer.py       # debounce + re-arm logic
│   ├── speech/
│   │   └── tts.py               # async pyttsx3 speaker
│   └── desktop/
│       └── hud.py               # OpenCV HUD overlay
└── tests/
    ├── test_stabilizer.py       # 10 automated tests
    ├── test_tts.py              # 5 automated tests (pyttsx3 mocked)
    └── test_labels_and_landmarks.py  # 8 automated tests
```

---

## Automated tests

```bash
source .venv/bin/activate
python -m pytest tests/ -v
```

**70 Python tests, all automated (no webcam needed), plus the glove classifier test:**

| File | What is tested |
|------|---------------|
| `test_stabilizer.py` | debounce fires after N frames, not before; inconsistent frames reset window; duplicate suppression while held; re-arm after neutral; no re-arm before enough neutral frames; correct label returned; different signs independent; reset clears state |
| `test_tts.py` | same word not re-queued; different words both queued; speak() returns immediately (non-blocking); pyttsx3 say() called; rate/volume set |
| `test_labels_and_landmarks.py` | labels.json exists; 18 strings; expected words present; no duplicates; output shape; zero vector when pose absent; missing hand zero-filled; translation invariance |
| `test_gesture_recognition.js` | glove prototype matches, ambiguous/out-of-range rejection, normalized input compatibility |

Run the browser-classifier test with `node tests/test_gesture_recognition.js`.

---

## Manual hardware checklist

These require a webcam and speakers — run after `python main.py`:

- [ ] Window opens showing live mirrored webcam feed
- [ ] Skeleton overlay (yellow pose, green/blue hands) appears when you stand in frame
- [ ] Buffer fill bar (top-right) fills as you hold a pose
- [ ] Top-3 live guesses appear in bottom-left with confidence %
- [ ] Signing `YES` (nodding fist) commits the word and displays it top-left
- [ ] `YES` is spoken aloud via speakers
- [ ] Holding `YES` does NOT repeat the speech
- [ ] Returning to neutral and signing `YES` again speaks it a second time
- [ ] Signing `NO` (two-finger shake) commits and speaks "no"
- [ ] Signing `DRINK` (thumb-to-mouth) commits and speaks "drink"
- [ ] `r` key resets the stabilizer mid-sign
- [ ] `q` / `Esc` closes the window cleanly

---

## Known limitations

- 44.1% held-out accuracy on 18 classes. Expect misclassifications, especially
  `finish`↔`computer` and `kiss`↔`deaf`.
- The pretrained model reports 44.1% held-out accuracy on its 18 WLASL classes.
  It has not been retrained on EchoHand users; a better accuracy claim requires
  representative labeled webcam sequences and a new held-out evaluation.
- Lost pose tracking clears the rolling sequence so predictions cannot mix
  stale frames from before tracking was lost with a newly detected sign.
- Model was trained on WLASL dataset signers; your webcam appearance may differ
  (domain gap). The skeleton normalization reduces but does not eliminate this.
- Requires good lighting and a clear upper-body view.
- Only isolated word recognition — no grammar, no sentence structure.

## Glove recognition

The Smart Glove uses its own static flex-pattern classifier. It is separate
from the webcam LSTM model, and currently recognizes only `HELLO`, `HELP`,
`NO`, `SORRY`, `THANK YOU`, and `YES`. It cannot recognize the webcam model's
18-word vocabulary or signs distinguished mainly by movement.

### Connect the ESP32

The browser expects an ESP32-hosted WebSocket at
`ws://<ESP32-IP>:81/ws`. The Smart Glove panel has an IP field and a **Connect**
button; enter an address such as `192.168.1.42` or `192.168.1.42:81`. The
**Demo** button only tests the interface and does not read the physical glove.

The ESP32 must be running firmware that joins the same Wi-Fi network as the
computer and hosts that WebSocket endpoint. This repository contains the
browser client and a serial data-collection script, but does not contain ESP32
firmware; entering an IP alone cannot start the sensor server.

Send one JSON object per reading. Supported formats:

```json
{"thumb":165,"index":225,"middle":208,"ring":160}
```

These are raw readings on the same 0–1000 scale used by the recorded dataset.
If sending raw ADC values on a different full scale, include that scale, for
example `{"thumb":675,"index":900,"middle":832,"ring":640,"adcMax":4095}`.
Alternatively send normalized values from 0 to 1:

```json
{"flex":[0.165,0.225,0.208,0.160,0]}
```

The little-finger value is ignored. After the WebSocket connects, the page now
waits for a valid sensor message before showing live readings; a connected
socket without readings is not considered a working glove connection.

Sensor bars display ADC-equivalent input levels, **not percent bend**. When
sending `{ "flex": [...] }`, each value is interpreted as a fraction of 1000;
`1.0` therefore means `1000` ADC-equivalent. Outside the provisional HELP and
SORRY image-based ranges below, if all four bars stay at 1000, check the live
firmware readings and scaling first: a classifier cannot tell gestures apart
if every sensor is saturated or stuck at the same value.

### Get useful word predictions

1. **Check live input first.** Start EchoHand and open the dashboard's Smart
   Glove panel. Enter the ESP32 IP and click **Connect**. The four working
   sensor bars should change as you bend each finger; the labels show
   ADC-equivalent levels, not bend percentages. If the page says
   **Connected, no sensor data**, the WebSocket handshake worked but firmware
   has not sent a supported JSON message to `/ws`.
2. **Check sensor scale and wiring.** Open **Sensor target ranges by word** in
   the Smart Glove panel. Compare live T / I / M / R readings with those bands.
   HELLO retains its provisional image-based range: Thumb 947–1000, Index
   607–807, Middle 0–50, and Ring 950–1000 ADC-equivalent.
   HELP also has its own provisional image-based range: Thumb, Index, Middle,
   and Ring are each 950–1000 ADC-equivalent, based on the screenshot reading
   1000 / 1000 / 1000 / 1000. SORRY has its own provisional range: Thumb
   731–831, Index 950–1000, Middle 950–1000, and Ring 950–1000 ADC-equivalent,
   centered on the screenshot reading 781 / 1000 / 1000 / 1000. All three
   image-based ranges use an initial tolerance around one image, not ranges
   validated across separate trials. The screenshot's Little value is 0, and
   the little-finger sensor is ignored. If all sensors sit at 1000 outside the
   provisional HELP pose, check firmware scaling or wiring.
   Calibrate/re-record profiles for this glove; do not just increase the
   confidence threshold.
3. **Record a glove-specific CSV.** Install `pyserial` if needed, set `PORT`,
   `BAUD`, and `ADC_MAX` at the top of `collect_data.py` to match your ESP32,
   close Arduino Serial Monitor, and run `python collect_data.py`. `ADC_MAX`
   is the maximum raw value printed on the serial port (commonly 4095 for
   ESP32 12-bit ADC); the script converts samples to the same 0–1000 scale used
   by the browser. Hold one supported pose steadily for each 3–5 second trial.
   Repeat every word in at least three separate trials. The script creates or
   appends to `frontend/gesture_dataset_live.csv` and does not modify the
   existing `gesture_dataset.csv`. To start a clean recording, move the live
   CSV elsewhere before collecting; the collector intentionally appends.
4. **Use the new profiles.** The dashboard loads
   `frontend/gesture_dataset_live.csv` on page load, calculates medians and
   sensor ranges from it, and updates live recognition. Demo cycles through all
   six supported labels using mock readings; those outputs only test the UI,
   do not read the glove, and do not validate recognition. At least
   8 valid samples for each of two gestures are required to load a CSV; collect
   at least three separate trials for every gesture before relying on results.
   Diagnostics show row counts, trial counts, CSV problems, distance scores,
   and leave-one-trial-out results where there are multiple trials. Per-word
   distance limits and minimum margins are calibrated only from correctly
   matched held-out trials; words without such samples are marked uncalibrated
   and are not automatically recognized. This calibration is not a claim of
   field accuracy. The current CSV has only two trials for HELLO and HELP and
   one for every other word; the held-out results are poor, so it is not ready
   to support reliable predictions. The HELLO, HELP, and SORRY image-based
   ranges are special provisional live rules and are not covered by those CSV
   held-out results.
   Collect additional separate trials.
   Keep the dashboard and ESP32 on matching scales (for raw WebSocket readings,
   set `adcMax` to the same maximum represented by `ADC_MAX`; normalized
   `flex` values should be raw sensor readings divided by that maximum). Reload
   the dashboard after recording. The displayed fit limit is a distance
   score, not a probability.
5. **Hold a static pose.** The browser requires the same supported pattern for
   several consecutive readings before committing/speaking a word. Return to a
   neutral pose between repeated attempts. Flex-only sensors cannot tell apart
   signs that need hand movement, orientation, or facial expression.

Use **Stop** or close the Smart Glove modal to cancel the active WebSocket or
demo timer, clear the displayed prediction, and stop speech. Recognition
diagnostics distinguish LIVE and DEMO data from STOPPED state.

The checked-in `gesture_dataset.csv` is a historical dataset; the dashboard
uses the new glove-specific `frontend/gesture_dataset_live.csv` when present.
The prototype classifier is still a static flex-pattern matcher, not a
sequence model; flex sensors cannot recognize motion or hand orientation.
Validate with separate trials before relying on predictions.

---

## Firebase Cloud Messaging (FCM) Integration

EchoHand sends real-time push alerts via **Firebase Cloud Messaging**. When an emergency is triggered (via camera/glove HELP gesture or the emergency button), registered emergency contacts receive a push notification containing the user's live GPS coordinates and Google Maps link.

### 1. Architecture Overview

```
[HELP Gesture / Panic Button]
           ↓
window.EchoHandEmergency.triggerEmergency()
           ↓
Browser Geolocation API (lat, lng)
           ↓
POST /api/emergency/alert (JWT Authenticated)
           ↓
Flask Backend & Firebase Admin SDK
           ↓
Firebase Cloud Messaging (Multicast Web Push)
           ↓
Service Worker (frontend/firebase-messaging-sw.js)
           ↓
High-Priority Emergency Notification on Contact Devices
```

### 2. Firebase Setup Requirements

1. **Create a Firebase Project**:
   - Go to the [Firebase Console](https://console.firebase.google.com/) and create a project (e.g. `echohand-emergency`).
2. **Register Web App**:
   - In Project Settings, under **General**, add a Web application (e.g. `EchoHand Web`).
   - Copy the configuration object (`apiKey`, `projectId`, `messagingSenderId`, `appId`).
3. **Generate Web Push (VAPID) Key**:
   - In Project Settings, navigate to the **Cloud Messaging** tab.
   - Under **Web configuration** > **Web Push certificates**, click **Generate key pair**.
   - Copy the generated Public key (this is your `FIREBASE_VAPID_KEY`).
4. **Generate Firebase Admin Service Account Key**:
   - Navigate to **Project Settings** > **Service accounts**.
   - Select **Python** and click **Generate new private key**.
   - Save the downloaded JSON file **OUTSIDE** the project repository (e.g. `C:\Users\<user>\credentials\firebase-service-account.json` or `/etc/secrets/`).
   - **SECURITY NOTE**: Never commit or expose this private key file.

### 3. Environment Variable Configuration

Add the following to `backend/.env` (or set in your environment):

```bash
# Path to Firebase Admin service-account credentials JSON (outside repository)
FIREBASE_CREDENTIALS_PATH=C:\path\to\your\credentials\firebase-service-account.json
# Alternatively, standard Google ADC:
# GOOGLE_APPLICATION_CREDENTIALS=C:\path\to\your\credentials\firebase-service-account.json

# Client-side Web Push configuration (safe for frontend exposure)
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_MESSAGING_SENDER_ID=your-messaging-sender-id
FIREBASE_API_KEY=AIzaSy...
FIREBASE_APP_ID=1:...:web:...
FIREBASE_VAPID_KEY=BEl...
```

The dashboard loads Web Push settings at runtime from `GET /api/notifications/config` (backed by `backend/.env`). Do not hard-code Firebase values in `frontend/js/firebase-config.js`.

For **ngrok** or other public HTTPS URLs, add your tunnel host under Firebase Console → **Authentication** → **Settings** → **Authorized domains**, and if your Google Cloud **API key** is HTTP-referrer restricted, allow your ngrok origin (for example `https://*.ngrok-free.app/*`).

### 4. How Emergency Contacts Register Their Devices

Emergency contacts can register their phone or computer browser to receive alerts without needing an EchoHand account password:

1. **Self-Registration (Logged-in User on Contact Device)**:
   - On `dashboard.html`, click the emergency panic button or open the emergency modal.
   - Click **📱 Enable on This Device** next to the contact's name, or **🔔 Enable Emergency Notifications** in the modal footer.
   - The browser prompts for notification permissions → click **Allow**.
   - The device FCM token is securely registered with MongoDB Atlas for that contact.
2. **One-Click Invite Link (Remote Family / Friends)**:
   - On `dashboard.html` in the emergency modal, click **🔗 Share Invite Link** next to any contact.
   - A cryptographically signed 7-day registration link is generated (e.g. `http://localhost:5000/dashboard.html?invite=<token>`).
   - Send this link to your contact using a messaging app, SMS, or email.
   - When the contact opens the link, EchoHand shows an **Emergency Alert Device Registration** prompt.
   - The contact clicks **Enable Emergency Notifications on This Device** and selects **Allow**.
   - Their device is instantly linked to your account.

### 5. Running the Backend Server

Start the Flask server:

```bash
# Windows
python backend/app.py

# Or with batch script
run_server.bat
```

Access the dashboard at `http://localhost:5000/dashboard.html`.

### 6. How to Test Emergency Alerts

1. **Manual Emergency Button**:
   - Click the large red **EMERGENCY HELP** button on `dashboard.html`.
   - The modal opens and status displays location acquisition and alert delivery.
   - Registered push devices receive an FCM notification.
2. **HELP Gesture Detection**:
   - In camera or glove mode, sign **HELP** (or input simulated HELP signal).
   - `window.EchoHandEmergency.onHelpGesture()` automatically triggers the alert workflow with 30-second cooldown protection against repeated bursts.
   - Synthesized speech will announce: *"Help gesture detected. Sending emergency alert."*
3. **GPS Coordinates & Google Maps**:
   - Geolocation coordinates are captured and formatted as `https://www.google.com/maps?q=LAT,LNG`.
   - Clicking the push notification directly opens the location in Google Maps.

### 7. Automated Test Suite

Run the Firebase emergency notification tests:

```bash
python -m pytest tests/test_emergency_fcm.py -v
```

### 8. Browser Push Notification Notes & Limitations

- **HTTPS vs. Localhost**: Browsers only permit Push Notifications and Service Workers on `localhost` (`http://127.0.0.1`) and secure `https://` domains.
- **Background Notifications**: The Service Worker (`frontend/firebase-messaging-sw.js`) receives messages even when EchoHand tabs are closed, as long as the browser is running.
- **Mobile Browsers**:
  - Android Chrome / Firefox support Web Push natively.
  - iOS Safari (16.4+) requires the user to choose **"Add to Home Screen"** before allowing Web Push notifications.
