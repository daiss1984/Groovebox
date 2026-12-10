#!/bin/sh
# This verifies Foundation logic and Swift syntax; it is NOT an iOS SDK build.
set -eu
cd "$(dirname "$0")/.."
TEMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/groovebox-ios-check.XXXXXX")
trap 'rm -rf "$TEMP_DIR"' EXIT HUP INT TERM
swiftc Groovebox/ServerAddress.swift checks/AddressChecks.swift -o "$TEMP_DIR/address-checks"
"$TEMP_DIR/address-checks"
swiftc -frontend -parse Groovebox/GrooveboxApp.swift Groovebox/PlayerWebView.swift Groovebox/ServerAddress.swift
plutil -lint Groovebox/PrivacyInfo.xcprivacy Groovebox/Info.plist Groovebox.xcodeproj/project.pbxproj
python3 - <<'PY'
import json, plistlib, struct, subprocess, xml.etree.ElementTree as ET
from pathlib import Path
p=json.loads(subprocess.check_output(['plutil','-convert','json','-o','-','Groovebox.xcodeproj/project.pbxproj']))
o=p['objects'];target=o['A50000000000000000000001'];assert target['productType']=='com.apple.product-type.application'
for c in ['A80000000000000000000001','A80000000000000000000002']:
 assert o[c]['buildSettings']['IPHONEOS_DEPLOYMENT_TARGET']=='17.0'
for c in ['A80000000000000000000003','A80000000000000000000004']:
 settings=o[c]['buildSettings'];assert settings['CODE_SIGN_STYLE']=='Automatic'
 assert settings['PRODUCT_BUNDLE_IDENTIFIER']=='com.shaoshuaidai.musicer.groovebox.ios'
for ref in ['A20000000000000000000001','A20000000000000000000002','A20000000000000000000003','A20000000000000000000004','A20000000000000000000005']:
 assert (Path('Groovebox')/o[ref]['path']).exists()
privacy_ref='A20000000000000000000007'
assert (Path('Groovebox')/o[privacy_ref]['path']).exists()
assert privacy_ref in o['A30000000000000000000002']['children']
assert any(o[b]['fileRef']==privacy_ref for b in o['A40000000000000000000002']['files'])
privacy=plistlib.loads(Path('Groovebox/PrivacyInfo.xcprivacy').read_bytes())
assert privacy=={'NSPrivacyAccessedAPITypes':[{'NSPrivacyAccessedAPIType':'NSPrivacyAccessedAPICategoryUserDefaults','NSPrivacyAccessedAPITypeReasons':['CA92.1']}]}
print('PASS bundled privacy manifest: app-only UserDefaults reason CA92.1')
info=plistlib.loads(Path('Groovebox/Info.plist').read_bytes());assert 'UIBackgroundModes' not in info and 'NSAppTransportSecurity' not in info
ET.parse('Groovebox.xcodeproj/xcshareddata/xcschemes/Groovebox.xcscheme')
icon=Path('Groovebox/Assets.xcassets/AppIcon.appiconset/AppIcon.png').read_bytes()
assert struct.unpack('>II',icon[16:24])==(1024,1024) and icon[25]==2
print('PASS Xcode project references, signing/iOS17 settings, scheme, plist and opaque 1024 icon (static only)')
PY
