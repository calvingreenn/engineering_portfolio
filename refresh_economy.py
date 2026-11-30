"""Refresh the portfolio's FRED observation snapshot. No API key is required."""
import csv
import datetime as dt
import io
import json
import math
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

OUTPUT = Path(__file__).with_name("economic-data.json")
REGIONS = {"OR": ("Oregon", "41"), "WA": ("Washington", "53"), "CA": ("California", "06")}
NATIONAL = [
    ("Leading", "T10Y3M", "10-year minus 3-month Treasury yield", "percentage points"),
    ("Leading", "PERMIT", "Building permits", "thousand units, annual rate"),
    ("Leading", "ICSA", "Initial unemployment claims", "claims"),
    ("Leading", "DGORDER", "Durable goods orders", "$ millions"),
    ("Leading", "AWHMAN", "Average weekly hours in manufacturing", "hours"),
    ("Coincident", "GDPC1", "Real gross domestic product", "billions of chained 2017 dollars"),
    ("Coincident", "A191RL1Q225SBEA", "Real GDP growth", "%, annualized quarterly growth"),
    ("Coincident", "PAYEMS", "Nonfarm payroll employment", "thousand jobs"),
    ("Coincident", "UNRATE", "Unemployment rate", "%"),
    ("Coincident", "INDPRO", "Industrial production", "index, 2017 = 100"),
    ("Coincident", "W875RX1", "Real personal income excluding transfers", "billions of chained 2017 dollars"),
    ("Coincident", "RSAFS", "Retail and food services sales", "$ millions"),
    ("Coincident", "PCEC96", "Real personal consumption expenditures", "billions of chained 2017 dollars"),
    ("Lagging", "CPIAUCSL", "CPI inflation", "% year over year"),
    ("Lagging", "PCEPILFE", "Core PCE inflation", "% year over year"),
    ("Lagging", "PCEPI", "Headline PCE inflation", "% year over year"),
    ("Lagging", "UEMPMEAN", "Average duration of unemployment", "weeks"),
    ("Lagging", "FEDFUNDS", "Effective federal funds rate", "%"),
    ("Lagging", "MPRIME", "Bank prime loan rate", "%"),
    ("Lagging", "ULCNFB", "Unit labor costs, nonfarm business", "index, 2017 = 100"),
    ("Lagging", "CES0500000003", "Average hourly earnings, total private", "$ per hour"),
]
STATE = [
    ("Leading", "BPPRIV", "Building permits", "units"),
    ("Leading", "ICLAIMS", "Initial unemployment claims", "claims"),
    ("Leading", "MFG", "Manufacturing employment", "thousand jobs"),
    ("Coincident", "RQGSP", "Real gross domestic product", "millions of chained 2017 dollars"),
    ("Coincident", "NA", "Nonfarm payroll employment", "thousand jobs"),
    ("Coincident", "UR", "Unemployment rate", "%"),
    ("Coincident", "OTOT", "Total personal income", "$ millions, annual rate"),
    ("Coincident", "PHCI", "Coincident economic activity", "index, 2007 = 100"),
    ("Lagging", "LF", "Civilian labor force", "persons"),
    ("Lagging", "hourly", "Average hourly earnings, total private", "$ per hour"),
]
CATALOG = [(*item, "United States") for item in NATIONAL]
for prefix, (name, fips) in REGIONS.items():
    for group, suffix, title, unit in STATE:
        series = "SMU" + fips + "000000500000003" if suffix == "hourly" else prefix + suffix
        CATALOG.append((group, series, title, unit, name))

def series_data(item):
    group, series, name, unit, region = item
    url = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=" + series
    raw = subprocess.check_output(["curl", "--fail", "--silent", "--show-error",
        "--location", "--max-time", "45", "--retry", "2", url], text=True)
    reader = csv.DictReader(io.StringIO(raw))
    if reader.fieldnames != ["observation_date", series]:
        raise ValueError(series + ": unexpected CSV header")
    values = {}
    for row in reader:
        date = dt.date.fromisoformat(row["observation_date"])
        if row[series] in ("", "."):
            continue
        value = float(row[series])
        if math.isfinite(value):
            values[date] = value
    if series in ("CPIAUCSL", "PCEPILFE", "PCEPI"):
        values = {d: round(100 * (v / values[d.replace(year=d.year-1)] - 1), 3)
                  for d, v in values.items() if d.replace(year=d.year-1) in values}
    if len(values) < 2:
        raise ValueError(series + ": insufficient observations")
    points = [[date.isoformat(), values[date]] for date in sorted(values)]
    return dict(id=series, region=region, group=group, name=name, unit=unit, points=points)

def main():
    previous = json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {"series":[]}
    cached = {s["id"]:s for s in previous["series"]}
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    failures = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = [(item, pool.submit(series_data, item)) for item in CATALOG]
        for item, job in jobs:
            key = item[1]
            try:
                result = job.result()
                if key in cached and result["points"][-1][0] < cached[key]["points"][-1][0]:
                    raise ValueError("received older history")
                cached[key] = {**result, "checked":now}
            except (ValueError, subprocess.SubprocessError) as exc:
                print(key, exc, flush=True)
                failures.append(key)
    if len(failures) == len(CATALOG):
        raise SystemExit("All sources failed; retaining previous snapshot")
    data = {"checked":now, "failed":failures, "series":[cached[a[1]] for a in CATALOG if a[1] in cached]}
    temp = OUTPUT.with_suffix(".tmp")
    temp.write_text(json.dumps(data, separators=(",", ":")))
    temp.replace(OUTPUT)
    print(f"Updated {len(CATALOG)-len(failures)}/{len(CATALOG)} series", flush=True)

if __name__ == "__main__":
    main()
