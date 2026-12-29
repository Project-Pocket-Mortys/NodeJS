# Isolated Android bootstrap

Run from pocket_mortys_nodejs with Node 24, installed npm dependencies, Git and Docker running Linux containers. Reserve loopback TCP 8171 and UDP 13001. The launcher skips dotenv, uses a temporary MariaDB 10.11 container, imports only table definitions, applies all twelve migrations twice, seeds rooms and enables the seven test policies. Stop with Ctrl+C to discard the database. Use synthetic profiles only.

```powershell
node tools/android-server.js --check
node tools/android-server.js --check --emulator ../../pocket-mortys-php-server/.research/emulator/sdk/platform-tools/adb.exe emulator-5616
node tools/android-server.js
```

The first command verifies all 155 bundle responses, registration, login, session:start, profile, friends, dimensions, room population, ping and loopback UDP. The second adds an Android shell download of mpdata and verifies its bytes. Supply the local adb path and serial on ADB server port 5038. It temporarily reverses TCP 8171 with no rebinding and removes that mapping on completion. Neither command redirects the app.

The third command keeps the fixture alive. For a dedicated test installation already configured for localhost ports 8087 and 8089, both TCP ports would need to reach host 8171. Check existing mappings first. The PHP fixture uses host 8149. Leave existing installations and their saves untouched. The local connectivity probe returns 503 once then 204. ADB reverse carries TCP only. The isolated emulator had no route to the advertised UDP host 10.0.2.2. Device movement, terms acceptance, Unity cache behavior and gameplay remain unverified.

## Asset provenance

The launcher requires NodeJS commit 3c3709ccc1097bc4bf8d1301d201a07e59c11bb9. It checks local and sibling pocket-mortys-php-server bytes against that Git tree and reads missing blobs with git show. Partial clones may fetch objects. Of 155 Android bundles compared, 154 matched PHP. Node spdata uses 350 starting slots and a slot cost of 10 where PHP uses 750 and 0. Node bytes take precedence.

Only the in-memory manifest changes URLs and cache versions. Manifest/mpdata/spdata move from 1014/1050/1046 to 1015/1053/1047 to distinguish the PHP diagnostic cache (mpdata 1052). Keep later test releases distinct. The original Node mpdata provides no verified 1,000-coin Serum display. Keep that purchase disabled.

## Movement regression

The check opens two synthetic accounts with live session streams and two host UDP sockets. The receiver registers its address with a 24-byte movement packet. The sender moves at four distinct coordinates. The check verifies the sender player UUID and eight movement bytes in relays at x=37 and x=39. It checks for no matching packet after a direct world transfer at x=38 and after leave-room at x=40, with the sender position recorded in both cases. It also checks that the receiver's old position disappears. Before the fix, x=38 reached the previous room member. This exercises Node on loopback. Two-device UDP routing still needs a separate test.
