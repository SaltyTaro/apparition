"""Normalize state WARN notices (scraped with Big Local News' open-source warn-scraper) into one
JSON file for Apparition's layoff signal. Data preparation, written by Claude Code during setup.

Usage: python3 normalize_warn.py <warn-data-dir> <out.json>
Keeps notices dated 2024-01-01 or later. Every record carries its state's official WARN page.
"""
import csv, json, re, sys, os
from datetime import datetime, timezone

SOURCES = {
    "ca": ("CA", "https://edd.ca.gov/en/jobs_and_training/Layoff_Services_WARN"),
    "ny": ("NY", "https://dol.ny.gov/warn-notices"),
    "wa": ("WA", "https://esd.wa.gov/about-employees/WARN"),
    "il": ("IL", "https://dceo.illinois.gov/workforcedevelopment/warn.html"),
    "co": ("CO", "https://cdle.colorado.gov/employers/layoff-separations/layoff-warn-list"),
    "nj": ("NJ", "https://www.nj.gov/labor/employer-services/warn/"),
}
# column candidates per field, first match wins (headers vary by state)
COMPANY = ["company", "Company", "Business Legal Name", "Doing Business As Name", "Location Name"]
NOTICE = ["notice_date", "Notification Date(s)", "Initial Date Reported", "Date of WARN Notice ", "Date of WARN Notice", "Received Date", "received_date",
          "Date Posted  ", "letter", "begin_date"]
EFFECTIVE = ["effective_date", "Effective Date", "Layoff Start Date", "Date Layoff/Closure Starts", "begin_date"]
COUNT = ["num_employees", "Expected Layoff", "# of Workers", "Workforce Affected", "permanent_job_losses",
         "Number of Workers Affected", "Number of Affected Workers", "Total Number of Affected Workers"]
CITY = ["city", "City", "Location City", "Location", "Impacted Site Address"]


def pick(row, keys):
    for k in keys:
        v = row.get(k)
        if v and str(v).strip():
            return str(v).strip()
    return None


def parse_date(s):
    if not s:
        return None
    s = s.strip()
    for cand in (s, s.split(" ")[0], s.split("T")[0]):
        for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%m/%d/%y", "%Y-%m-%d %H:%M:%S", "%B %Y", "%b %Y", "%B %d, %Y", "%d-%b-%y"):
            try:
                return datetime.strptime(cand.strip(), fmt).date().isoformat()
            except ValueError:
                pass
    m = re.search(r"(\d{1,2})/(\d{1,2})/(\d{4})", s)
    if m:
        try:
            return datetime(int(m.group(3)), int(m.group(1)), int(m.group(2))).date().isoformat()
        except ValueError:
            return None
    m = re.search(r"(20\d\d)-(\d\d)-(\d\d)", s)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    return None


def parse_int(s):
    if not s:
        return None
    m = re.search(r"\d[\d,]*", s)
    return int(m.group(0).replace(",", "")) if m else None


def main():
    src, out = sys.argv[1], sys.argv[2]
    retrieved = datetime.now(timezone.utc).isoformat(timespec="seconds")
    records, skipped = [], 0
    for key, (state, url) in SOURCES.items():
        path = os.path.join(src, f"{key}.csv")
        if not os.path.exists(path):
            continue
        for row in csv.DictReader(open(path, encoding="utf-8", errors="replace")):
            company = pick(row, COMPANY)
            notice = parse_date(pick(row, NOTICE)) or parse_date(pick(row, EFFECTIVE))
            if not company or not notice or notice < "2024-01-01" or notice > retrieved[:10]:
                skipped += 1
                continue
            records.append({
                "company": re.sub(r"\s+", " ", company),
                "state": state,
                "noticeDate": notice,
                "effectiveDate": parse_date(pick(row, EFFECTIVE)),
                "employees": parse_int(pick(row, COUNT)),
                "city": pick(row, CITY),
                "sourceUrl": url,
                "retrievedAt": retrieved,
            })
    records.sort(key=lambda r: (r["company"].lower(), r["noticeDate"]))
    meta = {"states": sorted({r["state"] for r in records}), "count": len(records),
            "from": "2024-01-01", "retrievedAt": retrieved,
            "tool": "warn-scraper (Big Local News, https://github.com/biglocalnews/warn-scraper)",
            "note": "State WARN notices. Coverage: only the listed states; other states not scraped."}
    json.dump({"meta": meta, "notices": records}, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    print(json.dumps(meta), "skipped", skipped)


if __name__ == "__main__":
    main()
