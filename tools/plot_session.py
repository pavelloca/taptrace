#!/usr/bin/env python3
"""Plot a Taptrace capture: what the phone's IMU did while typing.

Reads ``captures/<sessionId>.json`` and writes three files to
``captures/derived/``:

  <id>_overview.png  full session: raw accel/gyro + high-passed tap signals
  <id>_typing.png    zoom on typing: every keypress + key-aligned averages
  <id>_summary.json  metrics used in the plots

Usage:
  python3 tools/plot_session.py                       # latest capture
  python3 tools/plot_session.py s_20261218_215238     # by session id
  python3 tools/plot_session.py captures/s_20261218_215238.json
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.gridspec import GridSpec
from scipy.ndimage import uniform_filter1d

ROOT = Path(__file__).resolve().parent.parent
CAPTURES_DIR = ROOT / "captures"
DERIVED_DIR = CAPTURES_DIR / "derived"

# --- style -------------------------------------------------------------------
BG = "#0d1117"
PANEL = "#111722"
GRID = "#243044"
TEXT = "#e6eaf2"
MUTED = "#8b95a8"
C_X, C_Y, C_Z = "#ff6b6b", "#51cf66", "#4dabf7"
C_ACC = "#ffd43b"
C_GYR = "#c084fc"
C_KEY = "#9ecbff"
C_PEAK = "#ff8787"

plt.rcParams.update(
    {
        "figure.facecolor": BG,
        "axes.facecolor": PANEL,
        "axes.edgecolor": "#2a3548",
        "axes.labelcolor": MUTED,
        "axes.titlecolor": TEXT,
        "xtick.color": MUTED,
        "ytick.color": MUTED,
        "text.color": TEXT,
        "font.family": "DejaVu Sans",
        "font.size": 10.5,
        "axes.grid": True,
        "grid.color": GRID,
        "grid.linewidth": 0.7,
        "grid.alpha": 0.55,
        "legend.frameon": False,
        "savefig.facecolor": BG,
    }
)

KEY_LABEL = {"space": "SP", "return": "RET", "backspace": "BS"}


def key_label(key: str) -> str:
    return KEY_LABEL.get(key, key)


def shorten(text: str, limit: int) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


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


def group_words(key_rows: list[dict]) -> list[tuple[float, float, str]]:
    """Group taps into words split at space/return (times returned in seconds)."""
    words: list[tuple[float, float, str]] = []
    cur: list[str] = []
    t0 = t1 = None
    for row in key_rows:
        ch = str(row.get("key", "?"))
        ts = float(row.get("t_ms", 0.0)) / 1000.0
        if ch in ("space", "return"):
            if cur and t0 is not None and t1 is not None:
                words.append((t0, t1, "".join(cur)))
            cur, t0, t1 = [], None, None
            continue
        if ch == "backspace":
            if cur:
                cur.pop()
            continue
        if t0 is None:
            t0 = ts
        t1 = ts
        cur.append(ch)
    if cur and t0 is not None and t1 is not None:
        words.append((t0, t1, "".join(cur)))
    return words


def style_axis(ax, ylabel: str | None = None) -> None:
    ax.tick_params(length=3)
    for spine in ("top", "right"):
        ax.spines[spine].set_visible(False)
    if ylabel:
        ax.set_ylabel(ylabel, color=MUTED, fontsize=10)


def moving_avg(sig: np.ndarray, win: int) -> np.ndarray:
    return uniform_filter1d(sig, size=win, axis=0, mode="nearest")


def lag_peak(t_sig: np.ndarray, sig: np.ndarray, key_times_s: list[float]) -> tuple[float, float]:
    """Best lag (ms) of sig energy after key events (negative = before OS event)."""
    grid = np.arange(0.0, t_sig[-1] + 0.02, 0.01)
    imp = np.zeros_like(grid)
    for key_time in key_times_s:
        for off in (-0.02, 0.0, 0.02):
            imp[int(np.argmin(np.abs(grid - (key_time + off))))] += 1.0
    s = np.interp(grid, t_sig, sig)
    s = s - s.mean()
    i = imp - imp.mean()
    cc = np.correlate(s, i, mode="full")
    lags = np.arange(-len(grid) + 1, len(grid)) * 10.0
    sel = (lags >= -300) & (lags <= 300)
    best = int(np.argmax(cc[sel]))
    return float(lags[sel][best]), float(cc[sel][best])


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
    out_dir = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    capture = json.loads(path.read_text(encoding="utf-8"))
    accel = capture.get("accelerometer") or []
    gyro = capture.get("gyroscope") or []
    keys = capture.get("keys") or []
    if not accel:
        print("no IMU data in", path)
        return 1

    A = np.array(sorted(accel, key=lambda row: row[0]), dtype=float)
    G = np.array(sorted(gyro, key=lambda row: row[0]), dtype=float) if gyro else np.empty((0, 5))
    sid = capture.get("sessionId") or path.stem
    device = capture.get("device") or {}
    device_model = device.get("model") or "iPhone"
    text = capture.get("text", "")

    t_ms = A[:, 0]              # ms since session start (JS clock)
    t = t_ms / 1000.0           # seconds
    xyz = A[:, 2:5]             # g
    amag = np.linalg.norm(xyz, axis=1)
    # short high-pass: subtract local background (~80 ms) to expose taps
    hp_a = xyz - moving_avg(xyz, 8)
    dyn_a = np.linalg.norm(hp_a, axis=1)

    if len(G):
        tg_ms = G[:, 0]
        tg = tg_ms / 1000.0
        gv = G[:, 2:5]
        gmag = np.linalg.norm(gv, axis=1)
        hp_g = gv - moving_avg(gv, 6)   # ~60 ms background
        dyn_g = np.linalg.norm(hp_g, axis=1)
    else:
        tg_ms = tg = gv = gmag = hp_g = dyn_g = np.array([])

    key_ts_ms = [float(k["tMs"]) for k in keys]
    key_ts = [key_time / 1000.0 for key_time in key_ts_ms]
    labels = [key_label(str(k.get("key", "?"))) for k in keys]
    first_key = min(key_ts) if key_ts else 0.0
    last_key = max(key_ts) if key_ts else 0.0
    dur = float(t[-1] - t[0])
    acc_hz = (len(A) - 1) / ((A[-1, 0] - A[0, 0]) / 1000.0) if len(A) > 1 else 0.0
    gyr_hz = (len(G) - 1) / ((G[-1, 0] - G[0, 0]) / 1000.0) if len(G) > 1 else 0.0

    # idle baseline = before typing, leaving 0.3 s margin before first key
    idle_mask = (t > 0.2) & (t < first_key - 0.3) if first_key > 0.8 else np.zeros(len(t), bool)

    def peak_near(t_arr, sig, key_time_s, before=0.15, after=0.06):
        m = (t_arr >= key_time_s - before) & (t_arr <= key_time_s + after)
        if not m.any():
            return float("nan"), float("nan")
        seg = sig[m]
        i = int(np.argmax(seg))
        return float(seg[i]), float((t_arr[m][i] - key_time_s) * 1000.0)

    key_rows = []
    for keystroke, key_time in zip(keys, key_ts):
        pa, offa = peak_near(t, dyn_a, key_time)
        pg, offg = peak_near(tg, dyn_g, key_time) if len(tg) else (float("nan"), float("nan"))
        key_rows.append(
            {
                "t_ms": round(float(keystroke["tMs"]), 1),
                "key": str(keystroke.get("key", "?")),
                "peak_dyn_accel_g": round(pa, 4),
                "peak_offset_ms": round(offa, 0),
                "peak_dyn_gyro_rad_s": round(pg, 4),
                "peak_gyro_offset_ms": round(offg, 0),
            }
        )

    lag_a, _ = lag_peak(t, dyn_a, key_ts) if key_ts else (float("nan"), 0.0)
    lag_g, _ = lag_peak(tg, dyn_g, key_ts) if key_ts and len(tg) else (float("nan"), 0.0)
    idle_a_mean = float(dyn_a[idle_mask].mean()) if idle_mask.any() else float("nan")
    idle_a_p95 = float(np.percentile(dyn_a[idle_mask], 95)) if idle_mask.any() else float("nan")
    idle_g_mean = (
        float(dyn_g[(tg > 0.2) & (tg < first_key - 0.3)].mean())
        if len(tg) and first_key > 0.8
        else float("nan")
    )

    summary = {
        "session": sid,
        "file": str(path),
        "device": device_model,
        "keyboard": capture.get("keyboard"),
        "app": (capture.get("app") or {}).get("name"),
        "text": text,
        "duration_s": round(dur, 2),
        "typing_span_s": [round(first_key, 2), round(last_key, 2)],
        "counts": {"accel": len(A), "gyro": len(G), "keys": len(keys)},
        "rates_hz": {"accel": round(acc_hz, 1), "gyro": round(gyr_hz, 1)},
        "accel_units": "g",
        "gyro_units": "rad/s",
        "gravity_mean_g": [round(float(v), 3) for v in xyz.mean(0)],
        "idle_dyn_accel_g": {"mean": round(idle_a_mean, 4), "p95": round(idle_a_p95, 4)},
        "idle_dyn_gyro_rad_s": round(idle_g_mean, 4),
        "lag_accel_vs_key_ms": lag_a,
        "lag_gyro_vs_key_ms": lag_g,
        "keys": key_rows,
    }
    (out_dir / f"{sid}_summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # =======================================================================
    # FIGURE 1 — overview
    # =======================================================================
    fig = plt.figure(figsize=(14, 12.2), dpi=150)
    gs = GridSpec(
        4,
        1,
        height_ratios=[1.15, 1.15, 0.95, 1.05],
        hspace=0.22,
        left=0.065,
        right=0.985,
        top=0.90,
        bottom=0.065,
    )
    ax1 = fig.add_subplot(gs[0])
    ax2 = fig.add_subplot(gs[1], sharex=ax1)
    ax3 = fig.add_subplot(gs[2], sharex=ax1)
    ax4 = fig.add_subplot(gs[3], sharex=ax1)

    # panel 1: raw accelerometer
    for vals, color, name in ((xyz[:, 0], C_X, "X"), (xyz[:, 1], C_Y, "Y"), (xyz[:, 2], C_Z, "Z")):
        ax1.plot(t, vals, color=color, lw=1.15, alpha=0.95, label=name)
    ax1.plot(t, amag, color=TEXT, lw=1.0, alpha=0.55, ls=(0, (4, 2)), label="|a|")
    style_axis(ax1, "acceleration, g")
    ax1.set_title(
        "Accelerometer: raw X, Y, Z  (gravity ≈ 1 g + phone tilt/motion)",
        loc="left",
        fontsize=12.5,
        pad=8,
    )
    ax1.legend(ncol=4, loc="upper right", fontsize=9.5, labelcolor=TEXT)

    # panel 2: high-passed accel magnitude = tap signal
    ax2.fill_between(t, 0, dyn_a, color=C_ACC, alpha=0.13, lw=0)
    ax2.plot(t, dyn_a, color=C_ACC, lw=1.35, label="|Δa| — tap signal")
    style_axis(ax2, "|Δa|, g")
    ax2.set_title(
        "Accelerometer after background subtraction (80 ms window): short touch impulses stand out",
        loc="left",
        fontsize=12.5,
        pad=8,
    )
    ax2.set_ylim(0, max(float(dyn_a.max()) * 1.22, 0.25))

    # panel 3: raw gyro
    if len(G):
        for vals, color, name in ((gv[:, 0], C_X, "X"), (gv[:, 1], C_Y, "Y"), (gv[:, 2], C_Z, "Z")):
            ax3.plot(tg, vals, color=color, lw=0.95, alpha=0.85, label=name)
        ax3.plot(tg, gmag, color=TEXT, lw=1.15, alpha=0.65, ls=(0, (4, 2)), label="|ω|")
    style_axis(ax3, "rad/s")
    ax3.set_title(
        "Gyroscope: raw X, Y, Z  (rotations/rocking of the phone in the hand)",
        loc="left",
        fontsize=12.5,
        pad=8,
    )
    ax3.legend(ncol=4, loc="upper right", fontsize=9.5, labelcolor=TEXT)

    # panel 4: high-passed gyro magnitude
    if len(G):
        ax4.fill_between(tg, 0, dyn_g, color=C_GYR, alpha=0.13, lw=0)
        ax4.plot(tg, dyn_g, color=C_GYR, lw=1.25, label="|Δω| — tap signal")
    style_axis(ax4, "|Δω|, rad/s")
    ax4.set_title(
        "Gyroscope after background subtraction (60 ms window): short rotational clicks from taps",
        loc="left",
        fontsize=12.5,
        pad=8,
    )
    if len(G):
        ax4.set_ylim(0, max(float(dyn_g.max()) * 1.22, 0.6))
    ax4.set_xlabel("time since recording start, s", color=MUTED, fontsize=11)

    # key event markers + typing span on all panels
    for ax in (ax1, ax2, ax3, ax4):
        if key_ts:
            ax.axvspan(first_key, last_key + 0.15, color="#4dabf7", alpha=0.045, lw=0)
            for key_time in key_ts:
                ax.axvline(key_time, color=C_KEY, lw=0.75, alpha=0.38, ls=(0, (3, 3)), zorder=0)
        ax.set_xlim(0, max(dur + 0.05, 1.0))
    if key_ts:
        ax2.text(
            first_key + 0.02,
            ax2.get_ylim()[1] * 0.94,
            "typing  →",
            color=C_KEY,
            fontsize=10,
            va="top",
        )
        # peaks near keys + tiny tap markers (peaks are ~50 ms before the OS event)
        for key_time in key_ts:
            pa, off = peak_near(t, dyn_a, key_time, 0.14, 0.04)
            if math.isfinite(pa):
                kp = key_time + off / 1000.0
                ax2.plot(
                    [kp],
                    [pa],
                    marker="o",
                    ms=4.2,
                    mfc=C_PEAK,
                    mec=BG,
                    mew=0.7,
                    zorder=5,
                )
        lag_note = (
            f"about {abs(lag_a):.0f} ms earlier"
            if math.isfinite(lag_a)
            else "about 40–60 ms earlier"
        )
        ax2.annotate(
            "dots — impulse peak at each tap;\n"
            f"it arrives {lag_note}\n"
            "than iOS reports the character (dashed)",
            xy=(0.995, 0.83),
            xycoords="axes fraction",
            ha="right",
            va="top",
            color=MUTED,
            fontsize=9.3,
            bbox=dict(boxstyle="round,pad=0.45", fc="#0d1117", ec="#2a3548", alpha=0.85),
        )

    fig.suptitle(
        f"{sid} · {device_model} · “{shorten(text, 40)}”",
        x=0.065,
        ha="left",
        fontsize=16,
        fontweight="bold",
        y=0.972,
    )
    fig.text(
        0.065,
        0.938,
        f"system keyboard · {len(keys)} keypresses · accel {len(A)} and gyro {len(G)} samples "
        f"(~{acc_hz:.0f} Hz) · recording {dur:.1f} s, typing span {last_key - first_key:.1f} s",
        color=MUTED,
        fontsize=11,
        ha="left",
    )
    fig.savefig(out_dir / f"{sid}_overview.png")
    plt.close(fig)

    # =======================================================================
    # FIGURE 2 — zoom on typing + key-aligned averages
    # =======================================================================
    fig = plt.figure(figsize=(14, 12.0), dpi=150)
    gs = GridSpec(
        3,
        2,
        height_ratios=[1.25, 1.25, 1.0],
        hspace=0.42,
        wspace=0.16,
        left=0.065,
        right=0.985,
        top=0.89,
        bottom=0.07,
    )
    az1 = fig.add_subplot(gs[0, :])
    az2 = fig.add_subplot(gs[1, :], sharex=az1)
    aa = fig.add_subplot(gs[2, 0])
    ag = fig.add_subplot(gs[2, 1])

    x0 = max(0.0, first_key - 0.45) if key_ts else 0.0
    x1 = min(dur + 0.05, last_key + 0.45) if key_ts else dur
    if not key_ts:
        x0, x1 = 0.0, dur + 0.05

    # zoom panel 1: tap signal, key labels above
    m = (t >= x0 - 0.2) & (t <= x1 + 0.2)
    az1.fill_between(t[m], 0, dyn_a[m], color=C_ACC, alpha=0.13, lw=0)
    az1.plot(t[m], dyn_a[m], color=C_ACC, lw=1.45)
    style_axis(az1, "|Δa|, g")
    az1.set_title(
        "Accelerometer tap signal while typing — each dashed line = an iOS “character entered” event",
        loc="left",
        fontsize=12.5,
        pad=26,
    )
    az1.set_xlim(x0, x1)
    az1.set_ylim(0, max(float(dyn_a[m].max()) * 1.3, 0.25))
    crowded = len(keys) > 34
    for keystroke_row, key_time, lab in zip(key_rows, key_ts, labels):
        if not (x0 <= key_time <= x1):
            continue
        for ax in (az1, az2):
            ax.axvline(key_time, color=C_KEY, lw=0.85, alpha=0.55, ls=(0, (3, 3)), zorder=0)
        if not crowded:
            az1.text(
                key_time,
                1.025,
                lab,
                transform=az1.get_xaxis_transform(),
                ha="center",
                va="bottom",
                fontsize=11 if lab not in ("SP", "RET", "BS") else 9.2,
                color=TEXT if lab not in ("SP", "RET", "BS") else C_KEY,
                fontweight="bold" if lab not in ("SP", "RET", "BS") else "normal",
            )
        off = keystroke_row["peak_offset_ms"]
        if math.isfinite(off):
            kp = key_time + off / 1000.0
            if x0 <= kp <= x1:
                az1.plot(
                    [kp],
                    [keystroke_row["peak_dyn_accel_g"]],
                    marker="o",
                    ms=5.0,
                    mfc=C_PEAK,
                    mec=BG,
                    mew=0.8,
                    zorder=6,
                )
                az1.plot(
                    [kp, key_time],
                    [keystroke_row["peak_dyn_accel_g"]] * 2,
                    color=C_PEAK,
                    lw=0.7,
                    alpha=0.5,
                    zorder=4,
                )
    if crowded:
        # too many taps for one label per key: show the typed words above the tap signal
        for word_t0, word_t1, word_text in group_words(key_rows):
            word_center = (word_t0 + word_t1) / 2.0
            if not (x0 <= word_center <= x1):
                continue
            az1.text(
                word_center,
                1.025,
                word_text,
                transform=az1.get_xaxis_transform(),
                ha="center",
                va="bottom",
                fontsize=10.5,
                color=TEXT,
                fontweight="bold",
            )

    # zoom panel 2: gyro tap signal
    if len(G):
        mg = (tg >= x0 - 0.2) & (tg <= x1 + 0.2)
        az2.fill_between(tg[mg], 0, dyn_g[mg], color=C_GYR, alpha=0.13, lw=0)
        az2.plot(tg[mg], dyn_g[mg], color=C_GYR, lw=1.4)
        az2.set_ylim(0, max(float(dyn_g[mg].max()) * 1.18, 0.6))
    style_axis(az2, "|Δω|, rad/s")
    az2.set_title("Gyroscope tap signal in the same window", loc="left", fontsize=12.5, pad=8)
    for key_time in key_ts:
        if x0 <= key_time <= x1:
            az2.axvline(key_time, color=C_KEY, lw=0.85, alpha=0.55, ls=(0, (3, 3)), zorder=0)
    az2.set_xlabel("time since recording start, s", color=MUTED, fontsize=11)

    # aligned averages
    lag_grid = np.arange(-250.0, 251.0, 10.0)
    show = (lag_grid >= -200) & (lag_grid <= 200)
    w_acc = (
        np.array([np.interp(k + lag_grid / 1000.0, t, dyn_a) for k in key_ts])
        if key_ts
        else np.empty((0, len(lag_grid)))
    )
    w_gyr = (
        np.array([np.interp(k + lag_grid / 1000.0, tg, dyn_g) for k in key_ts])
        if key_ts and len(G)
        else np.empty((0, len(lag_grid)))
    )

    align_peak: dict[int, tuple[float, float]] = {}
    for ax, mat, color in ((aa, w_acc, C_ACC), (ag, w_gyr, C_GYR)):
        if len(mat):
            for row in mat:
                ax.plot(lag_grid[show], row[show], color=color, lw=0.7, alpha=0.16)
            mean = mat.mean(0)
            sem = mat.std(0) / max(1.0, math.sqrt(len(mat)))
            ax.fill_between(
                lag_grid[show], (mean - sem)[show], (mean + sem)[show], color=color, alpha=0.22, lw=0
            )
            ax.plot(lag_grid[show], mean[show], color=color, lw=2.4, label="mean ± SEM")
            sel = (lag_grid >= -150) & (lag_grid <= 100)
            lags_sel = lag_grid[sel]
            vals_sel = mean[sel]
            imax = int(np.argmax(vals_sel))
            align_peak[id(ax)] = (float(lags_sel[imax]), float(vals_sel[imax]))
            ax.axvline(0, color=TEXT, lw=1.0, alpha=0.65, ls="--")
            ax.axvline(lags_sel[imax], color=C_PEAK, lw=1.0, alpha=0.8, ls=":")
            ax.text(
                0.98,
                0.95,
                "0 = iOS event",
                transform=ax.transAxes,
                ha="right",
                va="top",
                fontsize=9,
                color=TEXT,
            )
            ax.set_xlim(-200, 200)
        ax.set_xlabel("offset from iOS event, ms", color=MUTED, fontsize=10)
        ax.set_title(
            (
                f"Accelerometer: aligned to events (n = {len(keys)})"
                if ax is aa
                else f"Gyroscope: aligned to events (n = {len(keys)})"
            ),
            loc="left",
            fontsize=11.2,
            pad=8,
        )
    aa.set_ylabel("|Δa|, g", color=MUTED, fontsize=10)
    ag.set_ylabel("|Δω|, rad/s", color=MUTED, fontsize=10)
    if len(w_acc) and id(aa) in align_peak:
        pk_lag, pk_val = align_peak[id(aa)]
        aa.text(
            0.98,
            0.05,
            f"mean peak ≈ {pk_lag:.0f} ms from event\n(|Δa| ≈ {pk_val:.3f} g, n = {len(w_acc)})",
            transform=aa.transAxes,
            ha="right",
            va="bottom",
            fontsize=8.8,
            color=MUTED,
            bbox=dict(boxstyle="round,pad=0.35", fc="#0d1117", ec="#2a3548", alpha=0.8),
        )

    fig.suptitle(
        f"What happens on each keypress · {sid} · “{shorten(text, 34)}”",
        x=0.065,
        ha="left",
        fontsize=16,
        fontweight="bold",
        y=0.97,
    )
    fig.text(
        0.065,
        0.936,
        f"zoom on typing ({first_key:.2f}–{last_key:.2f} s), average over key events (n = {len(keys)}); "
        f"tap energy offset: accel {lag_a:+.0f} ms, gyro {lag_g:+.0f} ms",
        color=MUTED,
        fontsize=10.8,
        ha="left",
    )
    fig.savefig(out_dir / f"{sid}_typing.png")
    plt.close(fig)

    print("wrote:")
    print(" ", out_dir / f"{sid}_overview.png")
    print(" ", out_dir / f"{sid}_typing.png")
    print(" ", out_dir / f"{sid}_summary.json")
    print("lag accel/key:", lag_a, "ms; lag gyro/key:", lag_g, "ms")
    return 0


if __name__ == "__main__":
    sys.exit(main())
