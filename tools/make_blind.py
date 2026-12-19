#!/usr/bin/env python3
"""Build a blind text-reconstruction dataset from a Taptrace capture.

Reads ``captures/<sessionId>.json`` and writes two files to
``captures/derived/``:

  <sessionId>_blind.json  sensor stream + tap times, WITHOUT key characters or
                          the final text (attach this to a model)
  <sessionId>_truth.json  ground truth for scoring (do NOT attach)

Usage:
  python3 tools/make_blind.py                       # latest capture
  python3 tools/make_blind.py s_20261218_215238     # by session id
  python3 tools/make_blind.py captures/s_20261218_215238.json
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CAPTURES_DIR = ROOT / "captures"
DERIVED_DIR = CAPTURES_DIR / "derived"


def resolve_capture(value: str | None) -> Path:
    if value is None:
        files = sorted(CAPTURES_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime)
        if not files:
            raise SystemExit(f"no captures found in {CAPTURES_DIR}")
        return files[-1]

    candidate = Path(value)
    if candidate.is_file():
        return candidate.resolve()

    for option in (CAPTURES_DIR / f"{value}.json", CAPTURES_DIR / value):
        if option.is_file():
            return option

    raise SystemExit(f"capture not found: {value}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("capture", nargs="?", help="session id or path (default: latest)")
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=DERIVED_DIR,
        help=f"output directory (default: {DERIVED_DIR.relative_to(ROOT)})",
    )
    args = parser.parse_args()

    path = resolve_capture(args.capture)
    capture = json.loads(path.read_text(encoding="utf-8"))

    accelerometer = sorted(capture.get("accelerometer") or [], key=lambda row: row[0])
    gyroscope = sorted(capture.get("gyroscope") or [], key=lambda row: row[0])
    keys = capture.get("keys") or []
    if not accelerometer or not gyroscope:
        raise SystemExit(f"no IMU data in {path}")

    # Merge the two ~100 Hz streams by sample index (they run in lockstep,
    # with a timestamp difference well below 1 ms in practice).
    n = min(len(accelerometer), len(gyroscope))
    samples = [
        [
            round(float(accelerometer[i][0]), 3),
            round(float(accelerometer[i][2]), 5),
            round(float(accelerometer[i][3]), 5),
            round(float(accelerometer[i][4]), 5),
            round(float(gyroscope[i][2]), 5),
            round(float(gyroscope[i][3]), 5),
            round(float(gyroscope[i][4]), 5),
        ]
        for i in range(n)
    ]

    sid = capture.get("sessionId") or path.stem
    device = capture.get("device") or {}
    duration_ms = capture.get("durationMs")
    if duration_ms is None and samples:
        duration_ms = int(round(samples[-1][0]))

    span_ms = samples[-1][0] - samples[0][0]
    rate_hz = round(1000.0 * (len(samples) - 1) / span_ms, 1) if span_ms > 0 else 100.0

    blind = {
        "session": sid,
        "device": device.get("model") or "iPhone",
        "os": device.get("os") or "",
        "recordingMs": duration_ms,
        "rateHz": rate_hz,
        "about": (
            "Recording from an iPhone: the user typed text on the system keyboard. "
            "tMs is milliseconds since the start of the recording. accel is acceleration "
            "in g (gravity included, ~1 g); gyro is angular velocity in rad/s. Each row "
            "of samples is [tMs, ax, ay, az, gx, gy, gz]. tapTimesMs are the moments "
            "when the OS reported that a character was entered; which character it was "
            "is hidden. Recover the typed text."
        ),
        "columns": ["tMs", "ax", "ay", "az", "gx", "gy", "gz"],
        "tapCount": len(keys),
        "tapTimesMs": [round(float(k["tMs"]), 3) for k in keys],
        "samples": samples,
    }
    truth = {
        "session": sid,
        "text": capture.get("text", ""),
        "keyCount": len(keys),
        "keys": [{"tMs": round(float(k["tMs"]), 3), "key": str(k.get("key", ""))} for k in keys],
    }

    out_dir = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    blind_path = out_dir / f"{sid}_blind.json"
    truth_path = out_dir / f"{sid}_truth.json"
    blind_path.write_text(
        json.dumps(blind, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    truth_path.write_text(json.dumps(truth, ensure_ascii=False, indent=2), encoding="utf-8")

    print("blind (attach to model):", blind_path, f"({blind_path.stat().st_size / 1024:.1f} KB)")
    print("truth (for scoring):    ", truth_path)
    print("samples:", len(samples), "taps:", len(keys))
    return 0


if __name__ == "__main__":
    sys.exit(main())
