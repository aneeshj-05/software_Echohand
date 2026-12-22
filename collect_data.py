import csv
import time
from datetime import datetime
from pathlib import Path

import serial

PORT = "COM4"  # Change this to your ESP32 port
BAUD = 115200
ADC_MAX = 4095
ADC_CEIL = 1000
GESTURES = {"HELLO", "HELP", "NO", "SORRY", "THANK YOU", "YES"}

OUTPUT_FILE = Path(__file__).resolve().parent / "frontend" / "gesture_dataset_live.csv"
FIELDS = ["timestamp", "trial", "gesture", "thumb", "index", "middle", "ring"]


def normalize_readings(values):
    if len(values) != 4 or any(value < 0 or value > ADC_MAX for value in values):
        return None
    return [round(value * ADC_CEIL / ADC_MAX) for value in values]


def main():
    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    if OUTPUT_FILE.exists() and OUTPUT_FILE.stat().st_size:
        with OUTPUT_FILE.open(newline="", encoding="utf-8") as dataset:
            if next(csv.reader(dataset), []) != FIELDS:
                raise ValueError(f"Unexpected CSV header in {OUTPUT_FILE}")

    try:
        with serial.Serial(PORT, BAUD, timeout=1) as esp:
            time.sleep(2)
            esp.reset_input_buffer()

            new_file = not OUTPUT_FILE.exists() or OUTPUT_FILE.stat().st_size == 0
            with OUTPUT_FILE.open("a", newline="", encoding="utf-8") as dataset:
                writer = csv.writer(dataset)
                if new_file:
                    writer.writerow(FIELDS)
                    dataset.flush()

                print(f"Recording normalized 0-{ADC_CEIL} readings to {OUTPUT_FILE}")
                print(f"Raw serial range: 0-{ADC_MAX}. Change ADC_MAX if your ESP32 uses another scale.")
                trial_number = 0

                while True:
                    gesture = input(
                        "\nGesture (HELLO, HELP, NO, SORRY, THANK YOU, YES; or QUIT): "
                    ).strip().upper()
                    if gesture == "QUIT":
                        break
                    if gesture not in GESTURES:
                        print("Choose one of the listed gesture names.")
                        continue

                    try:
                        duration = float(input("Record this pose for seconds (try 3-5): "))
                    except ValueError:
                        print("Enter a valid number of seconds.")
                        continue
                    if duration <= 0:
                        print("Duration must be greater than zero.")
                        continue

                    trial_number += 1
                    trial = f"{datetime.now().strftime('%Y%m%d-%H%M%S')}-{trial_number:03d}"
                    count = 0
                    raw_min = [ADC_MAX] * 4
                    raw_max = [0] * 4
                    end_time = time.monotonic() + duration
                    while time.monotonic() < end_time:
                        line = esp.readline().decode("utf-8", errors="ignore").strip()
                        try:
                            raw_values = [int(value.strip()) for value in line.split(",")]
                        except ValueError:
                            continue

                        readings = normalize_readings(raw_values)
                        if readings is None:
                            continue

                        raw_min = [min(low, value) for low, value in zip(raw_min, raw_values)]
                        raw_max = [max(high, value) for high, value in zip(raw_max, raw_values)]
                        writer.writerow([
                            round(time.time(), 3),
                            trial,
                            gesture,
                            *readings,
                        ])
                        count += 1

                    dataset.flush()
                    print(f"Saved {count} readings for {gesture} (trial {trial}).")
                    if count == 0:
                        print("No valid readings. Check the serial format and ADC_MAX.")
                    else:
                        print(f"Raw min/max T/I/M/R: {raw_min} / {raw_max}.")

    except serial.SerialException as error:
        raise RuntimeError(
            f"Could not read {PORT}: {error}. Check the COM port and close Arduino Serial Monitor."
        ) from error

    print(f"\nDataset ready: {OUTPUT_FILE}")
    print("Collect at least 3 separate trials for every gesture you want to recognize.")
    print("Reload the dashboard after recording; it loads this CSV to build the profiles.")


if __name__ == "__main__":
    main()
