#!/bin/bash
# Signs the built archive with Apple's cloud certificate, looks at the result, and sends it only if it is right.
# $1 = team id. ASC_KEY_ID and ASC_ISSUER_ID are in the environment, the key is in build/key.p8.
set -u; TEAM=$1; KEY="$PWD/build/key.p8"; AUTH=(-allowProvisioningUpdates -authenticationKeyPath "$KEY" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
ID=com.victorobergmusic.botanicalgarden
rights() { cat > build/$1.ent <<P
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>application-identifier</key><string>$TEAM.$2</string><key>com.apple.developer.team-identifier</key><string>$TEAM</string><key>get-task-allow</key><false/></dict></plist>
P
}
look() { # is this bundle signed for the App Store?
  local n=$(basename "$1") d; d=$(codesign -dvv "$1" 2>&1); codesign -d --entitlements - --xml "$1" > build/is.ent 2>/dev/null
  echo "SIGNED $n: $(echo "$d" | grep -m1 Authority | sed 's/:.*//; s/.*=//') | $(echo "$d" | grep -c '^Authority') in the chain | rights: $(plutil -convert json -o - build/is.ent 2>/dev/null | python3 -c 'import json,sys; print(sorted(json.load(sys.stdin)))' 2>/dev/null) | profile: $(ls "$1" | grep -c embedded.mobileprovision)"
  echo "SIGNED   rule: $(codesign -d -r- "$1" 2>/dev/null | sed -E 's/(subject.CN\] = )"[^"]*"/\1(name)/')"
  codesign --verify --strict --verbose=2 "$1" 2>&1 | sed 's/^/SIGNED   /' | tail -3
  echo "$d" | grep -q "^Authority=.*Distribution" && codesign --verify --strict "$1" 2>/dev/null && grep -q "application-identifier" build/is.ent
}
# Apple's cloud signing writes a name with letters such as Ö in two different ways, and then refuses it. This rule goes by team instead.
rule() { echo "=designated => identifier \"$1\" and anchor apple generic and certificate leaf[subject.OU] = \"$TEAM\""; }
for way in prepared; do
  rm -rf build/$way.xcarchive build/out-$way; cp -R build/garden.xcarchive build/$way.xcarchive; A=build/$way.xcarchive/Products/Applications/BotanicalGarden.app
  if [ $way = prepared ]; then                                     # a provisional signature that says who it belongs to, for the export to replace
    rights plugin $ID.plugin; rights app $ID; codesign -f -s - -r "$(rule $ID.plugin)" --entitlements build/plugin.ent --generate-entitlement-der "$A/PlugIns/GardenPlugin.appex" && codesign -f -s - -r "$(rule $ID)" --entitlements build/app.ent --generate-entitlement-der "$A" || exit 1
    plutil -replace ApplicationProperties.Team -string "$TEAM" build/$way.xcarchive/Info.plist; plutil -replace ApplicationProperties.SigningIdentity -string "Apple Distribution" build/$way.xcarchive/Info.plist
  fi
  xcodebuild -exportArchive -archivePath build/$way.xcarchive -exportOptionsPlist build/export.plist -exportPath build/out-$way "${AUTH[@]}" 2>&1 | grep -E "rror:|EXPORT"; [ -f build/out-$way/*.ipa ] || { echo "SIGNED $way: no file"; continue; }
  rm -rf build/open; mkdir build/open; unzip -q build/out-$way/*.ipa -d build/open; P=build/open/Payload/BotanicalGarden.app; echo "SIGNED way: $way"
  look "$P/PlugIns/GardenPlugin.appex"; a=$?; look "$P"; b=$?
  if [ $a = 0 ] && [ $b = 0 ]; then
    mkdir -p build/private_keys; cp "$KEY" "build/private_keys/AuthKey_$ASC_KEY_ID.p8"; export API_PRIVATE_KEYS_DIR="$PWD/build/private_keys"
    xcrun altool --upload-app -f build/out-$way/*.ipa -t ios --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID" > build/upload.log 2>&1; r=$?; rm -rf build/private_keys; grep -vE "^\s*$" build/upload.log | tail -25 | sed 's/^/UPLOAD /'
    if [ $r = 0 ] && grep -qi "no errors\|UPLOAD SUCCEEDED" build/upload.log; then echo "SUMMARY sent"; exit 0; fi
  fi
done
echo "SUMMARY not sent"; exit 1
