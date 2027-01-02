#!/bin/bash
# Signs the built archive with the certificate in build/own, checks the signature, and sends the app only if it holds.
# $1 = team id. ASC_KEY_ID and ASC_ISSUER_ID are in the environment.
set -u; TEAM=$1; ID=com.victorobergmusic.botanicalgarden; OWN="$PWD/build/own"; KC="$OWN/own.keychain-db"; WORD=$(cat "$OWN/word")
fail() { echo "SIGNED failed: $1"; echo "SUMMARY not sent"; exit 1; }
security create-keychain -p "$WORD" "$KC" && security set-keychain-settings -lut 3600 "$KC" && security unlock-keychain -p "$WORD" "$KC" || fail "keychain"
security import "$OWN/own.p12" -k "$KC" -P "$WORD" -f pkcs12 -T /usr/bin/codesign > /dev/null || fail "import"
curl -fsS -o "$OWN/wwdr.cer" https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer && security import "$OWN/wwdr.cer" -k "$KC" > /dev/null 2>&1
security set-key-partition-list -S apple-tool:,apple: -s -k "$WORD" "$KC" > /dev/null || fail "partition"
security list-keychains -d user -s "$KC" $(security list-keychains -d user | tr -d '"')
echo "SIGNED identities: $(security find-identity -v -p codesigning "$KC" | tail -1 | xargs)"

seal() { # bundle, id, profile. The rule goes by team, since a name with an Ö in it trips Apple's tools
  cp "$3" "$1/embedded.mobileprovision"
  cat > build/rights.plist <<P
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>application-identifier</key><string>$TEAM.$2</string><key>com.apple.developer.team-identifier</key><string>$TEAM</string><key>beta-reports-active</key><true/><key>get-task-allow</key><false/></dict></plist>
P
  codesign -f -s "$(cat "$OWN/sha1")" --keychain "$KC" --timestamp=none --generate-entitlement-der --entitlements build/rights.plist \
    -r "=designated => identifier \"$2\" and anchor apple generic and certificate leaf[subject.OU] = \"$TEAM\"" "$1" || fail "codesign $2"
}
look() {
  local d; d=$(codesign -dvv "$1" 2>&1); echo "SIGNED $(basename "$1"): $(echo "$d" | grep -m1 '^Authority' | sed 's/:.*//; s/.*=//'), $(echo "$d" | grep -c '^Authority') in the chain"
  codesign --verify --strict --verbose=2 "$1" 2>&1 | sed 's/^/SIGNED   /' | tail -2; echo "$d" | grep -q "^Authority=.*Distribution" && codesign --verify --strict "$1" 2>/dev/null || fail "check $(basename "$1")"
}
rm -rf build/send; mkdir -p build/send/Payload; cp -R build/garden.xcarchive/Products/Applications/BotanicalGarden.app build/send/Payload/; A=build/send/Payload/BotanicalGarden.app
echo "SIGNED other code inside: $(find "$A" \( -name '*.dylib' -o -name '*.framework' \) | wc -l | xargs)"
seal "$A/PlugIns/GardenPlugin.appex" $ID.plugin "$OWN/plugin.mobileprovision"; seal "$A" $ID "$OWN/app.mobileprovision"; look "$A/PlugIns/GardenPlugin.appex"; look "$A"
(cd build/send && zip -qry garden.ipa Payload) || fail "zip"
export API_PRIVATE_KEYS_DIR="$OWN/private_keys"; xcrun altool --upload-app -f build/send/garden.ipa -t ios --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID" > build/upload.log 2>&1; r=$?
grep -vE "^\s*$" build/upload.log | tail -25 | sed 's/^/UPLOAD /'; [ $r = 0 ] && grep -qiE "no errors|UPLOAD SUCCEEDED" build/upload.log || fail "upload"
echo "SUMMARY sent"
