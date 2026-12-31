# Moving Mortys on isolated Node

Use migrations 001 through 011 on a disposable database with PM_NODE_GROWTH=campaign-v1 and PM_NODE_MOVING=hunt-v1. Both new and older trainers can enter. PM_NODE_CHALLENGES=rotate-v1 optionally counts pass payments. No event is installed by default.

## Interrupted hunt when the battle worker is gone

A live Moving Mortys stream ends combat when the hunt enters maintenance
or its active start moves into the future. If the worker disappears first,
the SQL encounter can still hold the party for up to 181 seconds. Under
the Node recovery policy, a replacement battle transaction checks the
trainer ID and locks the interrupted calendar row before retiring the old
encounter. A reopened hunt at the original stop retains its guard. Ordinary
party edits cannot release this hold. Grace alone still allows combat.

Run `node --test --test-name-pattern="expired hunt releases" test/raid.test.js`.
The two interruption cases deal damage, remove the in-memory battle and
try Killer Asteroid. Reopening during the read rejects the raid. A forced
raid insert failure rolls back retirement and leaves the paid pass intact.
The next raid succeeds with 49 permits remaining. After retreat and reopening,
the same shard resumes at the saved HP without a second fee. This is HTTP
and MariaDB coverage with simulated worker loss. The Android checks below
cover both interruptions. The defeat cases play through a raid knockout,
verify the credited damage and healing, then resume and retreat from the
hunt. The server also accepts raid retreat in synthetic HTTP tests. Unity
blocks that action.

### Android 2.41.0 build 602 on emulator-5620

At ca966cc use the isolated launcher with events, shop preview, hunt text
preview and Swap Stop enabled. The disposable database allowed the test
raid seasons described in the raid notes. Restore an existing Easy pass
with a level-8 Shiny Bacterium at 20/27 HP. Choose a calendar cycle placing
its shard at (11,59) in Mortyland. The synthetic account used cycle 233.
Start a fresh Killer Asteroid season with 50 permits. Enter through the
map from (11,58) with level-6 Fawn. One Mope left Bacterium at 8 HP and
Fawn at 10/26 HP with 4/8 Mope AP.

Take a single-transaction data dump during the next turn, then stop Unity
and the worker. Import the snapshot into a fresh isolated launcher,
preserving positive user IDs, using its new room IDs and resetting the
trainer to WORLD in world 1. Set maintenance on the paid event before
login. Preserve the battle timestamp and teleport deadline. This simulates
a lost worker using a real Android turn. All battle inputs below came from
Unity. No calendar jump, inactivity override or host battle request was used.

The tracker showed a question mark. At (36,56), Guard Rick offered entry
for one permit. Immediately before accepting, the old encounter was ACTIVE
at turn 1, age 110 seconds. POST /session/battle-boss returned 200 and
the old row changed to ABANDONED at age 119 seconds, before both the
181-second timeout and the scheduled jump. One raid began with 49 permits
left. Run was unavailable in Unity. After a one-turn defeat Surgeon Rick
confirmed healing and the server restored Fawn to 26 HP and 8 Mope AP.

Clear maintenance while in Mortyland. The tracker returned without a
restart. At the original stop Android entered the same 8/27 HP encounter.
Mope won. Unity showed a level-5 Bacterium sent to Day Care and a Shiny
dialogue. The original shard receipt joined to one Shiny Bacterium at
125 XP with one growth row, outside the active deck. Storage grew from
17 to 18. The wallet stayed at 32,106 coins and 124 coupons.

Force-stop during the Shiny dialogue and sign back into Multiplayer.
The tracker stayed hidden. A host read of /session/player-details found
the receipt's owned ID exactly once, with the same variant, level and XP.
It reported 49 permits, 32,106 coins and 124 coupons.

| Local PNG | SHA-256 |
| --- | --- |
| recovery-hunt-start | `31d5d91174f794f894b3ecf3123eca09961ed908ce9000c763adcbf821439c07` |
| recovery-hunt-turn | `b14dab9ec2fb93a7e468f26c52087e59cc5f613d251586da83347705115fb4b6` |
| recovery-hunt-maintenance | `d1cab4ef09fe5b21b4ea03a3c0e38dbd934bd3b425b18aac1c9b9cdbb3cc8011` |
| recovery-raid-entry | `7b0d5062add3a5051047f9ba55e5f3e7abfcb3b17edbdbb3bf6fd72c7472ec8f` |
| recovery-raid-active | `2b58cd7181993332848d00a3bb02d28e24650f78360c71f04b5672cc7db330e7` |
| recovery-raid-healed | `907051aafd4dac1a51967b4ebe85767ae4bb13ed1ce40b10d7ea678ad93210ee` |
| recovery-hunt-reopened | `fe730cd680b555cb4d3598159220a989756da62dfcbfc3641437a377b476fda4` |
| recovery-hunt-resumed | `145737e917ce9531a1ce251553828536af60414c5abc017636a50865497ca896` |
| recovery-hunt-prize | `48b2adca563291f8f123de50453973553b7f488f332521ae86d300fc2f002a83` |
| recovery-hunt-shiny | `719026040ecf38cbd04d2ac74d248413c4e93a728e01bd25b5259579abde3d36` |
| recovery-hunt-login | `cf707429d01ddc2c8da7dda9634f37004bd85fc78b18875974e49e9709a14581` |

### Postponed hunt on Android 2.41.0 build 602

Use a separate copy of the active turn above. This replay at 4a3a4f6
used a synthetic clock setup because the saved turn was already stale.
Let T be current database time in seconds. Set the encounter updated_at
to T, the previous stop to T minus 30 at dimension 1 and (11,59), and
teleport_at to T plus 570. Leave maintenance off. Move the event start
to T plus 600 before Multiplayer login. Keep the original shard, enemy,
8 HP and 50 raid permits. The old turn and the completed Shiny save
were each preserved separately.

Unity showed the raid without a hunt tracker. At T plus 69 the encounter
was still ACTIVE. At T plus 74 Guard Rick admitted Fawn and the hunt
became ABANDONED with 49 permits left. The raid credited 11 damage in
one losing turn. Surgeon Rick healed Fawn to 26/26 and Mope to 8/8.

While connected, restore active_start to T minus 30 minus 233 times 600.
The Bacterium sprite appeared at Swap Stop. **The tracker icon stayed
hidden until the map was opened and closed.** This is a remaining display
gap. The session state changes around map use are a lead. The trace does
not establish the cause. Retest with the tracker visible before any menu
interaction and without duplicate teleport frames.

Pressing A from (11,58) resumed combat at 8/27 HP. Confirming Run in the
hunt left 8 HP on the same paid pass, 32,106 coins, 124 coupons and 49
permits. The server returned 200 for both battle starts and moves.

| Local PNG | SHA-256 |
| --- | --- |
| postponed-login | `b316f3a92fbba4366ff8188d41b239ffe515cd7869467868edd13c7b4e9739ac` |
| postponed-guard | `e9cdc9e75cd47b56851426447ae5fed54f6bc177cf28c31cc6623165ea06c1b7` |
| postponed-entry | `41fa237a15dcc2b5ae91a6796361ab007f5bc2fc3af3d1ab0fa569b80dd08edc` |
| postponed-defeat | `c190f3e4869d98c3d57f871b5ed62597ebb9d36967f71588cec82c2ef7694a2f` |
| postponed-heal | `1063c589a0d1ed385e6d94c9679bd6523f094f373622141d2bb0f3d379689f82` |
| postponed-reopen | `e82d8198c5a19957ecc6d78c58b952ab5bc0c0f2f4dd92e42dd0ea7508c906b3` |
| postponed-map | `82647889c66375b660cc16e07b1e9bdc3856078de41d542a3390180e9097b43f` |
| postponed-tracker | `ae4060f426b5838e3480286019c0f5a4592ff73f62915be8198190e705e091b9` |
| postponed-resumed | `825e79a43ec23df6e4c0b01866862463fae70c36058043a420b921da57b110b5` |

### Jerry purchase interrupted before the first paid poll

While Jerry's menu is open, the purchase callback handles the first stop.
The stream normally skips the duplicate waypoint sequence. If the hunt
emits END before a poll sees that pass, reopening at the same stop used
to skip the sequence again. In the isolated HTTP and SSE regression at
468cfad the owner received no waypoint frames after reopening.

The stream now drops the suppression for the ending event only. Reopening
sends one private pre-teleport, teleport and post-teleport sequence. A
calendar refresh at the same stop must send no second sequence. A purchase
retry must retain the shard and the original single debit. Run
`node --test --test-name-pattern="Jerry purchase interrupted|Jerry menu skips|reopened paid hunt" test/moving.test.js`.
This reproduces the timing in the server fixture. Android visibility when
the client already received all three frames remains a separate issue.

### Missing tracker after a paid event starts during play

**Player workaround on Android 2.41.0 (602)** Open and close the world map
once. In two emulator runs the icon appeared without another pass purchase
or restart. Automatic visibility on this transition remains unresolved.

Repeat on Mortyland with a paid, unclaimed Easy pass. Set its active start
20 minutes ahead before login. With the trainer stationary in WORLD, bring
the start back to 30 seconds ago. Jerry's marker appeared while the timer
stayed hidden. Move grace_start one second later without changing the stop.
The second active notification did not restore the timer. Toggling maintenance
on and off also failed to show it. After closing the map, the icon appeared.
The launcher logged session state changes but no second Moving Mortys list
request. The original calendar was restored after the check.

#### When the map is already open

On Android 2.41.0 (602), **close the map and reopen it to see the red
search areas** if a paid hunt starts while you are viewing Mortyland.
The hunt icon appeared on closing the map. The map that was already open
had not shown the new areas.

To repeat on a disposable save, schedule a paid, unclaimed Easy hunt with
its first stop in Mortyland ten minutes ahead. Sign in, open the map and
check that the trainer is OCCUPIED. Move active_start to 30 seconds ago
and wait through a stream poll. Close the map, check for the icon, then
open and close the map again. Restore the original event dates.

The launcher recorded one public event list request at login and no
second list request during the map changes. The trainer returned to WORLD
with the original 31,556 coins and 127 coupons. The HTTP and SSE test
`node --test --test-name-pattern="paid hunt starting with the map open" test/moving.test.js`
checks a single three-frame waypoint sequence, the saved pass and the
wallet across the same state changes. Only the Android check covers rendering.

| Local PNG | SHA-256 |
| --- | --- |
| map-entry-before | `35f4747842c473cf308e56df9ce51a4e509e3a73d3a7ecdd002dcebf1754f53b` |
| map-entry-during | `44dfc3d1f555a946d4f72f9ad2c2a4d69ac27e42495760f4d72a4c6ed2ba9310` |
| map-entry-close | `56bfb66c41d047fe77bf988fdda5fd39801c68247549f3e925db4e2b8fcd09b1` |
| map-entry-reopen | `d5d361968ddf4e7f8c6534e1fb1f1478004e6f4629584713ea640f8ec5bfd741` |

#### Android timer trace

In the PHP research workspace, repeat the ARM64 trace using default WSL,
REA 6.8.0 and Ghidra 12.1.4. Use the pinned Android binary from
[moving-list-native](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/moving-list-native.md).

~~~bash
set -eu
out=.research/reopen-hud-$(date -u +%Y%m%dT%H%M%SZ)
mkdir "$out"
echo "$out"
bash tools/research/rea.sh --version
bash tools/research/rea.sh inspect-artifact .research/android/split_config.arm64_v8a/lib/arm64-v8a/libil2cpp.so --format json > "$out/artifact.json"
methods='NetworkMovingMortysAPI\$\$(UpdateTeleportData|PostTeleport|EventActive)|MPMovingMortysTimer\$\$(Awake|TweenIn|TweenOut|OnEventDataUpdate|OnPostTeleport)|MPWorldUI\$\$(TweenInStandard|TweenIn)|NetworkRoomAPI\$\$(OnMovingMortysEventChange|OnMovingMortysPostTeleport)'
bash tools/research/ghidra-targeted.sh "$(realpath "$out")/ghidra.json" "$methods" > "$out/run.log" 2>&1
"$POCKET_WINDOWS_PYTHON" -X utf8 -B tools/research/trade-cancellation-bounded.py "$out" "$methods"
~~~

Set POCKET_WINDOWS_PYTHON to the WSL path of the installed Windows Python
executable. The run produced 12 decompilations and 13 bounded bodies
including the HTTP success accessor.

| ARM64 RVA | Finding |
| --- | --- |
| 0x15c5924 | Timer Awake subscribes to event data updates and post-teleport. |
| 0x179f538, 0x17b2448 | EventActive dispatches via offset 0x20. The room registers event data and dispatches its change listener. |
| 0x17a03c4 (earlier list trace), 0x15c5c54 | UpdateCurrentEventData writes mode, shard and event, then calls the delegate at 0x40. The timer data callback checks the saved event and participation before showing the timer. |
| 0x179f9dc, 0x179fad0, 0x15c61e4 | PostTeleport updates saved position, event and shard. The timer callback animates the silhouette. |
| 0x164cc24, 0x15c5ecc | MPWorldUI.TweenIn calls the timer's TweenIn directly. It checks participation and claim status and can activate the timer object. |

This gives a plausible explanation for the map workaround. No verified
server message directly triggers that UI call. Keep the frame sequence
unchanged until a stock-client trace establishes a reliable refresh.

Run `node --test --test-name-pattern="reopened paid hunt" test/moving.test.js`
in pocket_mortys_nodejs. Two HTTP streams follow a paid hunt through
postponement and reopening. Only the buyer receives the three location
frames on reopening. The later calendar refresh sends no extra waypoint.
The public list stays private with respect to pass data.

| Local PNG | SHA-256 |
| --- | --- |
| tracker-first-active | `bf8d7f894180589c69099f749e9935d673a1d22911305dcb18d187a5dd238616` |
| tracker-repeat-active | `79299668527cc401c91f7aa16a649720aafa6a07760165b4c05467dcb54c785b` |
| tracker-after-maint | `7b2c2a4ecb809c52becf92ffc7ef386758932f7fbc0658f21a4e3ccaf2dcc52c` |
| tracker-map-dismiss | `be5a599f1f5e34d2b6e388e86c86f13a42fc7efc174960481ddcd60f3847f207` |

## Public calendar during a schedule change

Android can POST /moving-mortys/events/list with just player_id. The public
reply always sets update_data to null, even when that player owns a pass.
One MariaDB statement reads the active hunt and earliest future start.
Overlapping current hunts still return EVENT_MAINTENANCE.

Run `node --test --test-name-pattern="public calendar" test/moving.test.js`
from pocket_mortys_nodejs. The HTTP regression postpones a paid hunt by ten
minutes immediately after the first calendar read. Previously the response
contained the same hunt as both current and upcoming. The first response now
shows only the original active hunt. The next request shows only the new
start time. Removing the last event returns an empty event_data array and
null next_event_active. The separate grace transition test compares public
and authenticated calendars while another hunt is scheduled.

## Android 2.41.0 Unity playthrough on December 30

Walk down and right from Mortyland's portal to Jerry by the sign.
Unity enters OCCUPIED during the tracker dialogue. Requiring WORLD
rejected Hard with HTTP 409 even with five coupons. Both states now
allow purchases in any unlocked world while preserving battle and payment checks.
Easy appeared as x100 on the card. Confirmation showed 1000 beside a
coupon icon with the coin balance above. The approved Easy charge took
1,000 coins and left five coupons. The English preview below adds the
correct price to the surrounding text. The stock controls remain unchanged.
Unity displayed 10% and 100% chances and a five-coupon Hard confirmation.

The first Easy purchase showed a tracker and highlighted map areas.
At (44,87) Rick gave the too-late dialogue with over 40 active minutes
left. No battle request reached Node. Restarting allowed the same pass
to start a Shiny battle. In the REA 6.8.0 ARM64 analysis, the node starts
enabled at 0x1619c6c, subscribes at 0x1619548, toggles its flag at
0x1619ae0 and checks it before requesting battle at 0x1619af0.
The purchase callback sets the tracker. For this menu purchase only,
the buying stream sends a single teleport frame when the target is in
the seller's dimension. A target elsewhere gets no first-stop frames on
that stream. Reconnects and actual jumps retain the full sequence.

On a second fixture event after this change, Unity bought Easy, entered
Plumbubo Prime 51b through the portal and started combat at (25,61)
without restarting.
The level-8 Bacterium started at 26 HP and retained 13 after retreat and
6 after defeat. In-battle Serum worked. Surgeon Rick's automatic recovery
dialogue left the starter at zero HP and manual Heal restored 21.
The third encounter won. Unity showed a level-5 Bacterium sent to Day
Care and MariaDB recorded one grant. The full-party message appeared
even with a single starter. Run `node --test --test-name-pattern=Jerry test/moving.test.js`.
The local reward screenshot has SHA-256
`3f2df0a64014f19d0cc8a7ed4e5310a6abff58ff78e2859b6fc70afb15edff66`.

## Optional English text preview

Use only on a disposable installation. From the Node repository root,
run these commands in Bash with Python 3.11 or newer, UnityPy 1.25.0,
Node 24 and Docker. Keep generated bundles under the ignored .research
directory. The builder uses exclusive creation, so use a fresh output path.

```bash
mkdir -p .research
git show 3c3709ccc1097bc4bf8d1301d201a07e59c11bb9:sub-domain/assets/AssetBundles/AssetBundle-android_1011-ios_1011__7b175320/Android/text.assetbundle > .research/hunt-original.bundle
cd pocket_mortys_nodejs
python3 tools/hunt-text-preview.py ../.research/hunt-original.bundle ../.research/hunt-en-v3.bundle
node tools/android-server.js --check --events --shop-preview --hunt-text-preview
```

For Unity add `--hunt-text-preview` to the interactive launcher with
`--events`. With the shop preview it serves manifest 1022, otherwise
1021. Both use text 1007. The default launcher still serves text 1004.
Use a separate emulator snapshot for the original cache. The preview
changes no APK, tracked asset, production route or price.

The builder pins the source and verifies that all eleven objects outside
EN stay byte-identical. It decodes the generated EN and checks all values
against the expected six edits, including the shared storage warning.
The launcher checks the output SHA-256 and both pass prices before serving the file. The mode footer and Jerry's
Easy confirmation now specify 1,000 coins. The announcement and teleport
message avoid assuming a Pulsing variant. The shared storage message
retains the Morty name without assuming that the party was full. That
last change affects other rewards using the same English label too.
The [raid capacity warning](node-raids.md#victory-item-capacity-and-retry-on-android-2410)
mentions both item limits and Morty storage wherever that label occurs.

REA 6.8.0 in default WSL identified the Android ARM64 library with SHA-256
`ff773be7d3718ee307f6342358268748e8fa2487460e7b3857715478cb8e4326`.
In its disassembly, MPMovingMortysModeButton.SetUp loads EntryCost at
0x15c2abc and calls Format at 0x15c2aec. CreateModeDecisionData reads
EntryCost at 0x15c4284. The observed card shows x100 and the confirmation
uses a coupon icon. The optional layout preview below addresses both controls.
Do not change the amount charged to match the shortened label.

### Unity 2.41.0 verification

The first draft cut off the second price, so the final footer covers
Easy only. The Hard card showed five coupons. The Easy confirmation
showed the coin charge and explicitly said no coupons were needed.
The synthetic account went from 2,000 coins and zero coupons to 1,000
coins and zero coupons. After defeat, the Normal opponent retained 33
of 222 HP. At the next battle's natural deadline Unity displayed
“The Morty teleported away!” and the pass retained 33 HP. Moving only
the disposable event clock back one cycle let the same trainer finish
the encounter. The level-5 grant showed “Bacterium Morty was sent to
Day Care.” The earlier Normal and Pulsing copies were still present.

| Local screenshot | SHA-256 |
| --- | --- |
| Mode menu | `f9fe000f7a21a08d54a051424db7c5f982ba3aa60194c4acdb88ea8b5b36b912` |
| Confirmation | `05ee2d71fc90fc6d0ed36ebc27abb9f3b79bad19a267604d2d483413dfff6144` |
| Teleport | `cf87a38d2c9e356910d79999fd30b3d478e6fff0ad9af3380b2e821359e76252` |
| Storage | `016d7a3ef7081dfdb325325527b4cb7438ae41ae1aa7d7fc6e3dca0c3915414a` |

## Optional diagnostic layout preview

The cost controls are inside the base APK. An asset manifest alone cannot
replace them. This local experiment uses the existing unsigned, localhost
diagnostic build with SHA-256
`f9855fda86171a8aa314557f79d3240e1c203e6ba10fb1bc1e9997631b55b7ef`.
The builder rejects other inputs, including stock or already signed APKs.
Run from pocket_mortys_nodejs with the existing sibling PHP research
workspace and an unused output directory under .research.

```bash
src=../../pocket-mortys-php-server/.research/emulator/research-client/base.apk
mkdir -p ../.research/hunt-layout
python3 tools/hunt-layout-preview.py "$src" ../.research/hunt-layout/base.apk
python3 tools/hunt-layout-preview.py "$src" ../.research/hunt-layout/base.apk --check
```

Both commands compare every decompressed APK entry. Only the Unity
resource at assets/bin/Data/d09c893732bb448128bdb7b1bd1107a6 changes.
ResourceManager maps ui/multiplayer/mpmovingmortys/mpmovingmortyspopup
to GameObject 42 there. In UnityPy 1.25.0, Training/Cost/Text uses
RectTransform 140 and Text 269. Its fixed width increases from 60 to 84
and the font size decreases from 30 to 26. PurchaseBtn/MiscCurrency
uses RectTransform 135. Its image is hidden for both modes. The amount
on NumberBacking is centered by changing RectTransform 170 and Text 272.
The preview does not select an icon dynamically or replace game logic.

On the dedicated API 30 Node emulator, the locally debug-signed preview
was tested with the original ARM32 split and English text 1006. The
Easy card showed x1000 with the coin symbol. Hard kept x5 with the
coupon symbol. The shared confirmation showed 1000 or 5 respectively
with the appropriate currency balance at the top. Canceling each mode
left 1,000 coins, five coupons and no pass. This check covers the
confirmation screens at 1280 by 720. Other resolutions and languages
remain unverified.

The preview was removed by reinstalling the original diagnostic pair
in place. The standard Unity preflight still requires that original
pair. Its hash checks passed and the same account rejoined Mortyland
with all four owned Mortys. No APK is distributed with this change.

| Local screenshot | SHA-256 |
| --- | --- |
| Mode cards | `cffbfc15eb850039b7b4f6c255e014016aad8911cfb3a18f45c92a5474745475` |
| Easy | `bd8a35cbb1e57dc3306fa7cbf18645883c87397ea40864c043427c0e3f327de0` |
| Hard | `49bc1ba68da715b4a0ac5ec7db20ed41abf96e979bf8c45a5bc75969b0275c2b` |

## Reproduce a first encounter in the seller's dimension

Add `--hunt-swap-stop` to the interactive `--route-app --events`
[Android launcher](node-android-bootstrap.md). Buy a fresh Easy tracker
from Jerry beside the Mortyland portal. The fixture selects a new random
shard whose current waypoint is (11,59). It keeps the ordinary pass price,
variant draw, calendar and later rotation. A jump during checkout can
still change the waypoint. Existing passes keep their original shards.

Stay in Mortyland. Walk north between the portal and Healing Center,
then west to Swap Stop. The Bacterium is one tile left of the entrance
arrow and two tiles south. Approach from the south, face up and press A.

With the first-stop frames suppressed, the tracker appeared but that
tile stayed empty. On the same paid pass the Bacterium appeared when
the fixture moved the target away and back. ARM64 Teleport at 0x1619a24
compares the dimension and reads both coordinates. Sending just
`moving-mortys:teleport` on the buying stream placed the Shiny Bacterium
without a portal trip or restart. The balance went from 3,000 to 2,000
coins. Battle and ready both returned 200. The opponent had 238 HP.
This is Node compatibility behavior, not a capture of the original server.

Local SHA-256 values for the missing target, visible target after the fix
and Shiny encounter respectively are
`9d27603cf05bba54c95ef00c544cd8d0c72511e418b90bda8524f89cfac606a2`,
`eb5e5017fd3e6ebf8f00683af93f09908db38cdb2f446f3f4fe8bc381124a01c`
and `07f2a694a203be8db37883e6c29b04caecc6cbc24870fe9253e8632d43f17030`.

Run `node --test --test-name-pattern="Swap Stop rehearsal|Jerry menu" test/moving.test.js`.
The test sets the event start 588 seconds in the past before purchase.
It waits for the actual deadline without editing the paid schedule,
checks abandonment before pre-teleport and verifies the original shard
in world 2. A separate test buys from world 2 and checks the reconnect.

### Natural timer in Unity

Enter with about 20 seconds left on the stop. The ready handler caps
each move at 30 seconds, so entering earlier and waiting can exercise
inactivity instead. An earlier rehearsal ended six seconds before its
scheduled jump and was excluded.

On the Shiny pass above, a second encounter started at Unix 1798655709
without changing the event schedule. The saved stop key was
`1798655127:1:11:59`. Both moving_matches.teleport_at and the Unix
timestamp of wild_encounters.updated_at were 1798655727, exactly 600
seconds after the stop began. The encounter ended ABANDONED at turn
zero. Unity returned to the map. The next stop was world 2 (46,70).
The pass retained 238 HP, no grant and the 2,000 coin balance. The
teleport message referred to a Pulsing Morty even though the pass was
Shiny. The variant was unchanged in MariaDB.

Local SHA-256 values immediately before and after the jump are
`e8ee8aa395c1828f14a8acf4840be85708fee17bae7cc9a2a672d28926062749`
and `fa26dd7fc8b268dab499df238e8703c1d16233a37e75e5bcd7a614c1480e1d7b`.

## Hard tracker, defeat and teleport on Android 2.41.0

The world 2 tracker menu originally returned HTTP 409 for a level-10
trainer with five coupons. Android has an active MPMovingMortysNPCNode
under Nodes/NPCs in each of the seven dimensions. From pocket_mortys_nodejs
with Python 3.11+ and UnityPy 1.25.0, run
`python3 tools/verify-hunt-maps.py /path/to/base.apk` to check the APK
hash and each hierarchy. The seller uses the room's minimum trainer level.
The target still has to be in the trainer's dimension to start combat.

After the fix, buying Hard from Jerry in world 2 left zero coupons and
one Pulsing pass. The trainer used the portal to Mortyland. To repeat
the first stop after a jump, we moved active_start forward 600 seconds
on the disposable event only. At (11,59) near Swap Stop, Unity started
a level-100 Bacterium with 230 HP. Mutate knocked out the lone level-5
starter before it dealt damage. Surgeon Rick confirmed recovery without
a Heal request. MariaDB and the next Unity battle both showed 21/21 HP
and Outburst at 12/12 AP, up from 11/12 before the loss.

With the retry attack menu open we restored the original active_start.
This forced a change to world 2 at (46,70) without waiting ten minutes.
Unity displayed ?The Pulsing Morty teleported away!? and returned to
the map. The retry became ABANDONED with 230 HP on the same pass and
zero coupons. This tests a schedule correction during combat. The Easy
run above covers natural expiry. Local screenshot SHA-256
values for the retry menu and teleport message respectively are
`171293157998fe1072469249353c2c88847078ddbbb5abf24d53ab69d35fe8e2`
and `54346a0bcddf5402c7322a262cec226f7d4fc22d6224a5e8af81289ae37d1bc3`.

## Hardcore victory with an earlier Easy reward

On the same isolated account, move the active start to ten seconds
before the database clock to revisit the first waypoint. Outside combat,
stage the starter at level 100 using the campaign growth fixture (16 IVs,
zero EVs, 1,000,000 XP, 232 HP, 127 attack and defence, 117 speed).
Equip Unleash at 5 AP and Outburst at 12 AP. This skips leveling for
the test. Leave the original five-coupon pass and opponent untouched.

Unity started at 232 vs 230 HP. After the first Unleash the screen and
MariaDB agreed on 118 vs 57 HP. The second Unleash won with 118 HP and
3 AP remaining. The pass reached zero opponent HP and its reward pointed
to a new level-5 Pulsing Bacterium. The previous Normal Bacterium stayed
in storage and the starter remained alone in the deck. Unity showed the
Pulsing animation and Day Care grant but repeated the full-party message.
Both added_to_active_deck and owned_morty_limit_reached were false.
No change to storage policy or capacity flags follows from that wording.

Local SHA-256 values for the turn and victory screenshots are
`615c8be111ce24d1c894c0c0b43a0f7f86b415102a7fa2dd96219d80fb394905`
and `1242870b2328df2f74c140de27c5ebb17a7f29cd26db4497a224e469123a56c9`.

Run `node --test --test-name-pattern="Hard Unleash" test/moving.test.js`.
The test shortens the earlier Easy encounter and starts Hard at full HP.
It fixes opponent IVs at zero and combat draws at midpoint for a two-turn win.
It checks both reward identities after profile reload, deck membership,
balances, rejected replay and one private claim notification per event.

After a [cold relaunch](node-android-bootstrap.md#relaunch-unity-without-discarding-the-fixture)
on the same database, Unity rejoined Mortyland. Day Care > Storage >
Deck A > Edit showed 3/750 slots and two owned level-5 Bacterium entries
below the active deck. The 21 HP entry matched the Normal row. Stats on
the 20 HP entry showed the Pulsing effect, Curl and Blink. Local storage
and stats screenshot SHA-256 values are
`50a604b74e349012df129ab20ea0e6bcf85c9846e97a161259a8f556505a1796`
and `7e58eb9937ee7842e4341b47219e90501274e92bf6a7cb2af97cb959e4960ed8`.

## Recovery at the Healing Center

Unity showed Surgeon Rick's completion dialogue after a hunt loss without
sending a heal request. Node had persisted zero HP. On a PvMM LOSE, Node
now applies the same full HP and equipped AP restoration as manual Heal
to the locked active deck in the turn transaction. Full AP follows the
existing Healing Center policy. The knockout animation still uses the
losing turn snapshot. A forced switch, retreat or victory does not trigger
this recovery. Other battle types remain unchanged.

Run `node --test --test-name-pattern="hunt defeat|hardcore victory|forced hunt switch" test/moving.test.js`.
A forced database failure must leave the turn, HP, AP and pass unchanged
without sending a result. The Android shell check calls Heal only before
the first attempt, reloads the party after each defeat and retries using
the original pass and remaining opponent HP.

## Default server compatibility

With hunt-v1 disabled, POST /moving-mortys/events/list reads the legacy events table. A calendar read previously sent moving-mortys:claimed-reward to the supplied player ID even with an empty calendar. That message clears the hunt on Android. Calendar reads now send no reward frames. The [winning turn contract](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/moving-mortys.md) still applies in hunt-v1.

In pocket_mortys.sql the Killer Asteroid and MortyMiami rows both have is_raid set to zero. Only the asteroid has a boss_id. The legacy calendar and pass lookup exclude marked raids and rows with a nonempty boss_id. The default calendar marks active rows as maintenance. Use hunt-v1 for playable encounters.

The [Android pass callback](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/moving-battle-native.md)
at 0x17a0970 saves the shard, mode and event on success. At 0x17a0b48
and 0x17a0b9c it assigns the selected absolute balance. The old preview
reported both balances as zero without granting a pass. A known legacy
event now returns HTTP 409 EVENT_MAINTENANCE for purchase-pass and battle.
Unknown events and raids still return 404 EVENT_NOT_FOUND on pass lookup.
There is no debit or shard assignment in this configuration.

The default calendar keeps the existing event and reward identifiers.
It supplies the [Android mode fields](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/moving-list-native.md)
using the existing hunt prices and plural currencies. The old events
table has just one boundary. For this unavailable listing all three UTC
dates use that boundary, producing a zero-length purchase window.
This is a replacement convention pending Android display verification.

Run `node --test test/moving-calendar.test.js test/moving.test.js test/moving-restart.test.js` from pocket_mortys_nodejs. The default fixture checks repeated calendar reads against an open SSE connection, active and upcoming events and pass lookup without campaign migrations. The campaign tests check the separate winning notification, stored damage and recovery after interruption.

## Schedule a rotation on an isolated server

From `pocket_mortys_nodejs`, save a JSON file such as `calendar.json`
outside tracked source. This example schedules four weekly events, alternating
between two featured species. Each opens for 24 hours followed by one hour
of grace. These example dates and rewards are operator choices.

```json
{
  "start": "2027-01-01T00:00:00Z",
  "activeMinutes": 1440,
  "graceMinutes": 60,
  "intervalMinutes": 10080,
  "count": 4,
  "rewards": ["MortyBacterium", "MortyBaby"]
}
```

Preview offline with `node tools/hunt-calendar.js calendar.json`.
Check the UTC start, reward, grace boundary and end in each row. The output
uses Unix seconds. Interval measures start to start and must include grace.
An event may start exactly when the prior event ends. Count is limited to
1 through 1,000 events per plan. Rewards use the same species and attack
checks as pass purchase. This does not change encounter rates or room gates.

For the isolated MariaDB instance with migration 011, set
`PM_HUNT_DB_PORT`, `PM_HUNT_DB_NAME`, `PM_HUNT_DB_USER` and
`PM_HUNT_DB_PASSWORD` in the current process environment. The tool uses
127.0.0.1 and does not load the game server's .env. Run
`node tools/hunt-calendar.js calendar.json --apply` to insert the schedule.
Use the server switches above to expose it. The server reads upcoming
events from MariaDB without a recurring job or a restart.

The ID is derived from the UTC start. Increase count to extend a schedule.
An identical replay leaves maintenance, existing passes and grants intact.
Conflicting dates, IDs or rewards abort the entire insertion. The tool
never edits or removes an existing row. If a commit reply is lost, rerun
the identical plan and inspect the inserted and unchanged counts. Manually
inserted events with different IDs count as conflicts even if dates match.

Run `node --test test/hunt-calendar.test.js test/moving.test.js` to check
preview, concurrent writers, rollback, grace, old pass rejection, reward
retention and the next paid encounter. The Android shell check with
`--check --events` also installs the follow-up calendar twice after a win,
checks the upcoming date and verifies private hard-mode entry and reconnect.
No schedule is installed by default.

## Isolated hunt schedule

This SQL starts a local event immediately, opens grace after an hour and ends after two hours. All times are UTC Unix seconds. Supply unique IDs and avoid overlapping windows.

```sql
SET @t = UNIX_TIMESTAMP();
INSERT INTO moving_events (event_id,reward_morty_id,active_start,grace_start,event_end)
VALUES (UUID(),'MortyBacterium',@t,@t+3600,@t+7200);
```

The [PHP comparison and linked Android studies](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/moving-mortys.md) describe the native event, pass and turn callbacks. Prices, levels, rotation and payouts use the approved replacement policy.

* POST /moving-mortys/events/list with player_id for the public schedule. A matching session_id in the body or cookie, or a bearer session, restores private update_data. Conflicting credentials fail.
* POST /moving-mortys/purchase-pass with session_id, player_id, event_id and mode_id in an unlocked world. moving-mortys-easy costs 1,000 coins and gives a 10 percent Shiny chance. moving-mortys-hard costs five coupons and guarantees Pulsing. Only one mode can be purchased per event. A repeat returns current balances and the same shard.
* POST /moving-mortys/battle with session_id, player_id and event_id from the displayed dimension. PvMM uses the campaign ready and move routes. Easy uses the highest party level plus three capped at 100. Hard uses 100. The first enemy roll and remaining HP persist. Reentry restores enemy AP and clears transient effects. Capture and Meeseeks are unavailable.
* Each ten-minute jump rotates through two or four worlds. The private shard and cycle select an Android patrol waypoint. An open battle ends before the stream sends pre-teleport, teleport and post-teleport. Grace allows existing passes to retry. Reconnection restores the current location.
* The winning transaction grants one level-5 storage Morty with fresh IVs, zero EVs and learned attacks. The private turn result precedes moving-mortys:claimed-reward with an empty object. Full storage rolls back the turn. No duplicate claim or further encounter is allowed.

From pocket_mortys_nodejs run the following with Docker and Node dependencies installed. The exporter uses the pinned PHP clone. The server uses Node's zlib.crc32, tested with Node 24.20.0.

```powershell
node tools/export-moving.js ../../pocket-mortys-php-server
git diff --exit-code -- lib/moving-tiles.json
node --test test/moving.test.js
```

Tests cover concurrent debits, replay, privacy, failed writes, damage across defeat and retreat, real SSE ordering, maintenance, expiry and one durable payout. Verify waypoint accessibility, entry, animation and reward display in Android 2.41.0. Exact proximity and teleport animation delays remain unknown. Admission currently validates dimension only.

## Delayed battle cleanup

Scheduling a future hunt updates `next_event_active` in the list response. Previously, comparing the complete update object caused that calendar change to send all three teleport frames again during the current battle. Node now compares the current event, shard, stop timestamps, dimension and waypoint. The next genuine jump and reconnect still include the latest calendar value. This is a replacement consistency rule. Android animation behavior remains unverified.

The future hunt scheduling regression in `test/moving.test.js` uses a level-5 trainer, both easy-mode rooms and an open SSE connection. It adds a future event, enters grace and checks that the same fight still accepts an attack without a duplicate teleport. Advancing the disposable schedule by one cycle then abandons the first battle. After joining the new room the trainer can replay the purchase and retry with the same opponent ID and remaining HP. Only one pass and one debit persist.

If a party operation holds the lock at teleport time, the server defers the abandonment. The stream must poll again with fresh event state and wait for the old encounter to close before announcing the new location. The busy-party regression in test/moving.test.js holds the lock for one poll and verifies the abandonment, grace frame, teleport sequence and final end frame on one connection. See [event rehearsal](node-android-bootstrap.md#optional-event-rehearsal) for the combined launcher check.

A delayed calendar poll can finish after the player buys a pass and starts a battle in the next hunt. Before abandoning a mismatched battle, the stream checks the live event, shard, dimension, claim and teleport deadline again. If the battle is current, the server discards the stale poll. The delayed calendar test exercises two separate passes and verifies that the level-100 Pulsing opponent remains playable after the old poll returns.

If the worker exits with an active hunt, admission checks the saved battle against its event's current end time, its recorded teleport and the existing 181-second inactivity cutoff. At the same stop, the player cannot start a duplicate until the first deadline. When an event ends early, the next admission marks the expired encounter abandoned in the same transaction. The interrupted hunt test drops only the in-memory battle and timer, then checks the old pass remains unchanged and the next paid pass can be used immediately.

See [event entry and private stream loss](node-integration.md#event-entry-and-private-stream-loss) for payment rollback, disconnects during commit and retry behavior.

## Recovery at the end of a turn

The server checks the database clock before saving pass progress. After encounter and challenge writes, it also checks the Node clock against the teleport deadline immediately before requesting commit. Keep both clocks synchronized. A turn reaching this deadline returns HTTP 409 and rolls back its AP, damage and reward. Cleanup can still mark a stale encounter abandoned. A teleport during commit can still leave the same hunt active.

Run `node --test --test-name-pattern="delayed until teleport|new pass and final" test/moving.test.js` from pocket_mortys_nodejs. The first scenario below uses the storage shop. Both use a disposable database with one opponent HP left.

* Fill 350 slots and attempt a winning hit. Check the reward is pending and no claim event fires. Buy 100 slots for five coupons via `/session/morty/slots/buy`, then race two finishing moves. Expect one win, one claim notification and 351 Mortys after reload.
* Advance the Node clock to the teleport boundary after writing the encounter. Check that the turn rolls back without a private victory. Advance the fixture schedule one stop, close the previous encounter and win with the original pass. The five coupons remain intact.

## Claim notification after commit

The [Android 2.41.0 claim handler](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/moving-list-native.md) at ARM64 RVA `0x179fcb0` removes the current event node without checking an event ID. After a victory commits, Node reads the active calendar and the winner's saved pass together. A teleport within the same event still permits the empty private claim message. A replacement event, overlap, maintenance, missing claim or failed calendar lookup suppresses that message. The committed turn result still contains the reward. If the private stream rejects the turn result, Node skips the claim message as well.

Run `node --test --test-name-pattern="committed Moving Mortys victory" test/moving.test.js` from pocket_mortys_nodejs. The fixture changes the schedule or simulates a failure after MariaDB commits and before the server publishes the turn. Check that only the same active hunt receives the claim, the winning Morty remains in storage and the finishing request cannot pay again.

Stream acceptance does not confirm Android received the message. Reload the authenticated event list and player details after a disconnect. Node does not replay unkeyed notifications.

## Hardcore pass and storage reward

The [combined event rehearsal](node-android-bootstrap.md#event-victory-and-claim-checks) uses the raid payout to buy the second hunt. The Fight Pit catalog has no coupon component. The raid fixture stages one remaining boss HP before the winning turn. The subsequent purchase, disconnect, payment replay and retreat use the normal server routes.

Run `node --test --test-name-pattern="hardcore victory" test/moving.test.js` from pocket_mortys_nodejs for a separate endgame combat fixture. It sets the registered starter to level 100 with 1,000,000 XP and the stats for its original IVs and EVs. The fixture starts with five coupons and uses fixed combat draws. The level-100 Pulsing opponent starts at full health. After defeat, the trainer resumes against the same opponent with the saved HP without a manual heal.

Victory must yield one level-5 Pulsing MortyBacterium in storage and one private claim notification. Check that the original active deck survives, another finishing move and another encounter fail, and replaying the pass leaves the wallet at zero coupons. This test does not establish the number of battles needed with ordinary random rolls or an early-game party.

## Storage recovery after a jump and new login

Run `node --test --test-name-pattern="full storage at" test/moving.test.js` against the disposable MariaDB fixture. The test sets up a level-5 trainer with one occupied storage slot, both easy-mode rooms and a paid pass. After an initial retreat it sets the enemy to one remaining HP. The finishing attack fails with HTTP 409 because there is no room for a reward. The fixture advances the schedule by one jump and opens grace.

A new login opens the returned SSE URL. The pass keeps its shard ID in the other dimension. The old session receives HTTP 401 and the new session cannot reopen the previous battle. The trainer spends five synthetic coupons on storage, retries the encounter at one HP and receives a single claim notification. The test repeats the last move, signs in again and compares the complete stored reward against the victory frame. It checks that both currencies are depleted exactly once and another encounter cannot start after the claim.

The setup uses a synthetic capacity and clock shift. This exercises HTTP, private SSE and persistence without requiring a ten-minute wait. Unity navigation and the storage dialog remain unverified.

## Process loss during a paid hunt

Run `node --test test/moving-restart.test.js` from `pocket_mortys_nodejs`
with Docker running. Four Node workers share a disposable MariaDB. The
fixture gives a trainer ten coupons, access to the first four worlds, a
level-100 starter and the weekly SpendPremium challenge. It fixes combat
randomness and starts the event 90 seconds before a jump into grace.

* The first worker exits after pass payment commits. Retrying on the second
  returns the same shard with five coupons left.
* The second exits after committing damage. Immediate admission from the
  parent server fails with PLAYER_ALREADY_IN_EVENT.
* The third advances the worker clock and MariaDB connection timestamps by
  120 seconds. This crosses the jump before the 181-second stale timeout.
  The original match deadline and saved HP remain untouched. A room join
  and a new battle recover the same opponent with the recorded damage.
  The trainer heals and retries after losses. The worker exits after
  committing the storage grant and before sending the winning response.
* A fourth worker at the same offset handles a new login. The private
  event list shows completion. SSE reports grace and one private post-teleport status
  without moving the target or replaying a claim. A purchase retry returns the original shard and battle entry
  is closed. The weekly counter has five points, the active deck is intact
  and storage contains one level-5 Pulsing Bacterium matching the receipt.

This tests a fresh battle after teleport. The interrupted turn does not
resume. Unity recovery after a dropped response still needs device testing.

### Calendar changes while a stream waits for battle cleanup

A stream can sample an active stop, wait for battle cleanup and send all
three teleport frames after maintenance has started. Checking only the
next phase deadline misses an operator changing the calendar. Before
publishing a change, the server now checks the session, active schedule,
pass, claim marker and stop deadline together in MariaDB. A stale result
leaves both stream cursors unchanged for the next poll.

Run `node --test --test-name-pattern="obsolete waypoint|stale end frame" test/moving.test.js`.
The first HTTP stream pauses after reading a paid stop. During maintenance
it must send no location. Reopening restores the same shard once without
another debit. The second stream pauses after reading an expired calendar.
Extending the event into grace must suppress the obsolete end frame and
the eventual expiry must still send one end. These checks establish Node
stream behavior. Unity marker visibility remains unverified.

### Victory while an HTTP reply is pending

The [Android list callback and teleport handler](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/moving-list-native.md)
at 0x17a04cc and 0x179fad0 process update_data and overwrite the local
claim flag. The private claim event at 0x179fcb0 can arrive while an
earlier list or pass retry is waiting for its commit acknowledgement.

For an unclaimed private waypoint, Node checks the saved reward for the
same account, event and shard in the post-commit clock query. A completed
claim triggers a fresh projection even before the next jump. This closes
the observed server race. A later network delay can still reorder replies.

Run `node --test --test-name-pattern="hunt victory during delayed" test/moving.test.js`.
The tests pause a calendar read and a pass retry separately after commit.
A real attack against a one-HP fixture wins before the reply resumes.
The tests check a single claim notification, a claimed waypoint in the
delayed response and on reload, one stored reward and one debit.

### Shop spending while a pass reply is pending

The Android pass callback at 0x17a0b48 and 0x17a0b9c assigns absolute
balances. A delayed pass response could undo the displayed effect of a
later shop purchase even though both debits were correct in MariaDB.
Node now reads the wallet and claim marker together after commit, matching
the account and session for balances and the paid event and shard for
location. Only purchase-pass returns the balances.
A retry after victory keeps the claimed waypoint and the original shard.

Run `node --test --test-name-pattern=debits test/moving.test.js` from
the server directory. Each case starts with 3,000 coins and 15 coupons,
pauses after the pass transaction and buys Serum and Shiny Potion over
HTTP. The initial purchase, replay and post-victory replay must all agree
with the saved wallet. Easy ends at 1,750 coins and ten coupons. Hardcore
ends at 2,750 coins and five coupons. Each account has one paid pass.

Run `node --test --test-name-pattern="delayed hunt reply" test/moving.test.js`
to cross the event boundary. A delayed easy purchase followed by expiry
and a Serum purchase previously returned 2,000 coins instead of 1,750.
A delayed easy retry followed by a new hardcore purchase also returned
15 coupons instead of ten. The tests compare the response to MariaDB,
verify that the original event keeps its own shard, and check that the
calendar returns only the current hunt. These are isolated HTTP races.
The emulator network rehearsal covers ordinary pass payment and replay.

The refresh reflects commits visible at that read. Later network delivery
can still reorder messages. If the refresh fails, the successful purchase
retains its committed response. A same-mode retry or profile reload reads
the current wallet without another pass debit.

### Victory during a location poll

The [Android claim handler at RVA 0x179fcb0](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/moving-list-native.md) marks the reward claimed and removes the saved event node. A location poll can read an unclaimed pass, wait for battle cleanup and resume after the server sends the win and claim. Sending that location would advertise a defeated opponent.

Each SSE connection counts its own written claim notifications. A poll compares that count before reading the calendar and after cleanup. If it changed, the stream drops that snapshot and retries on the next poll. The counter stays internal. Reconnects read the durable pass and reward.

Run `node --test --test-name-pattern="delayed location poll" test/moving.test.js`. The test holds an unclaimed location while a one-HP fixture loses a real HTTP turn, then resumes polling through grace. The winning stream must receive no stale teleport frames, admission must reject another battle and the account must hold one reward. A second hunt on the same stream must still deliver the three location frames for its own shard. This covers server ordering. Unity map rendering remains unverified.

## Older trainer passes

Older saves can buy and replay easy and hardcore passes without creating
a trainer growth record. Previously the purchase succeeded but the battle
required enrollment, leaving a paid pass unusable. Both routes now check
the same account identity under lock. An absent record is valid for the
hunt. A conflicting record returns HTTP 409 before either currency is
spent. Existing valid passes remain usable without another debit.

This is a replacement compatibility rule. Moving Mortys awards no trainer
XP. Fight Pit awards trainer XP only to enrolled trainers.
Run `node --test test/moving.test.js test/arena.test.js` in the server
directory. The older account cases pay both prices, retry admission after
retreat and use a one-HP easy opponent to verify a single level-5 storage
grant. They check MariaDB and private event callbacks. Android playback
remains unverified.

## Uncertain pass payments

Each new pass gets its own unique shard_id. If MariaDB loses the COMMIT
acknowledgement, Node discards the connection and locks that shard on a
fresh connection. It verifies the owner, event, difficulty, currency,
price, species and variant before returning the original response and
sending any newly earned challenge alert. No new migration is required.

A rollback or unavailable receipt leaves HTTP 500 UNKNOWN and sends no
alert. Reload the private event list to recover a paid pass and its current
location. Retrying the same mode reuses the pass without charging or
advancing spending objectives again. A different mode still fails.

Run `node --test --test-name-pattern=pass.commit.recovery test/moving.test.js`
for both prices, connection loss before and after commit, an unavailable
second connection, wallet and challenge progress, private alerts and
public location privacy.

See [event entry with damaged saves](node-integration.md#event-entry-with-damaged-saves) for lead validation before payment and the isolated recovery checks.

## Claim history after evolution

A paid pass records the original reward. The current collection can later
contain a different species with a new public ID. When restoring the tracker,
use the pass to decide whether a reward was claimed and player details to
display the collection.

Run `node --test --test-name-pattern="evolving a Moving" test/moving.test.js`
from the server directory. The fixture stages the opponent at one HP after
retreat, wins the fight and supplies three synthetic donors. Evolving the
Bacterium reward to Land Fish changes its public ID. On SSE reconnect
`moving-mortys:post-teleport` still carries the claimed flag. Retrying the
pass returns that same status without charging again. Battle entry fails
with EVENT_INACTIVE and the client receives no new claim notification.

In the separate [Android Day Care run](node-evolution.md#android-day-care-evolution-across-login),
the isolated database still held four completed pass records after the
collection changed. The active-event retry above is a server test.

## Paid hunts through evolution

The disposable Android launcher accepts one `--hunt-family` alongside
`--events`. It defaults to MortyBacterium. The same selection applies to
the easy and hardcore checks. The switch takes a root ID from the table.
It leaves ordinary servers, live schedules and the peer wild pools alone.
These are test opponents chosen to cover gaps in the
[peer comparison](node-wild-coverage.md#missing-evolution-families).
The original rotation is unknown.

| Root ID | Intermediate | Final evolution | Paid wins |
| --- | --- | --- | ---: |
| MortyArtCritic | None | MortyCubism | 6 |
| MortyBaby | MortyCollege | MortyAdult | 24 |
| MortyBacterium | MortyLandFish | MortyPrimate | 24 |
| MortyCandelabra | MortyLamp | MortyDecorativeFireplace | 24 |
| MortyDapper | MortyPreppy | MortyBoyBand | 24 |
| MortyHiker | MortyBackpacker | MortyExplorer | 24 |
| MortyRuby | MortySapphire | MortyEmerald | 24 |
| MortySandsOfTime | MortyHandsOfTime | MortyManOfTime | 24 |
| MortyStatic | MortyHighVoltage | MortyElectrokinesis | 24 |
| MortyStoneAge | MortyBronzeAge | MortyIronAge | 24 |
| MortyTourist | MortyTourGuide | MortyMountainGuide | 24 |

Run from `pocket_mortys_nodejs` with the [database](node-integration.md)
and [Android launcher](node-android-bootstrap.md) prerequisites.

```sh
node --test test/hunt-journey.js
node --test --test-name-pattern=MortyCandelabra test/hunt-journey.js
node tools/android-server.js --check --events --hunt-family MortyArtCritic --shop-preview
```

The long test runs separately from npm test. Each family starts with a
fresh trainer, five coupons and 1,000 coins per event. The fixture controls
room location and advances distinct two-hour schedules. Fixed midpoint
rolls give Normal variants. The level-5 starter heals between attempts
and uses Outburst. With those rolls Candelabra knocks it out before it can
attack. The Candelabra journey therefore adds a level-5 MortyMascot with
eight IVs per stat and zero EVs as a reserve. The starter leads every
attempt. After FORCE_SWITCH the test sends READY and SWITCH, verifies the
active ID in the private turn result and attacks with the reserve. Each
of the 24 victories requires a switch at these rolls.

The Android launcher uses live rolls with a twelve-attempt limit. Only
`--check --events --hunt-family MortyCandelabra` adds this reserve. The
check heals the team and restores the original deck before Fight Pit and
raid settlement. Interactive play receives no extra party member.

Run `node --test --test-name-pattern=disconnect test/moving.test.js` for
the interruption case. Close the private stream at FORCE_SWITCH, reconnect
and verify that a stale switch fails with HTTP 404. Reenter with the same
pass and check that the reserve leads against the same opponent. Even if
the counterattack defeats the reserve, the next healed party sees the
reduced enemy HP. Retreat retains the shard and pending reward state.

The test earns every donor and target through HTTP battles. It retries
purchases, terminal turns and old absorption IDs, checks private reward
ordering and rejects reentry after each victory. A fresh login through SSE
and profile reload verify the final form in the deck, the remaining
collection, zero coins, five coupons and the last claim. The database must
retain exactly one growth row per remaining Morty and a paid reward for
each completed event. These checks leave native UI playback open.

## Corrected hunt locations

Two calendar revisions can share a teleport deadline even when they put
the target on different tiles. For example, advancing the isolated calendar
by four ten-minute jumps leaves a hardcore target in the same dimension.
The tile can still change. Node now compares the stop start, dimension and
coordinates in addition to the event, shard and deadline at stream polling,
readiness and turn resolution. A stale turn abandons the encounter before
spending AP or changing either fighter's HP. A phase change or a future
event announcement alone leaves combat intact.

Optional MariaDB migration `025-moving-stops.sql` adds a nullable stop_key
to moving_matches after migration 011. It stores the stop start in Unix
seconds, dimension, x and z for each new admission. This is internal
recovery data. No HTTP or SSE fields change. A replacement worker may
immediately retire a match from a superseded stop when the player starts
a new battle at the current location. The pass, opponent, damage and
payment stay intact. With no migration or a preexisting NULL key, a worker
cannot infer the old tile. It retains the previous inactivity guard when
the deadline is unchanged. No historical keys are backfilled.

Run from the Node server folder with the isolated Android setup.

```sh
node --test --test-name-pattern=corrected.hunt test/moving.test.js
node tools/android-server.js --check --events --trading --emulator "$adb" emulator-5616 --peer-emulator emulator-5620
```

The regressions cover an old match across two migration applications,
a lost worker after damage, a grace retry and an attack after a same-world
relocation. The emulator transport check advances a disposable hardcore
hunt, verifies abandonment and a new location on the private stream,
rejects the stale battle ID and retries with one five-coupon payment.

## First stop and world level gates

The Node quests-v1 room gate requires trainer levels 1, 5, 15 and 30 for
the first four worlds. The existing shard rotation can place a new level-1
trainer in world 2 on easy or world 4 on hardcore. A sale during the last
stop can leave no playable encounter before the event ends. Earlier device
checks moved the schedule until the trainer could join.

The disposable `node tools/android-server.js --check --events` run rehearses
a replacement policy. It tries up to 64 shard IDs for an unlocked first
world using the locked trainer level. A world must also have a configured
room. The server checks both conditions again before committing payment. This leaves the reward variant and
the ten-minute rotation unchanged. Exhausted draws or a jump into a locked
world before commit roll back the sale. Existing pass requests return the
same shard even when a later stop needs a higher level. The easy and
hardcore checks enter the first waypoint directly, without editing the
schedule to gain access.

This policy is pending review. Ordinary and interactive servers keep the
original Node selection and can still sell an unreachable final stop.
The tests in `test/moving.test.js` cover final stops, payment rollback,
retries, subsequent jumps and a level-30 trainer starting in world 4.
Run `node --test --test-name-pattern=waypoint test/moving.test.js` to
check room entry at levels 1, 4, 5, 14, 15, 29 and 30, a missing world-2
room with a single Shiny roll, and simulated room removal inside the
purchase transaction. The last case must leave balances, passes, challenge
assignments and private events unchanged.

## Saved room and hunt admission

With `PM_NODE_DIMENSIONS=quests-v1`, buying a new pass and starting a
battle use the same room eligibility checks as joining a dimension.
The server locks the account and reads its current room. Disconnected
room identifiers cannot authorize payment or battle even if a matching
row exists. A room reassigned to a higher-level dimension cannot admit
a trainer below its minimum. The error is HTTP 409 with
`NOT_IN_CORRECT_DIMENSION`.

New purchases check Jerry's saved room again after challenge writes,
just before the final timestamp check. MariaDB locks an existing room
row, but the baseline schema permits another connection to insert the
same room ID in a different world. Before the fix, this returned HTTP
200 and charged the trainer even though the saved room had become
ambiguous. A duplicate visible at the final read now gives HTTP 409
`NOT_IN_CORRECT_DIMENSION` and rolls back the debit, pass and challenges.
This check cannot prevent room edits after that read.

Run `node --test --test-name-pattern="conflicting seller|first waypoint made ambiguous" test/moving.test.js`.
The seller regression uses the normal dimension gate and a second
connection, with another valid room in the same world. The separate
first-stop fixture checks that a competing lock fails immediately
and a duplicate destination ID can still commit. It verifies no private
events or changes to the wallet, passes or challenges on refusal, then
retries into world 1 and starts combat for one payment.

The battle route repeats its room check after encounter and challenge
writes, before checking the teleport deadline. Run
`node --test --test-name-pattern="room conflict during hunt" test/moving.test.js`.
A second connection inserts a conflicting room ID after first admission.
Both a fresh pass and a retry after attacking and running previously
returned HTTP 200. Both now return HTTP 409 `NOT_IN_CORRECT_DIMENSION`
without publishing a battle start or retaining a new encounter, match
or opponent. Removing the conflict allows the original pass to start
combat, with prior damage intact and no additional charge. These are
isolated HTTP and MariaDB checks, with the conflict injected before
commit. They do not cover room edits after the final check.

Retrieving a paid pass still works. Refusal leaves the stored opponent
and the original payment intact. This does not select a different first
stop, reroute later jumps or change an encounter already in progress.

Run `node --test --test-name-pattern="saved room cannot|disconnected room cannot" test/moving.test.js`.
In the isolated level-1 case, buy an easy pass in world 1, advance one
stop and remap the saved room to world 2. Both join-room and battle must
refuse entry. No enemy, match or private start frame should appear.
At level 5 the same pass admits the trainer without another debit.
Separate fixtures use room IDs `0`, `null` and a space, then restore a
valid route and enter the original hunt. These simulations use HTTP,
local event callbacks and MariaDB.

## Pass payment after a worker interruption

A worker restart can leave a trainer with a recent ACTIVE encounter in
MariaDB and no battle in memory. Previously a new easy or hardcore pass
could debit the trainer even when the saved encounter blocked battle entry
for longer than the remaining hunt. Under the Node recovery policy a new
purchase now checks that trainer's saved encounters under the account lock
before payment. A conflicting receipt returns HTTP 409 with
PLAYER_ALREADY_IN_EVENT. It leaves the wallet, challenge progress and
encounter unchanged. A matching paid pass can still be retrieved.

Receipts aged at least 181 seconds and previous hunts past their end or
teleport deadline do not block purchase. The next successful battle entry
retires expired rows. Merely buying the pass leaves them intact. This
check applies independently of the first-stop fixture.

Run `node --test test/moving.test.js test/raid.test.js` from the server
directory. The HTTP tests simulate losing a worker during a wild battle,
verify both payment types and retry after aging the receipt. They also
exercise pass retrieval during an interrupted raid and the transition
between two hunts. The Android `--check --events` launcher copies one
retreat into a temporary ACTIVE row, verifies both rejections over HTTP
and checks retirement after reconnect and a successful hunt entry.

## Changing battle modes after a stop correction

After a worker restart, the party reservation uses the same stop comparison
as hunt reentry. Moving the calendar by one cycle can change the dimension
without changing the teleport deadline. When migration 025 recorded the
previous stop, the next database-backed battle can retire that obsolete
encounter immediately. Entering grace alone keeps the reservation. For a
legacy match with no saved stop key, an unchanged deadline still protects
the battle until inactivity or expiry.

The calendar correction case in `test/raid.test.js` tries raid entry before
and after the correction, including with a legacy receipt. It verifies one
permit debit, abandonment of the old encounter and an unchanged hunt pass.
This is Node recovery behavior, independent of the original server's rules.

## Private locations across a ten-minute jump

After commit, authenticated list and pass replies read the session,
wallet, active event, next start and private pass together. Moving the
start by a full ten-minute cycle can change the dimension and tile
without changing either waypoint timestamp. Node now derives the
location again even when the deadline still appears valid.

A purchase can refresh only its own event and shard. If the database
clock moves back before the paid stop began, the reply retains the
committed waypoint. The private stream checks the same snapshot after
battle cleanup before sending frames. A changed stop leaves the stream
cursors untouched until the next poll.

The purchase debit and pass are already durable at this point. If the
snapshot read fails, the purchase still returns its committed balances
and last known location. If the hunt ended and the read succeeds, the
reply retains the paid shard and location with current balances, even
when a subsequent hunt has its own paid pass. Reload the calendar to
check current availability. This check cannot prevent a jump during
network delivery or make a later stop accessible to a low-level trainer.

Run `node --test test/moving.test.js` from the server directory. Disposable
MariaDB sessions cross a jump during the initial purchase, a repeat
purchase, a calendar read and stream cleanup. The stream should deliver
one ordered set of pre-teleport, teleport and post-teleport frames at
the new waypoint. A failed clock read after a hardcore purchase still
leaves exactly one five-coupon pass.

Run `node --test --test-name-pattern="calendar correction before|calendar correction during cleanup" test/moving.test.js`
for the four same-deadline cases. The tests shift the calendar after
commit but before the list, purchase or retry reply, and during SSE
cleanup. Before the fix all three HTTP cases returned the previous
dimension. The checks require one debit, one shard and agreement with
a fresh list. The stream must send exactly one ordered sequence for
the corrected stop. This is isolated Node evidence. Unity rendering
during a live schedule edit has not been verified.

## Party changes before and after the first encounter

Easy mode samples the highest level in the active party at the first
battle. The HTTP tests buy a pass with the level-5 starter, add a level-24
or level-99 reserve and keep the starter in front. The first opponents
are level 27 and 100 respectively. After retreat the trainer removes
the reserve, crosses a jump and retrieves the original pass. The next
battle retains the same opponent ID, level, variant, moves and stats.
No second debit occurs. Damage carryover is tested separately.

### Easy hunt after Android force-stop

Use Android 2.41.0 (602), the diagnostic pair with the original layout,
and the isolated server with `--events --hunt-swap-stop --hunt-text-preview`.
Schedule a fresh Bacterium event and use Jerry in Mortyland. The Easy card
still showed x100 with this layout. Confirmation text said 1,000 coins and
no coupons despite the coupon icon. Buying once changed 34,000 coins to
33,000 and left 144 coupons. The layout preview described above was absent.

Use the same test session to POST /moving-mortys/battle in the current
dimension. Use Outburst in Android and wait for the next move menu.
Force-stop the app before the first jump, then cold launch and sign into
Multiplayer. The old encounter was ABANDONED at turn one. The tracker
returned. POST /moving-mortys/events/list and replay /moving-mortys/purchase-pass
with the original event and mode. Both returned the original shard and
the wallet remained unchanged. Start another encounter using the host.
Android showed the same Normal Bacterium at 164/224 HP and starter at
117/236 HP with 11/12 Outburst AP. Run retained both HP values and the
pass without a storage grant. Damage depends on the encounter.

Run `node --test --test-name-pattern="easy hunt disconnect" test/moving.test.js`.
This variant closes the private stream after the next ready request and
opens a new stream in the same session. It checks the saved turn, both
fighters, a stale move rejection, payment replay and private retreat.
The device run interrupted an acknowledged turn. The walk after another cold login is covered below. See the lost purchase reply check below. The next section also covers a lost battle move reply.

| Check | Local PNG SHA-256 |
| --- | --- |
| Confirmation | `def4fad2641a9f8348949ac75901e569d8a9e54accf4d091290986ff2b182efe` |
| After Outburst | `4056b4916f6dca068837598e38b2e3e9cf9aa7a36a2ff9c5f4bab6ebb48ee869` |
| Tracker after login | `fc597d6a91cf4a4f814f80306b9f848fa65f18f8f4cd268c8b8fee9187acc825` |
| Retry attack menu | `5ab4dbc625c338ee3617f358a4923299b5397e6a6b26b2be03939c7ef1315a38` |

### Walking back to a damaged target after cold login

On the same Easy pass, repeat the cold launch before the ten-minute jump.
This time skip host purchase and battle requests entirely. From the
Mortyland portal, walk south off the platform, east to the northbound path
at x=38 and north to z=58. Walk west to (11,58), face north toward the
Swap Stop waypoint (11,59) and press A. The Normal Bacterium is tiny on
this terrain. The tracker appeared on login and A started the encounter.
Android sent events/list, battle, ready and move, all HTTP 200. No new
purchase was requested. Bacterium started at 164/224 HP. Run retained
the same shard, 164 HP, 117 starter HP, 11 Outburst AP, 33,000 coins,
144 coupons and no reward. The server checks the dimension. This run
establishes one usable interaction tile. The exact proximity rule remains unknown.

Run `node --test --test-name-pattern="cold login restores a damaged" test/moving.test.js`.
The Swap Stop fixture buys once, damages the target and retreats. A new
login rotates the session. Its private stream must deliver all three
teleport frames in order for the paid stop. Admission in the saved room
must retain the target's HP without replaying the purchase.

| Check | Local PNG SHA-256 |
| --- | --- |
| Facing the target | `2174796244f2784fd9b93a99b15ac5889e12c6d66713de8f5fb26d26d8733c1e` |
| Android battle entry | `cff172660a1e02c8da7d6bc07cd24a76d7276b1f1b9c0b70e93bde315263b1e7` |

Face the target again and press A just before the ten-minute jump.
At Unix 1798671260 the battle introduction was still playing. MariaDB
recorded ABANDONED at turn zero at that second. The English text preview
displayed ?The Morty teleported away!? for the Normal target. Dismissing
it restored WORLD and the tracker showed a question mark. The authenticated
list moved the same shard to world 2 (16,38). Both HP values, AP, wallet
and unclaimed reward state remained unchanged. No schedule edits were used.

* Teleport message PNG SHA-256 `636c11801944a9e70d5ce637aa8d66cdaec29e81e0b0a552a435a921fe12b764`
* Returned map PNG SHA-256 `bd5e7df1bc9ee5bda2fd666516b9ef05e3c0ce41055e175df0ab07988d44b3a7`

### Following the Easy target into Plumbubo Prime 51b

After the scheduled jump above, travel through the portal to world 2.
The tracker returned on arrival. From (21,72), walk south to the path,
west to x=17, south to z=45 and east to the stairs at x=25. Descend
to z=38 and walk west past Club Rick. At (17,38) face west toward
(16,38) and press A. These coordinates apply to this stop only.

Android opened the same level-100 Normal Bacterium at 164/224 HP with
117/236 HP on the starter. Mutate left 6 HP. Unleash won the battle.
Android showed a level-5 Bacterium sent to Day Care and Jerry's victory
dialogue. The receipt's owned ID matched one new Normal level-5 row
outside all decks. After cold login the same receipt still matched that
row, the authenticated list reported has_claimed_reward true, and balances
remained at 33,000 coins and 144 coupons. Jerry showed the event timer
without another purchase offer. The tracker disappeared on victory but
a question mark returned on cold login. The reconnect fix below addresses this
display issue. No second grant was observed.

Run `node --test --test-name-pattern="Easy hunt carries" test/moving.test.js`.
The test advances the isolated schedule by one stop and uses deterministic
Unleash hits in both worlds. It checks rejection in the old world, entry
after join-room, opponent identity and HP, one private claim event, a
single stored reward matching the receipt, unchanged decks and balances,
and rejection of duplicate moves and battle entry after completion.

| Check | Local PNG SHA-256 |
| --- | --- |
| Facing west | `42fcbe3bad875840deee56a2b198167df5ae83414ec16ab76584e01f3d9da002` |
| Saved opponent HP | `3f2797540004e25d7b3c17df0bd02e5575be4f2aa2e227599c8b829cc25ce0db` |
| Knockout | `dced6ffd3b21aac7956bde8574d48dceb2e096c3613723060dc0e063afed8d2a` |
| Day Care | `b26f47b6d537914d0eb6b8a2e80f0a57577c6977fc08fdacc700d2983ee55de6` |
| Victory | `c3f54c093f77b110d2c2012b4a6d3588b4323f937495abab958854574c670d3b` |
| Cold login | `f0eb88c417ac6118e9b023be630476b7bb9840762231ee48447210e1a0b04646` |

### Completed tracker on Android reconnect

The isolated launcher exercises two consecutive hunts with
`node tools/android-server.js --check --events --shop-preview --hunt-text-preview`.
After the Fight Pit disconnect, the replacement stream first restores
the completed Easy hunt. Check its private post-teleport against the
authenticated list, including the previous event ID, shard and claim flag.
Then end Easy, install the next calendar and buy Hardcore. Its first
post-teleport must match the newly purchased pass. Reading only by frame
name without consuming the restored status makes the check compare two
different hunts.

On build 602 a cold login after winning showed a question mark again.
A temporary presence check confirmed the app's events/list request had
no recognized session credential. The public response correctly omits
private pass data. Keep it public even when player_id names the winner.

The [REA 6.8.0 and Ghidra Android trace](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/moving-list-native.md)
maps PostTeleport (ARM64 RVA 0x179f9dc) to UpdateTeleportData (0x179fad0).
That method copies the message flag at offset 0x40 into HasClaimedReward
at 0x6c. MPMovingMortysTimer.OnEventDataUpdate (0x15c5c54) and Update
(0x15c62a4) check the matching event and that flag before hiding the timer.
In the isolated app sending a single private post-teleport with the saved
claim flag removed the question mark without a victory dialogue.

For a completed pass on initial stream synchronization, Node now sends
the current active or grace phase followed by one private
`moving-mortys:post-teleport` with `has_claimed_reward: true`. The normal
session and calendar recheck still applies. No target movement, reward
grant or replay of `claimed-reward` occurs. A stream that just delivered
the victory notification skips this synchronization. Maintenance remains
silent for location updates.

Run `node --test test/moving.test.js test/moving-restart.test.js` for
the closed and reopened stream, stale poll after victory, paid capacity
expansion and worker restart cases.

With the automatic update enabled and the temporary diagnostics removed, a cold login into
Plumbubo Prime 51b kept the question mark hidden. The same saved receipt
still referenced one level-5 Normal Bacterium outside the decks. The
wallet stayed at 33,000 coins and 144 coupons.

| Check | Local PNG SHA-256 |
| --- | --- |
| Before update | `b9e90076d558a91e95e19be5e71891df52655eb1e95b5397a2f109f3db9733e1` |
| After isolated update | `d7772e8f92d97b6cb717502230f62fc9141973da7c37daf7dd5ba64a2d23a2af` |
| Cold login with fix | `13cde2bf748eeafdc6f92ccecfc6331b87282df516a9e2108797645407d7afd8` |

### Completed hunt login during maintenance

Reproduce on Android 2.41.0 (602) with a disposable completed Easy pass
and an active calendar. Set maintenance to 1 for that event, cold launch
and sign into Multiplayer. While the calendar is offline the question mark
can still appear. Set maintenance back to 0 without changing the session.
Previously the tracker stayed on screen after reopening. The first poll
had already consumed the stream startup check.

Node now remembers the completed shard on that private connection until
the event reopens. It uses the current validated update, so a jump during
maintenance cannot restore the old coordinates. A changed shard, missing
completion or an intervening claim cancels the pending status. Subsequent
maintenance cycles on the same stream do not repeat it.

Run `node --test --test-name-pattern="completed hunt reconnecting" test/moving.test.js`.
The fixture wins, reconnects during maintenance, changes stops, reopens
twice and enters grace. It requires one current post-teleport update, no
movement or claim replay, unchanged balances and one storage grant.

In Plumbubo Prime 51b the question mark disappeared within the 3.25-second
observation window after reopening. The same claimed Normal pass remained
at zero HP with 33,000 coins and 144 coupons.

| Check | Local PNG SHA-256 |
| --- | --- |
| Reopened before fix | `f74eaa9e2e4edaf4f6dff7d48bc143956606b559a89ca9cebd4a5690d426ad8f` |
| Maintenance with fix | `e483d0fe4d1d27eecae681a6f7d5b524a6701e0a754a28ccce41fe17f15277a9` |
| Reopened with fix | `29361a30e3c1658f391db43a6cf6e9c8b00c96bf00067e5dc5ef49601cf557df` |

## Lost pass purchase reply

From pocket_mortys_nodejs run the focused HTTP test and start a disposable
server using the [Android launcher](node-android-bootstrap.md).

```sh
node --test --test-name-pattern="lost pass HTTP" test/moving.test.js
node tools/android-server.js --route-app --events --hunt-swap-stop --hunt-text-preview --drop-hunt-reply --emulator "$adb" emulator-5620
```

Use one emulator. The launcher closes the socket instead of returning the
first successful purchase-pass JSON containing a shard ID. This happens
after the transaction commits. Errors do not disarm it. Subsequent replies
are normal. Use a fresh event because retrieving a previous pass also
returns a shard. This simulates response loss independently of database
commit acknowledgement loss. The HTTP test first rejects insufficient
coins, then loses a paid response, lists the private stop and replays the
purchase with no coins left. Both calls identify the original paid pass.

### Android 2.41.0 (602) on emulator-5620

1. Start a fresh Bacterium event in the isolated calendar. Use a level-17
   account with 33,000 coins and 124 coupons. Speak to Jerry from (22,69)
   facing east in world 2. Confirm Easy once. The text confirms 1,000 coins
   and no coupon debit despite the icon on the original layout.
2. Confirm the fixture logged one dropped reply. The balance changed to
   32,000 coins and 124 coupons. The event gained one Normal Easy pass
   without an opponent snapshot. Android stayed on the dimmed mode cards
   for roughly a minute. The close button did not dismiss the menu.
   Session pings continued but no second purchase reached the server.
3. Before restarting, query events/list with session_id and player_id.
   The saved shard pointed to dimension 1, (11,59), unclaimed. This was
   a separate HTTP check from the host. No retry was sent from the host
   before restarting Unity.
4. Force-stop Unity, rearm the launcher and sign back into Multiplayer.
   The question-mark tracker returned in world 2. The Android route log
   included events/list with no new purchase-pass. MariaDB retained the
   original shard, one pass for the event and the post-payment balances.
5. Using the new session from the host, replay purchase-pass for the same
   player, event and moving-mortys-easy mode. The response identified the
   same shard and waypoint, 32,000 coins and 124 coupons. The pass count
   stayed at one for that event. This demonstrates cold recovery. The
   dimmed menu did not recover during the observation window.

| Local screenshot | SHA-256 |
| --- | --- |
| drop-price | `a896da7fbde58fafbb055e605dacbac625d60037a30771fc3aca79e236f00659` |
| drop-stalled | `9a205c17b7bf64e06607c61ed22603c998b8b1d1fd4872b1709b7ab8fbdd7625` |
| drop-relogin | `1f3b91a98f96839e2b3624653ef401fbb1735a32e9f34f640225afb7687d1c98` |

## Lost battle move reply

Use the same interactive launcher as the purchase check, replacing
`--drop-hunt-reply` with `--drop-hunt-move-reply`. It requires one
emulator with --events and --route-app. This switch drops the first
successful HTTP move acknowledgement from a Moving Mortys battle.
It leaves the private SSE connection open. The turn resolver sends
battle:turn-result before acknowledging the move over HTTP.

Run `node --test --test-name-pattern="lost hunt move HTTP" test/moving.test.js`.
The client socket closes after one attack. The owner's stream receives
CONTINUE and the opponent has reduced HP. Sending the same attack before
ready returns 409 with unchanged HP, AP and turn number. Ready and RUN
then succeed on the same stream. The original pass keeps the damage.
This tests a duplicate within one turn. Once ready opens another turn,
the same attack can be an intentional choice. Avoid automatic replay.

### Android turn recovery on the paid Easy tracker

On emulator-5620 with Android 2.41.0 (602), restore the paid pass from
the purchase check. Before login, put the level-19 starter first and
reset the disposable event's active_start to eight seconds before the
database clock so that Swap Stop is the current waypoint again.
Use the portal from world 2 to Mortyland and approach (11,59) from
(11,58) facing north. Choose Outburst once against the level-22 target.

| Observation | Starter HP | Outburst AP | Bacterium HP |
| --- | --- | --- | --- |
| Before the attack | 47/52 | 7/12 | 58/58 |
| After Outburst and Mutate | 15/52 | 6/12 | 42/58 |
| After retreat and re-entry | 15/52 | 6/12 | 42/58 |

The launcher logged a dropped move reply between two successful ready
requests. Unity displayed the damage and offered the next action. Run
returned 200 and closed the first encounter at turn two. Face north again
after retreat. Press A and open Attack to compare AP. Retreat without
another attack. The second encounter closed at turn one. The same pass
retained 42 HP with no reward issued. The wallet stayed at 32,000 coins and 124 coupons.
These numbers describe one observed roll. The automated test uses a
fixed roll and checks the changes independently of these exact amounts.

| Local screenshot | SHA-256 |
| --- | --- |
| lost-turn-before | `35d06a5597e79e2881579b5a9d17e803de48fb9a9c205d6c9c9221d1a39c7f40` |
| lost-turn-after | `febcb3bcbaf4d125069d7fe731dbed721fa0e773ea785ccdb04ee81f7038d4c8` |
| lost-turn-menu | `97adb8d7804b2a5b6c1122d815e20bafcc8b81d405c31c93259d2b75098a1869` |
| lost-turn-retry | `270cfdf17868e5b149c45d76210323bd9d078201fbe35d38ddb76b30b3bb21aa` |

### Winning move with no HTTP acknowledgement

Run `node --test --test-name-pattern="lost winning hunt" test/moving.test.js`.
The test installs the interruption after JSON parsing and before route
dispatch, matching the Android launcher. Looking up the battle inside
res.json would miss victory because the server already removed it from
the battle map. The test requires a failed HTTP fetch, one private WIN
followed by one claimed-reward event and no claim on the other player's
stream. Repeating the move returns 404. New admission returns 409.
A replacement stream receives the claimed marker. Pass retrieval and
profile reload retain the same reward without another claim or debit.

For an Android check start a fresh --drop-hunt-move-reply process with
the paid Easy pass after retreat. Before login, return the calendar to
its first stop, set the saved opponent to one remaining HP and heal the
starter to 52/52. Leave Outburst at 6/12. This setup isolates delivery
of a winning turn. It supplies no evidence for normal damage rates.

On emulator-5620, Android 2.41.0 (602) walked to (11,58) in Mortyland,
faced north and entered the level-22 Bacterium battle at Swap Stop.
The server logged one dropped move response after ready. Outburst went
from 6/12 AP to 5/12. The first turn ended in WIN. Android displayed a
level-5 Bacterium sent to Day Care, followed by Jerry's victory dialogue.
The pass recorded zero HP and a reward. The owned ID in reward_json
matched one new Normal Bacterium with 125 XP, outside the active deck.
The counts of owned Mortys and growth records each went from 14 to 15.

Force-stop Unity during Jerry's victory dialogue. Rearm and sign back into
Multiplayer. The tracker stayed hidden. A host replay of purchase-pass
returned the original shard with has_claimed_reward true and balances
of 32,000 coins and 124 coupons. The reloaded profile contained the prize
ID exactly once. The same ID still joined to one growth record. Both
table counts stayed at 15.

| Local screenshot | SHA-256 |
| --- | --- |
| dropped-win-before | `a9a524d58bca80c35c04d8acb5cf00a6978442af686501f8700746d641d0f8f0` |
| dropped-win-prize | `5366f761a6be20982bb87ea67b03fa8d3d6d8e1f1b70696d48dc0942da4115be` |
| dropped-win-jerry | `c4e38fb0521537b82a4fb7b7f9e3e885d9c2db348662f9276560cff66fc4480e` |
| dropped-win-login | `5ba401a5ad5067361084c80e9d847894ee31b500d8a864a55fd013b9e603824d` |

## Worker exit after payment

Use an isolated Android test installation with the diagnostic relay and a
funded campaign trainer. This launcher creates one Bacterium event in the
disposable database at startup with one active hour and one grace hour.
If importing an offline test save, use expired historical events only,
keep the launcher rooms and run tools/restore-owned-sequence.sql before
login. The optional previews used here require the local preview bundles.

```powershell
node --test test/android-hunt-restart.test.js test/android-capture-restart.test.js
node tools/android-capture-restart.js $adb emulator-5620 --shop-preview --hunt-text-preview --hunt-pass
```

1. After Ready, launch Multiplayer. Speak to Jerry and confirm Easy once.
   The launcher scopes the interruption to a new debit on purchase-pass.
   The first worker exits with code 74 after COMMIT and before the HTTP
   response. Its SSE connection closes. The parent keeps the database,
   calendar and relay alive and replaces the worker.
2. Wait for Replacement ready and tap Play. Check the tracker and wallet.
   Compare the authenticated events/list update_data with a host replay
   of purchase-pass using the same player, event and mode in the new
   session. Check the shard and wallet even if a ten-minute jump changes
   the coordinates. Force-stop the test app and enter stop in the launcher.
3. The automated test first checks that an invalid mode returns 400. It
   then loses the valid response, verifies a single 1,000-coin debit in
   MariaDB and reconnects through a fresh HTTP login and real SSE stream.
   The pre-teleport, teleport and post-teleport frames arrive in order.
   The last matches the authenticated list. Retry retains the same pass,
   variant and 250 remaining coins from a starting balance of 1,250.

On 2026-12-31 Android 2.41.0 (602) used the level-17 trainer in world 2.
Jerry confirmed 1,000 coins and no coupons despite the displayed icon.
At 17:27:58.604 UTC the worker exited. Unity showed ES_CLOSED. Play
restored the question-mark tracker without restarting the app. One Normal
Easy pass remained, with no generated enemy. The balance went from 24,556
to 23,556 coins and stayed at 127 coupons. The host replay at 17:28:49.859
returned the same shard, unclaimed waypoint in dimension 1 at (42,19)
and unchanged wallet. No automatic purchase retry was observed. The run
ended before battle. It does not test worker loss during combat or payout.

Local PNG SHA-256 fingerprints

- pass-worker-confirm `4c799c91745819d70cae3ccd407557650ac3e08eb27076ce4d514fcf1bfab162`
- pass-worker-closed `592d9ce6afb6f1b56f63b327212c3e0745136d0332d3a8d2fb8bb9edc9548370`
- pass-worker-tracker `194c2770b980d4986d7fdc7b764698f7091dd4071c9b3419533e4f72f4cd25fb`

## Worker loss after hunt damage and victory

From pocket_mortys_nodejs with the isolated Android relay, run

```powershell
node --test test/android-hunt-combat.test.js
node tools/android-capture-restart.js $adb emulator-5620 --shop-preview --hunt-text-preview --hunt-combat
```

Use the preview flags only with the matching local bundles. The launcher
creates a single Bacterium calendar. Use a funded test trainer and buy
Easy. To continue the preceding payment run, replace --hunt-combat with
--resume-hunt. This skips calendar creation. Before launching Unity,
import a copy of the still-active fixture including its paid pass, remap
the room and run tools/restore-owned-sequence.sql with no other writers.

1. Enter the target dimension and deal nonlethal damage. After moving.save
   reduces the target HP and COMMIT succeeds, worker one exits with code 75
   before the turn result. Keep the parent and relay running.
2. At ES_CLOSED, force-stop Unity, type rearm in the launcher after
   Replacement ready, then cold-launch through the attached relay. See
   [watchdog comparison](node-wild.md#delayed-disconnect-after-play).
   Check HP and AP. Retry at the next stop or after the reservation expires.
3. Continue until victory. The second worker exits with code 76 immediately
   after committing the winning turn. Repeat the cold launch. Check the
   claimed flag, storage, wallet and rejection of another entry. Stop the
   test app and type stop to dispose of the fixture.

The automated test uses real HTTP and SSE across three workers. Its
single-room setup fixes the first waypoint and combat rolls, ages the
interrupted receipt by 182 seconds, verifies enemy identity and remaining
HP on re-entry, then retreats. It sets the enemy to one HP and heals the
fighter to isolate the winning turn. It checks stale moves, one stored
reward, pass retry and a single post-teleport status on the fresh stream.

### Android combat interruption on 2026-12-31

The emulator used the restored paid Easy pass above. The host requested
battle entry using the signed-in test session. Unity handled portal travel
and moves. No HP, AP, combat roll, waypoint or clock edits were made in
this device run. These observations describe the isolated Node server.

* The first level-11 Bacterium at (42,19) in Mortyland defeated level-8
  Fork before it could act. Surgeon Rick restored Fork. On the rematch,
  Outburst reduced Bacterium from 33 to 25 HP. The worker exited at
  17:34:06.950 UTC. Android showed ES_CLOSED. After cold login, Fork
  showed 10/28 HP and 11/12 Outburst AP, matching MariaDB. The host
  received HTTP 409 PLAYER_ALREADY_IN_EVENT at the same stop.
* After the scheduled jump to (28,69) in Plumbubo Prime 51b, the next entry
  retired the old receipt as ABANDONED. Android displayed 25/33 and 10/28
  HP. Damage persisted across losses. Poke brought the target to 17, 9,
  1 and finally zero HP. All seven receipts referenced the same opponent.
* At 17:40:35.625 UTC the reward worker exited. Unity showed ES_CLOSED.
  The trainer had five losses, one abandoned encounter and one win.
  The reward linked to owned row 39, a level-5 Normal Bacterium in storage.
  The prior Normal and Shiny Bacteriums remained in rows 27 and 33.

After cold login the tracker was gone and Jerry displayed VICTORY.
The authenticated list marked the pass claimed. Host re-entry returned
409 EVENT_INACTIVE. Replaying the original Easy purchase returned the
same shard and claimed flag, 23,556 coins and 127 coupons. The collection
stayed at 21 (previously 20). Fork retained 9/28 HP and 11/12 Poke AP.
The reward record matched the new owned ID with Curl 10/10 and Blink
12/12. The victory screen confirms the event state. Reward details
were checked in MariaDB.

Local PNG SHA-256 fingerprints

- hunt-combat-start `547f4d38f18b873d997cacd3644a6b3824b1d411413d95a6506653c7565b4d65`
- hunt-combat-loss `d527dbd04ed16b913e400b1ac78c1af396ea406b61c63b8ee4646a698b6ab43b`
- hunt-combat-fork `b43d2ffc4d78886f75fa45c6b6083c897a88f5e56ca7636c8eb14c50e25d113c`
- hunt-combat-resumed `f99cedb9762acdf611a2bc066c901ac3885f4ce8c36c852e914cbcdffa215197`
- hunt-combat-one `1517c2b50ee7accf17d233f458ab2eaafe557ae2dbcbe864b911c4d6dd9a350e`
- hunt-combat-reward `f1dedf322746e830af604132a936a6929b44625ff95ac3e6363e23d984e80ba2`
- hunt-combat-victory `b4f71508f6fd0431389d157ef95a286b2a768c2b1734d04c1b0aa193b21a831d`
