"""Prepares App Store Connect for an upload. Reads the key from the environment and never prints it.

  python3 tools/appstore.py      registers the two bundle ids if they are missing, writes the key file and
                                 build/export.plist, and says whether the app has been created yet
"""
import base64, json, os, pathlib, plistlib, re, sys, time, urllib.error, urllib.request
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, utils

APP = "com.victorobergmusic.botanicalgarden"
IDS = {APP: "Botanical Garden", APP + ".plugin": "Botanical Garden plugin"}

def stop(text): print(f"::error::{text}"); sys.exit(1)

def pem(text):
    """The key as it should be, also when line breaks were lost on the way into the secret."""
    body = re.sub(r"-----[A-Z ]+-----|\\n|\s", "", text)
    if not re.fullmatch(r"[A-Za-z0-9+/=]{100,}", body): stop("ASC_KEY does not look like the contents of the .p8 file. Paste all of it, from BEGIN to END.")
    return "-----BEGIN PRIVATE KEY-----\n" + "\n".join(body[i:i + 64] for i in range(0, len(body), 64)) + "\n-----END PRIVATE KEY-----\n"

def token(key, kid, issuer, now=None):
    b = lambda x: base64.urlsafe_b64encode(x if isinstance(x, bytes) else json.dumps(x).encode()).rstrip(b"=")
    now = int(now or time.time()); m = b({"alg": "ES256", "kid": kid, "typ": "JWT"}) + b"." + b({"iss": issuer, "iat": now - 30, "exp": now + 900, "aud": "appstoreconnect-v1"})
    r, s = utils.decode_dss_signature(key.sign(m, ec.ECDSA(hashes.SHA256())))
    return (m + b"." + b(r.to_bytes(32, "big") + s.to_bytes(32, "big"))).decode()

def call(path, jwt, body=None):
    q = urllib.request.Request("https://api.appstoreconnect.apple.com/v1/" + path, headers={"Authorization": "Bearer " + jwt, "Content-Type": "application/json"}, data=json.dumps(body).encode() if body else None)
    try: return json.load(urllib.request.urlopen(q, timeout=60))
    except urllib.error.HTTPError as e:
        try: why = "; ".join(x.get("detail") or x.get("title", "") for x in json.load(e)["errors"])
        except Exception: why = ""
        hint = {401: " Check the three secrets: key id, issuer id and key must belong together.", 403: " The key needs the role Admin, and new agreements must be accepted at developer.apple.com."}.get(e.code, "")
        stop(f"Apple answered {e.code}: {why}{hint}")

def main():
    kid, issuer, text = (os.environ.get(k, "").strip() for k in ("ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_KEY"))
    text = pem(text)
    try: key = serialization.load_pem_private_key(text.encode(), None)
    except Exception: stop("ASC_KEY could not be read as a key. Paste the whole .p8 file again.")
    jwt = token(key, kid, issuer); there = {x["attributes"]["identifier"]: x["attributes"] for x in call(f"bundleIds?filter[identifier]={APP}&limit=200", jwt)["data"]}
    for i, name in IDS.items():
        if i not in there: there[i] = call("bundleIds", jwt, {"data": {"type": "bundleIds", "attributes": {"identifier": i, "name": name, "platform": "IOS"}}})["data"]["attributes"]; print("APPLE registered", i)
        else: print("APPLE has", i)
    team = there[APP].get("seedId") or stop("Apple gave no team id."); print(f"::add-mask::{team}")
    out = pathlib.Path("build"); out.mkdir(exist_ok=True); p = out / "key.p8"; p.touch(0o600); p.write_text(text)
    plistlib.dump({"method": "app-store-connect", "destination": "export", "signingStyle": "automatic", "teamID": team, "manageAppVersionAndBuildNumber": False, "uploadSymbols": True}, open(out / "export.plist", "wb"))
    apps = [a for a in call(f"apps?filter[bundleId]={APP}", jwt)["data"] if a["attributes"]["bundleId"] == APP]
    print("APPLE app:", "ready" if apps else "not created yet")
    with open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a") as f: f.write(f"team={team}\n"); f.write(f"app={'yes' if apps else 'no'}\n")

if __name__ == "__main__": main()
