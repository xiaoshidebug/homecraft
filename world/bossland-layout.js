// 军火库与 Boss 新大陆的全部常量。
// 地理在主岛以北：栈桥 → 军火库岛 → 坦克桥 → 沙漠岛（中央是 Boss 的巢穴）。
// 1 block = 1 m，坐标为世界绝对坐标（x 东，z 南，y 上）。
// 引擎方块格 y 上限 +13、寻路网格只覆盖主岛，因此新大陆整体走 site 模式
// （见 bossland-terrain.js），不占用 ISLAND，也不改引擎。

// 地理布局
export const GEO = {
  // 栈桥 A：主岛北岸 → 军火库岛南码头（木栈桥，甲板高 0.5；z1 与军火库岛椭圆南缘 z=-62 相接）
  causeway: { x: 10, z0: -24.5, z1: -62, w: 4, y: 0.5 },
  // 军火库岛：岩岛椭圆，场坪高 1.5，码头朝南
  arsenal: { x: 10, z: -79, rx: 24, rz: 17, yard: 1.5 },
  // 坦克桥 B：军火库岛北缘 → 沙漠岛南岸（z1 与沙漠椭圆南缘 z=-135 相接）
  tankBridge: { x: 10, z0: -94, z1: -135, w: 5, y: 0.5 },
  // 沙漠岛：椭圆沙丘
  desert: { x: 10, z: -300, rx: 250, rz: 165 },
  // 龙巢：环状岩唇土丘，中央焦土凹地
  lair: { x: 10, z: -300, r: 80, rim: 13, craterR: 26, floor: 2.5 },
  // 绿洲：沙漠里的棕榈点（仅装饰，无水）
  oasis: { x: 70, z: -218, r: 16 },
};

// site 契约里上报的区域名（点击/落点判断都用它）
export const SITE_NAME = 'bossland';

// 拾取半径、落海救援线与救援落点（取最近的一个飞回）
export const PICKUP_RADIUS = 2;
export const RESCUE_Y = -1.6;
export const RESCUE_POINTS = [
  { x: 10, z: -61 },
  { x: 10, z: -70 },
  { x: 10, z: -116 },
  { x: 10, z: -139 },
  { x: 0.5, z: 18 },
];

// 玩家心血（Boss 命中扣 1，扣完回军火库复活）
export const PLAYER_HP = 5;

// 十种射击武器：同一弹道系统的参数变体。
// dmg 伤害 / cd 冷却秒 / speed 弹速 / pellets 一次几发 / spread 扇形散射（弧度）
// aoe 爆炸半径 / homing 追踪强度 / life 弹寿（秒，缺省 3）
export const WEAPONS = [
  { id: 'pistol',  name: '激光手枪', en: 'Laser Pistol',  dmg: 8,  cd: 0.35, speed: 60,  color: 0xffd27f, size: 0.16 },
  { id: 'rifle',   name: '突击步枪', en: 'Assault Rifle', dmg: 12, cd: 0.16, speed: 70,  color: 0xffe08a, size: 0.14, spread: 0.02 },
  { id: 'shotgun', name: '霰弹枪',   en: 'Scatter Gun',   dmg: 8,  cd: 0.9,  speed: 55,  color: 0xffb08a, size: 0.15, pellets: 5, spread: 0.12 },
  { id: 'sniper',  name: '狙击激光', en: 'Rail Sniper',   dmg: 60, cd: 1.4,  speed: 160, color: 0x9fd3ff, size: 0.12, beam: true },
  { id: 'rpg',     name: '火箭筒',   en: 'Rocket Tube',   dmg: 90, cd: 1.6,  speed: 40,  color: 0xff8a5a, size: 0.3,  aoe: 6 },
  { id: 'seeker',  name: '追踪飞弹', en: 'Seeker Pods',   dmg: 25, cd: 1.8,  speed: 35,  color: 0xc0ff9f, size: 0.22, pellets: 3, spread: 0.25, homing: 2.2, life: 5 },
  { id: 'frost',   name: '冰霜枪',   en: 'Frost Ray',     dmg: 6,  cd: 0.3,  speed: 50,  color: 0xaee6ff, size: 0.18, slow: 1 },
  { id: 'tesla',   name: '闪电链',   en: 'Arc Tesla',     dmg: 20, cd: 0.8,  speed: 90,  color: 0xd9c3ff, size: 0.16, chain: 3 },
  { id: 'minigun', name: '加特林',   en: 'Minigun',       dmg: 7,  cd: 0.09, speed: 80,  color: 0xffc4b8, size: 0.13, spread: 0.05 },
  { id: 'plasma',  name: '等离子炮', en: 'Plasma Cannon', dmg: 45, cd: 1.1,  speed: 45,  color: 0x8ad8ff, size: 0.34, aoe: 3.5 },
];

// 特殊装备：法杖按武器参与循环；飞行装备拿到即生效（飞行本身是引擎原生能力）
export const GEAR = [
  { id: 'staff',   name: '魔导杖',   en: 'Arcane Staff', kind: 'weapon', dmg: 30, cd: 0.5, speed: 42, color: 0xb48aff, size: 0.26, homing: 1.4 },
  { id: 'jetpack', name: '喷气背包', en: 'Jetpack',      kind: 'flight' },
  { id: 'broom',   name: '魔法扫把', en: 'Magic Broom',  kind: 'flight' },
];

// 坦克：G 键上/下车；行驶跟随玩家（沿用引擎步行碰撞），点击开炮
export const TANK = {
  x: 16, z: -84, dmg: 120, cd: 2.2, speed: 44, aoe: 8, color: 0x5a6b4a,
};

// 练习靶：军火库场坪上可击碎重生（避开大门走线与坦克位）
export const TARGETS = {
  hp: 40, respawn: 5, r: 1.1,
  points: [[4, -74], [10, -87], [18, -74]],
};

// 存档 key（拥有过的装备与拾取进度；URL 带 ?reset 可清空重来）
export const STORAGE_KEY = 'xiaoshi-bossland-v1';

// 仙人掌先生 Boss。bossland-boss-ai.js 负责决策，bossland-cactus.js 负责模型和表现。
// 距离一律为米。height 是帽顶离地高度，模型的各部分尺寸都由它按比例推出。
export const BOSS = {
  scale: 50,             // 模型按 90 m 基准搭建；scale/50 为整体缩放倍率（50 = 90 m）
  height: 90,
  hp: 1200,
  wakeTime: 1.2,          // 被叫醒后多久开始追
  enrageTime: 1.4,        // 狂暴演出时长
  regrowTime: 2,          // 枯萎后重新站起所需时间
  enrageAt: 0.6,          // 血量降到这个比例时狂暴，只发生一次
  wakeRange: 100,         // 玩家离 Boss 这么近就被叫醒
  dormant: 8,             // 玩家倒下后这么久内 Boss 不主动醒
  leash: 130,             // 追击不出巢心这个距离
  giveUpRange: 160,       // 玩家离巢心超过这个距离……
  giveUpAfter: 2,         // ……并持续这么久，Boss 就收手回巢
  standOff: 14,           // 追到离玩家这么近就停步出招
  turnRate: 5,            // 转向速度：每秒转掉剩余角度的这个比例
  walkSpeed: 5.2,         // 玩家跑步 6.2 m/s：追得上散步，追不上跑步
  enragedSpeed: 1.2,      // 狂暴后的移动速度倍率
  enragedCd: 0.7,         // 狂暴后的冷却倍率
  slowFactor: 0.62,       // 被冰霜命中后，决策与动作的时间倍率
  slowTime: 4,
  jumpClear: 0.7,         // 冲击环扫过时，脚离地超过这个高度就躲得开
  respawn: 300,           // 枯萎多久后重新长出来
  needles: { cd: 4, range: 220, charge: 0.6, count: 5, speed: 55, aoe: 1.4 },
  hop: { cd: 8, min: 20, max: 95, crouch: 0.35, air: 1, recover: 0.9, arc: 18, radius: 20, ringTime: 0.5 },
  stomp: { cd: 5, range: 30, raise: 0.45, recover: 0.6, radius: 34, ringTime: 1, footRadius: 7 },
  swat: { cd: 4, range: 40, windup: 0.3, recover: 0.5 },
  hat: { cd: 10, min: 40, range: 150, speed: 38, returnSpeed: 50, hitRadius: 7 },
  storm: { cd: 12, range: 170, windup: 0.5, waves: 3, interval: 0.45 },
  thorns: { cd: 9, min: 25, max: 110, windup: 0.6, recover: 0.4, count: 12, start: 12, spacing: 8, delay: 0.09, life: 0.6, radius: 3.5 },
};
