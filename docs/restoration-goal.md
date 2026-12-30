# Node restoration goal

Active target from 2026-12-28. [PHP review](https://github.com/Project-Pocket-Mortys/PHP/blob/e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251/docs/protocol/revival-review.md)
and [baseline comparison](node-comparison.md). TORCommunity published the Node work
as 18 stacked drafts. [PR #3](https://github.com/Project-Pocket-Mortys/NodeJS/pull/3)
lists the review order. [PR #20](https://github.com/Project-Pocket-Mortys/NodeJS/pull/20)
contains the combined checkout on `hayward/staging-18-save-recovery`.

Implement and verify the seven recommendations from the Pocket Mortys revival review (PHP PR #108, linked above) in the existing Project-Pocket-Mortys/NodeJS Express and MySQL/MariaDB server, using PHP main and hayward feature branches as comparison and regression references for Android 2.41.0. Prioritize in dependency order.

1. Shop transactions and accurate balances. Return persisted coins and coupons, apply verified prices and eligibility, and ensure grants and debits succeed or roll back together. Cover full bags, insufficient funds, concurrency and reload.
2. Actual Morty evolution. Handle thresholds, transformed species, owned identity, inherited state, donor removal, deck references, locks and trade protections. Verify the Android created/modified response and persistence.
3. Stat generation, XP and leveling. Establish and test species stats, IVs, EVs, XP thresholds, level changes, HP and attack progression with numerical fixtures.
4. Wild battles and capture. Replace placeholder generation and combat with verified rules, resolve capture attempts and item use, and persist successful captures exactly once. Test failures, interruptions and retries.
5. Bot battles and challenges. Implement playable encounters, progress tracking, completion and single-claim rewards.
6. Fight Pit and raids. Implement event lifecycles, entry costs and energy, encounters, scoring, rankings, participation and victory rewards, and duplicate-safe claims.
7. Moving Mortys and remaining dimension quests. Implement event listings, passes, battles, quest progression, first-visit rewards and durable completion.

Preserve ConspiracyRick's working features, Node-specific functionality and attribution. Leave PHP work intact. Use the current upstream main and existing feature work, REA 6.8.0 in default WSL, Android IL2CPP, shipped data and historical evidence. Treat peer implementations as leads. Distinguish recovered behavior from explicit replacement policies and resolve unsupported gameplay or economy rules before enabling them. For each milestone add regression, HTTP, database and relevant SSE tests, verify representative Android emulator flows with isolated fixtures, and update contracts, evidence, uncertainties and handoff documentation. Preserve existing saves and data. Use additive tested migrations where needed. Keep small reviewable commits on local hayward/<feature> branches. Publish batches as TORCommunity to the corresponding hayward staging branches and keep the pull requests in draft. Never push to main or master, merge, deploy or initiate real purchases. Track remaining gaps and mark this goal complete only after all seven milestones are implemented and verified.

See [Node shop transactions](shop-transactions.md) for purchase checks and the verified Android Serum preview transaction.
See [coupon packs](node-gacha.md) for the Android purchase callback and isolated transaction checks.
See [Node evolution](node-evolution.md) for the catalog, transaction tests and remaining Android checks.
See [Node growth](node-growth.md) for starter, evolution, wild and trainer progression checks.
See [wild effects and capture](node-wild.md) and [party items](node-items.md) for combat verification and remaining emulator checks.
See [Node challenges](node-challenges.md) for board eligibility, progression and reward verification.
See [Node trainer battles](node-bots.md) for the isolated PvB resolver and device checks.
See [Node Fight Pit](node-fight-pit.md) for isolated schedules, pricing, combat and settlement.
See [Node Killer Asteroid raids](node-raids.md) for shared health, entry, rewards and device checks.
See [Node Moving Mortys](node-moving-mortys.md) for passes, teleports, combat and reward checks.
See [Node dimension checkpoints](node-dimensions.md) for ordered quest items and first completion rewards.
See [combined Node verification](node-integration.md) for the full test command, configuration and remaining acceptance checks.

See [Android bootstrap](node-android-bootstrap.md) for verified Unity cold start and cache reuse, emulator shell checks and remaining device limits.

See [wild family coverage](node-wild-coverage.md) for evolution availability and the peer dimension comparison.
