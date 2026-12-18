# Local setup

Tested on macOS 15.4 (Intel), Node 26.14, pnpm 9.15. No Docker, Homebrew or paid service is required.

## 1. Prerequisites
- Node.js ≥ 20 (`node -v`) and pnpm 9 (`npm i -g pnpm@9`)
- Android builds: JDK 17 and the Android SDK. On this PC they are installed at `~/.local/java/jdk-17` and `~/Library/Android/sdk`:
  ```bash
  export JAVA_HOME=$HOME/.local/java/jdk-17
  export ANDROID_HOME=$HOME/Library/Android/sdk
  export PATH=$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH
  ```
- iOS builds: full Xcode, which is **not installed on this PC** (only Command Line Tools).

## 2. Install and configure
```bash
cd /Users/mindinventory/Documents/scent-tech
pnpm install
node infrastructure/scripts/setup.mjs     # creates .env with freshly generated local secrets
```

## 3–6. Database, migrations, seed and MQTT
`pnpm dev` does all of this for you. To run the steps manually:
```bash
pnpm db:start            # embedded PostgreSQL 17 on :55432 (foreground; data in .data/postgres)
pnpm db:migrate          # prisma migrate deploy
pnpm db:seed             # demo accounts + SIMULATED devices (idempotent)
pnpm build               # compiles the packages, API, broker and simulator
pnpm dev:broker          # MQTT broker on :1883 (auth + ACL)
```
To use Docker instead: `docker compose -f infrastructure/docker/docker-compose.yml up -d` (PostgreSQL + Eclipse Mosquitto; see ADR-002).

## 7–8. Backend and simulator
```bash
pnpm dev              # everything: Postgres, migrate, seed, broker, API, simulator, Metro
pnpm dev:stack        # the same without Metro
```
- API: http://localhost:4000/api/v1 · Swagger: http://localhost:4000/api/docs · health: `/api/v1/health`
- Simulator QA panel: http://localhost:4100 (go online/offline, drop the connection, raise faults, set the simulated liquid level, drop or fail commands, provision new devices with a QR code)

Demo accounts (password `DemoPass123!`, **demo data**):

| Email | Role |
|---|---|
| owner@demo.scentos.local | Business owner, Aurelia Hotels |
| manager@demo.scentos.local | Manager of the Downtown branch |
| staff@demo.scentos.local | Staff, Lobby floor |
| individual@demo.scentos.local | Individual user, personal space |
| other@demo.scentos.local | Owner of a second organization (for testing tenant isolation) |

Unclaimed simulated devices and their claim codes are printed by `pnpm db:seed`, shown in the simulator panel, and stored in `.data/simulator/fleet.json`.

## 9–11. Mobile on Android
BLE, the camera and SecureStore need a **development build**; Expo Go is not supported.
```bash
pnpm android:build            # expo prebuild + gradlew assembleDebug
# APK: apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```
**Emulator:**
```bash
$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager create avd -n scentos -k "system-images;android-35;google_apis;x86_64"
$ANDROID_HOME/emulator/emulator -avd scentos &
adb install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
pnpm dev:mobile               # Metro; the emulator reaches the API at 10.0.2.2:4000
```
**Physical Android phone:**
1. Enable Developer options → USB debugging and connect the phone.
2. Run `adb devices`, then `adb install -r …/app-debug.apk`.
3. Put the phone on the **same Wi-Fi** as this PC, then run `pnpm dev:mobile` and open the app. The API address is derived from the Metro host; it can be overridden in Settings → Developer: server address, e.g. `http://<PC-LAN-IP>:4000/api/v1`.
4. Allow incoming connections to Node in the macOS firewall if prompted.

## 12. iOS
This needs macOS with full Xcode and CocoaPods: `cd apps/mobile && npx expo run:ios`. It is **not buildable on this PC** because Xcode is not installed. A physical iPhone additionally needs an Apple Developer signing identity.

## 13. Hardware pairing
In the app: More → Add device (or the + button on Devices), then choose:
- **Scan QR:** use the QR on the device label or in the simulator panel.
- **Serial + claim code.**
- **Find on network:** SPP/1 devices that are online but unregistered.
- **Scan nearby Bluetooth:** only verified models can be paired; unknown machines can be submitted as a discovery report.

## 14. Simulator usage
Open http://localhost:4100. Every simulated device is labelled SIMULATED in the panel, the API and the app.

## 15. Tests
```bash
pnpm test          # all packages (needs PostgreSQL running)
pnpm test:e2e      # API full-system tests
pnpm lint && pnpm typecheck && pnpm build
```

## 16. Troubleshooting

| Symptom | Fix |
|---|---|
| `Invalid environment configuration` | Run `node infrastructure/scripts/setup.mjs`. |
| API health shows `mqttBroker:false` | Start the broker with `pnpm dev:broker`; check port 1883 is free. |
| Port 55432 is in use | Another Postgres is running; change `POSTGRES_PORT` and the URLs in `.env`. |
| Phone can't reach the API | Same Wi-Fi; firewall; set Settings → Developer: server address. |
| "Bluetooth needs the development build" | You are in Expo Go; install the dev-build APK. |
| Commands stay QUEUED | The device is offline; use "Go online" in the simulator panel. |
| Reset the dev database | `pnpm db:reset` (destructive: wipes local dev data). |
