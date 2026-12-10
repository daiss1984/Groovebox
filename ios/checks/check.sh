#!/bin/sh
# This verifies Foundation logic and Swift syntax; it is NOT an iOS SDK build.
set -eu
cd "$(dirname "$0")/.."
TEMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/groovebox-ios-check.XXXXXX")
trap 'rm -rf "$TEMP_DIR"' EXIT HUP INT TERM
swiftc Groovebox/ServerAddress.swift checks/AddressChecks.swift -o "$TEMP_DIR/address-checks"
"$TEMP_DIR/address-checks"
swiftc Groovebox/NativeMusicStore.swift checks/NativeMusicChecks.swift -o "$TEMP_DIR/native-music-checks"
"$TEMP_DIR/native-music-checks"
swiftc -swift-version 5 -strict-concurrency=complete -warnings-as-errors Groovebox/NativeMusicStore.swift Groovebox/NativeMusicLibrary.swift checks/NativeMusicLibraryChecks.swift -o "$TEMP_DIR/native-library-checks"
"$TEMP_DIR/native-library-checks"
swiftc Groovebox/BaiduNativeClient.swift checks/BaiduNativeChecks.swift -o "$TEMP_DIR/baidu-native-checks"
"$TEMP_DIR/baidu-native-checks"
swiftc -swift-version 5 Groovebox/BaiduNativeClient.swift Groovebox/BaiduNativeModel.swift checks/BaiduNativeModelChecks.swift -o "$TEMP_DIR/baidu-model-checks"
"$TEMP_DIR/baidu-model-checks"
swiftc -frontend -parse Groovebox/*.swift GrooveboxUITests/*.swift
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
for n in range(1,7):
 ref=f'C2000000000000000000000{n}'; build=f'C1000000000000000000000{n}'
 assert (Path('Groovebox')/o[ref]['path']).exists()
 assert ref in o['A30000000000000000000002']['children']
 assert o[build]['fileRef']==ref and build in o['A40000000000000000000001']['files']
privacy_ref='A20000000000000000000007'
assert (Path('Groovebox')/o[privacy_ref]['path']).exists()
assert privacy_ref in o['A30000000000000000000002']['children']
assert any(o[b]['fileRef']==privacy_ref for b in o['A40000000000000000000002']['files'])
privacy=plistlib.loads(Path('Groovebox/PrivacyInfo.xcprivacy').read_bytes())
assert {x['NSPrivacyAccessedAPIType']:x['NSPrivacyAccessedAPITypeReasons'] for x in privacy['NSPrivacyAccessedAPITypes']}=={
 'NSPrivacyAccessedAPICategoryUserDefaults':['CA92.1'],
 'NSPrivacyAccessedAPICategoryFileTimestamp':['C617.1','3B52.1']}
print('PASS bundled privacy reasons: app settings, own-container and user-selected file metadata')
info=plistlib.loads(Path('Groovebox/Info.plist').read_bytes());assert info.get('UIBackgroundModes')==['audio'] and 'NSAppTransportSecurity' not in info
scheme=ET.parse('Groovebox.xcodeproj/xcshareddata/xcschemes/Groovebox.xcscheme')
test_target='B50000000000000000000001'
assert test_target in o[p['rootObject']]['targets']
assert o[test_target]['productType']=='com.apple.product-type.bundle.ui-testing'
assert o['B90000000000000000000002']['target']=='A50000000000000000000001'
assert 'B90000000000000000000002' in o[test_target]['dependencies']
assert (Path('GrooveboxUITests')/o['B20000000000000000000001']['path']).exists()
assert o['B10000000000000000000001']['fileRef']=='B20000000000000000000001'
assert 'B10000000000000000000001' in o['B40000000000000000000001']['files']
assert scheme.find('.//TestAction/Testables/TestableReference/BuildableReference').get('BlueprintIdentifier')==test_target
for c in ['B80000000000000000000001','B80000000000000000000002']:
 assert o[c]['buildSettings']['TEST_TARGET_NAME']=='Groovebox'
print('PASS UI test target/source/dependency and shared scheme references (static only)')
icon=Path('Groovebox/Assets.xcassets/AppIcon.appiconset/AppIcon.png').read_bytes()
assert struct.unpack('>II',icon[16:24])==(1024,1024) and icon[25]==2
print('PASS Xcode project references, signing/iOS17 settings, scheme, plist and opaque 1024 icon (static only)')
PY
