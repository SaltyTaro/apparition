"""Seed discovery for the Apparition Ghost Census.

Finds which companies publish their job board on Greenhouse, Lever or Ashby by probing each
provider's public job-board API with a few name variants. Written by Claude Code during setup
(it is data preparation, not product code); the census crawler and scoring live in the repo
and were built by Kiro.

Usage: python discover.py <yc_all.json> <out_dir>
Writes <out_dir>/seeds.csv and caches every board found under <out_dir>/raw/<provider>/<token>.json
"""
import csv, json, os, re, sys, threading, time, queue, urllib.request, urllib.error
from datetime import datetime, timezone

UA = "Apparition/0.1 (+https://github.com/SaltyTaro/apparition)"
RATE = {"greenhouse": 3.0, "lever": 3.0, "ashby": 3.0}  # requests per second per host

CURATED = """airbnb stripe databricks cloudflare figma notion discord robinhood coinbase lyft pinterest
dropbox twilio okta datadog mongodb elastic gitlab hashicorp asana squarespace reddit duolingo affirm
plaid chime brex ramp rippling gusto flexport samsara anduril scaleai openai anthropic perplexity
mistral cohere huggingface palantir spotify vercel supabase linear retool airtable webflow canva
grammarly instacart doordash confluent cockroachlabs snyk sentry posthog mercury deel remote
lattice benchling faire nextdoor thumbtack quora medium zapier calendly loom miro clickup monday
hubspot zendesk intercom gong outreach amplitude mixpanel segment fivetran dbtlabs airbyte
starburst clickhouse neon planetscale temporal grafanalabs chainguard wiz tailscale 1password
bitwarden vanta drata kraken gemini opensea alchemy fireblocks chainalysis nuro aurora waymo
zoox cruise skydio shieldai relativity spacex rocketlab astranis planet niantic roblox unity
epicgames riotgames scopely twitch wealthfront betterment sofi marqeta toast squareup block
klaviyo attentive braze iterable sprinklr qualtrics glean writer jasper runway elevenlabs
synthesia descript character harvey hebbia sierra decagon cursor anysphere replit codeium
sourcegraph postman kong fastly netlify render railway flyio modal togetherai fireworksai
groq cerebras sambanova lambda coreweave crusoe""".split()


def variants(name, slug=None, website=None):
    out = []
    if slug:
        out.append(slug.lower())
    base = re.sub(r"[^a-z0-9]", "", (name or "").lower())
    if base:
        out.append(base)
    if website:
        m = re.match(r"https?://(?:www\.)?([^/.]+)", website.strip().lower())
        if m:
            out.append(re.sub(r"[^a-z0-9-]", "", m.group(1)))
    seen, res = set(), []
    for v in out:
        if v and v not in seen and len(v) >= 2:
            seen.add(v); res.append(v)
    return res[:3]


def url_for(provider, token):
    if provider == "greenhouse":
        return f"https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true"
    if provider == "lever":
        return f"https://api.lever.co/v0/postings/{token}?mode=json"
    return f"https://api.ashbyhq.com/posting-api/job-board/{token}?includeCompensation=true"


def count_postings(provider, data):
    if provider == "lever":
        return len(data) if isinstance(data, list) else 0
    return len((data or {}).get("jobs") or [])


def worker(provider, q, out_dir, results, lock):
    gap = 1.0 / RATE[provider]
    last = 0.0
    while True:
        item = q.get()
        if item is None:
            return
        company, source, tokens = item
        for tok in tokens:
            wait = last + gap - time.time()
            if wait > 0:
                time.sleep(wait)
            last = time.time()
            u = url_for(provider, tok)
            try:
                req = urllib.request.Request(u, headers={"User-Agent": UA, "Accept": "application/json"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    body = r.read()
                data = json.loads(body)
            except urllib.error.HTTPError as e:
                if e.code == 429:
                    time.sleep(30)
                continue
            except Exception:
                continue
            n = count_postings(provider, data)
            if n > 0:
                d = os.path.join(out_dir, "raw", provider)
                os.makedirs(d, exist_ok=True)
                with open(os.path.join(d, f"{tok}.json"), "wb") as f:
                    f.write(body)
                with lock:
                    results.append({"company": company, "source": source, "provider": provider,
                                    "token": tok, "open_postings": n,
                                    "probed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                                    "api_url": u})
                break  # first matching variant wins for this provider


def main():
    yc_path, out_dir = sys.argv[1], sys.argv[2]
    os.makedirs(out_dir, exist_ok=True)
    yc = json.load(open(yc_path, encoding="utf-8"))
    companies = []
    for c in yc:
        if (c.get("status") or "").lower() == "active" and (c.get("team_size") or 0) >= 25:
            companies.append((c["name"], "yc", variants(c["name"], c.get("slug"), c.get("website"))))
    have = {v for _, _, vs in companies for v in vs}
    for n in CURATED:
        if n not in have:
            companies.append((n, "curated", [n]))
    print(f"probing {len(companies)} companies x 3 providers", flush=True)
    results, lock = [], threading.Lock()
    threads = []
    for p in RATE:
        q = queue.Queue()
        for c in companies:
            q.put(c)
        q.put(None)
        t = threading.Thread(target=worker, args=(p, q, out_dir, results, lock), daemon=True)
        t.start(); threads.append(t)
    t0 = time.time()
    while any(t.is_alive() for t in threads):
        time.sleep(30)
        with lock:
            print(f"{int(time.time()-t0)}s  boards found: {len(results)}", flush=True)
    with open(os.path.join(out_dir, "seeds.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["company", "source", "provider", "token", "open_postings", "probed_at", "api_url"])
        w.writeheader()
        for r in sorted(results, key=lambda r: (r["company"].lower(), r["provider"])):
            w.writerow(r)
    print(f"done: {len(results)} boards, {sum(r['open_postings'] for r in results)} open postings", flush=True)


if __name__ == "__main__":
    main()
