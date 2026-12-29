# Isolated Android bootstrap

Run from pocket_mortys_nodejs with Node 24, installed npm dependencies, Git and Docker running Linux containers. Reserve loopback TCP 8171 and UDP 13001. The launcher skips dotenv, uses a temporary MariaDB 10.11 container, imports only table definitions, applies all thirteen migrations twice, seeds rooms and enables the seven test policies. Stop with Ctrl+C to discard the database. Use synthetic profiles only.

```powershell
node tools/android-server.js --check
node tools/android-server.js --check --emulator ../../pocket-mortys-php-server/.research/emulator/sdk/platform-tools/adb.exe emulator-5616
node tools/android-server.js
```

The first command verifies all 155 bundle responses, registration, login, session:start, profile, friends, dimensions, room population, ping and loopback UDP. The second adds an Android shell download of mpdata and a bidirectional UDP test. Supply the local adb path and serial on ADB server port 5038. It temporarily reverses TCP 8171 with no rebinding and removes that mapping on completion. Neither command redirects the app.

The third command keeps the fixture alive. Append the same --emulator arguments to enable the movement relay for that session. For a dedicated test installation already configured for localhost ports 8087 and 8089, both TCP ports would need to reach host 8171. Check existing mappings first. The PHP fixture uses host 8149. Leave existing installations and their saves untouched. The local connectivity probe returns 503 once then 204. ADB reverse carries TCP only. The isolated emulator had no route to the advertised UDP host 10.0.2.2. With --emulator the server advertises 127.0.0.1 instead. Unity movement, terms acceptance, cache behavior and gameplay remain unverified.

## Asset provenance

The launcher requires NodeJS commit 3c3709ccc1097bc4bf8d1301d201a07e59c11bb9. It checks local and sibling pocket-mortys-php-server bytes against that Git tree and reads missing blobs with git show. Partial clones may fetch objects. Of 155 Android bundles compared, 154 matched PHP. Node spdata uses 350 starting slots and a slot cost of 10 where PHP uses 750 and 0. Node bytes take precedence.

Only the in-memory manifest changes URLs and cache versions. Manifest/mpdata/spdata move from 1014/1050/1046 to 1015/1053/1047 to distinguish the PHP diagnostic cache (mpdata 1052). Keep later test releases distinct. The original Node mpdata provides no verified 1,000-coin Serum display. Keep that purchase disabled. The [display preview](shop-transactions.md#android-display-preview) uses separate versions 1016/1054 and disposable level-10 trainers.

## Movement regression

The check opens two synthetic accounts with live session streams and two host UDP sockets. The receiver registers its address with a 24-byte movement packet. The sender moves at four distinct coordinates. The check verifies the sender player UUID and eight movement bytes in relays at x=37 and x=39. It checks for no matching packet after a direct world transfer at x=38 and after leave-room at x=40, with the sender position recorded in both cases. It also checks that the receiver's old position disappears. Before the fix, x=38 reached the previous room member. This exercises Node on loopback. Two-device UDP routing still needs a separate test.

## Isolated emulator movement

The emulator option requires a dedicated x86_64 Android emulator with shell access and UDP 13001 free on device. Tested on API 30. Docker uses a pinned Go 1.24.6 Alpine image to build tools/movement.go for Linux amd64 without libc. The build runs with networking disabled after the image is pulled. Only the Go source and temporary output directory are mounted. The launcher pushes the temporary executable to a unique path in /data/local/tmp, runs it as the shell user and removes it on shutdown. No root, firewall changes, or app installation are required.

The helper accepts exactly 24-byte datagrams on device loopback. It forwards them over a binary ADB shell stream to a dedicated host UDP socket connected to the Node fixture on 127.0.0.1:13001. Replies go to the latest valid sender on device. Use one synthetic client per emulator. This is a test transport. It does not simulate internet UDP packet loss or timing.

In --check mode, toybox nc sends the second synthetic session's movement from inside the emulator. The test checks its position on Node, moves the first player from the host, and compares the returned player UUID and eight movement bytes inside the shell response. The host-only transfer and leave tests then run separately. The helper exits on stream EOF. If interrupted forcibly, inspect the device for the specific temporary movement executable before restarting.

## Optional event rehearsal

From pocket_mortys_nodejs run the following with the same prerequisites as the bootstrap check.

```powershell
node tools/android-server.js --check --events
node tools/android-server.js --check --trading --events --shop-preview
node tools/android-server.js --check --events --emulator ../../pocket-mortys-php-server/.research/emulator/sdk/platform-tools/adb.exe emulator-5616
node tools/android-server.js --events
```

Add --trading to exercise [friend trades](node-trading.md) with two synthetic accounts and live streams.

Only --events sets up Fight Pit, Killer Asteroid and a MortyBacterium hunt on the launcher's disposable database. It gives new synthetic accounts 1,000 coins and five coupons by changing column defaults inside that database. These are fixture funds. Standard registration, migration defaults and existing saves stay unchanged. Events start at database time and take entries for one hour. Fight Pit and the raid then allow five minutes of grace, a minute for cleanup and one hour for claims. Moving Mortys allows an hour of grace after the first hour. Stop the launcher to discard the fixture.

The automated run uses a single registered trainer and a real session stream. It compares HTTP listings with active events, enters the raid and Fight Pit, buys the easy pass twice to verify retry behavior, follows its teleport to the advertised world and enters the hunt. It verifies the private battle IDs and retreat results and checks four energy, 49 permits, zero coins and five coupons. The driver uses host HTTP and SSE even with --emulator. The emulator shell verifies asset download and UDP relay. Client rendering, navigation and combat animations remain separate acceptance checks.
