// 1 block = 1 m。主岛：地形铺装 → 建筑 → 陈设 → 树木草花；
// Boss 新大陆：主岛以北的军火库岛与沙漠岛（bossland-*.js，site 模式，不动引擎）。
// 按引擎约定返回批渲染与交互数据；新大陆的组由 build 直接 scene.add。
import { buildIsland } from '@engine/world/terrain.js';
import { buildForest, buildTufts } from '@engine/world/landscape.js';
import { ISLAND, FOREST } from './layout.js';
import { defineBlocks, surfaceAt, buildArchitecture } from './house.js';
import { furnish, TUFTS } from './furnish.js';
import { buildBossland } from './bossland-terrain.js';
import { buildArsenal } from './bossland-arsenal.js';
import { createGear } from './bossland-gear.js';
import { createTank, createTankMesh } from './bossland-tank.js';
import { createCactus } from './bossland-cactus.js';

let updateKoi = null;
// build 与 setup 之间的桥（引擎约定：setup 里才能拿到 player/avatar/sound）
let bossHandles = null;

export function build({ grid, layer, materials, scene }) {
  defineBlocks(grid);
  buildIsland(grid, ISLAND, { surfaceAt, corner: 10, wobble: 0 });

  const arch = buildArchitecture({ grid, layer });
  const f = furnish({ B: arch.batches.static, layer });
  updateKoi = f.updateKoi;
  const tufts = buildTufts(layer, materials, TUFTS, 'garden-tufts');

  // Boss 新大陆：走廊 + 沙漠岛（一张合并网格 1 次绘制）+ 装饰 props（同一 BoxBatch）
  const boss = buildBossland({ layer, materials });
  boss.build();
  const arsenal = buildArsenal({ batch: boss.batch, addSolid: boss.addSolid });
  const tankGroup = createTankMesh({ layer, materials });
  scene.add(boss.group, tankGroup);
  bossHandles = {
    heightAt: boss.heightAt, hitSolid: boss.hitSolid,
    pickups: arsenal.pickups, targets: arsenal.targets, tankGroup,
  };

  return {
    batches: arch.batches,
    planes: [...f.planes, tufts, ...arsenal.planes],
    obstacles: [...arch.obstacles, ...f.obstacles],
    bakes: f.bakes,
    hotspots: [...f.hotspots, arsenal.hotspot],
    surfaces: f.surfaces,
    forest: buildForest(grid, layer, FOREST),
    sites: [boss.site],
    named: { bossTerrain: boss.site },
  };
}

// 每帧动画：锦鲤游动 + 装备/坦克（引擎只 tick setup 返回的 update）
export function setup({ stage, world, player, avatar, sound }) {
  const gear = createGear({
    stage, world, player, avatar, sound,
    pickups: bossHandles.pickups, targets: bossHandles.targets,
    heightAt: bossHandles.heightAt, hitSolid: bossHandles.hitSolid,
  });
  const tank = createTank({
    stage, player, avatar, gear, group: bossHandles.tankGroup, heightAt: bossHandles.heightAt,
  });
  // 仙人掌先生 Boss：命中体注册进战斗接口；玩家倒下时它收手回巢
  const cactus = createCactus({ stage, world, player, combat: gear.combat, sound });
  for (const h of cactus.hitSpheres) gear.combat.damageables.push(h);
  gear.combat.onPlayerDown.push(() => cactus.resetToPerch());
  return {
    update(dt, elapsed) {
      updateKoi?.(dt, elapsed);
      gear.update(dt, elapsed);
      tank.update(dt);
      cactus.update(dt, elapsed);
    },
  };
}
