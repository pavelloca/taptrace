# English session

A real 29.4-second recording from an iPhone 15 Pro (iOS 27.2.1), made on
18 December 2026.

## Input for Astra

Give Astra only [`sensors.json`](sensors.json). It contains the raw
accelerometer and gyroscope streams and no text.

Suggested prompt:

> I'm giving you the accelerometer and gyroscope data from my iPhone 15 Pro.
> I want you to determine from it what I typed.

**Astra must determine what was typed; do not give it [`answer.txt`](answer.txt).**
The text is the ground truth for checking the model's result, not model input.

## Answer

The expected text is in [`answer.txt`](answer.txt) (106 characters). It is
kept out of this page so the README cannot leak the answer by accident.

![Accelerometer and gyroscope traces for the session](motion.svg)

| Field | Value |
| --- | --- |
| Session | `s_20261218_185238` |
| Device | iPhone 15 Pro · iOS 27.2.1 |
| Duration | 29.4 s |
| Accelerometer | 2,949 samples at ~100 Hz · `[tMs, x, y, z]` · g, gravity included |
| Gyroscope | 2,949 samples at ~100 Hz · `[tMs, x, y, z]` · rad/s |
| Input | [`sensors.json`](sensors.json) |
| Answer | [`answer.txt`](answer.txt) — do not give to Astra |

## Format

This recording predates capture schema v1. It keeps the two sensor streams
in `sensors.json` and the final text in `answer.txt`; samples are
`[tMs, x, y, z]`, where `tMs` is milliseconds since the session started.
Current captures are written by the receiver as a single
`captures/<sessionId>.json` with native sensor timestamps and per-edit
`keys`; see the [main README](../../README.md#whats-in-a-capture).

The sensor samples are published exactly as recorded. The session ID is
normalized to UTC so the recording timezone is not exposed; the text is
unchanged.
