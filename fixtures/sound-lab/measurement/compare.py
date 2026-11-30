"""Compare two Claw PCM analyses (measurements.json) value by value.

Usage: python compare.py <reference-directory> <candidate-directory> [--tolerance 0.1]

Prints the #427 summary table for the reference and the candidate, then every numeric
check value whose difference exceeds the tolerance (dB for levels; the same number is
used for all values). Writes comparison.json and comparison.md into the candidate.
"""
import argparse
import json
from pathlib import Path

# Both values at or below this level are numeric noise (the analyzer's floor for zero is -300 dB).
NOISE = -120.0


def load(directory):
    return json.loads((Path(directory) / "measurements.json").read_text(encoding="utf-8"))


def leaves(value, prefix=""):
    if isinstance(value, bool) or value is None:
        return
    if isinstance(value, (int, float)):
        yield prefix, float(value)
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from leaves(item, f"{prefix}.{key}" if prefix else key)
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from leaves(item, f"{prefix}[{index}]")


def summary(result):
    checks, captures = result["checks"], result["captures"]
    value = lambda label: checks[label]["values"]
    rows = {}
    for mode in ("speakers", "headphones"):
        row = rows[mode] = {}
        row["centred L/R RMS dBFS"] = value(f"{mode} centre")
        row["near-ear advantage L/R dB"] = [value(f"{mode} bearing {side}")["earMargin"] for side in (-1, 1)]
        drops = [drop for side in (-1, 1) for drop in value(f"{mode} bearing {side}")["dropDB"]]
        row["25->50 cm drop min/max dB"] = [min(drops), max(drops)]
        row["dry mono L/R RMS dBFS"] = captures[f"{mode}-dry-pan-0"]["firstProbeEarsDBFS"]
        row["dry stereo L/R first-burst dBFS"] = captures[f"{mode}-dry-stereo"]["firstProbeEarsDBFS"]
        row["dry pan dominance min dB"] = [min(
            abs(value(f"{mode} dry pan {pan}")[0] - value(f"{mode} dry pan {pan}")[1]) for pan in (-1, 1))]
        row["width/pan invariance max |dB|"] = [max(
            abs(value(f"{mode} {label} invariance")["changeDB"]) for label in ("mono-width", "spatial-pan--1", "spatial-pan-1"))]
        for pose in ("centre", "moved"):
            errors = [abs(item) for slot in range(3)
                      for item in value(f"{mode}-{pose}-stereo-0 level slot {slot}")]
            row[f"{pose} max 0 cm level error dB"] = [max(errors)]
            residuals = [value(f"{mode}-{pose}-stereo-20 waveform slot {slot}") for slot in range(3)]
            row[f"{pose} 20 cm residual L/R/corr dB"] = [item["residualDB"] for item in residuals]
            row[f"{pose} swapped L/R residual dB"] = [item["swappedResidualDB"] for item in residuals[:2]]
        for layout in ("mono", "stereo"):
            for width in (0, 20):
                switch = value(f"{mode}-{layout}-switch-{width}")
                row[f"switch {layout} {width} cm headroom/overshoot/residual"] = [
                    switch["clawHeadroomDB"], switch["fadeOvershootDB"], switch["residualDBFS"]]
    peaks = [capture["peaksDBFS"] for capture in captures.values()]
    rows["matrix"] = {
        "claw peak dBFS": [max(item["claw"] for item in peaks)],
        "pre-limiter peak dBFS": [max(item["pre-limiter"] for item in peaks)],
        "final peak dBFS": [max(item["final"] for item in peaks)],
    }
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--tolerance", type=float, default=0.1)
    args = parser.parse_args()
    reference, candidate = load(args.reference), load(args.candidate)
    before, after = summary(reference), summary(candidate)
    lines = ["| Group | Value | Reference | Now | Delta (max abs) |", "|---|---|---|---|---:|"]
    table = []
    for group, rows in before.items():
        for label, old in rows.items():
            new = after[group][label]
            deltas = [0.0 if max(a, b) <= NOISE else abs(b - a) for a, b in zip(old, new)]
            delta = max(deltas)
            table.append({"group": group, "value": label, "reference": old, "now": new, "delta": delta})
            fmt = lambda values: " / ".join(f"{item:.3f}" for item in values)
            lines.append(f"| {group} | {label} | {fmt(old)} | {fmt(new)} | {delta:.3f} |")
    exceeded = []
    for label, check in reference["checks"].items():
        if label not in candidate["checks"]:
            exceeded.append({"check": label, "missing": True})
            continue
        new = dict(leaves(candidate["checks"][label]["values"]))
        for path, old in leaves(check["values"]):
            if path in new and ("Frames" in path or "frame" in path.lower() or "time" in path):
                continue
            if path in new and abs(new[path] - old) > args.tolerance and not (max(old, new[path]) <= NOISE):
                exceeded.append({"check": label, "path": path, "reference": old, "now": new[path]})
    report = {"reference": str(args.reference), "candidate": str(args.candidate), "tolerance": args.tolerance,
              "referenceRevision": reference["revision"], "candidateRevision": candidate["revision"],
              "referenceBrowser": reference["browser"]["product"], "candidateBrowser": candidate["browser"]["product"],
              "candidateFailures": candidate["failures"], "summary": table, "exceeded": exceeded}
    (args.candidate / "comparison.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    markdown = "\n".join(lines) + "\n\nValues beyond tolerance (levels both at or below -120 dB are numeric noise and ignored):\n\n" + \
        ("\n".join(f"- {item}" for item in exceeded) or "- none") + "\n"
    (args.candidate / "comparison.md").write_text(markdown, encoding="utf-8")
    print(markdown)


if __name__ == "__main__":
    main()
