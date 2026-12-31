# Isolated Android bootstrap

## Relaunch Unity without discarding the fixture

The first launch gets one 503 from `/_research/online`, then 204.
Before each subsequent cold launch, close the dedicated app. In the
server console started with `--route-app`, type `rearm` and press Enter.
Wait for confirmation, then repeat the Unity launch command below.
Launch one client at a time. The next probe consumes the pending 503
for the entire process. Use a different endpoint for health checks.
The command leaves the database and Android files alone.

Two post-hunt launches starting with 204 stalled before login. Unity
logged OneTrust domain group exceptions. A temporary loopback listener
served one initial 503 to select the offline SDK path described in the
PHP research notes (docs/protocol/onetrust-startup-recovery.md).
The original server then saw two 204 probes, manifest requests, login,
player details, room join and event listings. This experiment predates
the console command. It establishes no online SDK or consent behavior.

Run `node tools/android-server.js --check` to verify two sequences of
503, 204, 204. A partial console command must leave the probe at 204.
Completing the command must reset it once.

## Start the fixture

Run from pocket_mortys_nodejs with Node 24, installed npm dependencies, Git and Docker running Linux containers. Interactive sessions use loopback TCP 8171 and UDP 13001. Automated --check runs use TCP 8172 and UDP 13002 on both host and participating emulators. The launcher skips dotenv, uses a temporary MariaDB 10.11 container, imports only table definitions, applies migrations 001 through 028 twice, seeds rooms and enables the seven test policies. Stop with Ctrl+C to discard the database. Use synthetic profiles only.

The UDP transfer fixture raises only a new level-1 RoomPeer to level 5 before login so it can visit world 2. In shop preview the level-10 peer stays unchanged. The Froopyland check expects rejection at 14 and joins after reaching 15. When a Moving Mortys destination is above the trainer's level, the launcher advances the disposable event start by one ten-minute interval per jump and waits for the next location over SSE. The pass and trainer level stay intact.

```powershell
node tools/android-server.js --check
node tools/android-server.js --check --emulator ../../pocket-mortys-php-server/.research/emulator/sdk/platform-tools/adb.exe emulator-5616
node tools/android-server.js
```

The first command verifies all 155 bundle responses, registration, login, session:start, profile, friends, dimensions, room population, ping and loopback UDP. The second routes the first trainer's HTTP, SSE and UDP through an Android shell and verifies the entire Android manifest and bundle set through that shell. The second trainer stays on host loopback. Supply the local adb path and serial on ADB server port 5038. It temporarily reverses TCP 8172 with no rebinding and removes that mapping on completion. Neither command redirects the app.

The automated check can run alongside one interactive fixture. Each process
creates its own temporary database. The device relay and its probe use the
same UDP port as their host fixture. The check temporarily maps only TCP
8172 with ADB --no-rebind. Confirm the preexisting 8087 and 8089 targets
with `adb -P 5038 -s SERIAL reverse --list` before and after a run. Leave
an occupied check port alone. An interactive session still needs its own
8087 and 8089 routes when using --route-app.

The third command keeps the fixture alive. Append the same --emulator arguments to enable the movement relay for that session. For a dedicated test installation already configured for localhost ports 8087 and 8089, both TCP ports would need to reach host 8171. Check existing mappings first. The PHP fixture uses host 8149. Leave existing installations and their saves untouched. The local connectivity probe returns 503 once then 204. ADB reverse carries TCP only. The isolated emulator had no route to the advertised UDP host 10.0.2.2. With --emulator the server advertises 127.0.0.1 instead. Unity movement and gameplay remain unverified.

## Unity startup on a dedicated test installation

On December 30 the dedicated AVD reached Multiplayer without another
terms prompt. Unity registered a new synthetic trainer, logged in, joined
a room and loaded the event lists. The raid screen displayed the No Dinos
Morty reward and 50 Hunters Permits. Unity also completed the [Sensational
Serum purchase and reload](shop-transactions.md#android-2410-unity-transaction-on-december-30-2026).
The earlier cold-start and shell-only checks below describe separate runs.


Use a separate API 30 x86_64 AVD with the localhost-configured Android 2.41.0 build (602). The stock APKM alone does not supply this configuration. In this run the clean PocketMortys_API30_Node AVD received only the two APKs via adb install-multiple. No saves were transferred. SHA-256 values for the test build are

- base.apk `515cf2e13ea677d546533ad09dd19ceb19aa5893aa7a40c252dc8b3bf713542e`
- split_config.armeabi_v7a.apk `7791db3aa47c5477e9693251941fb91ed71c4f9e6715968709f993ad2ece8bc8`

For the local Windows workspace, start the existing dedicated AVD from the server directory if it is offline. Keep its data intact. The paths below assume the PHP research SDK and AVD directory are available alongside this checkout.

```powershell
$base = (Resolve-Path ../../pocket-mortys-php-server/.research/emulator).Path
$env:ANDROID_HOME = "$base/sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:ANDROID_AVD_HOME = "$base/avd"
$env:ANDROID_ADB_SERVER_PORT = "5038"
$env:ADB_SERVER_SOCKET = "tcp:127.0.0.1:5038"
Start-Process -FilePath "$base/sdk/emulator/emulator.exe" -ArgumentList '-avd','PocketMortys_API30_Node','-port','5620','-no-snapshot','-no-boot-anim','-no-metrics','-gpu','host','-feature','-Vulkan,GLESDynamicVersion'
```

### Match the launcher to the installed preview

Read the Android manifest line at startup before launching Unity. Keep the
same preview options on a device that already loaded preview bundles.
The launcher checks the reported versions against the downloaded manifest
in `--check` mode. All four configurations serve spdata 1047.

| Options | Manifest | mpdata | text |
| --- | --- | --- | --- |
| No previews | 1015 | 1053 | 1004 |
| `--shop-preview` | 1016 | 1054 | 1004 |
| `--events --hunt-text-preview` | 1021 | 1053 | 1007 |
| `--events --shop-preview --hunt-text-preview` | 1022 | 1054 | 1007 |

On December 31, emulator-5620 had previously used 1022. With the shop
preview alone, Android 2.41.0 (602) reported that game assets could not
be loaded after the manifest request returned 200. The old shop banner
printed 1016/1054 even when the combined launcher served 1022. For this
device add `--hunt-text-preview` to the example below after preparing the
[local hunt text](node-moving-mortys.md#optional-english-text-preview). With both previews, the same
installation entered Mortyland with the restored level-17 trainer,
31,556 coins and 127 coupons. The capture confirms recovery without
clearing app data. It does not isolate the client's exact rejection check.
Local world PNG SHA-256
`8ab2c1bc3c3f4d90191b528d4f0710ffe351d1783dfbc817bae7e4566a78f283`.

### Check the device and launch

After Android boots, verify the dedicated AVD name, build, both APK hashes and free reverse ports. If this fails, check the selected device and leave any existing mappings in place.

```powershell
$adb = '../../pocket-mortys-php-server/.research/emulator/sdk/platform-tools/adb.exe'
node tools/unity-preflight.js $adb emulator-5620 --free
if ($LASTEXITCODE -eq 0) {
    node tools/android-server.js --route-app --shop-preview --events --trading --emulator $adb emulator-5620
}
```

After the ready message, run the following in a second server directory terminal. Use `--attached` instead of `--launch` for a read-only check of the build and both reverse targets. Neither command changes port mappings. The check verifies routing to host port 8171 only. Confirm that the isolated launcher owns that port in the first terminal.

```powershell
$adb = '../../pocket-mortys-php-server/.research/emulator/sdk/platform-tools/adb.exe'
node tools/unity-preflight.js $adb emulator-5620 --launch
```

Decline the optional Play Games install for this test. Leave the terms decision to the operator. Type `stop` in the server console to tear down the fixture. The interactive --route-app option attaches both 8087 and 8089 to 8171 with no rebinding. Shutdown checks the current targets before removing owned mappings. The [app] lines show route templates or pinned filenames, with unknown paths grouped as other.

On a cold start the app requested /time and /is-gdpr/ and received 404s before the fix. The isolated launcher now mirrors the PHP time/index.php epoch in milliseconds and the is-gdpr/index.php synthetic US profile. The latter is a fixed test value only. Neither response establishes original server policy. On retest, both returned 200, as did the account storage period, active promos, preview manifest and all 155 distinct bundles including mpdata and spdata. The connectivity probe changed from 503 to 204 as configured. Unity displayed the terms screen. After force-stopping and relaunching the app against the same running server, it fetched the manifest again and reached the same screen with zero further bundle requests. No terms were accepted or shop prices verified.

## Fresh Android profile for a second quest run

Use a second Android user on the dedicated Node AVD to keep a completed
Froopyland save available for comparison. This isolates app storage.
The APK, reverse mappings, connectivity probe and server are shared.
Use a distinct synthetic trainer for the second run. Never clear the
retained app's data to repeat the quest.

With the isolated listener already attached, record the current Android
user. Stop only its game process. Create the second user once and use the
ID printed by Android in place of 10. If the user exists, reuse it.
Run from pocket_mortys_nodejs with the adb variable above.

```powershell
$device = @('-P','5038','-s','emulator-5620')
$original = (& $adb @device shell am get-current-user).Trim()
node tools/unity-preflight.js $adb emulator-5620 --attached --user $original
if ($LASTEXITCODE) { throw 'Check the original profile and mappings' }
& $adb @device shell am force-stop --user $original com.turner.pocketmorties
& $adb @device shell pm create-user FroopyQA
```

```powershell
$qa = '10'
& $adb @device shell cmd package install-existing --user $qa com.turner.pocketmorties
& $adb @device shell am switch-user $qa
```

Wait until Android reports RUNNING_UNLOCKED for that user in
`adb shell dumpsys activity users`. Enter `rearm` in the server console
before launching. Leave any terms decision to the operator.

```powershell
node tools/unity-preflight.js $adb emulator-5620 --launch --user $qa
```

The optional user argument checks the foreground ID before package
inspection and scopes the APK paths and launch to that ID. It never
switches users. On emulator-5620 user 10 reached the terms screen after
bundle loading. The attached check accepted 10 and rejected 0 while 10
was active. The previous trainer still had all three quest completions.
Run `node --test test/unity-preflight.test.js` for the simulated launch,
invalid IDs and foreground mismatch.

To return after testing, stop only the secondary app, switch back and
repeat the normal rearm and launch procedure with the original ID.

```powershell
& $adb @device shell am force-stop --user $qa com.turner.pocketmorties
& $adb @device shell am switch-user $original
```

## Android asset transport check

Each `--check` run fetches the manifest from host loopback and again through every requested emulator. Each connection must return the exact prepared manifest bytes with the expected manifest, mpdata and spdata versions. The driver verifies the localhost origin, rejects duplicate bundle paths and compares every response with the prepared bundle bytes. It then repeats the manifest request with the returned ETag in If-None-Match and requires HTTP 304 with no body. A per-device summary includes the serial and total bundle bytes.

The driver sends each manifest path through the temporary 8172 test mapping. The app's 8087 and 8089 mappings stay unchanged. A successful check establishes transport integrity and HTTP cache validation. It cannot confirm Unity's cache decisions, rendering or displayed prices.

## Asset provenance

The launcher requires NodeJS commit 3c3709ccc1097bc4bf8d1301d201a07e59c11bb9. It checks local and sibling pocket-mortys-php-server bytes against that Git tree and reads missing blobs with git show. Partial clones may fetch objects. Of 155 Android bundles compared, 154 matched PHP. Node spdata uses 350 starting slots and a slot cost of 10 where PHP uses 750 and 0. Node bytes take precedence.

Only the in-memory manifest changes URLs and cache versions. Manifest/mpdata/spdata move from 1014/1050/1046 to 1015/1053/1047 to distinguish the PHP diagnostic cache (mpdata 1052). Keep later test releases distinct. The original Node mpdata provides no verified 1,000-coin Serum display. Keep that purchase disabled. The [display preview](shop-transactions.md#android-display-preview) uses separate versions 1016/1054 and disposable level-10 trainers.

## Movement regression

The check opens two synthetic accounts with live session streams. By default both UDP sockets run on the host. The receiver registers its address with a 24-byte movement packet. The sender moves at four distinct coordinates. The check verifies the sender player UUID and eight movement bytes in relays at x=37 and x=39. It checks for no matching packet after a direct world transfer at x=38 and after leave-room at x=40, with the sender position recorded in both cases. It also checks that the receiver's old position disappears. Before the fix, x=38 reached the previous room member. This exercises Node on loopback. Use the paired check below to run both sockets on Android.

## Isolated emulator movement

The emulator option requires a dedicated x86_64 Android emulator with shell access and the chosen UDP port free on device. Tested on API 30. Docker uses a pinned Go 1.24.6 Alpine image to build tools/movement.go for Linux amd64 without libc. The build runs with networking disabled after the image is pulled. Only the Go source and temporary output directory are mounted. The launcher pushes the temporary executable to a unique path in /data/local/tmp, runs it as the shell user and removes it on shutdown. No root, firewall changes, or app installation are required.

The helper accepts exactly 24-byte datagrams on device loopback. It forwards them over a binary ADB shell stream to a dedicated host UDP socket connected to the Node fixture on 127.0.0.1 at the selected UDP port. Replies go to the latest valid sender on device. Use one synthetic client per emulator. This is a test transport. It does not simulate internet UDP packet loss or timing.

## Paired Android transport check

Start two dedicated x86_64 API 30 emulators on the same ADB server. Check the serials with adb -P 5038 devices. Both must have device loopback UDP 13002 and reverse TCP 8172 available. Use distinct serials for the two arguments.

```powershell
node tools/android-server.js --check --events --shop-preview --trading --emulator ../../pocket-mortys-php-server/.research/emulator/sdk/platform-tools/adb.exe emulator-5616 --peer-emulator emulator-5618
```

The host driver registers one disposable trainer per emulator. A temporary host loopback listener per device sends each HTTP connection through a device TCP socket and that emulator's ADB reverse. Both session streams, including replacement connections, use this path. Each Android shell also runs a separate ephemeral UDP client that sends to its own movement relay. In check mode the helper carries hex over ADB because Windows shell line-ending translation can corrupt raw bytes. The device and server sockets exchange ordinary HTTP and binary UDP. The regression includes carriage return, line feed and byte 26 in movement data.

Both devices and the host independently fetch the manifest and all 155 bundles. Verify movement in both directions, isolation after transfer, pickup and leave, then bring the observer back and replace its stream to discard prior snapshots. During capture the owner opens a new stream before closing the old one. The test requires the previous connection to end, the new one to receive the private result and both trainers to see the same public replacement. The observer must receive no private battle frames through that update.

The launcher removes its own temporary reverse and helper on shutdown. Check adb reverse --list per device after an interruption. The check leaves the game app, app saves and the existing 8087 and 8089 routes alone. Real Android client rendering, controls, reconnect strategy and purchase price display remain open.

### Concurrent run on 2026-12-29

The paired command above used emulator-5616 and emulator-5620 with the
shop preview, events and trading enabled. Both emulator shells and the
host verified 155 bundles totaling 90,039,787 bytes per transport and a
conditional manifest response. The run checked movement in both
directions, room isolation, interrupted and resumed encounters, capture,
evolution, trading, weekly challenge payout and the three synthetic Park
battles. Fight Pit, raid and Moving Mortys checks included paid entries,
disconnects, reward retries and persisted balances.

Before and after the check, both app ports on emulator-5616 pointed to
host 8149 and both on emulator-5620 pointed to host 8171. During the
check, the temporary TCP 8172 mapping coexisted with those routes.
After cleanup the original Node process still owned TCP 8171 and UDP
13001. A separate host check verified that join-room and room-details
advertise the same movement endpoint. Run
`node --test test/emulator-ports.test.js` for mapping preservation checks.

The live Unity client on emulator-5620 remained at the terms screen.
No terms were accepted. The paired run used shell clients with synthetic
accounts and did not exercise Unity menus or battle animations.

## Optional event rehearsal

From pocket_mortys_nodejs run the following with the same prerequisites as the bootstrap check.

```powershell
node tools/android-server.js --check --events
node tools/android-server.js --check --trading --events --shop-preview
node tools/android-server.js --check --events --emulator ../../pocket-mortys-php-server/.research/emulator/sdk/platform-tools/adb.exe emulator-5616
node tools/android-server.js --events
```

Add --trading to exercise [friend trades](node-trading.md) with two synthetic accounts and live streams.

Only --events sets up Fight Pit, Killer Asteroid and a Moving Mortys hunt (default MortyBacterium) on the launcher's disposable database. It gives new synthetic accounts 1,000 coins and five coupons by changing column defaults inside that database. These are fixture funds. Standard registration, migration defaults and existing saves stay unchanged. The schedules start together at database time on the first login with a valid account secret. Waiting at the terms screen, installing bundles and registering accounts leave the full hour available. Later logins share the same deadlines. Events take entries for one hour. Fight Pit and the raid then allow five minutes of grace, a minute for cleanup and one hour for claims. Moving Mortys allows an hour of grace after the first hour. Stop the launcher to discard the fixture.

Use `--events --hunt-family MortyArtCritic` to select a different encounter.
See [eligible roots and evolution tests](node-moving-mortys.md#paid-hunts-through-evolution).

Run `node --test test/android-event-start.test.js` from the server directory
to verify the launcher's timing. A failed hunt insert rolls back all three
calendars before session rotation. Retry the login to schedule them again.
Two concurrent first logins share a single transaction. If MariaDB committed
but the reply was lost, the next attempt recognizes the saved raid ID and
keeps the original schedules. This applies to newly started disposable
launchers only. Existing sessions retain their original expiry times.

The event sequence uses the first trainer and its current session stream. It compares HTTP listings with active events, enters the raid and Fight Pit, buys the easy pass twice to verify retry behavior, follows its teleport to the advertised world and enters the hunt. It verifies the private battle IDs and retreat results and checks four energy, 49 permits, zero coins and five coupons. The host driver uses the configured session transport for event calls and SSE. Client rendering, navigation and combat animations remain separate acceptance checks.

### Event victory and claim checks

With both --check and --events, tools/event-settlement.js continues after the retreat sequence and any optional trading and avatar checks. The interactive --events launcher leaves the schedules unchanged. All setup below is confined to the throwaway database.

1. Rejoin the easy Moving Mortys hunt using the same pass. Fight from the original HP with the starter's AttackOutburst, checking automatic HP and AP recovery after each defeat without sending Heal. The Candelabra check uses a level-5 Mascot reserve for forced switches and restores the original deck before Fight Pit. Compare each new opponent snapshot with the previous persisted HP and variant. Verify the private claimed-reward frame, the completed pass, a rejected replay and the selected level-5 reward in storage.
2. Supply one Meeseeks Box for the Fight Pit bot. Enter using energy, win and check the trainer XP delta, 25 points, first place and three energy remaining. The prior retreat scored zero.
3. Stage the shared asteroid at one HP to represent earlier shard damage. Enter with the second account and signal readiness without taking a turn. Use the first account's ordinary starter attack and check one credited damage, with a permit charged for each entry. The second account must receive ABANDONED for its own battle, retain its collection unchanged and spend one permit. Its stale move must fail. With no hit recorded, it has no ranking or pending award and a direct claim must fail. A recorded zero-damage hit counts as participation under the isolated policy. The driver allows retries after misses and knockouts. It bounds hunt and raid attempts at 12 and 5 respectively. It leaves combat rolls unchanged.
4. Check that both claims fail before cooldown. Advance only the event rows to the reward phase. Verify pending rewards are private and claim the six first-place Fight Pit components. Use 1,800 of the 12,500 coins to buy nine Plutonic Rocks at the normal shop. The raid grants two more, which would exceed ten.
5. Verify the raid claim fails with NOT_ENOUGH_SPACE. Replace the owner's SSE connection, reload the unchanged inventory and wallet, and verify the reward remains pending. Restore the starter's spent AP with one rock.
6. Fill the remaining Morty slots with synthetic legacy rows. At 350 of 350 occupied slots, the raid claim must again fail with NOT_ENOUGH_SPACE. Reconnect and verify the unchanged profile and pending reward. Spend five coupons through /session/morty/slots/buy to increase capacity to 450.
7. Claim all 12 base and bonus components, including the level-5 normal MortyNoDinos. Both duplicate claims must fail. The profile at settlement must show ten rocks, 12,700 coins, 36 coupons and 351 of 450 slots occupied. Verify the Moving Mortys and raid grants, original deck membership, XP increase and all 350 pre-claim collection entries.
8. Reconnect in Fight Pit cooldown, expire the old event and insert a new active season. Check both event IDs on the live stream and reconnect to the new one. Both accounts must see only the new season with five energy and no ranking. The previous claim must return HTTP 404 and the pending list must stay empty.
9. End the completed easy hunt and open a second Moving Mortys event. Buy a hardcore pass with five of the 36 coupons earned from the staged raid victory. Verify the new shard and the full-health level-100 Pulsing opponent. Disconnect during the encounter, reconnect and check that the retired battle ID fails. Replay the purchase from world 1 and return to the restored waypoint. The next battle must use a fresh battle ID and the same opponent. Retreat and check that the account still has 31 coupons, 12,700 coins and the same collection.

These checks cover the Node replacement rules. The staged boss health and accelerated schedules do not measure full raid duration or the Android client's real-time phase transitions.
