// Other players: a live list from the server's event stream, drawn with the same sprites, name tags and trailing party as the local player.
export function createMultiplayer(env) {
    const { THREE, scene, G, gy, actor, pose, label, shadow, SPEED, FPS } = env
    const others = new Map()
    const lerp = (a, b, t) => a + (b - a) * t
    const dirOf = (a, b) => (b.x > a.x ? 'right' : b.x < a.x ? 'left' : b.y > a.y ? 'up' : 'down')
    const frames = async (id) => { try { return await actor(G + '/world-mortys', id, 1.4, 3) } catch { return await actor(G + '/world-mortys', 'MortyDefault', 1.4, 3) } }

    async function setParty(e, party) {
        for (const a of e.pals) { scene.remove(a.s); a.s.material.dispose() }
        for (const sh of e.shP) scene.remove(sh)
        e.pals = []; e.shP = []
        for (const m of party || []) { e.pals.push(await frames(m.assetId || m.mortyId)); e.shP.push(shadow()) }
        e.path = Array.from({ length: e.pals.length + 3 }, (_, i) => (e.path && e.path[i]) || { ...e.cur })
    }
    function retag(e) { if (e.tag) { scene.remove(e.tag); e.tag.material.map.dispose(); e.tag.material.dispose() } e.tag = label(e.name, e.level) }
    async function add(d) {
        remove(d.id)
        const e = { id: d.id, name: d.name, level: d.level, face: d.dir || 'down', cur: { x: d.x, y: d.y }, path: null, step: null, queue: [], pals: [], shP: [], tag: null, sh: null, rick: null, fade: 0, ready: false }
        others.set(d.id, e)
        e.rick = await actor(G + '/trainer', 'CharacterRickDefault', 1.7, 4); e.sh = shadow(); retag(e)
        await setParty(e, d.party)
        e.ready = others.get(d.id) === e   // dropped while loading? then do not show
        if (!e.ready) dispose(e)
    }
    function dispose(e) {
        for (const o of [e.rick && e.rick.s, e.tag, e.sh, ...e.pals.map((a) => a.s), ...e.shP]) if (o) scene.remove(o)
    }
    function remove(id) { const e = others.get(id); if (e) { dispose(e); others.delete(id) } }

    function connect() {
        const es = new EventSource('/api/mp/stream')
        const on = (name, fn) => es.addEventListener(name, (ev) => fn(JSON.parse(ev.data)))
        on('hello', (d) => { for (const id of [...others.keys()]) remove(id); for (const p of d.players) add(p) })
        on('join', (d) => add(d))
        on('leave', (d) => remove(d.id))
        on('move', (d) => { const e = others.get(d.id); if (e) e.queue.push({ x: d.x, y: d.y, dir: d.dir }) })
        on('profile', async (d) => { const e = others.get(d.id); if (!e) return; e.level = d.level; retag(e); await setParty(e, d.party) })
    }

    function update(dt, clock) {
        const fr = Math.floor(clock * FPS) % 4
        for (const e of others.values()) {
            if (!e.ready) continue
            if (!e.step && e.queue.length) {
                const to = e.queue.shift()
                if (Math.abs(to.x - e.cur.x) + Math.abs(to.y - e.cur.y) > 1) { e.cur = { x: to.x, y: to.y }; e.path = e.path.map(() => ({ ...e.cur })) }   // teleport / reset
                else { e.step = { from: { ...e.cur }, to, t: 0 }; e.path.unshift({ x: to.x, y: to.y }); e.path.length = e.pals.length + 3; e.face = to.dir || dirOf(e.step.from, to) }
            }
            let p = 1
            if (e.step) { e.step.t += dt * SPEED * (1 + Math.min(1, e.queue.length * 0.5)); p = Math.min(1, e.step.t); if (e.step.t >= 1) { e.cur = { ...e.step.to }; e.step = null; p = 1 } }
            const moving = !!e.step
            const px = e.step ? lerp(e.step.from.x, e.step.to.x, p) : e.cur.x, py = e.step ? lerp(e.step.from.y, e.step.to.y, p) : e.cur.y
            const gh = e.step ? lerp(gy(e.step.from.x, e.step.from.y), gy(e.step.to.x, e.step.to.y), p) : gy(e.cur.x, e.cur.y)
            e.fade = Math.min(1, e.fade + dt * 2)   // players fade in at the portal when they join
            pose(e.rick, e.face, moving ? fr : 0, px, gh, py)
            e.rick.s.material.opacity = e.fade
            e.sh.position.set(-(px + 0.5), gh + 0.03, py + 0.5); e.tag.position.set(-(px + 0.5), gh + e.rick.height + 0.1, py + 0.5)
            e.tag.material.opacity = e.fade
            e.pals.forEach((a, i) => {
                const f = e.path[i + 2] || e.path[e.path.length - 1], t = e.path[i + 1] || f, q = e.step ? p : 1
                const x = e.step ? lerp(f.x, t.x, q) : t.x, y = e.step ? lerp(f.y, t.y, q) : t.y
                const dx = t.x - f.x, dy = t.y - f.y
                const dir = e.step && (dx || dy) ? (Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'up' : 'down') : e.face
                pose(a, dir, moving ? fr : 0, x, gh, y); a.s.material.opacity = e.fade
                e.shP[i].position.set(-(x + 0.5), gh + 0.03, y + 0.5)
            })
        }
    }
    window.pmMp = { count: () => others.size, list: () => [...others.values()].map((e) => ({ id: e.id, name: e.name, x: e.cur.x, y: e.cur.y, ready: e.ready, pals: e.pals.length })) }
    return { connect, update }
}
