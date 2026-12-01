import test from 'node:test';
import assert from 'node:assert/strict';
import { BOSS } from '../world/bossland-layout.js';
import { ankleOf, createBossAI } from '../world/bossland-boss-ai.js';

const HOME = { x: 10, z: -300 };
const FLAT = () => 2.5;
const ATTACKS = ['needles', 'hop', 'stomp', 'swat', 'hat', 'storm', 'thorns'];
const MODES = ['sleep', 'wake', 'chase', 'needles', 'hop', 'stomp', 'swat', 'storm', 'thorns', 'return', 'enrage', 'wilt', 'regrow'];

// 建一个 Boss。only 列出保留的招式，其余关掉；set 覆盖顶层常量。
// 关掉的招式范围取 -1：Boss 压在玩家身上时距离是 0，用 0 关不住。
function make({ only = [], set = {} } = {}) {
  const cfg = structuredClone(BOSS);
  Object.assign(cfg, set);
  for (const name of ATTACKS) {
    if (!only.includes(name)) Object.assign(cfg[name], { range: -1, max: -1, min: Infinity, cd: Infinity });
  }
  return createBossAI({ cfg, home: HOME });
}
const view = (x, z, air = 0, groundY = FLAT) => ({ px: x, py: groundY(x, z) + air, pz: z, groundY });
const hits = events => events.filter(e => e.type === 'hit').map(e => e.source);

// 以恒定 dt 推进 seconds 秒，返回全部事件（带发生时间 t）。
// player 可以是视图，或 (t, 到上一帧为止的事件) => 视图，用来演「看到某事件后挪开」。
function run(ai, seconds, player, dt = 1 / 60) {
  const got = [];
  for (let t = 0; t < seconds - 1e-9; t += dt) {
    ai.step(dt, typeof player === 'function' ? player(t, got) : player);
    for (const e of ai.drain()) got.push({ ...e, t: t + dt });
  }
  return got;
}
// 等某个事件发生后再让玩家以 (vx, vz) m/s 移动，用来验证「能不能躲」。
function sidestep(ai, where, trigger, velocity, seconds) {
  let started = false, x = where.x, z = where.z;
  const events = run(ai, seconds, (t, got) => {
    if (started) { x += velocity[0] / 120; z += velocity[1] / 120; }
    for (const e of got) if (e.type === trigger) started = true;
    return view(x, z, where.air);
  }, 1 / 120);
  assert.ok(events.some(e => e.type === trigger), `${trigger} never happened`);
  return events;
}

test('under random input every state has a handler and the boss never gets stuck, floats or leaves its leash', () => {
  const groundY = (x, z) => 2.5 + 2 * Math.sin(x / 20) * Math.cos(z / 25);
  // 缩短重生和喘息时间，一万步里能把「狂暴 → 枯萎 → 重生」转上好几圈
  const ai = createBossAI({ cfg: { ...structuredClone(BOSS), respawn: 20, dormant: 5 }, home: HOME }), s = ai.state;
  let seed = 12345;
  const rand = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  let px = HOME.x + 30, pz = HOME.z, vx = 0, vz = 0, air = 0, hover = 0;
  const seen = new Set(), landed = new Set();
  for (let i = 0; i < 10000; i++) {
    // 玩家一直在交战距离内乱跑（速度不超过飞行极速 16 m/s），偶尔腾空到 Boss 胸口的高度带悬停。
    // 离得太远 Boss 会回巢满血，就测不到狂暴了。
    vx += (rand() - .5) * 40 / 30; vz += (rand() - .5) * 40 / 30;
    const running = Math.hypot(vx, vz);
    if (running > 16) { vx *= 16 / running; vz *= 16 / running; }
    px += vx / 30; pz += vz / 30;
    const out = Math.hypot(px - HOME.x, pz - HOME.z);
    if (out > 140) { px = HOME.x + (px - HOME.x) * 135 / out; pz = HOME.z + (pz - HOME.z) * 135 / out; vx = -vx; vz = -vz; }
    if (rand() < .03) { air = 52 + rand() * 12; hover = 45; }
    if (hover > 0) hover--; else air = Math.max(0, air - 8);
    if (i % 400 === 399) ai.damage(60 + rand() * 200, rand() < .3 ? 'slow' : 'hit');
    if (i % 6000 === 3000) ai.playerDown();
    ai.step(1 / 30, view(px, pz, air, groundY));
    seen.add(s.mode);
    for (const e of ai.drain()) if (e.type === 'hit') landed.add(e.source);
    assert.ok(MODES.includes(s.mode), `step ${i}: unknown state ${s.mode}`);
    for (const v of [s.x, s.y, s.z, s.facing, s.stateTime, s.hp]) assert.ok(Number.isFinite(v), `step ${i}: non-finite state`);
    assert.ok(s.hp >= 0 && s.hp <= s.maxHp, `step ${i}: health out of range`);
    assert.ok(Math.hypot(s.x - HOME.x, s.z - HOME.z) <= BOSS.leash + 1e-6, `step ${i}: left the leash`);
    if (!s.airborne) assert.equal(s.y, groundY(s.x, s.z), `step ${i}: not standing on the ground`);
    // 枯萎要等重生，追击、回巢和睡觉可以很久；其余动作都是几秒内演完的
    if (!['wilt', 'sleep', 'return', 'chase'].includes(s.mode)) assert.ok(s.stateTime < 10, `step ${i}: stuck in ${s.mode}`);
  }
  for (const m of MODES) assert.ok(seen.has(m), `never entered ${m}`);
  for (const h of ['hop', 'stomp', 'swat', 'thorns']) assert.ok(landed.has(h), `never landed a ${h} hit`);
});

test('walks straight at a standing player from all eight directions and stops at striking distance', () => {
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4, px = HOME.x + Math.sin(a) * 70, pz = HOME.z + Math.cos(a) * 70;
    const ai = make(), s = ai.state;
    let lateral = 0;
    for (let n = 0; n < 20 * 60; n++) {
      ai.step(1 / 60, view(px, pz));
      ai.drain();
      // Boss 离「巢心—玩家」连线多远
      lateral = Math.max(lateral, Math.abs((s.x - HOME.x) * (pz - HOME.z) - (s.z - HOME.z) * (px - HOME.x)) / 70);
    }
    const end = Math.hypot(px - s.x, pz - s.z);
    assert.ok(Math.abs(end - BOSS.standOff) < .5, `direction ${k}: ended ${end.toFixed(1)} m from the player`);
    assert.ok(lateral < 1.5, `direction ${k}: drifted ${lateral.toFixed(2)} m off the straight line`);
    assert.equal(s.moving, false, `direction ${k}: still marching in place`);
  }
});

test('plants each foot on the ground through stance while walking', () => {
  const ai = make(), s = ai.state, body = ai.body;
  const last = [null, null];
  let checked = 0;
  for (let n = 0; n < 8 * 120; n++) {
    ai.step(1 / 120, view(HOME.x, HOME.z + 60));
    ai.drain();
    if (n < 3 * 120 || !s.moving) continue;                   // 起步的头两秒脚从站姿过渡进步态，不参与断言
    for (let i = 0; i < 2; i++) {
      const stance = (s.gait + i * Math.PI) % (2 * Math.PI) < Math.PI;
      if (!stance) { last[i] = null; continue; }
      const [forward, up] = ankleOf(body, s.legs[i].hip, s.legs[i].knee);
      assert.ok(Math.abs(up - body.ankleY) < 1e-6, `leg ${i} is ${(up - body.ankleY).toFixed(3)} m off the ground during stance`);
      const side = (i === 0 ? 1 : -1) * body.hipX;             // 0 是右腿，在 +x 一侧
      const wx = s.x + side * Math.cos(s.facing) + forward * Math.sin(s.facing);
      const wz = s.z - side * Math.sin(s.facing) + forward * Math.cos(s.facing);
      if (last[i]) {
        assert.ok(Math.hypot(wx - last[i][0], wz - last[i][1]) < 1e-6, `leg ${i} slides during stance`);
        checked++;
      }
      last[i] = [wx, wz];
    }
  }
  assert.ok(checked > 100, `only ${checked} stance frames checked`);
});

test('needle volleys aim at where the player really is, on cooldown', () => {
  const ai = make({ only: ['needles'] });
  // 玩家站在 10 m 高的坡上：瞄准要用真实高度
  const p = view(HOME.x + 30, HOME.z + 40, 10, () => 2);
  const shots = run(ai, 12, p).filter(e => e.type === 'needles');
  // 醒来 1.2 s，蓄力 0.6 s，之后每隔冷却 4 s 再来一轮
  assert.equal(shots.length, 3);
  [1.8, 6.4, 11.0].forEach((want, k) => assert.ok(Math.abs(shots[k].t - want) < .1, `volley ${k} fired at ${shots[k].t.toFixed(2)} s, expected ${want}`));
  for (const s of shots) assert.deepEqual([s.tx, s.ty, s.tz], [p.px, p.py + 1, p.pz]);
});

test('a body slam lands on the player and its shock ring hits only what is on the ground', () => {
  const px = HOME.x, pz = HOME.z + 50;
  const slam = air => {
    const ev = run(make({ only: ['hop'] }), 6, view(px, pz, air));
    const land = ev.find(e => e.type === 'hopLand');
    assert.ok(land, 'the boss never jumped');
    assert.ok(Math.hypot(land.x - px, land.z - pz) < 1, 'it did not land on the player');
    return hits(ev);
  };
  assert.deepEqual(slam(0), ['hop']);
  assert.deepEqual(slam(1.5), []);                  // 悬在空中：冲击环够不着
});

test('a stomp shock ring sweeps along the ground: standing players are hit, jumping or flying players are not', () => {
  const stomp = mode => {
    const ai = make({ only: ['stomp'] });
    const px = HOME.x, pz = HOME.z + 25;          // 离落脚点约 15 m：脚踩不到，只考验冲击环
    let since = null;
    const out = [];
    for (let t = 0; t < 6; t += 1 / 240) {
      const air = mode === 'stand' ? 0 : mode === 'fly' ? 30 : since === null ? 0 : Math.max(0, 6.4 * since - 9.5 * since * since);   // jump：看到踩下就起跳
      ai.step(1 / 240, view(px, pz, air));
      for (const e of ai.drain()) { if (e.type === 'stomp') since = 0; else if (e.type === 'hit') out.push(e.source); }
      if (since !== null) since += 1 / 240;
    }
    assert.ok(since !== null, 'the boss never stomped');
    return out;
  };
  assert.deepEqual(stomp('stand'), ['stomp']);
  assert.deepEqual(stomp('jump'), []);
  assert.deepEqual(stomp('fly'), []);
});

test('the swat only connects with a player hovering in front of the chest', () => {
  const swat = air => hits(run(make({ only: ['swat'] }), 5, view(HOME.x + 5, HOME.z + 22, air)));
  assert.deepEqual(swat(0), []);
  assert.deepEqual(swat(58), ['swat']);
  assert.deepEqual(swat(90), []);
});

test('the thrown hat flies at where the player stood and can be sidestepped', () => {
  const where = { x: HOME.x, z: HOME.z + 80, air: 1 };
  const staying = sidestep(make({ only: ['hat'] }), where, 'hatThrow', [0, 0], 12);
  assert.deepEqual(hits(staying), ['hat']);
  assert.ok(staying.some(e => e.type === 'hatHome'), 'the hat never came back');
  assert.deepEqual(hits(sidestep(make({ only: ['hat'] }), where, 'hatThrow', [8, 0], 12)), []);   // 横着跑开
});

test('enraged, the boss spins three needle rings and raises a thorn line that can be sidestepped', () => {
  const player = view(HOME.x + 60, HOME.z);
  const raging = only => { const ai = make({ only }); ai.damage(BOSS.hp * .5); return ai; };
  const waves = run(raging(['storm']), 6, player).filter(e => e.type === 'stormWave');
  assert.deepEqual(waves.map(e => e.wave), [0, 1, 2]);

  // 荆棘沿巢心指向玩家的直线破地：站着不动会挨扎，垂直于这条线跑开就没事
  const where = { x: HOME.x + 60, z: HOME.z, air: 0 };
  assert.deepEqual(hits(sidestep(raging(['thorns']), where, 'thorns', [0, 0], 7)), ['thorns']);
  assert.deepEqual(hits(sidestep(raging(['thorns']), where, 'thorns', [0, 12], 7)), []);
  // 没狂暴时用不出这两招
  assert.ok(!run(make({ only: ['storm', 'thorns'] }), 10, player).some(e => e.type === 'stormWave' || e.type === 'thorns'));
});

test('enrages once at 60% health, wilts at zero, regrows and settles back to sleep', () => {
  const ai = make(), s = ai.state;
  const far = view(HOME.x + 200, HOME.z);                     // 玩家在远处，Boss 不会自己醒
  run(ai, 1, far);
  assert.equal(s.mode, 'sleep');
  assert.equal(ai.damage(BOSS.hp * .4), true);                // 剩 720，正好到阈值
  assert.equal(s.mode, 'enrage');
  run(ai, BOSS.enrageTime + .1, far);
  assert.equal(s.enraged, true);
  assert.equal(s.mode, 'sleep');                              // 玩家太远：回巢（本来就在巢里）
  assert.equal(ai.damage(BOSS.hp), true);
  assert.equal(s.mode, 'wilt');
  assert.equal(ai.damage(10), false);                         // 枯萎后不再掉血
  run(ai, BOSS.respawn - 1, far, 1 / 10);
  assert.equal(s.mode, 'wilt');
  run(ai, 1.2, far, 1 / 10);
  assert.equal(s.mode, 'regrow');
  assert.equal(s.hp, BOSS.hp);
  assert.equal(s.enraged, false);
  run(ai, BOSS.regrowTime + .1, far);
  assert.equal(s.mode, 'sleep');                              // 倒在巢心：原地站起后接着睡
});

test('regrows where it fell and then walks home at full health', () => {
  const ai = make(), s = ai.state;
  const near = view(HOME.x + 80, HOME.z);
  run(ai, 14.5, near);                                        // 追到离玩家 14 m 处，离巢心 66 m
  const fellAt = Math.hypot(s.x - HOME.x, s.z - HOME.z);
  assert.ok(Math.abs(fellAt - 66) < 1 && s.mode === 'chase', `fell ${fellAt.toFixed(1)} m from home in ${s.mode}`);
  ai.damage(BOSS.hp);
  const away = view(HOME.x + 260, HOME.z);                    // 玩家走开，免得它一站起来又被叫醒
  run(ai, BOSS.respawn + BOSS.regrowTime + .1, away, 1 / 10);
  assert.equal(s.mode, 'return');
  run(ai, 20, away);
  assert.equal(s.mode, 'sleep');
  assert.ok(Math.hypot(s.x - HOME.x, s.z - HOME.z) < 2);
  assert.equal(s.hp, BOSS.hp);
});

test('gives up when the player gets away, never passes the leash, and does not march in place at its end', () => {
  const ai = make({ set: { leash: 40 } }), s = ai.state;
  let farthest = 0, marching = false;
  for (let n = 0; n < 14 * 60; n++) {
    ai.step(1 / 60, view(HOME.x, HOME.z + 80));
    ai.drain();
    farthest = Math.max(farthest, Math.hypot(s.x - HOME.x, s.z - HOME.z));
    if (n > 10 * 60 && s.moving) marching = true;
  }
  assert.ok(Math.abs(farthest - 40) < .5, `leash: reached ${farthest.toFixed(2)} m`);
  assert.equal(marching, false);
  const far = view(HOME.x, HOME.z + 260);                     // 玩家跑远
  run(ai, BOSS.giveUpAfter + .3, far);
  assert.equal(s.mode, 'return');
  run(ai, 20, far);
  assert.equal(s.mode, 'sleep');
  assert.equal(s.hp, BOSS.hp);
});

test('never steps off the land', () => {
  const island = (x, z) => Math.hypot(x - HOME.x, z - HOME.z) < 60 ? 2.5 : -Infinity;
  const ai = make(), s = ai.state;
  run(ai, 2, view(HOME.x, HOME.z + 50, 0, island));            // 先叫醒它
  assert.equal(s.mode, 'chase');
  run(ai, 12, { px: HOME.x, py: 2.5, pz: HOME.z + 120, groundY: island });   // 玩家站到「海」里
  assert.equal(s.y, 2.5);
  assert.ok(Math.hypot(s.x - HOME.x, s.z - HOME.z) > 59, 'it did not walk all the way to the shore');
  assert.equal(s.moving, false);
});

test('sleeps until the player comes within wake range, or shoots it', () => {
  const ai = make(), s = ai.state;
  run(ai, 3, view(HOME.x + BOSS.wakeRange + 5, HOME.z));
  assert.equal(s.mode, 'sleep');
  run(ai, .5, view(HOME.x + BOSS.wakeRange - 5, HOME.z));
  assert.equal(s.mode, 'wake');
  const other = make();
  run(other, 1, view(HOME.x + 300, HOME.z));
  other.damage(5);
  assert.equal(other.state.mode, 'wake');
});

test('when the player is downed the boss stops fighting, heals up and lets them be for a while', () => {
  const ai = make(), s = ai.state;
  const p = view(HOME.x + 12, HOME.z);
  assert.ok(run(ai, 2.5, p).some(e => e.type === 'wake'));
  ai.damage(500);
  ai.playerDown();
  assert.equal(s.mode, 'return');
  assert.equal(s.hp, BOSS.hp);
  assert.equal(s.enraged, false);
  assert.ok(!run(ai, BOSS.dormant - 1, p).some(e => e.type === 'wake'), 'woke up too early');
  assert.ok(run(ai, 3, p).some(e => e.type === 'wake'), 'never woke up again');
});

test('a hat in flight comes home when the boss wilts or the player is downed', () => {
  for (const end of [ai => ai.damage(BOSS.hp * 2), ai => ai.playerDown()]) {
    const ai = make({ only: ['hat'] }), s = ai.state;
    run(ai, 2, view(HOME.x, HOME.z + 95, 1));                  // 玩家在叫醒范围内：掷帽后帽子还要飞三秒多
    assert.equal(s.hatOut, true);
    end(ai);
    assert.equal(s.hatOut, false);
  }
});

test('frost slows the boss clock by one factor for everything', () => {
  const ai = make({ only: ['needles'] });
  ai.damage(1, 'slow');
  const first = run(ai, 5, view(HOME.x + 30, HOME.z + 40)).find(e => e.type === 'needles');
  // 醒来 1.2 s + 蓄力 0.6 s，整体按 slowFactor 放慢
  assert.ok(Math.abs(first.t - (BOSS.wakeTime + BOSS.needles.charge) / BOSS.slowFactor) < .1, `fired at ${first.t.toFixed(2)} s`);
});
