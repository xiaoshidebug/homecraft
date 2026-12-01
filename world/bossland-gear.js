// 装备与战斗系统：拾取 → HUD → 开火 → 弹道 → 伤害结算，外加落海救援。
// 引擎没有战斗概念，这里全部自建，遵守性能预算：
// - 弹药与打击火花共用一个 InstancedMesh 池（单元盒体 + 实例颜色/矩阵），每帧零对象分配
// - 桌面端在 window 捕获阶段接管主键点按（早于引擎的 canvas 监听）：持枪时点按 = 开火，
//   拖拽仍交给引擎转视角；收枪后完全不干预，点按恢复为走路
// - 移动端点地走路不受影响，开火走右下角 FIRE 按钮
// - HUD 为固定层 DOM：武器栏（点击/Q 键循环，含收枪）/ 心血 / 准星 / 提示条 / 受击红闪
import * as THREE from 'three';
import { canvasTexture } from '@engine/world/textures.js';
import { WEAPONS, GEAR, TARGETS, PLAYER_HP, PICKUP_RADIUS, RESCUE_Y, RESCUE_POINTS, STORAGE_KEY } from './bossland-layout.js';

const ARMS = [...WEAPONS, GEAR[0]];   // 可循环的武器（十枪 + 魔导杖）
const POOL = 96;                       // 弹药 + 火花共用池容量
const TARGET_HP = TARGETS.hp, TARGET_RESPAWN = TARGETS.respawn;
const BEAM_SOUND = new Set(['sniper', 'rpg', 'plasma', 'tesla', 'tank']);

const NDC = new THREE.Vector2(), RAY = new THREE.Raycaster();
const V = new THREE.Vector3(), V2 = new THREE.Vector3(), V3 = new THREE.Vector3(), V4 = new THREE.Vector3(), V5 = new THREE.Vector3();
const M = new THREE.Matrix4(), S = new THREE.Vector3(), T = new THREE.Vector3();
const IDENTITY = new THREE.Quaternion();
const WHITE = new THREE.Color(0xffffff), RED = new THREE.Color(0xff7a6b), tmpColor = new THREE.Color();

export function createGear({ stage, world, player, avatar, sound, pickups, targets, heightAt, hitSolid }) {
  const canvas = stage.renderer.domElement, camera = stage.camera;
  const lang = document.documentElement.lang || 'en';
  const zh = () => /^zh/i.test(lang);

  // ---------- 存档：拥有过的装备（URL 带 ?reset 清空） ----------
  let saved = {};
  try {
    if (new URLSearchParams(location.search).has('reset')) localStorage.removeItem(STORAGE_KEY);
    else saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch { saved = {}; }
  const owned = new Set(saved.owned || []);
  const save = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ owned: [...owned] })); } catch { } };
  const ownedArms = () => ARMS.filter(a => owned.has(a.id));

  // ---------- 状态 ----------
  let armed = null, cdT = 0, hp = PLAYER_HP, invuln = 0, rescueT = 0;
  let deadT = 0;                                          // >0：倒地黑屏，归零后原地满血复活
  const damageables = [];   // { x, y, z, r, hurt(dmg, kind), alive?() } — 练习靶与 Boss 的命中体都在这里

  // ---------- HUD ----------
  const hud = document.createElement('div');
  hud.id = 'bx-hud';
  hud.innerHTML = `
    <style>
      #bx-hud { position: fixed; inset: 0; pointer-events: none; z-index: 40; display: none;
        font: 12px/1.4 ui-monospace, Menlo, monospace; user-select: none; -webkit-user-select: none; }
      body.bx-on #bx-hud { display: block; }
      #bx-cross { position: absolute; left: 50%; top: 50%; width: 16px; height: 16px;
        transform: translate(-50%, -50%); display: none; }
      body.bx-armed #bx-cross { display: block; }
      #bx-cross i { position: absolute; background: #f2ead7; box-shadow: 0 0 0 1px rgba(0,0,0,.6); }
      #bx-cross i:nth-child(1) { left: 7px; top: 0; width: 2px; height: 5px; }
      #bx-cross i:nth-child(2) { left: 7px; bottom: 0; width: 2px; height: 5px; }
      #bx-cross i:nth-child(3) { top: 7px; left: 0; height: 2px; width: 5px; }
      #bx-cross i:nth-child(4) { top: 7px; right: 0; height: 2px; width: 5px; }
      #bx-chip { position: absolute; left: 14px; bottom: 234px; pointer-events: auto; cursor: pointer;
        background: rgba(24,24,28,.72); color: #f2ead7; border: 2px solid #c6c6c6; padding: 6px 10px; }
      #bx-chip b { color: #ffd27f; }
      #bx-hearts { position: absolute; left: 15px; bottom: 206px; font-size: 15px; letter-spacing: 3px;
        color: #ff5a4e; text-shadow: 0 2px 0 rgba(0,0,0,.55); }
      #bx-fire { position: absolute; right: 20px; bottom: 96px; pointer-events: auto; display: none;
        width: 76px; height: 76px; border-radius: 50%; border: 2px solid #c6c6c6;
        background: rgba(210,60,60,.55); color: #fff; font: bold 13px ui-monospace, monospace; }
      @media (pointer: coarse) { body.bx-on #bx-fire { display: block; } }
      #bx-toasts { position: absolute; top: 68px; left: 50%; transform: translateX(-50%);
        display: flex; flex-direction: column; gap: 6px; align-items: center; }
      #bx-toasts div { background: rgba(24,24,28,.8); color: #f2ead7; border: 2px solid #c6c6c6;
        padding: 5px 12px; white-space: nowrap; animation: bxToast 2.8s forwards; }
      @keyframes bxToast { 0% { opacity: 0; transform: translateY(-6px); } 12% { opacity: 1; transform: none; }
        78% { opacity: 1; } 100% { opacity: 0; } }
      #bx-flash { position: absolute; inset: 0; background: #d23c3c; opacity: 0; }
      #bx-fade { position: fixed; inset: 0; background: #000; opacity: 0; pointer-events: none; z-index: 60; }
    </style>
    <div id="bx-cross"><i></i><i></i><i></i><i></i></div>
    <div id="bx-hearts"></div>
    <div id="bx-chip"></div>
    <button id="bx-fire" type="button">开火<br>FIRE</button>
    <div id="bx-toasts"></div>
    <div id="bx-flash"></div>
    <div id="bx-fade"></div>`;
  document.body.appendChild(hud);
  // HUD 只在拿到装备后才出现（不影响未玩到这里的访客）
  const hudOn = () => document.body.classList.toggle('bx-on', owned.size > 0);
  hudOn();
  const $ = id => hud.querySelector(id);
  const chipEl = $('#bx-chip'), heartsEl = $('#bx-hearts'), toastsEl = $('#bx-toasts'), flashEl = $('#bx-flash'), fadeEl = $('#bx-fade');

  const chip = () => {
    chipEl.innerHTML = armed
      ? `<b>${armed.name}</b> · ${armed.en} <span style="opacity:.7">▸ Q</span>`
      : `<span style="opacity:.85">${zh() ? '徒手' : 'Unarmed'}</span> <span style="opacity:.7">▸ Q</span>`;
    document.body.classList.toggle('bx-armed', !!armed);
  };
  const hearts = () => { heartsEl.textContent = '♥'.repeat(hp) + '·'.repeat(PLAYER_HP - hp); };
  function toast(text) {
    const el = document.createElement('div');
    el.textContent = text;
    toastsEl.appendChild(el);
    setTimeout(() => el.remove(), 2800);
    while (toastsEl.children.length > 3) toastsEl.firstChild.remove();
  }

  // ---------- 拾取光珠：一个 InstancedMesh，靠近即拾取 ----------
  const orbMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(.32, .32, .32),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
    pickups.length);
  orbMesh.frustumCulled = true;
  const orbState = pickups.map((p, k) => {
    const item = [...WEAPONS, ...GEAR].find(g => g.id === p.id);
    orbMesh.setColorAt(k, new THREE.Color(item?.color ?? 0xffffff));
    // 已拥有的直接收起（缩放为 0），未拥有的浮在架子上方
    M.compose(T.set(p.x, p.y, p.z), IDENTITY, S.setScalar(owned.has(p.id) ? 0 : 1));
    orbMesh.setMatrixAt(k, M);
    return { p, taken: owned.has(p.id), phase: k * 1.7 };
  });
  orbMesh.instanceMatrix.needsUpdate = true;
  stage.scene.add(orbMesh);

  function tryPickups() {
    for (const o of orbState) {
      if (o.taken) continue;
      const dx = player.pos.x - o.p.x, dz = player.pos.z - o.p.z;
      if (dx * dx + dz * dz > PICKUP_RADIUS * PICKUP_RADIUS) continue;
      o.taken = true;
      owned.add(o.p.id);
      save();
      hudOn();
      const item = [...WEAPONS, ...GEAR].find(g => g.id === o.p.id);
      if (item?.kind === 'weapon' && !armed) { armed = item; chip(); }
      toast(zh() ? `获得 ${item.name} · ${item.en}` : `Acquired ${item.en} · ${item.name}`);
      sound.play('vane');
      M.compose(T.set(o.p.x, o.p.y, o.p.z), IDENTITY, S.setScalar(0));
      orbMesh.setMatrixAt(orbState.indexOf(o), M);
      orbMesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ---------- 切换武器（Q 键 / 点武器栏）：武器循环里含一档收枪 ----------
  function cycle() {
    const list = ownedArms();
    if (!list.length) { toast(zh() ? '先去军火库取装备' : 'Visit the arsenal first'); return; }
    const i = armed ? list.indexOf(armed) : -1;
    armed = i + 1 < list.length ? list[i + 1] : null;   // 循环末尾收枪
    chip();
    sound.play('click');
  }

  // ---------- 练习靶：一个 InstancedMesh 靶盘，可击碎重生 ----------
  const ringTex = canvasTexture(32, 32, ctx => {
    ctx.fillStyle = '#f1ece0'; ctx.fillRect(0, 0, 32, 32);
    ctx.fillStyle = '#d23c3c'; ctx.beginPath(); ctx.arc(16, 16, 15, 0, 7); ctx.fill();
    ctx.fillStyle = '#f1ece0'; ctx.beginPath(); ctx.arc(16, 16, 10, 0, 7); ctx.fill();
    ctx.fillStyle = '#d23c3c'; ctx.beginPath(); ctx.arc(16, 16, 5, 0, 7); ctx.fill();
  });
  const targetMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 1.2, .12),
    new THREE.MeshLambertMaterial({ map: ringTex }), targets.length);
  targetMesh.frustumCulled = true;
  stage.scene.add(targetMesh);
  const targetState = targets.map((p, k) => {
    const st = { p, hp: TARGET_HP, down: 0, flash: 0 };
    damageables.push({
      x: p.x, y: p.y, z: p.z, r: 1,
      alive: () => st.hp > 0,
      hurt: (dmg) => {
        st.hp -= dmg;
        st.flash = .12;
        if (st.hp <= 0) { st.down = TARGET_RESPAWN; burst(p.x, p.y, p.z, 0xe0cfa2, 10); }
      },
      state: st,
    });
    return st;
  });
  function renderTargets() {
    for (let k = 0; k < targetState.length; k++) {
      const st = targetState[k], up = st.hp > 0;
      const s = up ? (st.flash > 0 ? 1.15 : 1) : 0;
      M.compose(T.set(st.p.x, st.p.y, st.p.z), IDENTITY, S.set(s, s, s));
      targetMesh.setMatrixAt(k, M);
      targetMesh.setColorAt(k, st.flash > 0 ? RED : WHITE);
    }
    targetMesh.instanceMatrix.needsUpdate = true;
    if (targetMesh.instanceColor) targetMesh.instanceColor.needsUpdate = true;
  }
  renderTargets();

  // ---------- 弹药池（子弹 + 火花）：单元盒体实例，预分配零每帧分配 ----------
  const poolMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ color: 0xffffff }), POOL);
  poolMesh.frustumCulled = false;
  poolMesh.visible = false;
  for (let k = 0; k < POOL; k++) poolMesh.setColorAt(k, WHITE);
  stage.scene.add(poolMesh);
  const debug = { spawns: 0, explodes: 0, lastBlast: null, lastSpawn: null };   // ?debug 排查用
  const items = Array.from({ length: POOL }, () => ({
    kind: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0,
    size: .1, dmg: 0, aoe: 0, homing: 0, slow: 0, chain: 0, grav: 0, color: new THREE.Color(),
  }));
  let n = 0;   // 活跃数（死亡项用末尾活跃项交换移除）

  function spawn(kind, x, y, z, vx, vy, vz, o) {
    if (n >= POOL) return;
    debug.spawns++;
    const it = items[n++];
    it.kind = kind;
    it.pos.set(x, y, z);
    it.vel.set(vx, vy, vz);
    it.life = o.life ?? (kind === 0 ? .5 + Math.random() * .3 : 3);
    it.size = o.size ?? .1;
    it.dmg = o.dmg ?? 0;
    it.aoe = o.aoe ?? 0;
    it.homing = o.homing ?? 0;
    it.slow = o.slow ?? 0;
    it.chain = o.chain ?? 0;
    it.grav = kind === 0 ? 14 : (o.grav ?? 0);
    it.hostile = !!o.hostile;                              // 敌方弹：会打到玩家
    it.color.copy(o.color ?? WHITE);
  }
  const burst = (x, y, z, hex, count = 8, power = 7) => {
    const color = tmpColor.set(hex);
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * power;
      spawn(0, x, y, z, Math.cos(a) * r, (Math.random() - .2) * power, Math.sin(a) * r, { color, size: .09 + Math.random() * .1 });
    }
  };
  // 爆炸。hostile 时打到的是玩家（直击要求玩家贴地：跳起或飞行都躲得开）。
  function explode(x, y, z, r, dmg, hex, hostile = false) {
    debug.explodes++;
    debug.lastBlast = [Math.round(x), Math.round(y), Math.round(z), r, hostile];
    burst(x, y, z, hex, 14, 10);
    sound.play('thunder', .5);
    if (!hostile) {
      for (const t of damageables) {
        if (!(t.alive?.() ?? true)) continue;
        const dx = t.x - x, dy = t.y - y, dz = t.z - z;
        if (dx * dx + dy * dy + dz * dz <= r * r) t.hurt(dmg, 'aoe');
      }
      return;
    }
    const dx = player.pos.x - x, dz = player.pos.z - z;
    if (dx * dx + dz * dz <= r * r && Math.abs(player.y + 1 - y) <= r) hurtPlayer(dmg || 1, x, z);
  }

  function damageHit(t, it) {
    t.hurt(it.dmg, it.slow ? 'slow' : 'hit');
    if (it.chain > 0) {
      // 闪电链：跳向最近的下一个目标
      let best = null, bestD = 144;
      for (const o of damageables) {
        if (o === t || !(o.alive?.() ?? true) || o.chained) continue;
        const d = (o.x - t.x) ** 2 + (o.y - t.y) ** 2 + (o.z - t.z) ** 2;
        if (d < bestD) { bestD = d; best = o; }
      }
      if (best) { best.chained = true; best.hurt(it.dmg, 'chain'); burst(best.x, best.y, best.z, 0xd9c3ff, 6, 5); }
      for (const o of damageables) o.chained = false;
    }
    if (it.aoe > 0) explode(it.pos.x, it.pos.y, it.pos.z, it.aoe, Math.round(it.dmg * .6), 0xff8a5a);
    else burst(it.pos.x, it.pos.y, it.pos.z, 0xffd27f, 6, 5);
  }

  function stepItems(dt) {
    for (let k = 0; k < n; k++) {
      const it = items[k];
      it.life -= dt;
      it.vel.y -= it.grav * dt;
      if (it.homing > 0) {
        // 追踪：转向最近的目标
        let best = null, bestD = 2500;
        for (const t of damageables) {
          if (!(t.alive?.() ?? true)) continue;
          const d = (t.x - it.pos.x) ** 2 + (t.y - it.pos.y) ** 2 + (t.z - it.pos.z) ** 2;
          if (d < bestD) { bestD = d; best = t; }
        }
        if (best) {
          V.set(best.x - it.pos.x, best.y - it.pos.y, best.z - it.pos.z).normalize().multiplyScalar(it.vel.length());
          it.vel.lerp(V, Math.min(1, it.homing * dt));
        }
      }
      // 分步推进，避免高速弹穿目标
      const speed = it.vel.length(), steps = Math.min(6, Math.max(1, Math.ceil(speed * dt)));
      const sx = it.vel.x * dt / steps, sy = it.vel.y * dt / steps, sz = it.vel.z * dt / steps;
      let dead = it.life <= 0;
      for (let s = 0; s < steps && !dead; s++) {
        it.pos.x += sx; it.pos.y += sy; it.pos.z += sz;
      for (const t of damageables) {
        if (it.kind !== 1 || it.hostile || !(t.alive?.() ?? true)) continue;   // 敌方弹不参与命中体判定
        const dx = t.x - it.pos.x, dy = t.y - it.pos.y, dz = t.z - it.pos.z;
        const rr = t.r + it.size;
        if (dx * dx + dy * dy + dz * dz <= rr * rr) {
          damageHit(t, it);
          dead = true;
          break;
        }
      }
        if (!dead && it.kind === 1) {
          // 敌方弹打到玩家的身体（脚 y 到头顶 1.8 m 的胶囊）
          if (it.hostile) {
            const dx = it.pos.x - player.pos.x, dz = it.pos.z - player.pos.z, dy = it.pos.y - (player.y + .9);
            if (dx * dx + dz * dz < 1.44 && Math.abs(dy) < 1.9) {
              burst(it.pos.x, it.pos.y, it.pos.z, it.color, 8, 6);
              hurtPlayer(it.dmg || 1, it.pos.x, it.pos.z);
              dead = true;
            }
          }
          if (!dead) {
            const ground = heightAt(it.pos.x, it.pos.z);
            if ((ground > -Infinity && it.pos.y <= ground + .15) ||
              world.grid.type(Math.floor(it.pos.x), Math.floor(it.pos.y), Math.floor(it.pos.z)) ||
              hitSolid(it.pos.x, it.pos.y, it.pos.z)) {
              if (it.aoe > 0) explode(it.pos.x, it.pos.y, it.pos.z, it.aoe, Math.round(it.dmg * .6), 0xff8a5a, it.hostile);
              else burst(it.pos.x, it.pos.y, it.pos.z, 0xe0cfa2, 6, 5);
              dead = true;
            }
          }
        }
      }
      if (dead) {
        const last = items[--n];
        items[n] = it; items[k] = last; k--;
      }
    }
  }

  function renderItems(elapsed) {
    poolMesh.visible = n > 0;
    if (!poolMesh.visible) return;
    for (let k = 0; k < n; k++) {
      const it = items[k];
      const s = it.kind === 0 ? it.size * Math.max(.2, Math.min(1, it.life * 3)) : it.size;
      M.compose(T.copy(it.pos), IDENTITY, S.setScalar(s));
      poolMesh.setMatrixAt(k, M);
      poolMesh.setColorAt(k, it.color);
    }
    poolMesh.count = n;
    poolMesh.instanceMatrix.needsUpdate = true;
    poolMesh.instanceColor.needsUpdate = true;
  }

  // ---------- 开火 ----------
  const aim = { point: new THREE.Vector3(), target: null };
  function aimAt() {
    NDC.set(0, 0);
    RAY.setFromCamera(NDC, camera);
    const o = RAY.ray.origin, d = RAY.ray.direction;
    let bestT = 420;
    aim.target = null;
    for (const t of damageables) {
      if (!(t.alive?.() ?? true)) continue;
      V.set(t.x - o.x, t.y - o.y, t.z - o.z);
      const proj = V.dot(d);
      if (proj <= 0) continue;
      const perp2 = V.lengthSq() - proj * proj, rr = t.r + .4;
      if (perp2 > rr * rr) continue;
      const hit = proj - Math.sqrt(rr * rr - perp2);
      if (hit < bestT) { bestT = hit; aim.target = t; }
    }
    const isle = world.ground.pick(RAY.ray);
    if (isle && isle.t < bestT) { bestT = isle.t; aim.target = null; }
    const block = world.grid.raycast(o, d, 160, () => true);
    if (block && block.t < bestT) { bestT = block.t; aim.target = null; }
    aim.point.copy(o).addScaledVector(d, bestT);
    return aim;
  }

  function fireSpec(spec, origin, dir) {
    // spec.absolute：dir 已是完整速度向量（Boss 的弹道解算弹），不再归一化乘 speed
    const pellets = spec.pellets ?? 1;
    for (let k = 0; k < pellets; k++) {
      if (spec.absolute) {
        spawn(1, origin.x, origin.y, origin.z, dir.x * spec.speed, dir.y * spec.speed, dir.z * spec.speed, spec);
        continue;
      }
      const spread = (spec.spread ?? 0) * (pellets > 1 ? Math.random() : .4 * Math.random());
      const a = Math.random() * Math.PI * 2;
      V4.copy(dir).addScaledVector(V5.set(-dir.z, 0, dir.x).normalize(), Math.cos(a) * spread)
        .addScaledVector(V3.set(0, 1, 0), Math.sin(a) * spread).normalize();
      spawn(1, origin.x, origin.y, origin.z, V4.x * spec.speed, V4.y * spec.speed, V4.z * spec.speed, spec);
    }
    sound.play(BEAM_SOUND.has(spec.id) ? 'web' : 'click');
  }

  function fire() {
    if (!armed || cdT > 0) return;
    cdT = armed.cd;
    aimAt();
    avatar.hand.getWorldPosition(V);
    V2.copy(aim.point).sub(V).normalize();
    fireSpec(armed, V, V2);
  }

  // ---------- 玩家受击 / 倒地 ----------
  function hurtPlayer(dmg, fromX, fromZ) {
    if (invuln > 0 || hp <= 0 || deadT > 0) return;
    hp = Math.max(0, hp - dmg);
    invuln = 1;
    hearts();
    flashEl.style.transition = 'none';
    flashEl.style.opacity = .38;
    requestAnimationFrame(() => { flashEl.style.transition = 'opacity .5s'; flashEl.style.opacity = 0; });
    sound.play('thunder', .3);
    if (fromX !== undefined) {
      // 击退：只推 x/z（y 由引擎地面系统管理）
      const dx = player.pos.x - fromX, dz = player.pos.z - fromZ, d = Math.hypot(dx, dz) || 1;
      player.pos.x += dx / d * 2.4;
      player.pos.z += dz / d * 2.4;
    }
    if (hp <= 0) {
      // 倒地：黑屏 1 秒后原地满血复活，Boss 收手回巢重置
      hp = 0;
      hearts();
      deadT = 1;
      fadeEl.style.transition = 'opacity .15s';
      fadeEl.style.opacity = 1;
      toast(zh() ? '眼前一黑……' : 'Everything goes dark…');
      for (const fn of combat.onPlayerDown) fn();
    }
  }
  hearts();
  chip();

  // ---------- 飞行装备外观：扫把垫脚 / 背包负背（可见性按状态切换） ----------
  const broom = new THREE.Group();
  broom.add(new THREE.Mesh(new THREE.BoxGeometry(.1, .1, 1.5), new THREE.MeshLambertMaterial({ color: 0x6b4a2a })));
  const straw = new THREE.Mesh(new THREE.BoxGeometry(.34, .2, .5), new THREE.MeshLambertMaterial({ color: 0xc9a06a }));
  straw.position.set(0, -.02, -.9);
  broom.add(straw);
  broom.position.set(0, .12, 0);
  broom.visible = false;
  const pack = new THREE.Group();
  for (const side of [-1, 1]) {
    const tank = new THREE.Mesh(new THREE.BoxGeometry(.24, .7, .26), new THREE.MeshLambertMaterial({ color: 0x3d4046 }));
    tank.position.set(side * .17, 1.15, -.28);
    pack.add(tank);
  }
  pack.visible = false;
  avatar.root.add(broom, pack);

  // ---------- 输入：持枪时桌面主键点按 = 开火（window 捕获，早于引擎） ----------
  let press = null, holdFire = false;
  const blocked = () => {
    const panel = document.querySelector('#panel');
    return (panel && panel.open) || document.body.classList.contains('bx-blocked');
  };
  window.addEventListener('pointerdown', e => {
    if (e.target !== canvas || e.pointerType !== 'mouse' || e.button !== 0 || !armed || blocked()) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
  }, true);
  window.addEventListener('pointermove', e => {
    if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 5) press.moved = true;
  }, true);
  window.addEventListener('pointerup', e => {
    if (!press || e.pointerId !== press.id) return;
    const held = performance.now() - press.t;
    holdFire = false;
    if (!press.moved) {
      e.stopPropagation();
      e.preventDefault();
      fire();
      holdFire = held > 350;   // 按住连发（步枪/加特林）
    }
    press = null;
  }, true);
  window.addEventListener('keydown', e => {
    if (blocked() || e.repeat) return;
    if (e.key === 'q' || e.key === 'Q') cycle();
  });
  const fireBtn = $('#bx-fire');
  fireBtn.addEventListener('pointerdown', e => { e.stopPropagation(); holdFire = true; });
  fireBtn.addEventListener('pointerup', () => { holdFire = false; fire(); });
  fireBtn.addEventListener('pointerleave', () => { holdFire = false; });
  chipEl.addEventListener('click', cycle);

  // ---------- 落海救援 ----------
  function rescue() {
    let best = null, bestD = Infinity;
    for (const p of RESCUE_POINTS) {
      const d = (p.x - player.pos.x) ** 2 + (p.z - player.pos.z) ** 2;
      if (d < bestD) { bestD = d; best = p; }
    }
    rescueT = 3;
    toast(zh() ? '一阵海风把你送回了岸边' : 'A sea breeze carries you back to shore');
    sound.play('splash');
    player.flyTo(best.x, best.z);
  }

  // ---------- 每帧 ----------
  function update(dt, elapsed) {
    cdT -= dt;
    invuln -= dt;
    rescueT -= dt;
    // 倒地黑屏结束后原地满血复活（不挪位置，Boss 自己收手回巢）
    if (deadT > 0) {
      deadT -= dt;
      if (deadT <= 0) {
        hp = PLAYER_HP;
        hearts();
        fadeEl.style.transition = 'opacity .6s';
        fadeEl.style.opacity = 0;
        toast(zh() ? '你缓过神来，装备仍在' : 'You come to, gear intact');
      }
    }
    if (holdFire) fire();
    tryPickups();
    // 拾取光珠浮动（只在有人附近时更新，省帧）
    let near = false;
    for (const o of orbState) {
      if (o.taken) continue;
      const dx = player.pos.x - o.p.x, dz = player.pos.z - o.p.z;
      if (dx * dx + dz * dz < 90 * 90) {
        near = true;
        M.compose(T.set(o.p.x, o.p.y + Math.sin(elapsed * 2 + o.phase) * .15, o.p.z), IDENTITY, S.setScalar(1));
        orbMesh.setMatrixAt(orbState.indexOf(o), M);
      }
    }
    if (near) orbMesh.instanceMatrix.needsUpdate = true;
    // 练习靶：闪白衰减与重生
    let targetsDirty = false;
    for (const st of targetState) {
      if (st.flash > 0) { st.flash -= dt; targetsDirty = true; }
      if (st.hp <= 0) {
        st.down -= dt;
        if (st.down <= 0) { st.hp = TARGET_HP; targetsDirty = true; toast(zh() ? '练习靶已重置' : 'Target reset'); }
      }
    }
    if (targetsDirty) renderTargets();
    // 飞行装备外观
    broom.visible = !!player.flying && owned.has('broom');
    pack.visible = !!player.flying && owned.has('jetpack');
    stepItems(dt);
    renderItems(elapsed);
    // 落海：下坠超出海面就救援
    if (rescueT <= 0 && !player.flying && player.mode === 'air' && player.pos.y < RESCUE_Y) rescue();
  }

  // Boss 用的战斗接口：显式传参，不再依赖挂包或 absolute 标志。
  //   shoot(origin, velocity, spec)  敌方弹（spec.hostile = true 时能打到玩家）
  //   blast(x, y, z, radius, source) 纯表现爆炸：尘土 + 音效，不参与判定
  const blast = (x, y, z, radius) => {
    burst(x, y, z, 0xb08a5a, 18, Math.max(8, radius * .8));
    sound.play('thunder', .7);
  };
  const shoot = (origin, velocity, spec) => fireSpec({ ...spec, hostile: true, absolute: true }, origin, velocity);
  const combat = { damageables, shoot, blast, hurtPlayer, toast, onPlayerDown: [] };
  world.bossland = { ...combat, fireSpec, cycle, aimAt, debug };
  return { update, armed: () => armed, fireSpec, hurtPlayer, toast, aimAt, combat };
}
