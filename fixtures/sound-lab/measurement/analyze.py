"""Apply #427's pass criteria to the native Edge capture directory."""
import argparse
from hashlib import sha256
import json
from pathlib import Path

import numpy as np


def db(value):
    return float(20 * np.log10(max(value, 1e-15)))


def rms(samples, axis=None):
    return np.sqrt(np.mean(np.square(samples, dtype=np.float64), axis=axis))


def peak(samples):
    return float(np.max(np.abs(samples)))


def analyze(directory):
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    cases = manifest["cases"]
    rate = manifest["rate"]
    starts = manifest["probeStarts"]
    length = manifest["probeFrames"] + manifest["tailFrames"]
    analyzer_digest = sha256(Path(__file__).read_text(encoding="utf-8").encode()).hexdigest()
    results = {"revision": manifest["revision"], "analyzerSha256": analyzer_digest,
               "browser": manifest["browser"], "rate": rate,
               "checks": {}, "captures": {}}
    failures = []
    data = {}
    sources = {}

    def check(label, passed, values):
        results["checks"][label] = {"pass": bool(passed), "values": values}
        if not passed:
            failures.append(label)

    def signal(name, slot=0):
        return data[name]["claw"][starts[slot]:starts[slot] + length]

    cold = manifest["coldHeadphones"]
    speaker, headphone = cold["events"]
    fallback_ok = (
        [entry["value"] for entry in speaker] == [1, 1, 0]
        and [entry["value"] for entry in headphone] == [0, 0, 1]
        and [entry["name"] for entry in speaker] == ["setValueAtTime", "setValueAtTime", "linearRampToValueAtTime"]
        and [entry["name"] for entry in headphone] == ["setValueAtTime", "setValueAtTime", "linearRampToValueAtTime"]
        and [entry["time"] for entry in speaker] == [entry["time"] for entry in headphone]
        and speaker[1]["time"] * rate >= cold["hrtfReadyFrame"]
        and round((speaker[2]["time"] - speaker[1]["time"]) * rate) == 2400
    )
    check("cold delayed speaker fallback", fallback_ok, cold)

    for layout, info in manifest["sources"].items():
        wav = (directory / f"{layout}.wav").read_bytes()
        samples = np.frombuffer(wav[44:], dtype="<f4").reshape(-1, info["channels"])
        sources[layout] = samples if info["channels"] == 2 else np.repeat(samples, 2, axis=1)
        value = db(peak(samples[slice(*manifest["sustain"])]))
        check(f"{layout} input", abs(value + 12) < 0.00001
              and sha256(wav).hexdigest() == info["sha256"], value)

    for name, case in cases.items():
        pcm = {}
        for point in manifest["points"]:
            pcm[point] = np.column_stack([
                np.fromfile(directory / f"{name}.{point}.{ear}.f32", dtype="<f4")
                for ear in range(2)
            ])
        count = len(pcm["tap"])
        # Ignore sub-nanolevel interpolation immediately before the first
        # full probe sample. Validate the resulting offset against the WAV.
        onset = np.flatnonzero(np.any(np.abs(pcm["tap"]) >= 1e-7, axis=1))
        zero = int(onset[0]) - starts[0]
        aligned_frame = case["frame"] + zero
        data[name] = {point: samples[zero:] for point, samples in pcm.items()}
        before, after = case["before"], case["after"]
        [voice] = case["voices"]
        config = case["config"]
        steady_weights = [1, 0] if config["mode"] == "speakers" else [0, 1]
        scheduled = case["steadySchedule"]
        active = case["during"]
        time, offset, duration = voice["args"]
        quantized_time = round(time * rate)
        channel_count = case["channelCount"]
        source_layout = config["layout"]
        expected = manifest["sources"][source_layout]["channels"]
        known = slice(starts[0], 101000)
        tap_difference = peak(data[name]["tap"][known] - sources[source_layout][known] * 0.7)
        settled = (
            abs(active["pan"] - config["pan"]) < 0.0001
            and abs(after["pan"] - config["pan"]) < 0.0001
            and before["pitch"] == after["pitch"] == 0
            and before["muffle"] == after["muffle"] == 0
            and before["videoPaused"] and after["videoPaused"]
            and min(before["duck"], after["duck"], before["page"], after["page"]) >= 0.9999
            and before["emitterGains"] == after["emitterGains"] == [1 / channel_count] * channel_count
            and before["alignmentFrames"] == after["alignmentFrames"] == 256
            and [entry["value"] for entry in scheduled] == steady_weights
            and all(entry["time"] * rate <= before["frame"] + 1 for entry in scheduled)
            and active["routeWeights"] == steady_weights
            and 49920 < active["frame"] - aligned_frame < 101000
            and np.allclose(before["camera"], after["camera"], rtol=0, atol=1e-6)
            and np.allclose(before["claw"], after["claw"], rtol=0, atol=1e-6)
            and before["speakers"] == after["speakers"]
            and before["headphones"] == after["headphones"]
            and all(panner["reference"] == 0.25 and panner["rolloff"] == 1
                    for panner in before["speakers"] + before["headphones"])
        )
        valid = (
            not case["missing"] and not any(case["unexpected"]) and tap_difference <= 1e-6
            and 0 <= zero <= count - manifest["sourceFrames"]
            and all(samples.shape == (count, 2) and np.isfinite(samples).all() for samples in pcm.values())
            and offset == 0 and round(duration * rate) == manifest["sourceFrames"]
            and channel_count == voice["channels"] == expected
            and voice["frames"] == manifest["sourceFrames"]
            # Since #438/#450 the sampler can schedule at the trigger's audio-clock time, which may
            # already be past when start() runs; the source then starts at the next render quantum
            # the audio thread reaches, up to two quanta after the main thread's currentTime.
            and 0 <= aligned_frame - max(quantized_time, round(voice["time"] * rate)) <= 256
            and case["readinessFrame"] <= before["frame"] and settled
        )
        details = {
            "recordStart": case["frame"], "recordFrames": count, "sourceStartFromTap": aligned_frame,
            "startRequestedFrame": quantized_time, "sourceChannels": channel_count,
            "sourceOffset": offset, "voiceStarts": len(case["voices"]),
            "peaksDBFS": {point: db(peak(samples)) for point, samples in pcm.items()},
            "firstProbeEarsDBFS": [db(value) for value in rms(signal(name), axis=0)],
        }
        results["captures"][name] = details
        check(f"{name} capture integrity", valid, {
            "settled": bool(settled), "panIdleActiveEnd": [before["pan"], active["pan"], after["pan"]],
            "duck": [before["duck"], after["duck"]], "page": [before["page"], after["page"]],
            "tapDifferencePeak": tap_difference, "inactiveInputFrames": case["silent"],
            "idleWeights": before["routeWeights"], "activeWeights": active["routeWeights"],
            "sampleStartDelta": aligned_frame - quantized_time,
            "startCallDelta": aligned_frame - round(voice["time"] * rate),
        })
        if config["route"] == "spatial":
            pair = data[name]
            section = slice(manifest["sustain"][0] + 480, 101000)
            summed = pair["speaker-return"][section] + pair["headphone-return"][section]
            difference = db(peak(summed - pair["claw"][section]))
            check(f"{name} branch sum", difference < -100, difference)
        elif source_layout == "mono":
            # Confirm the measured dry pan with its settled, equal-power
            # waveform against the same tap and the proof's dry level trim.
            section = slice(60000, 65000)
            angle = (config["pan"] + 1) * np.pi / 4
            trim = before["trim"][config["mode"]]
            expected_dry = data[name]["tap"][section, :1] * trim * [np.cos(angle), np.sin(angle)]
            dry_residual = db(rms(data[name]["claw"][section] - expected_dry) / rms(expected_dry))
            check(f"{name} settled waveform", dry_residual < -40, dry_residual)

    for mode in ("speakers", "headphones"):
        centre = f"{mode}-centre-mono"
        centred = signal(centre)
        centre_ears = [db(value) for value in rms(centred, axis=0)]
        check(f"{mode} centre", abs(centre_ears[0] - centre_ears[1]) <= 0.5, centre_ears)
        for side in (-1, 1):
            near = signal(f"{mode}-bearing-{side}-25")
            far = signal(f"{mode}-bearing-{side}-50")
            ears = [db(value) for value in rms(near, axis=0)]
            margin = ears[(side + 1) // 2] - ears[(1 - side) // 2]
            drops = [db(a / b) for a, b in zip(rms(near, axis=0), rms(far, axis=0))]
            check(f"{mode} bearing {side}", margin >= 1 and all(abs(drop - 6.02) <= 0.5 for drop in drops),
                  {"earMargin": margin, "nearDBFS": ears, "farDBFS": [db(v) for v in rms(far, axis=0)],
                   "dropDB": drops})
        for label in ("mono-width", "spatial-pan--1", "spatial-pan-1"):
            name = f"{mode}-{label}"
            delta = db(rms(signal(name)) / rms(centred))
            reference_position = cases[centre]["before"][mode][0]["xyz"]
            emitters = cases[name]["before"][mode]
            position_change = float(np.linalg.norm(np.asarray(emitters[0]["xyz"]) - reference_position))
            check(f"{mode} {label} invariance", abs(delta) <= 0.1 and len(emitters) == 1 and position_change <= 1e-6,
                  {"changeDB": delta, "emitterShiftMetres": position_change})
        for side in (-1, 1):
            dry = signal(f"{mode}-dry-pan-{side}")
            ears = [db(value) for value in rms(dry, axis=0)]
            check(f"{mode} dry pan {side}", ears[(side + 1) // 2] - ears[(1 - side) // 2] >= 1, ears)

        for pose in ("centre", "moved"):
            reference = signal(f"{mode}-{pose}-mono")
            zero = f"{mode}-{pose}-stereo-0"
            for slot, gain in enumerate((0.5, 0.5, 1)):
                ratios = [db(value) for value in rms(signal(zero, slot), axis=0) / rms(reference * gain, axis=0)]
                check(f"{zero} level slot {slot}", all(abs(value) <= 0.5 for value in ratios), ratios)
            opposite_db = db(peak(signal(zero, 3)))
            check(f"{zero} opposite polarity", opposite_db < -40, opposite_db)
            positive = f"{mode}-{pose}-stereo-20"
            left = signal(f"{mode}-{pose}-offset--1") * 0.5
            right = signal(f"{mode}-{pose}-offset-1") * 0.5
            for slot, target in enumerate((left, right, left + right)):
                actual = signal(positive, slot)
                residual = db(rms(actual - target) / rms(target))
                values = {"residualDB": residual}
                passed = residual <= -30
                if slot < 2:
                    other = (right, left)[slot]
                    swapped = db(rms(actual - other) / rms(other))
                    passed = passed and swapped > -30
                    values["swappedResidualDB"] = swapped
                check(f"{positive} waveform slot {slot}", passed, values)
            for name, index in ((f"{mode}-{pose}-offset--1", 0), (f"{mode}-{pose}-offset-1", 1)):
                pose_error = float(np.linalg.norm(
                    np.array(cases[name]["before"]["speakers"][0]["xyz"])
                    - np.array(cases[positive]["before"]["speakers"][index]["xyz"])
                ))
                check(f"{name} matched position", pose_error <= 1e-6, pose_error)

        for layout in ("mono", "stereo"):
            for width in (0, 20):
                name = f"{mode}-{layout}-switch-{width}"
                case = cases[name]
                next_mode = case["config"]["next"]

                def steady(steady_mode):
                    if layout == "stereo":
                        return f"{steady_mode}-centre-stereo-{width}"
                    return f"{steady_mode}-centre-mono" if width == 0 else f"{steady_mode}-mono-width"

                initial, final = (data[steady(steady_mode)] for steady_mode in (mode, next_mode))
                steps = case["schedule"]
                source_start = results["captures"][name]["sourceStartFromTap"]
                fade = [round(event["time"] * rate) - source_start for event in steps[0]]
                first, end = fade
                switched = data[name]
                section = slice(first, end)
                weights = np.arange(end - first)[:, None] / (end - first)
                expected = initial["claw"][section] * (1 - weights) + final["claw"][section] * weights
                residual = db(peak(switched["claw"][section] - expected))
                pre = slice(first - 2048, first - 128)
                post = slice(end + 128, end + 2048)
                steady_residual = max(db(peak(switched["claw"][pre] - initial["claw"][pre])),
                                      db(peak(switched["claw"][post] - final["claw"][post])))
                initial_leg, final_leg = ("speaker-return", "headphone-return") if mode == "speakers" else (
                    "headphone-return", "speaker-return")
                inactive_peak = max(db(peak(switched[final_leg][pre])), db(peak(switched[initial_leg][post])))
                steady_peak = max(peak(initial["claw"][section]), peak(final["claw"][section]))
                overshoot = db(peak(switched["claw"][section]) / steady_peak)
                headroom = -max(results["captures"][name]["peaksDBFS"][point]
                                for point in ("claw", "pre-limiter", "final"))
                tap_section = slice(manifest["sustain"][0] + 480, 101000)
                tap_residual = max(peak(switched["tap"][tap_section] - ref["tap"][tap_section]) for ref in (initial, final))
                progress = case["switchAfter"]["playhead"] - case["switchBefore"]["playhead"]
                expected_speaker = [1, 0] if mode == "speakers" else [0, 1]
                schedule_ok = (
                    [event["value"] for event in steps[0]] == expected_speaker
                    and [event["value"] for event in steps[1]] == expected_speaker[::-1]
                    and all([event["name"] for event in events] == ["setValueAtTime", "linearRampToValueAtTime"] for events in steps)
                    and [event["time"] for event in steps[0]] == [event["time"] for event in steps[1]]
                )
                check(name, headroom >= 1 and overshoot <= 1 and residual < -40 and steady_residual < -40
                      and inactive_peak < -80
                      and end - first == 2400
                      and manifest["sustain"][0] + 480 < first < end < 101000
                      and schedule_ok and progress > 0 and tap_residual <= 1e-7,
                      {"sourceFadeFrames": fade, "clawHeadroomDB": headroom, "fadeOvershootDB": overshoot,
                       "residualDBFS": residual, "tapResidualPeak": tap_residual, "playheadAdvance": progress,
                       "steadyResidualDBFS": steady_residual,
                       "inactiveReturnPeakDBFS": inactive_peak,
                       "complementary": schedule_ok})

    results["failures"] = failures
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    result = analyze(args.directory)
    (args.directory / "measurements.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    for label, verdict in result["checks"].items():
        print("PASS" if verdict["pass"] else "FAIL", label, json.dumps(verdict["values"]))
    print(f"{len(result['captures'])} captures, {len(result['checks'])} checks, {len(result['failures'])} failures")
    raise SystemExit(bool(result["failures"]))
