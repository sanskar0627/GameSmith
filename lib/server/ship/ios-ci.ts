import "server-only";

/**
 * Files for building the iOS app on GitHub Actions (macOS runners), since
 * Apple builds need Xcode on a Mac and GameSmith's servers run Linux.
 * Signing uses an App Store Connect API key with Xcode's automatic (cloud
 * managed) signing, and the export step uploads straight to TestFlight.
 */

export function iosWorkflow(appName: string): string {
  return `# Builds ${appName.replace(/[^\w .-]/g, "")} for iOS and uploads it to TestFlight.
#
# Repository secrets (Settings > Secrets and variables > Actions):
#   ASC_KEY_ID        App Store Connect API key id (Users and Access > Integrations)
#   ASC_ISSUER_ID     Issuer id shown on the same page
#   ASC_KEY_P8        Contents of the AuthKey_XXXX.p8 file (the key needs the Admin or App Manager role)
#   APPLE_TEAM_ID     Your 10-character team id (developer.apple.com > Membership)
#
# Run it from the Actions tab ("Run workflow"), or push a tag like v1.0.1.
name: iOS to TestFlight

on:
  workflow_dispatch:
  push:
    tags: ["v*"]

jobs:
  testflight:
    runs-on: macos-latest
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v4

      # Capacitor 9 needs Xcode 27 or newer.
      - uses: maxim-lobanov/setup-xcode@v1
        with:
          xcode-version: latest-stable

      - uses: actions/setup-node@v4
        with:
          node-version: 24

      - name: Install and sync the native project
        run: |
          npm ci
          npx cap sync ios

      - name: Write the App Store Connect key
        env:
          ASC_KEY_P8: \${{ secrets.ASC_KEY_P8 }}
          ASC_KEY_ID: \${{ secrets.ASC_KEY_ID }}
        run: |
          mkdir -p "$RUNNER_TEMP/keys"
          printf '%s' "$ASC_KEY_P8" > "$RUNNER_TEMP/keys/AuthKey_$ASC_KEY_ID.p8"

      - name: Archive
        env:
          ASC_KEY_ID: \${{ secrets.ASC_KEY_ID }}
          ASC_ISSUER_ID: \${{ secrets.ASC_ISSUER_ID }}
          APPLE_TEAM_ID: \${{ secrets.APPLE_TEAM_ID }}
        run: |
          xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \\
            -destination 'generic/platform=iOS' -archivePath "$RUNNER_TEMP/App.xcarchive" \\
            -allowProvisioningUpdates \\
            -authenticationKeyPath "$RUNNER_TEMP/keys/AuthKey_$ASC_KEY_ID.p8" \\
            -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID" \\
            DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Automatic \\
            archive

      - name: Upload to TestFlight
        env:
          ASC_KEY_ID: \${{ secrets.ASC_KEY_ID }}
          ASC_ISSUER_ID: \${{ secrets.ASC_ISSUER_ID }}
          APPLE_TEAM_ID: \${{ secrets.APPLE_TEAM_ID }}
        run: |
          sed "s/TEAM_ID_PLACEHOLDER/$APPLE_TEAM_ID/" ios/ExportOptions.plist > "$RUNNER_TEMP/ExportOptions.plist"
          xcodebuild -exportArchive -archivePath "$RUNNER_TEMP/App.xcarchive" \\
            -exportOptionsPlist "$RUNNER_TEMP/ExportOptions.plist" -exportPath "$RUNNER_TEMP/export" \\
            -allowProvisioningUpdates \\
            -authenticationKeyPath "$RUNNER_TEMP/keys/AuthKey_$ASC_KEY_ID.p8" \\
            -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID"

      - name: Remove the key
        if: always()
        run: rm -rf "$RUNNER_TEMP/keys"
`;
}

/** Export options: App Store Connect distribution, uploaded by xcodebuild itself. */
export const EXPORT_OPTIONS = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key>
	<string>app-store-connect</string>
	<key>destination</key>
	<string>upload</string>
	<key>signingStyle</key>
	<string>automatic</string>
	<key>teamID</key>
	<string>TEAM_ID_PLACEHOLDER</string>
	<key>manageAppVersionAndBuildNumber</key>
	<false/>
	<key>uploadSymbols</key>
	<true/>
</dict>
</plist>
`;
