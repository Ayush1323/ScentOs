# Blockers

| # | Blocker | Status | Exact reason | What unblocks it |
|---|---|---|---|---|
| B1 | Physical scent machine integration (M3) | **BLOCKED** | No machine, brand/model, label, vendor app or manufacturer documentation provided. The PC's Bluetooth shows no paired or visible scent device. | The owner provides the machine details (see below); then hardware-discovery → adapter → physical test. |
| B2 | iOS build | **BLOCKED on this PC** | Only Xcode Command Line Tools are installed; `xcodebuild` requires full Xcode (free, ~15 GB+, via the App Store and an Apple ID). | Install Xcode, then `cd apps/mobile && npx expo run:ios`. Physical iPhones also need Apple signing. |
| B3 | Remote push notifications | NOT CONFIGURED (by design) | Needs FCM (Google) and APNs (Apple Developer Program, paid) credentials. | Provide credentials; integrate expo-notifications push tokens. Local notifications work now. |
| B4 | Real email/SMS (verification, OTP, invites) | NOT CONFIGURED (by design) | No provider. The dev-only mailbox (`DEV_MAILBOX_ENABLED`) is used locally and is clearly labelled. | Configure an SMTP or transactional email provider. |
| B5 | Physical BLE testing on a phone | BLOCKED | No Android phone connected (`adb devices` is empty). The emulator has no real Bluetooth radio. | Connect an Android phone via USB with debugging enabled. |
| B6 | Store publishing | OUT OF SCOPE / paid | Google Play ($25 one-time) and the Apple Developer Program (paid yearly) require accounts and signing keys. | Owner decision. |
| B7 | Mosquitto-native device auth | DOCUMENTED | Without Docker or Homebrew, the reference broker is `apps/broker`; syncing device credentials to Mosquitto needs mosquitto-go-auth. | Deploy Mosquitto with the go-auth Postgres backend (ADR-002). |

## Needed from you for B1
1. The brand and model of your scent machine, plus photos of its label (serial, FCC ID, QR).
2. The vendor app you currently use (if any) and whether the machine is Bluetooth-only or Wi-Fi.
3. Whether the manufacturer offers an API or developer documentation, and your credentials for it (shared only if you choose).
4. Permission and a moment to put the machine in pairing mode while ScentOS runs a read-only Bluetooth inspection.
