import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';

// Server-side createMultiplayer function defined directly in web-server.js
export function createMultiplayer({ verify, rules, SPAWN, profileOf }) {
    const players = new Map()
    const streams = new Map()
    const leaving = new Map()
    const sse = (res, event, data) => { try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) } catch {} }
    const broadcast = (event, data, except) => { for (const [id, set] of streams) if (id !== except) for (const res of set) sse(res, event, data) }
    const partyOf = (pr) => pr.roster.slice(0, 5).map((m) => ({ mortyId: m.mortyId, assetId: rules.M.get(m.mortyId)?.assetId }))
    const levelOf = (pr) => rules.trainerBounds(pr.trainerXp ?? 0).level
    const pub = (p) => ({ id: p.id, name: p.name, level: p.level, party: p.party, x: p.pos.x, y: p.pos.y, dir: p.pos.dir })

    function onStart(s, pr) {
        const p = { id: s.id, name: s.name, level: levelOf(pr), party: partyOf(pr), pos: { ...(pr.pos ?? SPAWN) } }
        clearTimeout(leaving.get(s.id)); players.set(s.id, p)
        broadcast('join', pub(p), s.id)
    }
    function onMove(id, pos) {
        const p = players.get(id); if (!p) return
        p.pos = { ...pos }
        broadcast('move', { id, x: pos.x, y: pos.y, dir: pos.dir }, id)
    }
    function onParty(id, pr) {
        const p = players.get(id); if (!p) return
        p.level = levelOf(pr); p.party = partyOf(pr)
        broadcast('profile', { id, level: p.level, party: p.party }, id)
    }
    function handle(req, res, ck) {
        const s = verify(ck.pm_session)
        if (!s) { res.writeHead(401); res.end(); return true }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
        res.write('retry: 2000\n\n')
        if (!players.has(s.id) && profileOf(s.id)) onStart(s, profileOf(s.id))
        let set = streams.get(s.id); if (!set) streams.set(s.id, (set = new Set()))
        set.add(res); clearTimeout(leaving.get(s.id))
        sse(res, 'hello', { self: s.id, players: [...players.values()].filter((x) => x.id !== s.id).map(pub) })
        const beat = setInterval(() => { try { res.write(': ping\n\n') } catch {} }, 20000)
        req.on('close', () => {
            clearInterval(beat); set.delete(res)
            if (set.size) return
            streams.delete(s.id)
            leaving.set(s.id, setTimeout(() => { if (!streams.has(s.id)) { players.delete(s.id); broadcast('leave', { id: s.id }) } }, 4000))
        })
        return true
    }
    return { handle, onStart, onMove, onParty, count: () => players.size }
}

export function createBattleRules(content) {
    const M = new Map(content.mortys.map((m) => [m.id, m]))
    const A = new Map(content.attacks.map((a) => [a.id, a]))
    const I = new Map(content.items.map((i) => [i.id, i]))
    const rnd = Math.random
    const randInt = (a, b) => a + Math.floor(rnd() * (b - a + 1))
    const clampLevel = (l) => Math.max(1, Math.min(100, Math.floor(l)))
    const statsOf = (def, level, iv) => ({
        hp: Math.floor(((def.base.hp + iv.hp + 50) * level) / 50) + 10,
        attack: Math.floor(((def.base.attack + iv.attack) * level) / 50) + 5,
        defence: Math.floor(((def.base.defence + iv.defence) * level) / 50) + 5,
        speed: Math.floor(((def.base.speed + iv.speed) * level) / 50) + 5,
    })
    const levelForXp = (xp) => { let l = 1; while (l < 100 && xp >= (l + 1) ** 3) l++; return l }
    const trainerBounds = (xp) => {
        let l = 1; while (l < 50 && xp >= (l + 3) ** 3) l++
        return { level: l, xp, lower: l === 1 ? 0 : (l + 2) ** 3, upper: (l + 3) ** 3 }
    }
    const unlocked = (def, level) => def.attacks.filter((u) => u.level <= level).slice(-4).map((u) => u.attackId)
    const sm = (s) => (s >= 0 ? (2 + s) / 2 : 2 / (2 - s))
    const am = (s) => (s >= 0 ? (3 + s) / 3 : 3 / (3 - s))
    const typeMult = (atk, def) => {
        if (atk === 'Normal' || def === 'Normal' || atk === def) return 1
        return ({ Rock: 'Scissors', Paper: 'Rock', Scissors: 'Paper' })[atk] === def ? 1.5 : 0.5
    }

    function createMorty(id, level) {
        const def = M.get(id); level = clampLevel(level)
        const iv = () => 1 + Math.floor(rnd() * 16)
        const atk = unlocked(def, level)
        return { instanceId: crypto.randomUUID(), mortyId: id, level, xp: level ** 3, ivs: { hp: iv(), attack: iv(), defence: iv(), speed: iv() }, attacks: atk.length ? atk : ['AttackOutburst'], hp: null }
    }
    function normalize(m) {
        const def = M.get(m.mortyId); if (!def) return m
        m.level = clampLevel(m.level || 1); m.xp = Math.max(m.xp ?? 0, m.level ** 3)
        m.ivs ??= { hp: 8, attack: 8, defence: 8, speed: 8 }
        if (!Array.isArray(m.attacks) || !m.attacks.length) { const a = unlocked(def, m.level); m.attacks = a.length ? a : ['AttackOutburst'] }
        if (m.hp === undefined) m.hp = null
        return m
    }
    const maxHp = (m) => statsOf(M.get(m.mortyId), m.level, m.ivs).hp
    const partyView = (roster) => roster.map((m) => ({ instanceId: m.instanceId, mortyId: m.mortyId, name: M.get(m.mortyId)?.name, level: m.level, hp: m.hp ?? maxHp(m), maxHp: maxHp(m) }))

    function battleMorty(m) {
        const def = M.get(m.mortyId), st = statsOf(def, m.level, m.ivs)
        return { ref: m, instanceId: m.instanceId, mortyId: m.mortyId, name: def.name, element: def.element, level: m.level, stats: st,
            hp: m.hp ?? st.hp, attacks: [...m.attacks], ap: Object.fromEntries(m.attacks.map((a) => [a, A.get(a)?.ap ?? 0])),
            stages: { attack: 0, defence: 0, speed: 0, accuracy: 0, evade: 0 }, poison: false, paralyse: false }
    }
    const unlimited = (id) => (A.get(id)?.ap ?? 0) < 0
    const canUse = (m, id) => unlimited(id) || m.ap[id] > 0
    const landed = (att, def, acc) => rnd() < Math.min(1, (acc ?? 1) * am(att.stages.accuracy - def.stages.evade))
    const speedOf = (m) => m.stats.speed * sm(m.stages.speed) * (m.paralyse ? 0.5 : 1)

    function hitDamage(att, def, power, element, self) {
        const mult = self ? 1 : typeMult(element, M.get(def.mortyId).element)
        const atk = att.stats.attack * sm(att.stages.attack), dfn = def.stats.defence * sm(def.stages.defence)
        const base = ((2 * att.level + 10) / 250) * (atk / Math.max(1, dfn)) * power + 2
        return { dmg: Math.max(1, Math.floor(base * mult * (0.9 + rnd() * 0.1))), mult }
    }
    function useAttack(att, def, id, log) {
        const atk = A.get(id)
        if (att.paralyse && rnd() < 0.25) { log.push(`${att.name} is paralysed and can't move.`); return }
        if (att.ap[id] > 0) att.ap[id]--
        log.push(`${att.name} used ${atk.name}.`)
        for (const e of atk.effects) {
            const target = e.to_self ? att : def
            if (e.type === 'Hit' || e.type === 'Absorb') {
                if (!e.to_self && !landed(att, def, e.accuracy)) { log.push('It missed.'); continue }
                const { dmg, mult } = hitDamage(att, target, e.power, atk.element, !!e.to_self)
                target.hp = Math.max(0, target.hp - dmg)
                log.push(e.to_self ? `${att.name} hurt itself.` : `${def.name} took ${dmg} damage.`)
                if (!e.to_self && mult > 1) log.push('It was super effective.')
                if (!e.to_self && mult < 1) log.push('It was not very effective.')
                if (e.type === 'Absorb') { const h = Math.floor(dmg / 2); att.hp = Math.min(att.stats.hp, att.hp + h); log.push(`${att.name} absorbed some HP.`) }
            } else if (e.type === 'Stat') {
                const key = String(e.stat).toLowerCase(); if (!(key in target.stages)) continue
                if (!e.to_self && !landed(att, def, e.accuracy)) { log.push('It missed.'); continue }
                const delta = e.to_self ? (e.amount ?? 1) : -(e.amount ?? 1)
                target.stages[key] = Math.max(-6, Math.min(6, target.stages[key] + delta))
                log.push(`${target.name}'s ${key} ${delta > 0 ? 'rose' : 'fell'}.`)
            } else if (e.type === 'Poison' || e.type === 'Paralyse') {
                const k = e.type.toLowerCase(); if (target[k]) continue
                if (!e.to_self && !landed(att, def, e.accuracy)) { log.push('It missed.'); continue }
                target[k] = true; log.push(`${target.name} was ${k === 'poison' ? 'poisoned' : 'paralysed'}.`)
            }
            if (def.hp <= 0 || att.hp <= 0) break
        }
    }
    function aiAttack(m) {
        const usable = m.attacks.filter((a) => canUse(m, a))
        if (!usable.length) return 'AttackStruggle'
        const dmg = usable.filter((a) => A.get(a).effects.some((e) => e.type === 'Hit' || e.type === 'Absorb'))
        const pool = dmg.length ? dmg : usable
        return pool[Math.floor(rnd() * pool.length)]
    }

    function start(roster, inventory, spawn) {
        const party = roster.slice(0, 5), alive = party.filter((m) => (m.hp ?? 1) > 0)
        if (!alive.length) return null
        const [a, ...bench] = [alive[0], ...party.filter((m) => m !== alive[0])].map(battleMorty)
        return { id: crypto.randomUUID(), spawnId: spawn.id, turn: 1, phase: 'action', player: { active: a, bench, inventory },
            opponent: { active: battleMorty(spawn.morty), ref: spawn.morty }, log: [`A wild ${M.get(spawn.morty.mortyId).name} appeared!`], result: null }
    }
    function gainXp(bm, amount, log, res) {
        const ref = bm.ref; ref.xp += amount; const lvl = levelForXp(ref.xp)
        log.push(`${bm.name} gained ${amount} XP.`); res.xp = amount
        if (lvl > ref.level) {
            const prev = new Set(ref.attacks); ref.level = lvl; ref.attacks = unlocked(M.get(ref.mortyId), lvl)
            log.push(`${bm.name} reached level ${lvl}!`); res.levelUps.push({ name: bm.name, level: lvl })
            for (const a of ref.attacks) if (!prev.has(a)) log.push(`${bm.name} learned ${A.get(a)?.name}!`)
        }
    }
    function sync(b) { for (const m of [b.player.active, ...b.player.bench]) m.ref.hp = m.hp >= m.stats.hp ? null : m.hp }
    const finish = (b, reason, res) => { b.phase = 'complete'; b.result = { reason, xp: 0, trainerXp: 0, levelUps: [], ...res }; sync(b) }

    // one action in, one resolved turn out. Returns { error } or { ok }.
    function act(b, action, profile) {
        if (b.phase === 'complete') return { error: 'Battle is over' }
        const P = b.player, O = b.opponent, log = [], t = action.type
        if (b.phase === 'forced_switch' && t !== 'switch' && t !== 'run') return { error: 'Choose a Morty to send out' }
        let opponentActs = true
        if (t === 'attack') {
            const id = action.attackId, hasAny = P.active.attacks.some((a) => canUse(P.active, a))
            if (id === 'AttackStruggle' ? hasAny : !(P.active.attacks.includes(id) && canUse(P.active, id))) return { error: 'No AP left for that attack' }
            const oppId = aiAttack(O.active), pf = speedOf(P.active) >= speedOf(O.active)
            for (const [who, atk] of pf ? [['p', id], ['o', oppId]] : [['o', oppId], ['p', id]]) {
                const att = who === 'p' ? P.active : O.active, def = who === 'p' ? O.active : P.active
                if (att.hp <= 0) continue
                useAttack(att, def, atk, log)
                if (O.active.hp <= 0 || P.active.hp <= 0) break
            }
            opponentActs = false
        } else if (t === 'item') {
            const def = I.get(action.itemId), n = P.inventory[action.itemId] ?? 0
            if (!def || n <= 0) return { error: 'You do not have that item' }
            if (def.effectType !== 'RestoreHP') return { error: 'That item cannot be used in battle' }
            if (P.active.hp >= P.active.stats.hp) return { error: 'HP is already full' }
            const amt = Number(def.fields?.effect_value ?? def.value) || 20
            P.inventory[action.itemId] = n - 1; P.active.hp = Math.min(P.active.stats.hp, P.active.hp + amt)
            log.push(`Used ${def.name}. ${P.active.name} recovered HP.`)
        } else if (t === 'switch') {
            const i = P.bench.findIndex((m) => m.instanceId === action.instanceId)
            if (i < 0 || P.bench[i].hp <= 0) return { error: 'That Morty cannot be sent out' }
            const forced = b.phase === 'forced_switch'; const next = P.bench[i]
            P.bench.splice(i, 1, P.active); P.active = next; b.phase = 'action'
            log.push(`${next.name}, go!`); opponentActs = !forced
        } else if (t === 'capture') {
            const chips = P.inventory.ItemMortyChip ?? 0
            if (chips <= 0) return { error: 'No Morty Manipulator Chips left' }
            P.inventory.ItemMortyChip = chips - 1
            const eff = Number(I.get('ItemMortyChip')?.value) || 12, o = O.active
            const score = Math.floor((o.stats.hp * 255 * 4) / (Math.max(1, o.hp) * eff))
            if (score >= Math.floor(rnd() * 255)) {
                log.push(`Captured ${o.name}!`); sync(b); O.ref.hp = o.hp >= o.stats.hp ? null : o.hp
                profile.roster.push(O.ref); b.log.push(...log); finish(b, 'capture', { captured: o.name }); return { ok: true }
            }
            log.push(`${o.name} broke free!`)
        } else if (t === 'run') {
            log.push('Got away safely.'); b.log.push(...log); finish(b, 'run', {}); return { ok: true }
        } else return { error: 'Unknown action' }

        if (t !== 'attack' && opponentActs && O.active.hp > 0 && P.active.hp > 0) useAttack(O.active, P.active, aiAttack(O.active), log)
        for (const m of [P.active, O.active]) if (m.poison && m.hp > 0) { m.hp = Math.max(0, m.hp - Math.max(1, Math.floor(m.stats.hp / 8))); log.push(`${m.name} is hurt by poison.`) }

        if (O.active.hp <= 0) {
            log.push(`${O.active.name} was dazed.`)
            const res = { levelUps: [], xp: 0 }, def = M.get(O.active.mortyId)
            const tx = Math.max(1, Math.floor(((def.defeatedXp ?? 25) * O.active.level) / 7))   // same /7 scaling the game uses for trainer XP
            gainXp(P.active, tx, log, res)
            const before = trainerBounds(profile.trainerXp ?? 0).level
            profile.trainerXp = (profile.trainerXp ?? 0) + tx; res.trainerXp = tx
            const after = trainerBounds(profile.trainerXp).level
            if (after > before) log.push(`You reached trainer level ${after}!`), res.trainerLevel = after
            b.log.push(...log); finish(b, 'victory', res); return { ok: true }
        }
        if (P.active.hp <= 0) {
            log.push(`${P.active.name} was dazed.`)
            if (P.bench.some((m) => m.hp > 0)) b.phase = 'forced_switch'
            else { log.push('You are out of usable Mortys...'); b.log.push(...log); for (const m of [P.active, ...P.bench]) m.ref.hp = 0; finish(b, 'defeat', {}); return { ok: true } }
        }
        b.turn += 1; b.last = log; b.log.push(...log); sync(b)
        return { ok: true }
    }
    const RARITY = ['Common', 'Rare', 'Epic', 'Exotic']
    const kindOf = (id) => {
        const fx = A.get(id)?.effects ?? []
        if (fx.some((e) => e.type === 'Hit' || e.type === 'Absorb')) return 'normal'
        return fx.some((e) => e.type === 'Stat' && e.to_self) ? 'buff' : 'debuff'
    }
    const mv = (m, own) => ({ icon: M.get(m.mortyId).icon, rarity: RARITY[(M.get(m.mortyId).division || 1) - 1], evoReq: M.get(m.mortyId).evolutionRequirement ?? 0,
        xp: own ? { value: m.ref.xp, lower: m.level ** 3, upper: (m.level + 1) ** 3 } : undefined, instanceId: m.instanceId, mortyId: m.mortyId, name: m.name, level: m.level, element: m.element, hp: m.hp, maxHp: m.stats.hp,
        front: M.get(m.mortyId).front, back: M.get(m.mortyId).back, poison: m.poison, paralyse: m.paralyse,
        attacks: own ? m.attacks.map((a) => ({ kind: kindOf(a), id: a, name: A.get(a)?.name, element: A.get(a)?.element, ap: unlimited(a) ? null : m.ap[a], maxAp: unlimited(a) ? null : A.get(a)?.ap })) : undefined })
    const view = (b, lines) => ({ id: b.id, phase: b.phase, turn: b.turn, lines: lines ?? b.log, result: b.result,
        player: { active: mv(b.player.active, true), bench: b.player.bench.map((m) => mv(m, false)), inventory: b.player.inventory },
        opponent: { active: mv(b.opponent.active, false) } })
    return { M, createMorty, normalize, partyView, trainerBounds, start, act, view, randInt, clampLevel, heal: (roster) => roster.forEach((m) => { m.hp = null }) }
}


const root = '/var/sub-domain/dashboard';
const game_root = '/var/sub-domain/game';
try {
    for (const l of fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)) {
        const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)
        if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
} catch {}
const E = process.env
const rawUrl = E.PUBLIC_URL || 'https://dashboard.bps-pmnet.com';
const formattedUrl = rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`;
const GAME_URL = E.GAME_URL || 'https://game.bps-pmnet.com/';

const cfg = {
    port: Number(E.PORT || 3001),
    url: formattedUrl.replace(/\/$/, ''),
    id: E.DISCORD_CLIENT_ID || '',
    secret: E.DISCORD_CLIENT_SECRET || '',
    guild: E.DISCORD_GUILD_ID || '',
    key: E.SESSION_SECRET || '',
}
if (!cfg.id || !cfg.secret || cfg.key.length < 32) {
    console.error('Set DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET and a 32+ char SESSION_SECRET in .env')
    process.exit(1)
}
const secure = cfg.url.startsWith('https')
const cookieDomain = E.COOKIE_DOMAIN !== undefined
    ? E.COOKIE_DOMAIN
    : (secure ? '.bps-pmnet.com' : '')
const allowedOrigins = new Set([
    cfg.url,
    new URL(GAME_URL).origin,
])
const redirectUri = `${cfg.url}/auth/discord/callback`
const D = 'https://discord.com/api'

// signed, stateless session cookie
const mac = (b) => crypto.createHmac('sha256', cfg.key).update(b).digest('base64url')
const sign = (v) => {
    const b = Buffer.from(JSON.stringify(v)).toString('base64url')
    return `${b}.${mac(b)}`
}
const verify = (t) => {
    const [b, s] = (t || '').split('.')
    if (!b || !s) return null
    const e = mac(b)
    if (s.length !== e.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(e))) return null
    const v = JSON.parse(Buffer.from(b, 'base64url').toString())
    return v.exp > Date.now() ? v : null
}
const cookies = (req) =>
    Object.fromEntries(
        (req.headers.cookie || '').split(';').map((c) => c.trim().split(/=(.*)/s).slice(0, 2)).filter((p) => p[0]),
    )
const setCookie = (n, v, age) =>
    `${n}=${v}; Path=/${cookieDomain ? `; Domain=${cookieDomain}` : ''}; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`

// player records keyed by Discord id (swap for a real database later)
const dbFile = path.join(game_root, 'data', 'players.json')
fs.mkdirSync(path.dirname(dbFile), { recursive: true })
const db = fs.existsSync(dbFile) ? JSON.parse(fs.readFileSync(dbFile, 'utf8')) : {}
const saveDb = () => persist()


// ---- game state: dimension 1 world, default Morty, spawn ----
const world = JSON.parse(fs.readFileSync(path.join(game_root, 'data', 'world-1.json'), 'utf8'))
const walk = new Set(world.tiles.map((t) => `${t[0]},${t[1]}`))
const SPAWN = { x: 30, y: 35, dir: 'down' }
const content = JSON.parse(fs.readFileSync(path.join(game_root, 'data', 'content.json'), 'utf8'))

const rules = createBattleRules(content)
const dataFile = (n) => JSON.parse(fs.readFileSync(path.join(game_root, 'data', n), 'utf8'))
const wildPool = dataFile('wild-pool.json').filter((e) => rules.M.has(e.mortyId))
const wildPoints = dataFile('wild-spawn-points.json').filter(([x, y]) => walk.has(`${x},${y}`))   // original Mortyland spawn tiles
const WILD_COUNT = 6
const sessions = new Map()   // per-player runtime state: visible wild Mortys + the battle in progress (not persisted)
function pickSpecies() {
    let r = Math.random() * wildPool.reduce((n, e) => n + e.spawnWeight, 0)
    for (const e of wildPool) { r -= e.spawnWeight; if (r <= 0) return e }
    return wildPool[0]
}
function makeSpawn(sess, pr) {
    const used = new Set(sess.spawns.map((s) => `${s.x},${s.y}`))
    const free = wildPoints.filter(([x, y]) => !used.has(`${x},${y}`))
    const [x, y] = free[Math.floor(Math.random() * free.length)] ?? wildPoints[0]
    const sp = pickSpecies(), lead = pr.roster.find((m) => (m.hp ?? 1) > 0) ?? pr.roster[0]
    const level = rules.clampLevel(lead.level + rules.randInt(-1, 2))
    return { id: crypto.randomUUID(), x, y, mortyId: sp.mortyId, level, morty: rules.createMorty(sp.mortyId, level) }
}
function sessionFor(id, pr) {
    let s = sessions.get(id)
    if (!s) sessions.set(id, (s = { spawns: [], battle: null }))
    while (s.spawns.length < WILD_COUNT) s.spawns.push(makeSpawn(s, pr))
    return s
}
const spawnView = (s) => ({ id: s.id, x: s.x, y: s.y, mortyId: s.mortyId, assetId: rules.M.get(s.mortyId).assetId, name: rules.M.get(s.mortyId).name, level: s.level })
function ensureProfile(pr) {
    pr.roster.forEach(rules.normalize)
    pr.inventory ??= { ItemMortyChip: 3, ItemSerum: 2 }
    pr.trainerXp ??= 0
}
const summary = (pr) => ({ trainer: rules.trainerBounds(pr.trainerXp), party: rules.partyView(pr.roster), inventory: pr.inventory })

// only these are ever served to the browser: never server.js, .env, package files or data/players.json
const PUBLIC_FILES = new Set(['logged_in.html', 'dashboard.html', 'mp-client.js'])
const PUBLIC_DATA = new Set(['content.json', 'world-1.json', 'interactables.json', 'music.json', 'wild-pool.json', 'wild-spawn-points.json'])
const mp = createMultiplayer({ verify, rules, SPAWN, profileOf: (id) => db[id]?.profile })   // other players, shown live

let dirty = false
setInterval(() => { if (dirty) { persist(); dirty = false } }, 2000)
// the player's position is never saved: every session starts at the portal
const persist = () => fs.writeFileSync(dbFile, JSON.stringify(db, (k, v) => (k === 'pos' ? undefined : v), 1))
const readBody = (req) => new Promise((ok) => {
    let b = ''
    req.on('data', (d) => { b += d; if (b.length > 2000) req.destroy() })
    req.on('end', () => { try { ok(JSON.parse(b || '{}')) } catch { ok({}) } })
})
const newProfile = () => ({
    roster: [{ instanceId: crypto.randomUUID(), mortyId: 'MortyDefault', level: 1, xp: 1 }],
    dimension: '1',
    pos: { ...SPAWN },
})

const json = (res, code, o) => {
    res.writeHead(code, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(o))
}
const redirect = (res, loc, set = []) => {
    res.writeHead(302, { Location: loc, 'Set-Cookie': set })
    res.end()
}
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' }

const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 8,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0
});

http.createServer(async (req, res) => {
    const origin = req.headers.origin
    if (origin && allowedOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin)
        res.setHeader('Access-Control-Allow-Credentials', 'true')
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
        res.setHeader('Vary', 'Origin')
    }
    if (req.method === 'OPTIONS') {
        res.writeHead(204)
        return res.end()
    }

    const u = new URL(req.url, cfg.url)
    const p = u.pathname
    const ck = cookies(req)
    try {
        if (p === '/game' || p === '/game/' || p === '/game.html') {
            const s = verify(ck.pm_session)
            if (!s) return redirect(res, '/')
            return redirect(res, GAME_URL)
        }
        if (p === '/api/generate') {
            if (req.method !== 'POST') {
                return json(res, 405, { success: false, error: 'METHOD_NOT_ALLOWED' });
            }

            const s = verify(ck.pm_session);
            if (!s) {
                return json(res, 401, { success: false, error: 'UNAUTHORIZED' });
            }

            try {
                // Equivalent to PHP's make_recovery_code() using cryptographically secure random integers
                function makeRecoveryCode() {
                    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no confusing O/0/I/1
                    const parts = [];
                    for (let pIdx = 0; pIdx < 3; pIdx++) {
                        let chunk = "";
                        for (let i = 0; i < 4; i++) {
                            const randomIndex = crypto.randomInt(0, alphabet.length);
                            chunk += alphabet[randomIndex];
                        }
                        parts.push(chunk);
                    }
                    return parts.join("-");
                }

                const code = makeRecoveryCode();

                // Hash the code using bcrypt (fully compatible with PHP's password_hash)
                const hash = await bcrypt.hash(code, 10);

                // Store hash + timestamp in the registered_users table matching the Discord session ID
                await pool.execute(
                    `UPDATE registered_users
                     SET recovery_code_hash = ?, recovery_code_created_at = NOW()
                     WHERE discord_id = ?`,
                    [hash, String(s.id)]
                );

                return json(res, 200, {
                    success: true,
                    recovery_code: code,
                    message: "Recovery code generated. Save it somewhere safe. Refresh page once saved."
                });
            } catch (err) {
                console.error("Error in /api/generate:", err);
                return json(res, 500, { success: false, error: 'INTERNAL_SERVER_ERROR' });
            }
        }
        if (p === '/api/player-data') {
            const s = verify(ck.pm_session)
            if (!s) return json(res, 401, { error: 'login' })

            try {
                const [regRows] = await pool.execute(
                    "SELECT discord_username, recovery_code_hash FROM registered_users WHERE discord_id = ?",
                    [String(s.id)] // Use String if discord_id is a VARCHAR, or Number if it's a bigint
                );

                const regUser = regRows[0] || {};
                const got_hash = regUser.recovery_code_hash || null;
                const discord_username = regUser.discord_username || s.name;

                let get_player = null;
                let owned_morties = [];
                let level = 1;
                let progressPct = 0;

                if (got_hash) {
                    const [playerRows] = await pool.execute(
                        "SELECT recovery_code_hash, player_id, username, level, xp, xp_lower, xp_upper, player_avatar_id, wins, raid_score FROM users WHERE recovery_code_hash = ?",
                        [got_hash]
                    );
                    get_player = playerRows[0] || null;

                    if (get_player) {
                        level = Number(get_player.level || 1);
                        const currentXp = Number(get_player.xp || 0);
                        const xpLower = Number(get_player.xp_lower || 0);
                        const xpUpper = Number(get_player.xp_upper || 100);

                        const xpThisLevel = xpUpper - xpLower;
                        const xpIntoLevel = currentXp - xpLower;

                        if (xpThisLevel > 0) {
                            progressPct = (xpIntoLevel / xpThisLevel) * 100;
                        }
                        progressPct = Math.max(0, Math.min(100, progressPct));

                        const [mortyRows] = await pool.execute(
                            "SELECT * FROM owned_morties WHERE player_id = ?",
                            [get_player.player_id]
                        );

                        owned_morties = (mortyRows || []).map(m => ({
                            morty_id: m.morty_id,
                            level: Number(m.level),
                            img: `/images/asset?asset=` + encodeURIComponent(`media/com_pocketmortys/assets/${m.morty_id}Down_1.png`),
                            variant: m.variant || 'Normal',
                            is_locked: Boolean(m.is_locked)
                        }));
                    }
                }

                const [allUsers] = await pool.execute(
                    `SELECT username, last_seen, created_with_ip, (last_seen >= (NOW() - INTERVAL 1 MINUTE)) AS is_online FROM users ORDER BY is_online DESC, last_seen DESC`
                );

                const total_players = allUsers.length;
                const unique_players = new Set(allUsers.map(u => u.created_with_ip).filter(Boolean)).size;
                const online_count = allUsers.reduce((count, u) => count + (Number(u.is_online) ? 1 : 0), 0);

                const [topLevelRows] = await pool.execute(
                    "SELECT username, level, xp, player_avatar_id FROM users ORDER BY level DESC, xp DESC LIMIT 10"
                );
                const [topPvpRows] = await pool.execute(
                    "SELECT username, wins, player_avatar_id FROM users ORDER BY wins DESC LIMIT 10"
                );
                const [topRaidRows] = await pool.execute(
                    "SELECT username, raid_score, player_avatar_id FROM users ORDER BY raid_score DESC LIMIT 10"
                );

                const formatLevelUsers = (rows) => (rows || []).map(u => ({
                    username: u.username,
                    level: Number(u.level || 1),
                    xp: Number(u.xp || 0),
                    player_avatar_id: u.player_avatar_id
                }));

                const formatPvpUsers = (rows) => (rows || []).map(u => ({
                    username: u.username,
                    pvp_wins: Number(u.wins || 0),
                    player_avatar_id: u.player_avatar_id
                }));

                const formatRaidUsers = (rows) => (rows || []).map(u => ({
                    username: u.username,
                    raid_score: Number(u.raid_score || 0),
                    player_avatar_id: u.player_avatar_id
                }));

                return json(res, 200, {
                    user: { id: s.id, name: s.name, avatar: s.avatar, email: s.discord_email },
                    get_player: get_player ? {
                        player_id: get_player.player_id,
                        username: get_player.username,
                        level: level,
                        xp: Number(get_player.xp || 0),
                        xp_lower: Number(get_player.xp_lower),
                        xp_upper: Number(get_player.xp_upper),
                        player_avatar_id: get_player.player_avatar_id,
                        pvp_wins: Number(get_player.wins || 0),
                        raid_score: Number(get_player.raid_score || 0)
                    } : null,
                    got_hash: got_hash,
                    discord_username: discord_username,
                    progressPct: progressPct,
                    owned_morties: owned_morties,
                    stats: {
                        total_players: total_players,
                        unique_players: unique_players,
                        online_count: online_count
                    },
                    leaderboards: {
                        level: formatLevelUsers(topLevelRows),
                        pvp: formatPvpUsers(topPvpRows),
                        raid: formatRaidUsers(topRaidRows)
                    }
                });

            } catch (dbErr) {
                console.error("Database error in /api/player-data:", dbErr);
                return json(res, 500, { error: 'Database query failed' });
            }
        }
        if (p === '/dashboard') {
            const s = verify(ck.pm_session)
            if (!s) return redirect(res, '/') // Redirect to login if unauthenticated

            const filePath = path.join(root, 'dashboard.html')

            if (!fs.existsSync(filePath)) {
                res.writeHead(404, { 'Content-Type': 'text/html' })
                return res.end('<h1>404 Dashboard Template Not Found</h1>')
            }

            res.writeHead(200, { 'Content-Type': 'text/html' })
            return fs.createReadStream(filePath).pipe(res)
        }
        if (p === '/auth/discord') {
            const state = crypto.randomBytes(16).toString('hex')
            const q = new URLSearchParams({
                client_id: cfg.id, redirect_uri: redirectUri, response_type: 'code', state,
                scope: cfg.guild ? 'identify email guilds.members.read' : 'identify email',
            })
            return redirect(res, `https://discord.com/oauth2/authorize?${q}`, [setCookie('pm_state', state, 600)])
        }
        if (p === '/auth/discord/callback') {
            const code = u.searchParams.get('code')
            if (!code || !ck.pm_state || u.searchParams.get('state') !== ck.pm_state) return redirect(res, '/?error=state')
            const tr = await fetch(`${D}/oauth2/token`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({
                    client_id: cfg.id, client_secret: cfg.secret, grant_type: 'authorization_code',
                    code, redirect_uri: redirectUri,
                }),
            })
            if (!tr.ok) return redirect(res, '/?error=discord')
            const auth = { Authorization: `Bearer ${(await tr.json()).access_token}` }
            const me = await (await fetch(`${D}/users/@me`, { headers: auth })).json()
            if (!me.id) return redirect(res, '/?error=discord')
            if (cfg.guild) {
                const g = await fetch(`${D}/users/@me/guilds/${cfg.guild}/member`, { headers: auth })
                if (!g.ok) return redirect(res, '/?error=not_in_server')
            }
            const now = Date.now()
            db[me.id] = { ...db[me.id], createdAt: db[me.id]?.createdAt ?? now, lastLogin: now }
            saveDb()
            const user = { id: me.id, name: me.global_name || me.username, avatar: me.avatar, discord_email: me.email || null }

            await pool.execute(
                `INSERT INTO registered_users (discord_id, discord_email, discord_username, discord_avatar, discord_linked_at, created_at)
                VALUES (?, ?, ?, ?, NOW(), NOW())
                ON DUPLICATE KEY UPDATE
                discord_username = VALUES(discord_username),
                discord_email = VALUES(discord_email),
                discord_avatar = VALUES(discord_avatar)`,
                [
                    String(me.id),
                    me.email || null,
                    String(me.global_name),
                    me.avatar || null
                ]
            );

            return redirect(res, '/', [
                setCookie('pm_session', sign({ ...user, exp: now + 14 * 864e5 }), 14 * 86400),
                setCookie('pm_state', '', 0),
            ])
        }
        if (p === '/api/me') {
            const s = verify(ck.pm_session)
            return s ? json(res, 200, { user: { id: s.id, name: s.name, avatar: s.avatar, discord_email: s.discord_email } }) : json(res, 401, { user: null })
        }
        if (p === '/auth/logout' && req.method === 'POST') {
            res.writeHead(204, { 'Set-Cookie': setCookie('pm_session', '', 0) })
            return res.end()
        }
        if (p === '/api/profile') {
            const s = verify(ck.pm_session)
            if (!s) return json(res, 401, { error: 'login' })
            const rec = (db[s.id] ??= { createdAt: Date.now(), lastLogin: Date.now() })
            if (!rec.profile) {
                // every new player starts with MortyDefault ("This is your Morty. Don't lose him!")
                const uid = crypto.randomUUID()
                rec.profile = { owned: [{ uid, mortyId: 'MortyDefault', level: 1, xp: 0 }], team: [uid] }
                saveDb()
            }
            return json(res, 200, { user: { id: s.id, name: s.name, avatar: s.avatar }, profile: rec.profile })
        }
        if (p === '/api/mp/stream' && req.method === 'GET') return mp.handle(req, res, ck)
        if (p === '/api/game/start' && req.method === 'POST') {
            const s = verify(ck.pm_session)
            if (!s) return json(res, 401, { error: 'login' })
            db[s.id] ??= { createdAt: Date.now() }
            const pr = (db[s.id].profile ??= newProfile())
            if (!Array.isArray(pr.roster) || !pr.roster.length) pr.roster = newProfile().roster
            pr.pos = { ...SPAWN }   // always spawn at the portal
            pr.dimension ??= '1'
            dirty = true

            ensureProfile(pr)

            mp.onStart(s, pr)

            return json(res, 200, { profile: pr, ...summary(pr) })
        }
        if (p.startsWith('/api/battle') || p === '/api/game/spawns') {
            const s = verify(ck.pm_session), pr = s && db[s.id]?.profile
            if (!pr) return json(res, 401, { error: 'login' })
            ensureProfile(pr)
            const sess = sessionFor(s.id, pr)
            if (p === '/api/game/spawns' && req.method === 'GET') return json(res, 200, { spawns: sess.spawns.map(spawnView) })
            if (p === '/api/battle' && req.method === 'GET') return json(res, 200, { battle: sess.battle ? rules.view(sess.battle) : null })
            if (p === '/api/battle/start' && req.method === 'POST') {
                if (sess.battle) return json(res, 200, { battle: rules.view(sess.battle) })
                const b = await readBody(req), sp = sess.spawns.find((x) => x.id === b.spawnId)
                if (!sp) return json(res, 404, { error: 'No such Morty' })
                if (Math.abs(pr.pos.x - sp.x) + Math.abs(pr.pos.y - sp.y) > 2) return json(res, 400, { error: 'Too far away' })
                const bt = rules.start(pr.roster, pr.inventory, sp)
                if (!bt) return json(res, 400, { error: 'All your Mortys are dazed. Visit the Healing Center.' })
                sess.battle = bt
                return json(res, 200, { battle: rules.view(bt) })
            }
            if (p === '/api/battle/action' && req.method === 'POST') {
                const bt = sess.battle
                if (!bt) return json(res, 404, { error: 'No battle in progress' })
                const before = bt.log.length, r = rules.act(bt, await readBody(req), pr)
                if (r.error) return json(res, 400, { error: r.error, battle: rules.view(bt, []) })
                const out = { battle: rules.view(bt, bt.log.slice(before)) }
                if (bt.phase === 'complete') {
                    if (bt.result.reason === 'victory' || bt.result.reason === 'capture') sess.spawns = sess.spawns.filter((x) => x.id !== bt.spawnId)
                    if (bt.result.reason === 'defeat') rules.heal(pr.roster)   // you stay where you were standing
                    sess.battle = null
                    sessionFor(s.id, pr)
                    out.spawns = sess.spawns.map(spawnView)
                }
                dirty = true

                mp.onParty(s.id, pr)

                return json(res, 200, { ...out, ...summary(pr) })
            }
        }
        if (p === '/api/game/shop' && req.method === 'GET') {
            if (!verify(ck.pm_session)) return json(res, 401, { error: 'login' })
            const override = path.join(game_root, 'data', 'shop.json')   // drop a shop.json here to control the store
            if (fs.existsSync(override)) return json(res, 200, JSON.parse(fs.readFileSync(override, 'utf8')))
            return json(res, 200, {
                currency: 'Schmeckles',
                items: content.items.filter((i) => (i.fields.store_level || 0) > 0).map((i) => ({
                    id: i.id, name: i.name, description: i.description, icon: i.icon, storeLevel: i.fields.store_level, price: null,
                })),
            })
        }
        if (p === '/api/game/heal' && req.method === 'POST') {
            const s = verify(ck.pm_session)
            const pr = s && db[s.id]?.profile
            if (!pr) return json(res, 401, { error: 'login' })
            pr.lastHealedAt = Date.now()

            rules.heal(pr.roster)

            dirty = true
            return json(res, 200, { ok: true, healed: pr.roster.length })
        }
        if (p === '/api/game/reset' && req.method === 'POST') {
            const s = verify(ck.pm_session)
            const pr = s && db[s.id]?.profile
            if (!pr) return json(res, 401, { error: 'login' })
            const b = await readBody(req)
            const at = Number.isInteger(b.x) && Number.isInteger(b.y) && walk.has(`${b.x},${b.y}`)
            pr.pos = at ? { x: b.x, y: b.y, dir: 'up' } : { ...SPAWN }
            dirty = true

            mp.onMove(s.id, pr.pos)

            return json(res, 200, { pos: pr.pos })
        }
        if (p === '/api/game/position' && req.method === 'POST') {
            const s = verify(ck.pm_session)
            const pr = s && db[s.id]?.profile
            if (!pr) return json(res, 401, { error: 'login' })
            const b = await readBody(req)

            pr.pos ??= { ...SPAWN }   // after a server restart the in-memory position is gone: resync from the portal

            const ok = Number.isInteger(b.x) && Number.isInteger(b.y) && walk.has(`${b.x},${b.y}`) &&
                Math.abs(b.x - pr.pos.x) + Math.abs(b.y - pr.pos.y) <= 1
            if (ok) {
                pr.pos = { x: b.x, y: b.y, dir: ['up', 'down', 'left', 'right'].includes(b.dir) ? b.dir : pr.pos.dir }
                dirty = true
            }
            if (ok) mp.onMove(s.id, pr.pos)
            return json(res, 200, { pos: pr.pos, accepted: ok })
        }
        if (p === '/api/health') return json(res, 200, { ok: true })

        // ---- Clean Node Asset Proxy Route ----
        if (p === '/images/asset') {
            const asset = u.searchParams.get('asset') || '';
            const assetRegex = /^media\/com_pocketmortys\/assets\/[A-Za-z0-9_-]+\.(png|jpg|gif|webp)$/i;

            if (!assetRegex.test(asset)) {
                res.writeHead(400, { 'Content-Type': 'text/plain' });
                return res.end('Invalid asset path');
            }

            const targetUrl = 'https://pocketmortys.net/' + asset;
            try {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 8000);

                const upstreamRes = await fetch(targetUrl, {
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (compatible; PM-Proxy/1.0)',
                        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
                    },
                    signal: controller.signal
                });
                clearTimeout(timeoutId);

                if (!upstreamRes.ok) {
                    res.writeHead(502, { 'Content-Type': 'text/plain' });
                    return res.end('Upstream error');
                }

                const arrayBuffer = await upstreamRes.arrayBuffer();
                const buffer = Buffer.from(arrayBuffer);

                if (buffer.length === 0) {
                    res.writeHead(502, { 'Content-Type': 'text/plain' });
                    return res.end('Upstream error');
                }

                let ctype = upstreamRes.headers.get('content-type') || '';
                ctype = ctype.split(';')[0];

                res.writeHead(200, {
                    'Content-Type': ctype,
                    'Cache-Control': 'public, max-age=31536000, immutable',
                    'CDN-Cache-Control': 'public, max-age=31536000',
                    'Vary': 'Accept-Encoding'
                });
                return res.end(buffer);
            } catch (err) {
                res.writeHead(502, { 'Content-Type': 'text/plain' });
                return res.end('Upstream error');
            }
        }

        const rel = decodeURIComponent(p).replace(/^\/+/, '')
        const open = rel === '' || PUBLIC_FILES.has(rel) || /^(assets|vendor)\//.test(rel) || (rel.startsWith('data/') && PUBLIC_DATA.has(rel.slice(5)))
        const f = path.join(root, rel === '' ? 'logged_in.html' : rel)
        if (!open || rel.split('/').some((seg) => seg === '..' || seg.startsWith('.')) || !f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
            res.writeHead(404)
            return res.end('Not found')
        }
        res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' })
        fs.createReadStream(f).pipe(res)
    } catch (e) {
        console.error(e)
        json(res, 500, { error: 'server' })
    }
}).listen(cfg.port, () => console.log(`Pocket Mortys web running at ${cfg.url}`))