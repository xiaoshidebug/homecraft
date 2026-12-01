// 仙人掌先生的决策：纯状态机，不依赖 three 与 DOM，可在 node 里直接测试
// （tools/bossland-boss-ai.test.mjs）。
// 每帧调用一次 step(dt, view)。view = { px, py, pz, groundY(x, z) }：玩家的位置
// （py 是脚的世界高度）和地形高度函数。
// 这里只做决定和伤害判定。招式落地的瞬间把事件放进队列，由表现层
// （bossland-cactus.js）取出来播放动作、特效和音效。判定放在这一层，
// 「冲击环能不能打到跳起来的玩家」这类规则才能单测。
//
// 三条规则：
// - 一个动作一个状态，同一时间只有一个动作，每个状态都在 STATES 里有 update
// - 冷却只在出招时重置、每帧照常扣；动画用的 stateTime 也每帧照常走，
//   不受「玩家还在不在范围里」这类触发条件影响
// - 玩家的真实高度用 view.py，「离地」= py − groundY(px, pz)
import { BOSS } from './bossland-layout.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = t => t * t * (3 - 2 * t);

// 模型的关键尺寸（米）。表现层照它建模型，这里用它走路和做判定。
// 数字按 90 m 高写，其余高度按比例缩放。
// 腿是屈膝的 L 形：大腿向前下方伸出，小腿近乎竖直落地。站姿离腿的前伸极限
// 留着三米左右，走路时脚才够得着前方落点。
export function bodyOf(H) {
  const k = H / 90;
  const hipY = 13.5 * k, ankleY = 2.2 * k, kneeY = 9.5 * k, hipZ = 1.8 * k, kneeZ = 11.3 * k, ankleZ = 10.2 * k;
  return {
    H, k,
    trunkBottom: 10 * k, trunkTop: 77.4 * k, trunkR: 6.8 * k, trunkTopR: 5.8 * k,
    hipX: 5 * k, hipY, hipZ, kneeY, kneeZ, ankleY, ankleZ, toeZ: 14.4 * k, legR: 2.45 * k,
    thighLen: Math.hypot(kneeZ - hipZ, hipY - kneeY),
    shinLen: Math.hypot(ankleZ - kneeZ, kneeY - ankleY),
    thighRest: Math.atan2(kneeZ - hipZ, hipY - kneeY),      // 大腿相对竖直向下的前向角
    shinRest: Math.atan2(ankleZ - kneeZ, kneeY - ankleY),
    footForward: ankleZ,                                     // 站定时脚踝在躯干中轴前方这么远
    shoulderX: 4 * k, shoulderY: 54 * k, armR: 2.4 * k,
    mouthY: 57 * k, eyeY: 66 * k,
    chestY: 58 * k, chestHalf: 8 * k,                        // 对空拍击的高度带
    hatY: 81.5 * k,                                          // 帽子底面中心
  };
}

// 腿在矢状面内摆动：绕 x 轴的转角为正表示向后摆，膝盖在髋踝连线的前方。
// 给定脚踝相对髋的前向距离 f 和抬脚高度 lift，求髋、膝转角。
function solveLeg(body, f, lift) {
  const L1 = body.thighLen, L2 = body.shinLen;
  const dz = f, dy = -(body.hipY - body.ankleY) + lift;      // 髋指向踝
  const dist = clamp(Math.hypot(dz, dy), Math.abs(L1 - L2) + 1e-3, L1 + L2 - 1e-3);
  const psi = Math.atan2(dz, -dy);                            // 髋踝连线相对竖直向下的前向角
  const A = Math.acos(clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1));
  const B = Math.acos(clamp((L2 * L2 + dist * dist - L1 * L1) / (2 * L2 * dist), -1, 1));
  const thigh = psi + A, shin = psi - B;
  return { hip: body.thighRest - thigh, knee: thigh - shin - (body.thighRest - body.shinRest) };
}

// solveLeg 的正向验算：由髋、膝转角反推脚踝相对髋的前向距离和离地高度。
export function ankleOf(body, hip, knee) {
  const thigh = body.thighRest - hip, shin = body.shinRest - hip - knee;
  return [body.thighLen * Math.sin(thigh) + body.shinLen * Math.sin(shin),
    body.hipY - (body.thighLen * Math.cos(thigh) + body.shinLen * Math.cos(shin))];
}

const stepLength = (speed, k) => clamp(speed * .9, 4, 8) * k;   // 一步的长度

export function createBossAI({ cfg = BOSS, height = cfg.height, home = { x: 0, z: 0 } } = {}) {
  const body = bodyOf(height);
  // 每帧对外公开的状态快照；表现层照它摆姿势，测试照它断言。
  const state = {
    mode: 'sleep', stateTime: 0, time: 0, hp: cfg.hp, maxHp: cfg.hp, enraged: false,
    x: home.x, y: 0, z: home.z, facing: 0, moving: false, speed: 0, airborne: false,
    gait: 0, flash: 0, dormant: 0, hatOut: false,
    legs: [0, 1].map(() => ({ hip: 0, knee: 0, lift: 0 })),      // 0 右腿，1 左腿
    hatPos: [0, 0, 0], hopTo: [home.x, 0, home.z], thornDir: [0, 1], stompLeg: 0,
  };
  const cd = { needles: 0, hop: 0, stomp: 0, swat: 0, hat: 0, storm: 0, thorns: 0 };
  // 伤害判定用的常驻对象：冲击环、荆棘段、飞出的帽子。运行中不新建对象。
  const rings = Array.from({ length: 4 }, () => ({ on: false, x: 0, z: 0, maxR: 0, time: 0, age: 0, hit: false, source: '' }));
  const thorns = Array.from({ length: cfg.thorns.count }, () => ({ hit: false }));
  const hat = { on: false, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, left: 0, back: false, struck: false };
  const hop = { sx: 0, sy: 0, sz: 0, tx: 0, ty: 0, tz: 0, landed: false };
  const thorn = { x: 0, z: 0, dx: 0, dz: 1 };
  const struck = { stomp: false, swat: false };
  let stormWave = 0, stompSide = 1;
  let events = [], spare = [];
  let view = { px: home.x, py: 0, pz: home.z, groundY: () => 0 };
  let slow = 0, gone = 0, walkBlend = 0, gaitStep = stepLength(cfg.walkSpeed, body.k);
  const wasStance = [false, false];

  // ---------- 小工具 ----------
  const emit = (type, fields) => { events.push(fields ? { type, ...fields } : { type }); };
  const dist = () => Math.hypot(view.px - state.x, view.pz - state.z);
  const clearance = () => view.py - view.groundY(view.px, view.pz);          // 玩家的脚离地多高
  const ground = (x, z) => { const g = view.groundY(x, z); return Number.isFinite(g) ? g : state.y; };
  const speedNow = () => cfg.walkSpeed * (state.enraged ? cfg.enragedSpeed : 1);
  const cool = name => { cd[name] = cfg[name].cd * (state.enraged ? cfg.enragedCd : 1); };
  const ready = name => cd[name] <= 0;
  const playerFar = () => Math.hypot(view.px - home.x, view.pz - home.z) > cfg.giveUpRange;
  const hit = (source, x, z) => emit('hit', { source, x, z });
  // 躯干局部坐标（+z 是正面）转到世界
  const local = (lx, lz) => [state.x + lx * Math.cos(state.facing) + lz * Math.sin(state.facing),
    state.z - lx * Math.sin(state.facing) + lz * Math.cos(state.facing)];

  function go(mode) {
    const next = STATES[mode];
    if (!next) throw new Error(`Unknown boss state: ${mode}`);
    state.mode = mode; state.stateTime = 0; state.moving = false;
    next.enter?.();
  }
  function face(tx, tz, sdt, rate = 1) {
    state.facing += wrap(Math.atan2(tx - state.x, tz - state.z) - state.facing) * Math.min(1, sdt * cfg.turnRate * rate);
  }
  // 追击不出栓绳
  function leash(x, z) {
    const dx = x - home.x, dz = z - home.z, d = Math.hypot(dx, dz);
    return d > cfg.leash ? [home.x + dx / d * cfg.leash, home.z + dz / d * cfg.leash] : [x, z];
  }
  // 朝目标走一步，返回走完后离目标多远。方向差得多时先原地转向，差得少时边走边转（走弧线）。
  // 前面是海、或被栓绳拉住（实际位移为零）时不算在走，免得原地踏步。
  function walk(tx, tz, speed, sdt) {
    const d = Math.hypot(tx - state.x, tz - state.z);
    if (d < 1e-6) return 0;
    const off = Math.abs(wrap(Math.atan2(tx - state.x, tz - state.z) - state.facing));
    face(tx, tz, sdt, 2);
    if (off > .6) return d;
    const step = Math.min(d, speed * sdt);
    const [nx, nz] = leash(state.x + Math.sin(state.facing) * step, state.z + Math.cos(state.facing) * step);
    if (view.groundY(nx, nz) <= -1 || Math.hypot(nx - state.x, nz - state.z) < 1e-9) return d;
    state.x = nx; state.z = nz;
    state.moving = true; state.speed = speed;
    gaitStep = stepLength(speed, body.k);
    state.gait = (state.gait + sdt * Math.PI * speed / gaitStep) % TAU;
    return Math.hypot(tx - state.x, tz - state.z);
  }
  const inSwatZone = (d, rel) => {
    const bearing = Math.abs(wrap(Math.atan2(view.px - state.x, view.pz - state.z) - state.facing));
    return d <= cfg.swat.range && bearing <= 1.05 && rel >= body.chestY - body.chestHalf && rel <= body.chestY + body.chestHalf;
  };
  function dropActors() {
    for (const r of rings) r.on = false;
    if (hat.on) { hat.on = false; state.hatOut = false; emit('hatHome'); }
  }

  // ---------- 常驻的判定对象 ----------
  function ring(x, z, maxR, time, source) {
    const r = rings.find(r => !r.on) || rings[0];
    Object.assign(r, { on: true, x, z, maxR, time, age: 0, hit: false, source });
    emit('ring', { x, z, maxR, time, source });
  }
  // 冲击环沿地面向外扫：贴地的玩家被扫到就挨打，环扫过那一刻已经跳起或飞在空中的不受影响。
  function updateRings(sdt) {
    for (const r of rings) {
      if (!r.on) continue;
      r.age += sdt;
      if (r.age >= r.time) { r.on = false; continue; }
      const d = Math.hypot(view.px - r.x, view.pz - r.z), front = r.maxR * r.age / r.time;
      if (!r.hit && clearance() < cfg.jumpClear && Math.abs(d - front) <= 1.9) { r.hit = true; hit(r.source, r.x, r.z); }
    }
  }
  // 飞帽：从头顶沿直线飞向掷出瞬间玩家所在的位置，飞到射程或贴地后飞回头顶。一次最多扫中一下。
  function throwHat() {
    cool('hat');
    const d = Math.hypot(view.px - state.x, view.py + 1 - state.y - body.hatY, view.pz - state.z) || 1;
    Object.assign(hat, { on: true, x: state.x, y: state.y + body.hatY, z: state.z,
      dx: (view.px - state.x) / d, dy: (view.py + 1 - state.y - body.hatY) / d, dz: (view.pz - state.z) / d,
      left: cfg.hat.range, back: false, struck: false });
    state.hatOut = true;
    emit('hatThrow');
  }
  function updateHat(sdt) {
    if (!hat.on) return;
    const A = cfg.hat;
    if (!hat.back) {
      const step = Math.min(A.speed * sdt, hat.left);
      hat.x += hat.dx * step; hat.y += hat.dy * step; hat.z += hat.dz * step; hat.left -= step;
      if (hat.left <= 0 || hat.y < view.groundY(hat.x, hat.z) + .6) hat.back = true;
    } else {
      const hx = state.x - hat.x, hy = state.y + body.hatY - hat.y, hz = state.z - hat.z, d = Math.hypot(hx, hy, hz);
      const step = A.returnSpeed * sdt;
      if (d <= step) { hat.on = false; state.hatOut = false; emit('hatHome'); return; }
      hat.x += hx / d * step; hat.y += hy / d * step; hat.z += hz / d * step;
    }
    state.hatPos[0] = hat.x; state.hatPos[1] = hat.y; state.hatPos[2] = hat.z;
    if (!hat.struck && Math.hypot(view.px - hat.x, view.pz - hat.z) < A.hitRadius && Math.abs(hat.y - (view.py + 1)) < 5) {
      hat.struck = true;
      hit('hat', hat.x, hat.z);
    }
  }
  // 走路：两段腿的反向运动学。支撑期脚钉在地上，随身体前移向后收；摆动期屈膝抬起再落回前方。
  function updateLegs(sdt) {
    walkBlend += ((state.moving ? 1 : 0) - walkBlend) * Math.min(1, sdt * 8);
    const half = gaitStep / 2, f0 = body.footForward;
    for (let i = 0; i < 2; i++) {
      const phi = (state.gait + i * Math.PI) % TAU, stance = phi < Math.PI;
      const u = stance ? phi / Math.PI : (phi - Math.PI) / Math.PI;
      const f = stance ? f0 + half - 2 * half * u : f0 - half + 2 * half * smooth(u);
      const lift = stance ? 0 : body.legR * Math.sin(Math.PI * u);
      const pose = solveLeg(body, f0 + (f - f0) * walkBlend, lift * walkBlend);
      Object.assign(state.legs[i], pose, { lift: lift * walkBlend });
      if (stance && !wasStance[i] && walkBlend > .5) emit('step', { leg: i });   // 落脚
      wasStance[i] = stance;
    }
  }

  // ---------- 状态 ----------
  const STATES = {
    sleep: {
      update(sdt) {
        face(view.px, view.pz, sdt, .25);
        if (state.dormant > 0) state.dormant -= sdt;
        else if (dist() < cfg.wakeRange) go('wake');
      },
    },
    wake: {
      enter() { emit('wake'); cd.hop = Math.max(cd.hop, 1.2); },        // 先演完，再起跳
      update(sdt) { face(view.px, view.pz, sdt, 2); if (state.stateTime >= cfg.wakeTime) go('chase'); },
    },
    // 追击：边走边挑一招可用的事做。同一时间只做一个动作。
    chase: {
      update(sdt) {
        gone = playerFar() ? gone + sdt : 0;
        if (gone > cfg.giveUpAfter) return go('return');
        const d = dist(), rel = view.py - state.y;
        if (ready('swat') && inSwatZone(d, rel)) return go('swat');
        if (ready('hop') && d > cfg.hop.min && d <= cfg.hop.max) return go('hop');
        if (ready('stomp') && d <= cfg.stomp.range) return go('stomp');
        if (state.enraged && ready('thorns') && clearance() < cfg.jumpClear && d >= cfg.thorns.min && d <= cfg.thorns.max) return go('thorns');
        if (state.enraged && ready('storm') && d <= cfg.storm.range) return go('storm');
        if (ready('needles') && d <= cfg.needles.range) return go('needles');
        if (ready('hat') && d >= cfg.hat.min && !hat.on) throwHat();
        if (d > cfg.standOff) walk(view.px, view.pz, speedNow(), sdt);
        else face(view.px, view.pz, sdt);
      },
    },
    // 针叶：一边追一边蓄力，蓄满朝玩家喷一扇。
    needles: {
      update(sdt) {
        if (dist() > cfg.standOff) walk(view.px, view.pz, speedNow(), sdt);
        else face(view.px, view.pz, sdt);
        if (state.stateTime < cfg.needles.charge) return;
        cool('needles');
        emit('needles', { tx: view.px, ty: view.py + 1, tz: view.pz });
        go('chase');
      },
    },
    // 跳砸：下蹲 → 腾空砸向玩家此刻的站位 → 落地冲击环 → 硬直。
    hop: {
      enter() {
        const [tx, tz] = leash(view.px, view.pz);
        Object.assign(hop, { sx: state.x, sy: state.y, sz: state.z, tx, tz, ty: ground(tx, tz), landed: false });
        state.hopTo[0] = tx; state.hopTo[1] = hop.ty; state.hopTo[2] = tz;
        emit('hopStart', { x: tx, y: hop.ty, z: tz, radius: cfg.hop.radius });
      },
      update(sdt) {
        const t = state.stateTime, A = cfg.hop;
        if (t < A.crouch) { face(hop.tx, hop.tz, sdt, 3); return; }
        const k = Math.min(1, (t - A.crouch) / A.air);
        if (k < 1) {
          state.x = hop.sx + (hop.tx - hop.sx) * k; state.z = hop.sz + (hop.tz - hop.sz) * k;
          state.y = hop.sy + (hop.ty - hop.sy) * k + A.arc * 4 * k * (1 - k);
          state.airborne = true;
          return;
        }
        state.x = hop.tx; state.z = hop.tz; state.y = hop.ty;
        if (!hop.landed) { hop.landed = true; emit('hopLand', { x: hop.tx, y: hop.ty, z: hop.tz }); ring(hop.tx, hop.tz, A.radius, A.ringTime, 'hop'); }
        if (t >= A.crouch + A.air + A.recover) { cool('hop'); go('chase'); }
      },
    },
    // 跺地：抬起一只脚 → 踩下，以落脚点为中心扫出冲击环。
    stomp: {
      enter() { struck.stomp = false; stompSide = -stompSide; state.stompLeg = stompSide > 0 ? 0 : 1; },
      update(sdt) {
        const t = state.stateTime, A = cfg.stomp;
        face(view.px, view.pz, sdt, 2);
        if (!struck.stomp && t >= A.raise) {
          struck.stomp = true;
          const [fx, fz] = local(stompSide * body.hipX, body.footForward);
          emit('stomp', { x: fx, z: fz, leg: state.stompLeg });
          ring(fx, fz, A.radius, A.ringTime, 'stomp');
          if (Math.hypot(view.px - fx, view.pz - fz) < A.footRadius && clearance() < A.footRadius) hit('stomp', fx, fz);
        }
        if (t >= A.raise + A.recover) { cool('stomp'); go('chase'); }
      },
    },
    // 对空拍击：双臂抡向脸前，打悬停在胸口高度带的玩家。
    swat: {
      enter() { struck.swat = false; },
      update() {
        const t = state.stateTime, A = cfg.swat;
        if (!struck.swat && t >= A.windup) { struck.swat = true; emit('swat'); if (inSwatZone(dist(), view.py - state.y)) hit('swat', state.x, state.z); }
        if (t >= A.windup + A.recover) { cool('swat'); go('chase'); }
      },
    },
    // 针叶风暴（狂暴后）：原地自转，每隔一阵朝四面八方喷一圈，其中一发瞄准玩家。
    storm: {
      enter() { stormWave = 0; },
      update() {
        const t = state.stateTime - cfg.storm.windup, A = cfg.storm, w = Math.floor(t / A.interval);
        if (t >= 0 && w < A.waves && w >= stormWave) { stormWave = w + 1; emit('stormWave', { wave: w, tx: view.px, ty: view.py + 1, tz: view.pz }); }
        if (t >= A.waves * A.interval + .3) { cool('storm'); go('chase'); }
      },
    },
    // 荆棘（狂暴后）：举臂后荆棘沿锁定的直线依次破地，横移可以躲开。
    thorns: {
      enter() {
        const d = Math.max(dist(), 1e-3);
        thorn.x = state.x; thorn.z = state.z; thorn.dx = (view.px - state.x) / d; thorn.dz = (view.pz - state.z) / d;
        for (const t of thorns) t.hit = false;
        state.thornDir[0] = thorn.dx; state.thornDir[1] = thorn.dz;
        emit('thorns', { x: thorn.x, z: thorn.z, dx: thorn.dx, dz: thorn.dz });
      },
      update() {
        const t = state.stateTime, A = cfg.thorns;
        for (let k = 0; k < thorns.length; k++) {
          const age = t - A.windup - k * A.delay;              // 第 k 段破地后的时间
          if (age < 0 || age > .3 || thorns[k].hit) continue;
          const sx = thorn.x + thorn.dx * (A.start + k * A.spacing), sz = thorn.z + thorn.dz * (A.start + k * A.spacing);
          if (Math.hypot(view.px - sx, view.pz - sz) < A.radius && clearance() < 12) { thorns[k].hit = true; hit('thorns', sx, sz); }
        }
        if (t >= A.windup + thorns.length * A.delay + A.life + A.recover) { cool('thorns'); go('chase'); }
      },
    },
    // 收手回巢：路上回血，到家满血睡着。倒下的喘息期（dormant）内不重新开打。
    return: {
      enter() { gone = 0; emit('return'); },
      update(sdt) {
        if (state.dormant > 0) state.dormant -= sdt;
        else if (dist() < cfg.wakeRange * .7) return go('wake');       // 玩家又凑上来了
        state.hp = Math.min(state.maxHp, state.hp + state.maxHp * sdt / 8);
        if (walk(home.x, home.z, speedNow(), sdt) < 2) { state.hp = state.maxHp; go('sleep'); }
      },
    },
    enrage: {
      enter() { state.enraged = true; emit('enrage'); },
      update() { if (state.stateTime >= cfg.enrageTime) go(playerFar() ? 'return' : 'chase'); },
    },
    wilt: {
      enter() { slow = 0; dropActors(); emit('wilt'); },
      update() { if (state.stateTime >= cfg.respawn) go('regrow'); },
    },
    regrow: {
      enter() { state.hp = state.maxHp; state.enraged = false; emit('regrow'); },
      update() {
        if (state.stateTime >= cfg.regrowTime) go(Math.hypot(state.x - home.x, state.z - home.z) < 2 ? 'sleep' : 'return');
      },
    },
  };

  // ---------- 对外 ----------
  // 推进一帧，返回 state。dt 是真实秒数；被冰霜减速时内部时间按 slowFactor 放慢。
  function step(dt, v) {
    view = v;
    const sdt = dt * (slow > 0 ? cfg.slowFactor : 1);
    state.time += dt; state.stateTime += sdt; state.flash = Math.max(0, state.flash - dt);
    if (slow > 0) slow -= dt;
    for (const k in cd) if (cd[k] > 0) cd[k] = Math.max(0, cd[k] - sdt);
    state.moving = false; state.speed = 0; state.airborne = false;
    STATES[state.mode].update(sdt);
    updateRings(sdt);
    updateHat(sdt);
    updateLegs(sdt);
    if (!state.airborne) state.y = ground(state.x, state.z);
    return state;
  }
  // 受到伤害。kind 为 'slow' 表示冰霜。枯萎和重生期间不掉血。
  function damage(amount, kind = 'hit') {
    if (state.mode === 'wilt' || state.mode === 'regrow') return false;
    state.hp = Math.max(0, state.hp - amount);
    state.flash = .18;
    if (kind === 'slow') slow = cfg.slowTime;
    if (state.hp <= 0) go('wilt');
    else if (!state.enraged && state.hp <= state.maxHp * cfg.enrageAt) go('enrage');
    else if (state.mode === 'sleep') go('wake');
    return true;
  }
  // 玩家倒下：Boss 收手回巢并满血，一段时间内不主动醒。
  function playerDown() {
    dropActors();
    state.dormant = cfg.dormant;
    state.hp = state.maxHp; state.enraged = false;
    gone = 0; slow = 0;
    for (const k in cd) cd[k] = 0;
    if (state.mode !== 'wilt' && state.mode !== 'regrow') go('return');
  }
  // 取走自上次以来积压的事件，表现层逐个处理。
  function drain() {
    const out = events;
    events = spare; spare = out;
    events.length = 0;
    return out;
  }

  return { cfg, body, home, state, cooldowns: cd, step, damage, playerDown, drain };
}
