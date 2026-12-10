#!/usr/bin/env python3
"""Measures the energy cost of a set of processes over a window.

usage: measure.py <seconds> <scenario> <role=pid>...
It reads the CPU time of each process before and after the window, and runs `top` over the same window for its
idle wake-ups and its energy score. It prints one JSON line per role, plus one for the total.
"""
import json
import subprocess
import sys
import time


def cpu_seconds(pid):
    out = subprocess.run(["ps", "-o", "time=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
    if not out:
        return None
    parts = [float(p) for p in out.replace("-", ":").split(":")]
    return sum(v * 60 ** i for i, v in enumerate(reversed(parts)))


def top_rows(seconds, pids):
    args = ["top", "-l", "2", "-s", str(seconds), "-stats", "pid,idlew,power"]
    for pid in pids:
        args += ["-pid", str(pid)]
    text = subprocess.run(args, capture_output=True, text=True).stdout
    second = text.split("PID")[-1].splitlines()[1:]
    rows = {}
    for line in second:
        cols = line.split()
        if len(cols) >= 3 and cols[0].isdigit():
            rows[int(cols[0])] = (float(cols[1].rstrip("+")), float(cols[2]))
    return rows


def main():
    seconds, scenario = int(sys.argv[1]), sys.argv[2]
    roles = [tuple(arg.split("=")) for arg in sys.argv[3:]]
    pids = [int(pid) for _, pid in roles]
    before = {pid: cpu_seconds(pid) for pid in pids}
    started = time.time()
    top = top_rows(seconds, pids)
    elapsed = time.time() - started
    after = {pid: cpu_seconds(pid) for pid in pids}
    total = {"scenario": scenario, "role": "total", "cpu_percent": 0.0, "wakeups_per_s": 0.0, "power": 0.0}
    for role, pid in roles:
        pid = int(pid)
        if before[pid] is None or after[pid] is None:
            continue
        cpu = 100 * (after[pid] - before[pid]) / elapsed
        idlew, power = top.get(pid, (0.0, 0.0))
        row = {"scenario": scenario, "role": role, "cpu_percent": round(cpu, 2), "wakeups_per_s": round(idlew / seconds, 1), "power": power}
        print(json.dumps(row))
        total["cpu_percent"] += cpu
        total["wakeups_per_s"] += idlew / seconds
        total["power"] += power
    print(json.dumps({k: round(v, 2) if isinstance(v, float) else v for k, v in total.items()}))


main()
