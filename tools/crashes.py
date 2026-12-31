# Prints what crashed on this Mac, app or plugin: the reason and the topmost calls.
import glob, json, os
for f in sorted(glob.glob(os.path.expanduser("~/Library/Logs/DiagnosticReports/*.ips"))):
    try: head, body = open(f).read().split("\n", 1); d = json.loads(body)
    except Exception: continue
    if not any(k in d.get("procName", "") for k in ("Garden", "WebKit")): continue
    print("CRASH", os.path.basename(f), d.get("exception"), d.get("termination"), d.get("asi"))
    for t in d.get("threads", []):
        if t.get("triggered"):
            for q in t["frames"][:22]: print("CRASH   ", d["usedImages"][q["imageIndex"]].get("name"), q.get("symbol"), q.get("sourceFile", ""), q.get("sourceLine", ""))
