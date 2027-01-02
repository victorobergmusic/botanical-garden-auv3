"""Prepares App Store Connect for an upload. Reads the key from the environment and never prints it.

  appstore.py ask      registers the two bundle ids if they are missing, and says whether the app has been created yet
  appstore.py make     makes a certificate and two profiles that live as long as this build. Apple's own cloud signing
                       cannot handle a name with an Ö in it: it spells it in two ways and then refuses the signature
  appstore.py clean    removes exactly what make made, nothing else
"""
import base64, json, os, pathlib, re, secrets, sys, time, urllib.error, urllib.request
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa, utils
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID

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

def call(path, jwt, body=None, method=None):
    q = urllib.request.Request("https://api.appstoreconnect.apple.com/v1/" + path, headers={"Authorization": "Bearer " + jwt, "Content-Type": "application/json"}, data=json.dumps(body).encode() if body else None, method=method)
    try: return json.loads(urllib.request.urlopen(q, timeout=60).read() or b"{}")
    except urllib.error.HTTPError as e:
        try: why = "; ".join(x.get("detail") or x.get("title", "") for x in json.load(e)["errors"])
        except Exception: why = ""
        hint = {401: " Check the three secrets: key id, issuer id and key must belong together.", 403: " The key needs the role Admin, and new agreements must be accepted at developer.apple.com."}.get(e.code, "")
        stop(f"Apple answered {e.code}: {why}{hint}")

OWN = pathlib.Path("build/own"); MADE = OWN / "made.json"

def enter():
    kid, issuer, text = (os.environ.get(k, "").strip() for k in ("ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_KEY")); text = pem(text)
    try: key = serialization.load_pem_private_key(text.encode(), None)
    except Exception: stop("ASC_KEY could not be read as a key. Paste the whole .p8 file again.")
    return token(key, kid, issuer), text, kid

def bundles(jwt): return {x["attributes"]["identifier"]: x for x in call(f"bundleIds?filter[identifier]={APP}&limit=200", jwt)["data"] if x["attributes"]["identifier"] in IDS}

def ask():
    jwt, _, _ = enter(); there = bundles(jwt)
    for i, name in IDS.items():
        if i not in there: there[i] = call("bundleIds", jwt, {"data": {"type": "bundleIds", "attributes": {"identifier": i, "name": name, "platform": "IOS"}}})["data"]; print("APPLE registered", i)
        else: print("APPLE has", i)
    team = there[APP]["attributes"].get("seedId") or stop("Apple gave no team id."); print(f"::add-mask::{team}")
    apps = [a for a in call(f"apps?filter[bundleId]={APP}", jwt)["data"] if a["attributes"]["bundleId"] == APP]
    print("APPLE app:", "ready" if apps else "not created yet")
    with open(os.environ.get("GITHUB_OUTPUT", os.devnull), "a") as f: f.write(f"team={team}\n"); f.write(f"app={'yes' if apps else 'no'}\n")

def private(path, data): path.touch(0o600); path.write_bytes(data)

def make():
    jwt, text, kid = enter(); there = bundles(jwt); (OWN / "private_keys").mkdir(parents=True, exist_ok=True); made = []
    def note(kind, x): made.append([kind, x["id"]]); MADE.write_text(json.dumps(made)); return x["attributes"]
    key = rsa.generate_private_key(65537, 2048)
    csr = x509.CertificateSigningRequestBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Botanical Garden build")])).sign(key, hashes.SHA256())
    c = call("certificates", jwt, {"data": {"type": "certificates", "attributes": {"certificateType": "DISTRIBUTION", "csrContent": csr.public_bytes(serialization.Encoding.PEM).decode()}}})["data"]
    cert = x509.load_der_x509_certificate(base64.b64decode(note("certificates", c)["certificateContent"])); word = secrets.token_hex(16); print(f"::add-mask::{word}")
    old = serialization.PrivateFormat.PKCS12.encryption_builder().kdf_rounds(50000).key_cert_algorithm(pkcs12.PBES.PBESv1SHA1And3KeyTripleDESCBC).hmac_hash(hashes.SHA1()).build(word.encode())      # the kind macOS can open
    private(OWN / "own.p12", pkcs12.serialize_key_and_certificates(b"build", key, cert, None, old)); private(OWN / "word", word.encode()); (OWN / "sha1").write_text(cert.fingerprint(hashes.SHA1()).hex().upper())
    for i, short in ((APP, "app"), (APP + ".plugin", "plugin")):
        name = f"Botanical Garden {short}, build {os.environ.get('GITHUB_RUN_ID', '0')}-{os.environ.get('GITHUB_RUN_ATTEMPT', '0')}"
        q = call("profiles", jwt, {"data": {"type": "profiles", "attributes": {"name": name, "profileType": "IOS_APP_STORE"}, "relationships": {"bundleId": {"data": {"type": "bundleIds", "id": there[i]["id"]}}, "certificates": {"data": [{"type": "certificates", "id": c["id"]}]}}}})["data"]
        (OWN / f"{short}.mobileprovision").write_bytes(base64.b64decode(note("profiles", q)["profileContent"]))
    private(OWN / "private_keys" / f"AuthKey_{kid}.p8", text.encode()); print("APPLE made a certificate and two profiles")

def clean():
    if not MADE.exists(): print("APPLE nothing to remove"); return
    jwt, _, _ = enter(); left = 0
    for kind, i in reversed(json.loads(MADE.read_text())):
        for attempt in range(3):
            try: call(f"{kind}/{i}", jwt, method="DELETE"); print("APPLE removed one of the", kind); break
            except (SystemExit, OSError): time.sleep(5 * attempt)
        else: left += 1; print(f"APPLE COULD NOT REMOVE one of the {kind}")
    if left: sys.exit(1)

if __name__ == "__main__": {"ask": ask, "make": make, "clean": clean}[sys.argv[1]]()
