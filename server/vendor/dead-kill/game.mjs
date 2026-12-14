// E:/GithubProject/dead_kill/shared/src/math.ts
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
function wrapAngle(a) {
  const tau = Math.PI * 2;
  let r = a % tau;
  if (r > Math.PI) r -= tau;
  if (r < -Math.PI) r += tau;
  return r;
}
function yawToForward(yaw) {
  return { x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) };
}
function yawToRight(yaw) {
  return { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
}
function lookDirection(yaw, pitch) {
  const cp = Math.cos(pitch);
  return {
    x: -Math.sin(yaw) * cp,
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * cp
  };
}
function vecAdd(a, b6) {
  return { x: a.x + b6.x, y: a.y + b6.y, z: a.z + b6.z };
}
function vecSub(a, b6) {
  return { x: a.x - b6.x, y: a.y - b6.y, z: a.z - b6.z };
}
function vecScale(a, s) {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}
function vecDot(a, b6) {
  return a.x * b6.x + a.y * b6.y + a.z * b6.z;
}
function vecCross(a, b6) {
  return {
    x: a.y * b6.z - a.z * b6.y,
    y: a.z * b6.x - a.x * b6.z,
    z: a.x * b6.y - a.y * b6.x
  };
}
function vecLength(a) {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}
function vecNormalize(a) {
  const len = vecLength(a);
  return len > 1e-6 ? vecScale(a, 1 / len) : { x: 0, y: 0, z: 0 };
}
function quantizeAngle(a) {
  const n = Math.round((wrapAngle(a) + Math.PI) / (Math.PI * 2) * 65535);
  return n & 65535;
}
function dequantizeAngle(q) {
  return q / 65535 * Math.PI * 2 - Math.PI;
}

// E:/GithubProject/dead_kill/shared/src/kernel/fixed-clock.ts
var FixedClock = class {
  time;
  maxSubsteps;
  maxFrameDt;
  /** 还没被固定步消费的时间（秒）。 */
  accumulator = 0;
  constructor(options = {}) {
    const hz = options.hz !== void 0 && options.hz > 0 ? options.hz : 60;
    this.maxSubsteps = Math.max(1, Math.floor(options.maxSubsteps ?? 8));
    this.maxFrameDt = Math.max(1 / 1e3, options.maxFrameDt ?? 0.1);
    this.time = {
      raw: 0,
      dt: 0,
      elapsed: 0,
      fixed: 1 / hz,
      alpha: 0,
      frame: 0,
      scale: 1
    };
  }
  /** 固定步长（秒）。 */
  get fixedDt() {
    return this.time.fixed;
  }
  /** 还有多少秒没被固定步消费。测试与调试用。 */
  get pending() {
    return this.accumulator;
  }
  /**
   * 推进一个渲染帧，返回本帧应当执行的固定步数量。
   *
   * 调用方拿返回值去循环 `fixedUpdate(fixedDt)`；本类不持有任何系统，
   * 也不执行回调 —— 纯计算才能被单测到每一个边界。
   */
  advance(rawDt) {
    const t = this.time;
    const safe = Number.isFinite(rawDt) ? Math.max(0, rawDt) : 0;
    const raw = Math.min(safe, this.maxFrameDt);
    t.raw = raw;
    t.dt = raw * t.scale;
    t.elapsed += t.dt;
    t.frame++;
    this.accumulator += t.dt;
    let steps = Math.floor(this.accumulator / t.fixed);
    if (steps > this.maxSubsteps) {
      steps = this.maxSubsteps;
      this.accumulator = 0;
    } else {
      this.accumulator -= steps * t.fixed;
    }
    t.alpha = Math.max(0, Math.min(1, this.accumulator / t.fixed));
    return steps;
  }
  /** 暂停/恢复。暂停时 `advance` 仍会推进 frame，但不产生模拟步。 */
  setScale(scale) {
    this.time.scale = Number.isFinite(scale) && scale >= 0 ? scale : 1;
  }
  /** 重开一局：时间、帧号、余量全部归零。 */
  reset() {
    const t = this.time;
    t.raw = 0;
    t.dt = 0;
    t.elapsed = 0;
    t.alpha = 0;
    t.frame = 0;
    t.scale = 1;
    this.accumulator = 0;
  }
};

// E:/GithubProject/dead_kill/shared/src/kernel/registry.ts
var SystemRegistry = class {
  entries = /* @__PURE__ */ new Map();
  order = [];
  methodCache = /* @__PURE__ */ new Map();
  /** 注册一个系统实例。id 必须由调用方给出，便于测试与无类系统。 */
  add(id, system, deps = []) {
    if (id.length === 0) throw new Error("system id must not be empty");
    if (this.entries.has(id)) throw new Error(`duplicate subsystem id "${id}"`);
    this.entries.set(id, { id, deps: [...deps], system });
    this.order = [];
    this.methodCache.clear();
    return this;
  }
  get(id) {
    const entry = this.entries.get(id);
    if (entry === void 0) throw new Error(`subsystem "${id}" is not registered`);
    return entry.system;
  }
  /** 可选依赖：没注册返回 null，而不是抛错。 */
  peek(id) {
    return this.entries.get(id)?.system ?? null;
  }
  has(id) {
    return this.entries.has(id);
  }
  /** 按依赖做 DFS 拓扑排序。任何缺失/环都会在启动时暴露，而不是运行到一半。 */
  resolve() {
    if (this.order.length > 0) return this.order;
    const state = /* @__PURE__ */ new Map();
    const out = [];
    const visit = (id, from) => {
      const s = state.get(id);
      if (s === 1) return;
      if (s === 0) throw new Error(`dependency cycle at "${id}" (via "${from}")`);
      const entry = this.entries.get(id);
      if (entry === void 0) throw new Error(`"${from}" depends on unregistered subsystem "${id}"`);
      state.set(id, 0);
      for (const dep of entry.deps) visit(dep, id);
      state.set(id, 1);
      out.push(entry);
    };
    for (const id of this.entries.keys()) visit(id, "<root>");
    this.order = out;
    return out;
  }
  get ordered() {
    return this.order.length > 0 ? this.order : this.resolve();
  }
  /** 实现了某个生命周期方法的系统，按依赖顺序返回并缓存。 */
  with(method) {
    const key = String(method);
    const cached = this.methodCache.get(key);
    if (cached !== void 0) return cached;
    const list = this.ordered.filter((entry) => typeof entry.system[method] === "function");
    this.methodCache.set(key, list);
    return list;
  }
  get size() {
    return this.entries.size;
  }
  clear() {
    this.entries.clear();
    this.order = [];
    this.methodCache.clear();
  }
};

// E:/GithubProject/dead_kill/shared/src/kernel/rng.ts
var Rng = class _Rng {
  s0 = 0;
  s1 = 0;
  s2 = 0;
  s3 = 0;
  /** Box–Muller 的第二个样本，下一次 gauss() 直接取用。 */
  spare;
  constructor(seed = 2654435769) {
    this.reseed(seed);
  }
  /** SplitMix32 扩散种子，避免相邻种子产生高度相关的第一串数。 */
  reseed(seed) {
    let z = seed >>> 0;
    const next = () => {
      z = z + 2654435769 >>> 0;
      let x = z;
      x = Math.imul(x ^ x >>> 16, 569420461);
      x = Math.imul(x ^ x >>> 15, 1935289751);
      return (x ^ x >>> 15) >>> 0;
    };
    this.s0 = next();
    this.s1 = next();
    this.s2 = next();
    this.s3 = next();
    this.spare = void 0;
    return this;
  }
  /** 均匀 uint32。 */
  u32() {
    const rot = (x, k) => (x << k | x >>> 32 - k) >>> 0;
    const result = Math.imul(rot(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0;
    const t = this.s1 << 9 >>> 0;
    this.s2 ^= this.s0;
    this.s3 ^= this.s1;
    this.s1 ^= this.s2;
    this.s0 ^= this.s3;
    this.s2 ^= t;
    this.s3 = rot(this.s3, 11);
    return result;
  }
  /** [0,1)。 */
  float() {
    return this.u32() / 4294967296;
  }
  /** [min,max) 连续值。 */
  range(min, max) {
    return min + (max - min) * this.float();
  }
  /** [min,max] 整数（含两端）。 */
  int(min, max) {
    return min + this.u32() % (max - min + 1);
  }
  /** [-1,1)。 */
  signed() {
    return this.float() * 2 - 1;
  }
  /** 标准正态；Box–Muller 缓存另一半，避免每个样本两次三角函数。 */
  gauss() {
    if (this.spare !== void 0) {
      const v = this.spare;
      this.spare = void 0;
      return v;
    }
    let u = 0;
    while (u === 0) u = this.float();
    const r = Math.sqrt(-2 * Math.log(u));
    const theta = 2 * Math.PI * this.float();
    this.spare = r * Math.sin(theta);
    return r * Math.cos(theta);
  }
  pick(items) {
    if (items.length === 0) throw new Error("Rng.pick: empty array");
    return items[this.u32() % items.length];
  }
  /** 单位圆盘内均匀一点。子弹散布、粒子发射方向都用它。 */
  disc(out = { x: 0, y: 0 }) {
    const r = Math.sqrt(this.float());
    const a = this.float() * Math.PI * 2;
    out.x = Math.cos(a) * r;
    out.y = Math.sin(a) * r;
    return out;
  }
  /**
   * 派生一条独立流。父流的后续取数不受子流影响，反之亦然。
   * 子系统初始化时各 fork 一次，是保证"换一个粒子上限不会改变 AI 路线"的
   * 最低成本做法。
   */
  fork() {
    return new _Rng(this.u32());
  }
  /** 当前四字状态。用于回放存档/单测精确断言。 */
  state() {
    return [this.s0 >>> 0, this.s1 >>> 0, this.s2 >>> 0, this.s3 >>> 0];
  }
  /** 恢复状态。不做种子扩散 —— 这是给回放用的原始状态，不是用户种子。 */
  restore(state) {
    this.s0 = state[0] >>> 0;
    this.s1 = state[1] >>> 0;
    this.s2 = state[2] >>> 0;
    this.s3 = state[3] >>> 0;
    this.spare = void 0;
    return this;
  }
};
function forkFor(seed, label) {
  let hash = 2166136261;
  for (let i = 0; i < label.length; i++) {
    hash = Math.imul(hash ^ label.charCodeAt(i), 16777619);
  }
  return new Rng((seed ^ hash) >>> 0);
}

// E:/GithubProject/dead_kill/shared/src/constants.ts
var PROTOCOL_VERSION = 29;
var TICK_RATE = 60;
var TICK_MS = 1e3 / TICK_RATE;
var TICK_DT = 1 / TICK_RATE;
var SNAPSHOT_RATE = 20;
var SNAPSHOT_INTERVAL_MS = 1e3 / SNAPSHOT_RATE;
var SNAPSHOT_HISTORY = 32;
var MAX_INPUTS_PER_PACKET = 8;
var MAX_REWIND_MS = 150;
var INTERP_DELAY_MS = 90;
var MONSTER_ID_BASE = 16384;
var PLAYER_HALF_HEIGHT = 0.6;
var PLAYER_RADIUS = 0.35;
var PLAYER_EYE_HEIGHT = 1.62;
var PLAYER_CROUCH_EYE_HEIGHT = 1.15;
var PLAYER_CROUCH_HALF_HEIGHT = 0.35;
var CHARACTER_OFFSET = 0.02;
var GRAVITY = -20.601;
var JUMP_SPEED = 4.972;
var SPEED_WALK = 4.57;
var SPEED_SPRINT = 7.01;
var SPEED_CROUCH = 2.44;
var SPEED_ADS = 2.285;
var STRAFE_SCALE = 0.92;
var BACK_SCALE = 0.8;
var GROUND_ACCEL = 92;
var GROUND_DECEL = 52;
var STOP_DECEL = 30;
var AIR_ACCEL = 55;
var AIR_MIN_SPEED = 3.4;
var TERMINAL_SPEED = 55;
var SPRINT_FORWARD_DOT = 0.55;
var SPRINT_START_DELAY = 0.05;
var SPRINT_FADE_TIME = 0.34;
var COYOTE_TIME = 0.12;
var JUMP_BUFFER = 0.13;
var JUMP_COOLDOWN = 0.28;
var JUMP_CUT_FACTOR = 0.55;
var JUMP_CUT_MIN_VY = 1.2;
var SLIDE_ENTRY_SPEED = 9.2;
var SLIDE_MIN_ENTRY = 6.4;
var SLIDE_EXIT_SPEED = 2.4;
var SLIDE_DURATION = 1.15;
var SLIDE_BOOST_TIME = 0.22;
var SLIDE_DRAG_LOW = 0.18;
var SLIDE_DRAG = 1.05;
var SLIDE_BRAKE = 0.55;
var SLIDE_COOLDOWN = 0.42;
var SLIDE_MIN_SPEED_TO_START = 5.4;
var SLIDE_STEER = 3.4;
var SLIDE_CANCEL_BOOST = 0.8;
var SLIDE_ENTRY_MULT = 1.32;
var SLIDE_JUMP_UP_MULT = 1;
var SLIDE_HOP_COOLDOWN = 0.16;
var VAULT_MIN_HEIGHT = 0.5;
var VAULT_MAX_HEIGHT = 1.3;
var VAULT_REACH = 0.95;
var VAULT_AIR_MAX_VY = 1.3;
var VAULT_TIME = 0.32;
var VAULT_SPEED = 4.2;
var VAULT_SPEED_MAX = 6.8;
var WALL_JUMP_PUSH = 5.6;
var WALL_JUMP_UP = 5;
var WALL_JUMP_MAX_SPEED = 9.6;
var WALL_JUMP_COOLDOWN = 0.22;
var WALL_REACH = 0.45;
var WALL_CONTACT_WINDOW = 0.12;
var MAX_HEALTH = 150;
var RESPAWN_DELAY_MS = 15e3;
var KILL_REWARD = 50;
var MONSTER_KILL_REWARD = 10;
var STARTING_COINS = 120;
var EXTRAS_COST_BANDAGE = 100;
var EXTRAS_COST_AMMO = 80;
var STARTING_BANDAGES = 1;
var BODY_CACHE_TTL_MS = 12e4;
var DISCONNECT_GRACE_MS = 6e4;
var HEAD_MIN_HEIGHT = 1.45;
var MAX_PLAYERS = 16;
var WORLD_IDLE_TIMEOUT_MS = 5 * 60 * 1e3;
var MAX_INPUTS_PER_TICK = MAX_INPUTS_PER_PACKET;
var MAX_CATCHUP_TICKS = 5;
var Buttons = {
  Jump: 1 << 0,
  Sprint: 1 << 1,
  Crouch: 1 << 2,
  Ads: 1 << 3,
  Fire: 1 << 4,
  Reload: 1 << 5,
  /**
   * 交互（搜刮/拾取）。按下期间持续置位，服务端按持续时间累积搜索进度。
   *
   * 与 Fire 分开是必须的：搜刮时手上还端着枪（heldSlot 不参与判定），
   * 如果复用 Fire，"边搜边开枪"就得靠额外状态位来表达，而这个位天然
   * 是"持续按住"的语义 —— 松开即中断。
   */
  Interact: 1 << 6,
  /**
   * 包扎（打药）。同样按住语义：松开即中断，进度不保留。
   *
   * 独立成一位而不是复用 Interact：一个玩家完全可能同时站在木箱边上又需要先
   * 止血 —— 复用会让"搜刮到一半顺手包扎"变成两个动作抢同一个位。
   */
  Heal: 1 << 7
};
var StateFlags = {
  Grounded: 1 << 0,
  Crouching: 1 << 1,
  Ads: 1 << 2,
  Alive: 1 << 3,
  Reloading: 1 << 4,
  /** 切枪动作还没做完：枪还没举好，开火与换弹都会被服务端拒绝。 */
  Switching: 1 << 5,
  /** 滑铲中：客户端用它做镜头滚转与枪模压低。 */
  Sliding: 1 << 6,
  /** 翻越中：客户端用它播翻越姿势（撑手、收腿、越过台面）。 */
  Vaulting: 1 << 7,
  /** 攀爬中：贴着墙向上爬。flags 从 u8 扩到 u16 就是为了它。 */
  Climbing: 1 << 8,
  /** 倒地：等待队友救援，不能开火、只能缓慢爬行。 */
  Downed: 1 << 9,
  /**
   * 音频层：这个实体不在视线内，服务端只发**量化后的位置**，客户端不渲染
   * 模型，只用它播脚步/换弹/怪物声。位图追加，旧客户端会忽略这一位。
   */
  AudioOnly: 1 << 10,
  /** 冲刺：音频层位置被量化后，不能用位移/dt 推断速度，改读这一位。 */
  Sprinting: 1 << 11,
  /** 正在移动：音频层用它决定是否播脚步，不用 2m 量化位移推断。 */
  Moving: 1 << 12
};
var SEARCH_RADIUS = 2.2;
var SEARCH_MS = 1400;
var HEAL_MS = 1800;
var HEAL_AMOUNT = 50;
var BOUNTY_VALUE = 500;
var WEAPONS = {
  1: {
    id: 1,
    name: "\u6E29\u83F2\u5C14\u5FB7 M1873",
    kind: "rifle",
    slot: 0,
    damage: 75,
    headMultiplier: 2.2,
    fireIntervalMs: 900,
    magazine: 8,
    reserve: 32,
    reloadMs: 2600,
    effectiveRange: 60,
    pellets: 1,
    spread: 0.012,
    adsSpread: 15e-4,
    // 温菲尔德用燕尾槽机械瞄具：ADS 只做 20° 收束，不进镜筒。
    // （3.8 倍神射手才走 SCOPE_MIN_ZOOM 的镜筒/FOV 倍率。）
    // 全长步枪抵肩要跨过一个身位，但杠杆行程短、握持没有额外动作。
    switchMs: 900
  },
  2: {
    id: 2,
    name: "\u53CC\u7BA1\u9730\u5F39\u67AA",
    kind: "shotgun",
    slot: 0,
    // 加强：贴脸一枪必须能带走一个人。10 颗 × 16 = 160 > 满血 150；
    // 旧的 13 打满也只有 130，胸口零距离还要补一下，霰弹枪的威慑就没了。
    damage: 16,
    headMultiplier: 1.5,
    fireIntervalMs: 300,
    magazine: 2,
    reserve: 20,
    reloadMs: 3200,
    // 16 米内满伤害，超出后线性衰减到 40%，再远只剩心理作用。
    effectiveRange: 16,
    pellets: 10,
    // 腰射 0.09 的锥角在 10 米外已有半人宽，十颗能中三颗就算运气。
    // 收到 0.078，开镜压到 0.042：抬枪瞄准真的能把九颗打在身上 —— 这是"加强"
    // 里最有效的一条，玩家能感到自己练会了这把枪，而不是被随机数支配。
    spread: 0.078,
    adsSpread: 0.042,
    // 全尺寸霰弹枪最沉、重心最偏前，抡起来的惯量比步枪还大。
    switchMs: 1e3
  },
  // 柯尔特 1878 短管双管霰弹枪：把"一枪定生死"做到极致 —— 10 米内满弹丸
  // 一发 180 伤害直接带走，再远衰减断崖式下跌，两发打完就得硬着头皮换弹。
  3: {
    id: 3,
    name: "\u67EF\u5C14\u7279 1878 \u53CC\u7BA1\u9730\u5F39\u67AA",
    kind: "shotgun",
    slot: 0,
    damage: 20,
    headMultiplier: 1.4,
    fireIntervalMs: 220,
    magazine: 2,
    reserve: 20,
    reloadMs: 3400,
    effectiveRange: 10,
    pellets: 9,
    spread: 0.07,
    adsSpread: 0.042,
    // 短管是这一把唯一的优势：同样的霰弹，抡起来的半径小一圈。
    switchMs: 850
    // 注：上面的 damage/range 也随"加强喷子"一起调过（20 × 9 = 180，10 米满伤）。
  },
  // 夏普斯 1874 神射手步枪：栓动 + 光学镜，射速与弹容都极差，
  // 换来的是一发爆头必杀(105×3.6×0.4 的射程下限仍 ≥150)和极高的精度。
  4: {
    id: 4,
    name: "\u590F\u666E\u65AF 1874 \u795E\u5C04\u624B\u6B65\u67AA",
    kind: "sniper",
    slot: 0,
    damage: 105,
    headMultiplier: 3.6,
    // 栓动节奏从 1400 收到 1150：旧值在实战里是"开一枪站着看对面跑掉"，
    // 拉栓的等待比瞄准本身还长。仍比所有连发枪慢，但给第二次机会。
    fireIntervalMs: 1150,
    magazine: 3,
    reserve: 18,
    // 3 发弹仓逐发压弹，3800 太长；3200 让"打空后撤回来再战"仍然有代价。
    reloadMs: 3200,
    effectiveRange: 90,
    pellets: 1,
    spread: 9e-3,
    adsSpread: 9e-4,
    // 3.8 倍把 55° 压到 14.5°：90 米外的人头还有 30 像素，这一枪才"能瞄"。
    adsZoom: 3.8,
    // 全长 1.2m 的靶枪 + 光学镜：举起来最慢，切它就是主动放弃这几秒的输出。
    switchMs: 1e3
  },
  // 柯尔特 M1873 转轮手枪：副武器定位 —— 掏枪快、换弹快、散布一般，
  // 中距离三枪躯干才能放倒人，逼你在没子弹时也要贴近到 25 米内。
  5: {
    id: 5,
    name: "\u67EF\u5C14\u7279 M1873 \u8F6C\u8F6E\u624B\u67AA",
    kind: "revolver",
    slot: 1,
    damage: 62,
    headMultiplier: 2,
    fireIntervalMs: 260,
    magazine: 6,
    reserve: 30,
    reloadMs: 1800,
    effectiveRange: 25,
    pellets: 1,
    spread: 0.02,
    adsSpread: 6e-3,
    // 单手从枪套里抽出来就是全部动作，所以切手枪最快 —— 这是它存在的理由。
    switchMs: 600
  },
  // 温菲尔德 M1873 消音卡宾枪：腰射散布全武器最低 + 响度最低(0.15)，
  // 单发伤害低到要 4 枪，属于"偷袭换命"而不是"对枪"的工具。
  6: {
    id: 6,
    name: "\u6E29\u83F2\u5C14\u5FB7 M1873 \u6D88\u97F3\u5361\u5BBE\u67AA",
    kind: "rifle",
    slot: 0,
    damage: 42,
    headMultiplier: 2.4,
    // 200 → 280：消音卡宾不能再在躯干 TTK 上压过默认步枪。
    // 20m 躯干 4 枪 = 1120ms，默认温菲尔德 2 枪 = 900ms；它的优势回到
    // 低响度/低散布/大弹容，而不是“全距离上位”。
    fireIntervalMs: 280,
    magazine: 10,
    reserve: 40,
    reloadMs: 2200,
    effectiveRange: 45,
    pellets: 1,
    spread: 5e-3,
    adsSpread: 16e-4,
    // 消音卡宾也走机械瞄具：低倍镜不进镜筒，ADS 的 20° 收束足够看清中距离。
    loudness: 0.15,
    // 比全尺寸步枪短一截、也更轻，但消音器把重心推到前头，抵消了大部分优势。
    switchMs: 850
  },
  /**
   * 猎刀：近战的兜底手段，不是"第三种枪"。
   *
   * magazine 0 表示**近战不消耗弹药**（不是"没开发第二弹匣机制"）：
   * 刀没有弹匣、不换弹、reloadMs 0，服务端的开火门槛对它直接跳过弹药判断。
   * 伤害 70 意味着两下挥砍带走一个满血人（150），一刀爆头 112 仍需两刀 ——
   * 想靠刀赢必须先把对手打残，否则端着枪的人永远有还手机会。
   */
  10: {
    id: 10,
    name: "\u730E\u5200",
    kind: "knife",
    slot: 2,
    damage: 70,
    headMultiplier: 1.6,
    // 380ms 一次挥砍：比转轮手枪(260)慢，比步枪(900)快得多。
    fireIntervalMs: 380,
    magazine: 0,
    reserve: 0,
    reloadMs: 0,
    effectiveRange: 2.2,
    pellets: 1,
    spread: 0,
    adsSpread: 0,
    // 从腰间抽刀只要 400ms，所以它也是"主武器打空时的最后一招"。
    switchMs: 400,
    meleeRange: 2.4,
    meleeArc: 0.9
  }
};
var DEFAULT_WEAPON_ID = 1;
var MELEE_WEAPON_ID = 10;
var KNIFE_HEAVY_INTERVAL_MS = 800;
var KNIFE_HEAVY_DAMAGE_SCALE = 2.2;
var KNIFE_HEAVY_RANGE = 2.9;
var KNIFE_HEAVY_ARC = 1.15;
var DEFAULT_SECONDARY_ID = 5;
var DEFAULT_SLOT_ORDER = [
  DEFAULT_WEAPON_ID,
  DEFAULT_SECONDARY_ID,
  MELEE_WEAPON_ID
];
function weaponForSlot(primaryId, slot) {
  const primary = WEAPONS[primaryId]?.slot === 0 ? primaryId : DEFAULT_WEAPON_ID;
  if (slot === 1) return DEFAULT_SECONDARY_ID;
  if (slot === 2) return MELEE_WEAPON_ID;
  return primary;
}
var PRIMARY_CHOICES = [1, 6, 3, 2, 4];
function isPrimaryChoice(id) {
  return PRIMARY_CHOICES.includes(id);
}
var DOWNED_BLEED_MS = 3e4;
var REVIVE_MS = 4e3;
var REVIVE_RADIUS = 2.6;
var DOWNED_CRAWL_SCALE = 0.35;
var REVIVE_HEALTH_FRACTION = 0.4;

// E:/GithubProject/dead_kill/shared/src/interest.ts
var INTEREST_FULL_RANGE = 280;
var INTEREST_AUDIO_RANGE = 45;
var INTEREST_EVENT_AUDIO_RANGE = 120;
var INTEREST_AUDIO_QUANTUM = 2;
function interestTier(distance, visible, sameTeam, ranges = {}) {
  if (sameTeam) return "full";
  const full = ranges.full ?? INTEREST_FULL_RANGE;
  const audio = ranges.audio ?? INTEREST_AUDIO_RANGE;
  if (distance <= full && visible) return "full";
  if (distance <= audio) return "audio";
  return "none";
}
function quantizePosition(value, step = INTEREST_AUDIO_QUANTUM) {
  if (!Number.isFinite(value) || step <= 0) return 0;
  return Math.round(value / step) * step;
}
function interestPairKey(receiverId, targetId) {
  return `${receiverId}:${targetId}`;
}

// E:/GithubProject/dead_kill/shared/src/attachments.ts
var ATTACHMENT_NONE = 0;
var ATTACHMENT_SCOPE = 1;
var ATTACHMENT_SUPPRESSOR = 2;
var ATTACHMENT_EXTENDED = 3;
var ATTACHMENT_STOCK = 4;
var ATTACHMENTS = [
  {
    id: ATTACHMENT_NONE,
    key: "none",
    name: "\u4E0D\u88C5",
    cost: 0,
    zoomScale: 1,
    soundScale: 1,
    magazineBonus: 0,
    recoilScale: 1,
    desc: "\u4FDD\u6301\u539F\u5382\u72B6\u6001\u3002"
  },
  {
    id: ATTACHMENT_SCOPE,
    key: "scope",
    name: "2\xD7 \u955C",
    cost: 600,
    zoomScale: 1.35,
    soundScale: 1,
    magazineBonus: 0,
    recoilScale: 1,
    desc: "\u5F00\u955C\u89C6\u91CE\u518D\u6536 35%\uFF0C\u8FDC\u8DDD\u79BB\u66F4\u597D\u70B9\uFF0C\u8FD1\u6218\u66F4\u96BE\u53D7\u3002"
  },
  {
    id: ATTACHMENT_SUPPRESSOR,
    key: "suppressor",
    name: "\u6D88\u97F3\u5668",
    cost: 800,
    zoomScale: 1,
    soundScale: 0.45,
    magazineBonus: 0,
    recoilScale: 1,
    desc: "\u67AA\u58F0\u4F20\u5F97\u66F4\u8FD1\u3002\u522B\u4EBA\u66F4\u96BE\u9760\u58F0\u97F3\u627E\u4F60\u3002"
  },
  {
    id: ATTACHMENT_EXTENDED,
    key: "extended",
    name: "\u52A0\u957F\u5F39\u4ED3",
    cost: 500,
    zoomScale: 1,
    soundScale: 1,
    magazineBonus: 2,
    recoilScale: 1,
    desc: "\u5F39\u5323\u5BB9\u91CF +2\uFF0C\u5C11\u4E00\u6B21\u6362\u5F39\u5C31\u662F\u591A\u4E00\u6761\u547D\u3002"
  },
  {
    id: ATTACHMENT_STOCK,
    key: "stock",
    name: "\u52A0\u56FA\u67AA\u6258",
    cost: 400,
    zoomScale: 1,
    soundScale: 1,
    magazineBonus: 0,
    recoilScale: 0.8,
    desc: "\u540E\u5750\u529B\u89C6\u89C9\u5E45\u5EA6\u964D\u4F4E 20%\uFF0C\u8FDE\u5C04\u66F4\u7A33\u3002"
  }
];
var ATTACHMENTS_ENABLED = false;
function clampAttachment(id) {
  if (!ATTACHMENTS_ENABLED) return ATTACHMENT_NONE;
  return Number.isFinite(id) && id >= 0 && id < ATTACHMENTS.length ? Math.floor(id) : ATTACHMENT_NONE;
}

// E:/GithubProject/dead_kill/shared/src/weapon-build.ts
var WEAPON_SLOT_KEYS = ["sight", "muzzle", "magazine", "stock"];
var SLOT_CODE = {
  sight: 1,
  muzzle: 2,
  magazine: 3,
  stock: 4
};
function slotFromCode(code) {
  for (const key of WEAPON_SLOT_KEYS) if (SLOT_CODE[key] === code) return key;
  return null;
}
var BASE_STATS = {
  adsTimeScale: 1,
  adsZoomScale: 1,
  recoilScale: 1,
  spreadScale: 1,
  reloadScale: 1,
  magazineBonus: 0,
  loudnessScale: 1,
  cycleScale: 1,
  velocityScale: 1,
  ergonomics: 0,
  weightKg: 0
};
var WEAPON_MOUNTS = {
  1: { sight: ["dovetail"], muzzle: ["thread"], magazine: ["tube"], stock: ["stock-screw"] },
  // 温菲尔德
  6: { sight: ["dovetail"], muzzle: ["thread"], magazine: ["tube"], stock: ["stock-screw"] },
  // 消音卡宾
  4: { sight: ["dovetail"], muzzle: ["thread"], magazine: ["tube"], stock: ["stock-screw"] },
  // 神射手
  2: { sight: ["dovetail"], muzzle: ["tube-band"], magazine: ["tube"], stock: ["stock-screw"] },
  // 双管
  3: { sight: ["dovetail"], muzzle: ["tube-band"], magazine: ["tube"], stock: ["stock-screw"] },
  // 短双管
  5: { sight: ["dovetail"], magazine: ["cylinder"] },
  // 转轮
  10: {}
  // 猎刀
};
var WEAPON_ATTACHMENTS = [
  // ---- 瞄具 ----
  {
    id: 100,
    key: "iron",
    name: "\u539F\u5382\u673A\u7784",
    slot: "sight",
    mounts: ["dovetail"],
    stats: {},
    model: "iron",
    cost: 0,
    desc: "\u6CA1\u6709\u989D\u5916\u500D\u7387\uFF0C\u5F00\u955C\u6700\u5FEB\u3002"
  },
  {
    id: 101,
    key: "scope2",
    name: "2\xD7 \u7784\u51C6\u955C",
    slot: "sight",
    mounts: ["dovetail"],
    stats: { adsZoomScale: 1.6, adsTimeScale: 1.18, ergonomics: -8, weightKg: 0.12 },
    model: "scope2",
    cost: 600,
    desc: "\u4E2D\u8DDD\u79BB\u66F4\u597D\u70B9\uFF1B\u5F00\u955C\u66F4\u6162\u3001\u66F4\u91CD\u3002"
  },
  {
    id: 102,
    key: "scope4",
    name: "4\xD7 \u7784\u51C6\u955C",
    slot: "sight",
    mounts: ["dovetail"],
    stats: { adsZoomScale: 3.2, adsTimeScale: 1.38, ergonomics: -18, weightKg: 0.26 },
    model: "scope4",
    cost: 1100,
    desc: "\u8FDC\u8DDD\u79BB\u70B9\u6740\uFF1B\u8FD1\u6218\u51E0\u4E4E\u6CA1\u6709\u89C6\u91CE\u3002"
  },
  // ---- 枪口 ----
  {
    id: 200,
    key: "muzzle_none",
    name: "\u539F\u5382\u67AA\u53E3",
    slot: "muzzle",
    mounts: ["thread", "tube-band"],
    stats: {},
    model: "brake",
    cost: 0,
    desc: "\u4E0D\u6539\u53D8\u67AA\u58F0\u3001\u540E\u5750\u4E0E\u521D\u901F\u3002"
  },
  {
    id: 201,
    key: "suppressor",
    name: "\u6D88\u97F3\u5668",
    slot: "muzzle",
    mounts: ["thread"],
    stats: {
      loudnessScale: 0.45,
      cycleScale: 1,
      adsTimeScale: 1.1,
      velocityScale: 0.96,
      weightKg: 0.35,
      ergonomics: -5
    },
    model: "suppressor",
    cost: 800,
    desc: "\u67AA\u58F0\u4F20\u5F97\u66F4\u8FD1\uFF1B\u66F4\u91CD\u3001\u5F00\u955C\u66F4\u6162\u3001\u521D\u901F\u7565\u964D\u3002"
  },
  {
    id: 202,
    key: "brake",
    name: "\u5236\u9000\u5668",
    slot: "muzzle",
    mounts: ["thread", "tube-band"],
    stats: { recoilScale: 0.86, spreadScale: 0.94, loudnessScale: 1.15, weightKg: 0.18, ergonomics: -3 },
    model: "brake",
    cost: 450,
    desc: "\u540E\u5750\u66F4\u5C0F\u3001\u6563\u5E03\u66F4\u7D27\uFF1B\u67AA\u58F0\u66F4\u54CD\u3002"
  },
  // ---- 供弹 ----
  {
    id: 300,
    key: "mag_none",
    name: "\u539F\u5382\u4F9B\u5F39",
    slot: "magazine",
    mounts: ["tube", "cylinder"],
    stats: {},
    model: "extended",
    cost: 0,
    desc: "\u4E0D\u6539\u53D8\u5BB9\u91CF\u4E0E\u6362\u5F39\u65F6\u95F4\u3002"
  },
  {
    id: 301,
    key: "extended",
    name: "\u52A0\u957F\u5F39\u4ED3",
    slot: "magazine",
    mounts: ["tube", "cylinder"],
    stats: { magazineBonus: 2, reloadScale: 1.15, weightKg: 0.2, ergonomics: -3 },
    model: "extended",
    cost: 500,
    desc: "\u5F39\u5323 +2\uFF1B\u6362\u5F39\u66F4\u6162\u3001\u66F4\u91CD\u3002"
  },
  {
    id: 302,
    key: "quick",
    name: "\u5FEB\u88C5\u5F39\u4ED3",
    slot: "magazine",
    mounts: ["tube", "cylinder"],
    stats: { magazineBonus: -1, reloadScale: 0.82, weightKg: 0.05, ergonomics: 4 },
    model: "quick",
    cost: 550,
    desc: "\u6362\u5F39\u66F4\u5FEB\u3001\u66F4\u8F7B\uFF1B\u5F39\u5323 -1\u3002"
  },
  // ---- 枪托 ----
  {
    id: 400,
    key: "stock_none",
    name: "\u539F\u5382\u67AA\u6258",
    slot: "stock",
    mounts: ["stock-screw"],
    stats: {},
    model: "heavy",
    cost: 0,
    desc: "\u4E0D\u6539\u53D8\u540E\u5750\u4E0E\u4EBA\u673A\u3002"
  },
  {
    id: 401,
    key: "heavy_stock",
    name: "\u52A0\u56FA\u67AA\u6258",
    slot: "stock",
    mounts: ["stock-screw"],
    stats: { recoilScale: 0.82, ergonomics: -8, weightKg: 0.3, adsTimeScale: 1.04 },
    model: "heavy",
    cost: 400,
    desc: "\u540E\u5750\u660E\u663E\u66F4\u5C0F\uFF1B\u66F4\u91CD\u3001\u5F00\u955C\u7565\u6162\u3002"
  },
  {
    id: 402,
    key: "light_stock",
    name: "\u8F7B\u91CF\u67AA\u6258",
    slot: "stock",
    mounts: ["stock-screw"],
    stats: { ergonomics: 10, adsTimeScale: 0.92, recoilScale: 1.15, weightKg: 0 },
    model: "light",
    cost: 520,
    desc: "\u66F4\u8F7B\u3001\u5F00\u955C\u66F4\u5FEB\uFF1B\u540E\u5750\u66F4\u5927\u3002"
  }
];
function attachmentById(id) {
  for (const attachment of WEAPON_ATTACHMENTS) if (attachment.id === id) return attachment;
  return null;
}
function isCompatible(weaponId, attachment) {
  const mounts = WEAPON_MOUNTS[weaponId]?.[attachment.slot];
  if (!mounts) return false;
  return attachment.mounts.some((tag) => mounts.includes(tag));
}
function sanitizeBuild(weaponId, slots) {
  const out = { weaponId, slots: {} };
  if (!WEAPONS[weaponId] || !slots) return out;
  for (const slot of WEAPON_SLOT_KEYS) {
    const id = slots[slot];
    if (!Number.isInteger(id) || !id || id <= 0) continue;
    const attachment = attachmentById(id);
    if (!attachment || attachment.slot !== slot) continue;
    if (!isCompatible(weaponId, attachment)) continue;
    out.slots[slot] = id;
  }
  return out;
}
function attachmentBit(id) {
  const index = WEAPON_ATTACHMENTS.findIndex((entry) => entry.id === id);
  return index >= 0 ? 1 << index >>> 0 : 0;
}
function isAttachmentOwned(id, ownedMask) {
  const attachment = attachmentById(id);
  if (!attachment) return false;
  if (attachment.cost <= 0) return true;
  return (ownedMask & attachmentBit(id)) !== 0;
}
function sanitizeOwnedBuild(weaponId, slots, ownedMask) {
  const build = sanitizeBuild(weaponId, slots);
  for (const slot of WEAPON_SLOT_KEYS) {
    const id = build.slots[slot];
    if (id && !isAttachmentOwned(id, ownedMask)) delete build.slots[slot];
  }
  return build;
}
function buildStats(build) {
  const stats = { ...BASE_STATS };
  if (!build) return stats;
  const additive = {};
  const products = { ...BASE_STATS };
  for (const slot of WEAPON_SLOT_KEYS) {
    const id = build.slots[slot];
    const attachment = id ? attachmentById(id) : null;
    if (!attachment) continue;
    for (const key of Object.keys(attachment.stats)) {
      const value = attachment.stats[key];
      if (value === void 0) continue;
      if (key === "magazineBonus" || key === "ergonomics" || key === "weightKg") {
        additive[key] = (additive[key] ?? 0) + value;
      } else {
        products[key] *= value;
      }
    }
  }
  stats.magazineBonus = clamp2(additive.magazineBonus ?? 0, -2, 4);
  stats.ergonomics = clamp2(additive.ergonomics ?? 0, -40, 40);
  stats.weightKg = Math.max(0, additive.weightKg ?? 0);
  stats.adsTimeScale = clamp2(products.adsTimeScale, 0.7, 1.8);
  stats.adsZoomScale = clamp2(products.adsZoomScale, 1, 4);
  stats.recoilScale = clamp2(products.recoilScale, 0.55, 1.35);
  stats.spreadScale = clamp2(products.spreadScale, 0.6, 1.5);
  stats.reloadScale = clamp2(products.reloadScale, 0.65, 1.6);
  stats.loudnessScale = clamp2(products.loudnessScale, 0.25, 1.4);
  stats.cycleScale = clamp2(products.cycleScale, 0.85, 1.2);
  stats.velocityScale = clamp2(products.velocityScale, 0.85, 1.1);
  return stats;
}
function effectiveWeaponSpec(base, build) {
  const stats = buildStats(build);
  return {
    ...base,
    magazine: Math.max(1, base.magazine + stats.magazineBonus),
    reloadMs: Math.round(base.reloadMs * stats.reloadScale),
    spread: base.spread * stats.spreadScale,
    adsSpread: base.adsSpread * stats.spreadScale,
    fireIntervalMs: Math.round(base.fireIntervalMs * stats.cycleScale),
    switchMs: Math.round(base.switchMs * stats.adsTimeScale),
    // 镜倍率取“枪本身”与“镜”的较大值，而不是相乘：神射手 3.8× 再装 4×
    // 不应该变成 15×。普通机瞄 1× + 4× 镜 → 4×；带镜步枪 + 2× → 仍是原倍率。
    adsZoom: (base.adsZoom ?? 1) > 1.01 ? Math.max(base.adsZoom ?? 1, stats.adsZoomScale) : stats.adsZoomScale,
    loudness: (base.loudness ?? 1) * stats.loudnessScale
  };
}
function buildFromEntries(weaponId, entries) {
  const slots = {};
  for (const entry of entries) slots[entry.slot] = entry.id;
  return sanitizeBuild(weaponId, slots);
}
function clamp2(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// E:/GithubProject/dead_kill/shared/src/loadout.ts
function createLoadout(primaryId = DEFAULT_WEAPON_ID, attachment = ATTACHMENT_NONE, build) {
  const safeBuild = sanitizeBuild(primaryId, build?.slots);
  const primarySpec = effectiveWeaponSpec(WEAPONS[primaryId], safeBuild);
  const state = {
    primaryId,
    attachment: clampAttachment(attachment),
    build: safeBuild,
    primarySpec,
    currentSlot: 0,
    ammoBySlot: filledAmmo(primaryId, safeBuild),
    reserveBySlot: filledReserve(primaryId, safeBuild),
    switchDoneTick: 0,
    // 必须显式设成"很久以前"，不能用 0：射速判定是
    // `tick - lastFireTick >= fireIntervalMs/TICK_MS`，用 0 等于让每个新玩家
    // 开局白等一整个射击间隔（温菲尔德 0.9 秒）才能打出第一枪 —— 出生就
    // 遇敌时表现为"按了左键没反应"。
    lastFireTick: -1e9
  };
  return state;
}
function magazineCap(state, slot = state.currentSlot) {
  if (slot === 0) return state.primarySpec.magazine;
  return WEAPONS[slotWeaponId(state, slot)].magazine;
}
function filledAmmo(primaryId, build) {
  const primary = effectiveWeaponSpec(WEAPONS[primaryId], sanitizeBuild(primaryId, build?.slots));
  return DEFAULT_SLOT_ORDER.map(
    (_, slot) => slot === 0 ? primary.magazine : WEAPONS[weaponForSlot(primaryId, slot)].magazine
  );
}
function filledReserve(primaryId, build) {
  const primary = effectiveWeaponSpec(WEAPONS[primaryId], sanitizeBuild(primaryId, build?.slots));
  return DEFAULT_SLOT_ORDER.map((_, slot) => {
    const spec = slot === 0 ? primary : WEAPONS[weaponForSlot(primaryId, slot)];
    if (spec.kind === "knife") return 0;
    return spec.reserve ?? spec.magazine * 4;
  });
}
function slotWeaponId(state, slot) {
  return weaponForSlot(state.primaryId, slot);
}
function heldWeapon(state) {
  if (state.currentSlot === 0 && state.primarySpec) return state.primarySpec;
  return WEAPONS[slotWeaponId(state, state.currentSlot)];
}
function heldAmmo(state) {
  return state.ammoBySlot[state.currentSlot] ?? 0;
}
function isKnife(spec) {
  return spec.kind === "knife";
}
function switchTicks(spec, scale = 1) {
  return Math.ceil(spec.switchMs * scale / TICK_MS);
}
function isSwitching(state, tick) {
  return tick < state.switchDoneTick;
}
function requestSwitch(state, slot, tick, switchScale2 = 1) {
  if (slot !== 0 && slot !== 1 && slot !== 2) return false;
  if (slot === state.currentSlot) return false;
  state.currentSlot = slot;
  state.switchDoneTick = tick + switchTicks(heldWeapon(state), switchScale2);
  return true;
}
function canFire(state, tick, intervalScale = 1) {
  if (isSwitching(state, tick)) return false;
  const spec = heldWeapon(state);
  if (tick - state.lastFireTick < spec.fireIntervalMs * intervalScale / TICK_MS) return false;
  if (isKnife(spec)) return true;
  return heldAmmo(state) > 0;
}
function consumeAmmo(state) {
  if (isKnife(heldWeapon(state))) return;
  state.ammoBySlot[state.currentSlot] = Math.max(0, heldAmmo(state) - 1);
}
function refillSlot(state) {
  const slot = state.currentSlot;
  const spec = heldWeapon(state);
  if (isKnife(spec)) return 0;
  const current = state.ammoBySlot[slot] ?? 0;
  const reserve = state.reserveBySlot[slot] ?? 0;
  const take = Math.min(Math.max(0, magazineCap(state) - current), reserve);
  state.ammoBySlot[slot] = current + take;
  state.reserveBySlot[slot] = reserve - take;
  return take;
}
function canReload(state) {
  const spec = heldWeapon(state);
  if (isKnife(spec)) return false;
  const current = state.ammoBySlot[state.currentSlot] ?? 0;
  const reserve = state.reserveBySlot[state.currentSlot] ?? 0;
  return current < magazineCap(state) && reserve > 0;
}
function addReserve(state, rounds) {
  const spec = heldWeapon(state);
  if (isKnife(spec) || rounds <= 0) return;
  state.reserveBySlot[state.currentSlot] = (state.reserveBySlot[state.currentSlot] ?? 0) + rounds;
}
function resetLoadout(state) {
  state.currentSlot = 0;
  state.switchDoneTick = 0;
  state.ammoBySlot = filledAmmo(state.primaryId, state.build);
  state.reserveBySlot = filledReserve(state.primaryId, state.build);
}

// E:/GithubProject/dead_kill/shared/src/protocol.ts
var Msg = {
  /** C→S 连接后第一条：协议版本 + 昵称。 */
  Hello: 1,
  /** S→C 握手确认：自己的 id + 世界配置。 */
  Welcome: 2,
  /** C→S 每帧输入（可批量补发）。 */
  Input: 3,
  /** S→C 状态快照。 */
  Snapshot: 4,
  /** S→C 对自己发出的输入的最后处理序号（用于丢弃已确认的预测）。 */
  Ack: 5,
  /** S→C 一次性事件：命中、死亡、开枪声。 */
  Event: 6,
  /** 双向：聊天/系统提示（纯文本）。 */
  Text: 7,
  /**
   * S→C 比赛目标状态（线索/放逐/撤离）。
   *
   * 独立一个包而不是并进快照：快照 20Hz、每个字节都要为位置服务，而目标
   * 状态十几秒才变一次。并进去等于为了一个 20 秒的进度条，让每一帧的每个
   * 玩家快照多背 12 字节。
   */
  Objective: 8,
  /**
   * C→S 切槽请求：u8 slot。
   *
   * 不塞进 InputPacket 的 buttons 位：输入包是"每帧可批量补发"的移动意图，
   * 丢一个包由下一个补上；切枪是一次离散指令，混进可重复的按钮位就得额外
   * 发明"边沿还是持续"的语义，而服务端只想要"他按了 1 键"这一个事实。
   */
  SwitchSlot: 9,
  /**
   * S→C 昵称名单：id → 昵称。加入/离开/改名时广播全量。
   *
   * 击杀播报和队友列表要显示玩家自己起的代号，而不是「猎人 #7」。
   * 快照是 20Hz 的高频包，不能为了十几个名字每帧背字符串；名单一次只有
   * 十几条、几秒才变一次，所以单独一个低频包。
   */
  Names: 10,
  /**
   * S→C 战利品/搜索状态，**只发给本人**。
   *
   * 为什么不并进快照：快照是广播包（16 个人都收），而"我身上多少钱、
   * 我搜到几成、我旁边哪个箱子能搜"只对一个人有意义。并进去等于每秒
   * 给 15 个不相干的人各推 20 次别人的钱包。
   */
  Loot: 11,
  /**
   * C→S 主武器选择：u8 kind + u16le 武器 id。
   *
   * 为什么不做进 Hello：Hello 尾部已经是「u8 长度 + 字符串」的可选段，
   * 长度为 0 表示"没有这一段"。在它后面再接定长字段，解析就得先判断那个
   * 长度字节到底是"空串"还是"下一段的开头"——这种二义性是二进制协议里
   * 最容易写错、又最难查的地方（错了只是静默错位）。选枪本来就是进游戏后
   * 一次性的独立指令，单独一个包最省事。
   */
  Loadout: 12,
  /**
   * S→C 个人结算。只发给本人：撤离成功/失败、战利品与赏金、金币收入。
   *
   * 以前客户端拿全局 `outcome` 推自己的结果，非携带者会“被撤离成功”；
   * 现在服务端按每个人是否真的走出去结算，客户端只显示服务端给的账。
   */
  Result: 13,
  /**
   * S→C 权威档案：金币、已解锁天赋、已解锁配件、已购买随身补给。
   *
   * 大厅在进场前用 HTTP `/api/profile` 读同一份；进局后再发一次，是为了让
   * “服务端把未拥有天赋/配件洗掉”这件事对客户端可见。
   */
  Profile: 14,
  /**
   * S→C 背包全量（只发给本人）。
   *
   * 负载是 `u8 kind + u16le 字节长 + UTF-8 JSON`。背包是**低频交互**（玩家
   * 开 Tab、拖一件东西才变一次），不必像快照那样为每个字节较劲；而逐字段
   * 二进制编解码要写几百行易错代码（容器嵌套、可选字段、变长数组），
   * JSON 让"两端同一份结构"这件事没有第二种解释。
   *
   * 长度前缀仍然必要：WebSocket 的 message 边界确实自带分帧，但服务端
   * 也会把这些包和其他消息拼在同一条 TCP 流里做测试/回放，靠首字节 + 长度
   * 才能在不依赖分帧的地方解析。
   */
  Inventory: 15,
  /**
   * C→S 背包操作：移动 / 旋转 / 拆分 / 丢弃 / 使用。
   *
   * 与输入包分开：背包操作是离散事务（要么整件搬过去、要么原样不动），
   * 混进每帧可重发的输入会让"拖到一半松手"变成一串中间态。
   */
  InventoryAction: 16
};
var EventKind = {
  Shot: 1,
  Hit: 2,
  Death: 3,
  Respawn: 4,
  /** 子弹打中怪物。不能复用 Hit：Hit 的 victimId 与玩家 id 共用一套编号。 */
  MonsterHit: 5,
  MonsterDeath: 6,
  /** 怪物开枪：客户端据此画曳光、按距离放枪声。 */
  MonsterShot: 7,
  /** Boss 范围脉冲（钟声 / 砸地）：客户端画地面冲击环并放对应的低频声。 */
  BossPulse: 8
};
var INPUT_WITHOUT_SEQ = 4 + 1 + 1 + 2 + 2 + 2 + 2 + 1;
var INPUT_SIZE = 4 + INPUT_WITHOUT_SEQ;
function readInput(view, offset) {
  return {
    seq: view.getUint32(offset, true),
    dtMs: view.getFloat32(offset + 4, true),
    forward: view.getInt8(offset + 8),
    right: view.getInt8(offset + 9),
    yaw: dequantizeAngle(view.getUint16(offset + 10, true)),
    pitch: dequantizeAngle(view.getUint16(offset + 12, true)),
    aimYaw: dequantizeAngle(view.getUint16(offset + 14, true)),
    aimPitch: dequantizeAngle(view.getUint16(offset + 16, true)),
    buttons: view.getUint8(offset + 18)
  };
}
var SWITCH_SLOT_SIZE = 1 + 1;
function decodeSwitchSlot(buffer) {
  const view = new DataView(buffer);
  if (view.getUint8(0) !== Msg.SwitchSlot) throw new Error("\u4E0D\u662F\u5207\u67AA\u5305");
  return view.getUint8(1);
}
var LOADOUT_SIZE = 1 + 2 + 4 + 1 + 1 + 1 + 1;
function decodeLoadout(buffer) {
  if (buffer.byteLength < LOADOUT_SIZE) throw new Error("\u9009\u67AA\u5305\u4E0D\u5B8C\u6574");
  const view = new DataView(buffer);
  if (view.getUint8(0) !== Msg.Loadout) throw new Error("\u4E0D\u662F\u9009\u67AA\u5305");
  const contract = buffer.byteLength > 7 ? view.getUint8(7) : 0;
  const extras = buffer.byteLength > 8 ? view.getUint8(8) : 0;
  const attachment = buffer.byteLength > 9 ? view.getUint8(9) : 0;
  const squad = buffer.byteLength > 10 ? view.getUint8(10) : 0;
  let offset = LOADOUT_SIZE;
  let partyId = "";
  if (offset < buffer.byteLength) {
    const len = view.getUint8(offset);
    offset++;
    if (len > 0 && offset + len <= buffer.byteLength) {
      partyId = new TextDecoder().decode(new Uint8Array(buffer, offset, len));
    }
    offset += len;
  }
  let build;
  if (offset < buffer.byteLength) {
    const count = view.getUint8(offset);
    offset++;
    const entries = [];
    for (let i = 0; i < count; i++) {
      if (offset + 3 > buffer.byteLength) break;
      const slot = slotFromCode(view.getUint8(offset));
      const id = view.getUint16(offset + 1, true);
      offset += 3;
      if (slot) entries.push({ slot, id });
    }
    build = buildFromEntries(view.getUint16(1, true), entries);
  }
  return {
    weaponId: view.getUint16(1, true),
    traits: view.getUint32(3, true),
    contract,
    extras,
    attachment,
    squad,
    partyId,
    build
  };
}
var RESULT_REASON_EXTRACT = 0;
var RESULT_REASON_TIME = 1;
var RESULT_FLAG_ESCAPED = 1 << 0;
var RESULT_FLAG_BOUNTY = 1 << 1;
var RESULT_SIZE = 13;
function encodeResult(packet) {
  const buffer = new ArrayBuffer(RESULT_SIZE);
  const view = new DataView(buffer);
  view.setUint8(0, Msg.Result);
  let flags = 0;
  if (packet.escaped) flags |= RESULT_FLAG_ESCAPED;
  if (packet.bounty) flags |= RESULT_FLAG_BOUNTY;
  view.setUint8(1, flags);
  view.setUint16(2, Math.max(0, Math.min(65535, Math.round(packet.lootValue))), true);
  view.setUint16(4, Math.max(0, Math.min(65535, Math.round(packet.bountyValue))), true);
  view.setUint16(6, Math.max(0, Math.min(65535, Math.round(packet.coinsEarned))), true);
  view.setUint32(8, Math.max(0, Math.round(packet.coinsTotal)) >>> 0, true);
  view.setUint8(12, Math.max(0, Math.min(255, packet.reason)));
  return buffer;
}
var PROFILE_SIZE = 18;
function encodeProfile(packet) {
  const buffer = new ArrayBuffer(PROFILE_SIZE);
  const view = new DataView(buffer);
  view.setUint8(0, Msg.Profile);
  view.setUint32(1, Math.max(0, Math.round(packet.coins)) >>> 0, true);
  view.setUint32(5, packet.traitOwned >>> 0, true);
  view.setUint32(9, packet.attachmentOwned >>> 0, true);
  view.setUint8(13, packet.extrasOwned & 255);
  view.setUint32(14, packet.activeTraits >>> 0, true);
  return buffer;
}
var PLAYER_SNAPSHOT_SIZE = 2 + // id
4 * 3 + // x, y, z（毫米整数）
2 * 3 + // vx, vy, vz（米×1000）
2 + // yaw
2 + // pitch
2 + // health
2 + // flags（u16：滑铲/翻越/攀爬/倒地）
1 + // team
1 + // weaponId
1 + // ammo
1 + // reserve
1 + // slot
4;
var MonsterKindCode = {
  Grunt: 0,
  Hound: 1,
  Gunner: 2,
  Boss: 3,
  Bellkeeper: 4,
  Golem: 5,
  Conductor: 6
};
var MonsterStateCode = {
  Idle: 0,
  Chase: 1,
  Attack: 2,
  Dead: 3,
  Special: 4,
  /** 去最后目击点/声源查看。客户端暂时复用 chase 步态。 */
  Investigate: 5,
  /** 到达后绕圈搜索。客户端暂时复用 idle 呼吸。 */
  Search: 6,
  /**
   * 音频层：位置已量化，客户端不渲染模型，只用来播脚步/嚎叫。
   * 追加的 u8 状态码，快照布局不变；旧客户端会落到 idle 分支。
   */
  AudioOnly: 7
};
var MONSTER_SNAPSHOT_SIZE = 2 + // id
1 + // kind
1 + // state
4 * 3 + // x, y, z（毫米整数）
2 + // yaw
2;
var SNAPSHOT_HEADER = 1 + 4 + 8 + 2 + 2;
function encodeSnapshot(snapshot) {
  const players = snapshot.players;
  const monsters = snapshot.monsters;
  const size = SNAPSHOT_HEADER + players.length * PLAYER_SNAPSHOT_SIZE + monsters.length * MONSTER_SNAPSHOT_SIZE;
  const buffer = new ArrayBuffer(size);
  const view = new DataView(buffer);
  view.setUint8(0, Msg.Snapshot);
  view.setUint32(1, snapshot.tick >>> 0, true);
  view.setFloat64(5, snapshot.serverTime, true);
  view.setUint16(13, players.length, true);
  view.setUint16(15, monsters.length, true);
  let off = SNAPSHOT_HEADER;
  for (const p of snapshot.players) {
    view.setUint16(off, p.id, true);
    view.setInt32(off + 2, Math.round(p.x * 1e3), true);
    view.setInt32(off + 6, Math.round(p.y * 1e3), true);
    view.setInt32(off + 10, Math.round(p.z * 1e3), true);
    view.setInt16(off + 14, Math.round(p.vx * 1e3), true);
    view.setInt16(off + 16, Math.round(p.vy * 1e3), true);
    view.setInt16(off + 18, Math.round(p.vz * 1e3), true);
    view.setUint16(off + 20, quantizeAngle(p.yaw), true);
    view.setUint16(off + 22, quantizeAngle(p.pitch), true);
    view.setUint16(off + 24, Math.max(0, Math.round(p.health)), true);
    view.setUint16(off + 26, p.flags & 65535, true);
    view.setUint8(off + 28, p.team & 255);
    view.setUint8(off + 29, p.weaponId & 255);
    view.setUint8(off + 30, p.ammo & 255);
    view.setUint8(off + 31, p.reserve & 255);
    view.setUint8(off + 32, p.slot & 255);
    view.setUint32(off + 33, p.ackSeq >>> 0, true);
    off += PLAYER_SNAPSHOT_SIZE;
  }
  for (const m of monsters) {
    view.setUint16(off, m.id, true);
    view.setUint8(off + 2, m.kind & 255);
    view.setUint8(off + 3, m.state & 255);
    view.setInt32(off + 4, Math.round(m.x * 1e3), true);
    view.setInt32(off + 8, Math.round(m.y * 1e3), true);
    view.setInt32(off + 12, Math.round(m.z * 1e3), true);
    view.setUint16(off + 16, quantizeAngle(m.yaw), true);
    view.setUint16(off + 18, Math.max(0, Math.round(m.health)), true);
    off += MONSTER_SNAPSHOT_SIZE;
  }
  return buffer;
}
function decodeInputPacket(buffer) {
  const view = new DataView(buffer);
  if (view.getUint8(0) !== Msg.Input) throw new Error("\u4E0D\u662F\u8F93\u5165\u5305");
  const n = Math.min(view.getUint8(1), MAX_INPUTS_PER_PACKET);
  const ackedTick = view.getUint32(2, true);
  const inputs = [];
  let off = 6;
  for (let i = 0; i < n; i++) {
    inputs.push(readInput(view, off));
    off += INPUT_SIZE;
  }
  return { inputs, ackedTick };
}
var EVENT_BASE = 1 + 1 + 1;
var EVENT_POINT = 3 * 4;
var MAX_EVENT_SIZE = EVENT_BASE + 1 + 2 + EVENT_POINT * 2 + 4 + 1;
function encodeEvents(events) {
  const buffer = new ArrayBuffer(2 + events.length * MAX_EVENT_SIZE);
  const view = new DataView(buffer);
  view.setUint8(0, Msg.Event);
  view.setUint8(1, events.length);
  let off = 2;
  for (const ev of events) {
    view.setUint8(off, Msg.Event);
    view.setUint8(off + 1, ev.kind);
    if (ev.kind === EventKind.Shot) {
      view.setUint16(off + 2, ev.playerId, true);
      view.setFloat32(off + 4, ev.origin.x, true);
      view.setFloat32(off + 8, ev.origin.y, true);
      view.setFloat32(off + 12, ev.origin.z, true);
      view.setFloat32(off + 16, ev.dir.x, true);
      view.setFloat32(off + 20, ev.dir.y, true);
      view.setFloat32(off + 24, ev.dir.z, true);
      view.setUint8(off + 28, ev.weaponId);
      view.setUint8(off + 29, ev.attachment ?? 0);
      off += 30;
    } else if (ev.kind === EventKind.Hit) {
      view.setUint16(off + 2, ev.attackerId, true);
      view.setUint16(off + 4, ev.victimId, true);
      view.setUint16(off + 6, Math.round(ev.damage), true);
      view.setUint8(off + 8, ev.headshot ? 1 : 0);
      view.setFloat32(off + 9, ev.point.x, true);
      view.setFloat32(off + 13, ev.point.y, true);
      view.setFloat32(off + 17, ev.point.z, true);
      off += 21;
    } else if (ev.kind === EventKind.Death) {
      view.setUint16(off + 2, ev.victimId, true);
      view.setUint16(off + 4, ev.killerId, true);
      view.setUint8(off + 6, ev.headshot ? 1 : 0);
      off += 7;
    } else if (ev.kind === EventKind.MonsterHit) {
      view.setUint16(off + 2, ev.attackerId, true);
      view.setUint16(off + 4, ev.monsterId, true);
      view.setUint16(off + 6, Math.round(ev.damage), true);
      view.setFloat32(off + 8, ev.point.x, true);
      view.setFloat32(off + 12, ev.point.y, true);
      view.setFloat32(off + 16, ev.point.z, true);
      off += 20;
    } else if (ev.kind === EventKind.MonsterDeath) {
      view.setUint16(off + 2, ev.monsterId, true);
      view.setUint16(off + 4, ev.killerId, true);
      view.setUint8(off + 6, ev.monsterKind & 255);
      off += 7;
    } else if (ev.kind === EventKind.MonsterShot) {
      view.setUint16(off + 2, ev.monsterId, true);
      view.setUint8(off + 4, ev.hit ? 1 : 0);
      view.setFloat32(off + 5, ev.origin.x, true);
      view.setFloat32(off + 9, ev.origin.y, true);
      view.setFloat32(off + 13, ev.origin.z, true);
      view.setFloat32(off + 17, ev.dir.x, true);
      view.setFloat32(off + 21, ev.dir.y, true);
      view.setFloat32(off + 25, ev.dir.z, true);
      view.setFloat32(off + 29, ev.distance, true);
      off += 33;
    } else if (ev.kind === EventKind.BossPulse) {
      view.setUint16(off + 2, ev.monsterId, true);
      view.setFloat32(off + 4, ev.x, true);
      view.setFloat32(off + 8, ev.y, true);
      view.setFloat32(off + 12, ev.z, true);
      view.setFloat32(off + 16, ev.radius, true);
      off += 20;
    } else {
      view.setUint16(off + 2, ev.playerId, true);
      view.setFloat32(off + 4, ev.position.x, true);
      view.setFloat32(off + 8, ev.position.y, true);
      view.setFloat32(off + 12, ev.position.z, true);
      off += 16;
    }
  }
  return buffer.slice(0, off);
}
function truncateUtf8(text, maxBytes) {
  let out = "";
  let used = 0;
  for (const ch of text) {
    const size = new TextEncoder().encode(ch).length;
    if (used + size > maxBytes) break;
    out += ch;
    used += size;
  }
  return out;
}
var LEVEL_ID_MAX_BYTES = 32;
function writeTail(view, offset, value) {
  const bytes = new TextEncoder().encode(value);
  view.setUint8(offset, bytes.length);
  new Uint8Array(view.buffer, view.byteOffset + offset + 1, bytes.length).set(bytes);
}
function readTail(view, offset) {
  if (offset + 1 > view.byteLength) return null;
  const len = view.getUint8(offset);
  if (len === 0 || offset + 1 + len > view.byteLength) return null;
  return new TextDecoder().decode(
    new Uint8Array(view.buffer, view.byteOffset + offset + 1, len)
  );
}
function tailByteLength(value) {
  return value ? 1 + new TextEncoder().encode(value).length : 0;
}
function clampLevelId(levelId) {
  return levelId ? levelId.slice(0, LEVEL_ID_MAX_BYTES) : "";
}
function decodeHello(buffer) {
  const view = new DataView(buffer);
  if (view.getUint8(0) !== Msg.Hello) throw new Error("\u4E0D\u662F\u63E1\u624B\u5305");
  const version = view.getUint16(1, true);
  const len = view.getUint8(3);
  const nickname = new TextDecoder().decode(new Uint8Array(buffer, 4, len));
  let offset = 4 + len;
  let levelId = null;
  if (offset + 1 <= view.byteLength) {
    const levelLen = view.getUint8(offset);
    offset += 1;
    if (levelLen > 0 && offset + levelLen <= view.byteLength) {
      levelId = new TextDecoder().decode(new Uint8Array(buffer, offset, levelLen));
    }
    offset += levelLen;
  }
  let partyId = null;
  if (offset + 1 <= view.byteLength) {
    const partyLen = view.getUint8(offset);
    offset += 1;
    if (partyLen > 0 && offset + partyLen <= view.byteLength) {
      partyId = new TextDecoder().decode(new Uint8Array(buffer, offset, partyLen));
    }
    offset += partyLen;
  }
  let profileId = null;
  if (offset < view.byteLength) {
    const profileLen = view.getUint8(offset);
    offset += 1;
    if (profileLen > 0 && offset + profileLen <= view.byteLength) {
      profileId = new TextDecoder().decode(new Uint8Array(buffer, offset, profileLen));
    }
    offset += profileLen;
  }
  const partyCode = readTail(view, offset);
  if (offset + 1 <= view.byteLength) offset += 1 + view.getUint8(offset);
  let timeBand = null;
  if (offset + 1 <= view.byteLength) {
    const timeLen = view.getUint8(offset);
    offset += 1;
    if (timeLen > 0 && offset + timeLen <= view.byteLength) {
      timeBand = new TextDecoder().decode(new Uint8Array(buffer, offset, timeLen));
    }
  }
  return { version, nickname, levelId, partyId, profileId, partyCode, timeBand };
}
var WELCOME_SIZE = 5 + 8 + 3 * 4;
function encodeWelcome(payload) {
  const tail = clampLevelId(payload.levelId);
  const buffer = new ArrayBuffer(WELCOME_SIZE + tailByteLength(tail));
  const view = new DataView(buffer);
  view.setUint8(0, Msg.Welcome);
  view.setUint16(1, payload.playerId, true);
  view.setUint8(3, payload.tickRate);
  view.setUint8(4, payload.snapshotRate);
  view.setFloat64(5, payload.serverTime, true);
  view.setFloat32(13, payload.spawn.x, true);
  view.setFloat32(17, payload.spawn.y, true);
  view.setFloat32(21, payload.spawn.z, true);
  if (tail) writeTail(view, WELCOME_SIZE, tail);
  return buffer;
}
var LOOT_ITEM = { Bandage: 0, Ammo: 1, Liquor: 2, Watch: 3 };
var LOOT_ITEM_NAME = {
  [LOOT_ITEM.Bandage]: "\u7EF7\u5E26",
  [LOOT_ITEM.Ammo]: "\u5F39\u836F",
  [LOOT_ITEM.Liquor]: "\u70C8\u9152",
  [LOOT_ITEM.Watch]: "\u6000\u8868"
};
var LOOT_HEADER = 1 + 2 + 1 + 2 + 2 + 1 + 1 + 1 + 1 + 1 + 1;
var LOOT_ITEM_SIZE = 2;
var LOOT_COUNT_MAX = 255;
var LOOT_MAX_ITEMS = 255;
var LOOT_VALUE_MAX = 65535;
function encodeLoot(p) {
  const count = Math.min(p.items.length, LOOT_MAX_ITEMS);
  const buffer = new ArrayBuffer(LOOT_HEADER + count * LOOT_ITEM_SIZE);
  const view = new DataView(buffer);
  view.setUint8(0, Msg.Loot);
  view.setUint16(1, Math.max(0, Math.min(LOOT_VALUE_MAX, Math.round(p.value))), true);
  view.setUint8(3, Math.max(0, Math.min(100, Math.round(p.searchPct))));
  view.setInt16(4, clampSpotId(p.searchSpotId), true);
  view.setInt16(6, clampSpotId(p.nearSpotId), true);
  view.setUint8(8, count);
  view.setUint8(9, Math.max(0, Math.min(LOOT_COUNT_MAX, Math.round(p.bandages))));
  view.setUint8(10, Math.max(0, Math.min(100, Math.round(p.healPct))));
  view.setUint8(11, Math.max(0, Math.min(255, p.contract)));
  view.setUint8(12, Math.max(0, Math.min(255, p.contractProgress)));
  view.setUint8(13, Math.max(0, Math.min(100, Math.round(p.revivePct))));
  let off = LOOT_HEADER;
  for (let i = 0; i < count; i++) {
    const item = p.items[i];
    view.setUint8(off, item.id & 255);
    view.setUint8(off + 1, Math.max(0, Math.min(LOOT_COUNT_MAX, item.count | 0)));
    off += LOOT_ITEM_SIZE;
  }
  return buffer;
}
var SPOT_ID_NONE = -1;
var SPOT_ID_MIN = -64;
function clampSpotId(id) {
  if (!Number.isFinite(id)) return SPOT_ID_NONE;
  return Math.max(SPOT_ID_MIN, Math.min(32767, Math.trunc(id)));
}
var TEXT_MAX_BYTES = 255;
function encodeText(text) {
  const bytes = new TextEncoder().encode(text).slice(0, TEXT_MAX_BYTES);
  const buffer = new ArrayBuffer(2 + bytes.length);
  const view = new DataView(buffer);
  view.setUint8(0, Msg.Text);
  view.setUint8(1, bytes.length);
  new Uint8Array(buffer, 2).set(bytes);
  return buffer;
}
var NAME_ROSTER_MAX = 64;
var NAME_ENTRY_MAX_BYTES = 48;
function encodeNames(entries) {
  const list = entries.slice(0, NAME_ROSTER_MAX);
  const encoder = new TextEncoder();
  const encoded = [];
  let total = 2;
  for (const entry of list) {
    const bytes = encoder.encode(truncateUtf8(entry.name, NAME_ENTRY_MAX_BYTES));
    encoded.push(bytes);
    total += 3 + bytes.length;
  }
  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  view.setUint8(0, Msg.Names);
  view.setUint8(1, list.length);
  let offset = 2;
  for (let i = 0; i < list.length; i++) {
    const bytes = encoded[i];
    view.setUint16(offset, list[i].id & 65535, true);
    view.setUint8(offset + 2, bytes.length);
    new Uint8Array(buffer, offset + 3, bytes.length).set(bytes);
    offset += 3 + bytes.length;
  }
  return buffer;
}
var JSON_PAYLOAD_MAX = 6e4;
var JSON_ENCODER = new TextEncoder();
var JSON_DECODER = new TextDecoder();
function encodeJsonPacket(kind, payload) {
  const bytes = JSON_ENCODER.encode(JSON.stringify(payload));
  if (bytes.length > JSON_PAYLOAD_MAX) throw new Error("\u5305\u4F53\u8FC7\u5927");
  const buffer = new ArrayBuffer(3 + bytes.length);
  const view = new DataView(buffer);
  view.setUint8(0, kind);
  view.setUint16(1, bytes.length, true);
  new Uint8Array(buffer, 3).set(bytes);
  return buffer;
}
function decodeJsonPayload(buffer, kind) {
  const view = new DataView(buffer);
  if (view.byteLength < 3) throw new Error("\u5305\u957F\u5EA6\u4E0D\u8DB3");
  if (view.getUint8(0) !== kind) throw new Error("\u5305\u7C7B\u578B\u4E0D\u7B26");
  const len = view.getUint16(1, true);
  if (len > JSON_PAYLOAD_MAX || 3 + len !== view.byteLength) throw new Error("\u5305\u957F\u5EA6\u4E0D\u7B26");
  if (len === 0) return null;
  return JSON.parse(JSON_DECODER.decode(new Uint8Array(buffer, 3, len)));
}
function encodeInventory(packet) {
  return encodeJsonPacket(Msg.Inventory, packet);
}
function decodeInventoryAction(buffer) {
  const raw = decodeJsonPayload(buffer, Msg.InventoryAction);
  if (!raw || typeof raw !== "object") throw new Error("\u64CD\u4F5C\u5305\u4E3A\u7A7A");
  const op = raw.op;
  if (op === "pack") return { op: "pack" };
  const uid = toPositiveInt(raw.uid);
  if (uid === null) throw new Error("uid \u975E\u6CD5");
  if (op === "move") {
    const to = raw.to === "pockets" ? "pockets" : raw.to === "backpack" ? "backpack" : null;
    if (!to) throw new Error("\u76EE\u6807\u5BB9\u5668\u975E\u6CD5");
    const x = toGridCoord(raw.x);
    const y = toGridCoord(raw.y);
    if (x === null || y === null) throw new Error("\u5750\u6807\u975E\u6CD5");
    return { op: "move", uid, to, x, y, rotated: raw.rotated === true };
  }
  if (op === "split") {
    const count = toPositiveInt(raw.count);
    if (count === null) throw new Error("\u6570\u91CF\u975E\u6CD5");
    return { op: "split", uid, count };
  }
  if (op === "drop") return { op: "drop", uid };
  if (op === "use") return { op: "use", uid };
  throw new Error("\u672A\u77E5\u80CC\u5305\u64CD\u4F5C");
}
function toPositiveInt(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0 || n > 2147483647) return null;
  return n;
}
function toGridCoord(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > 255) return null;
  return n;
}

// E:/GithubProject/dead_kill/shared/src/hit.ts
import { ColliderDesc, Ray } from "@dimforge/rapier3d-compat";
function traceShot(world, options) {
  const dir = lookDirectionFrom(options.dir);
  const ray = new Ray(
    { x: options.origin.x, y: options.origin.y, z: options.origin.z },
    { x: dir.x, y: dir.y, z: dir.z }
  );
  const hit = world.castRay(
    ray,
    options.maxDistance,
    true,
    void 0,
    void 0,
    options.exclude,
    void 0,
    options.filter
  );
  if (!hit) {
    return {
      hit: false,
      collider: null,
      point: vecAdd(options.origin, vecScale(dir, options.maxDistance)),
      distance: options.maxDistance,
      headshot: false,
      hitPlayer: false
    };
  }
  const distance = hit.timeOfImpact;
  const point = vecAdd(options.origin, vecScale(dir, distance));
  const target = options.classify(hit.collider);
  const headshot = target ? point.y - target.feetY >= (target.headMinHeight ?? HEAD_MIN_HEIGHT) : false;
  return {
    hit: true,
    collider: hit.collider,
    point,
    distance,
    headshot,
    hitPlayer: target !== null
  };
}
function rayCapsule(origin, dir, a, b6, radius) {
  const ba = vecSub(b6, a);
  const oa = vecSub(origin, a);
  const baba = vecDot(ba, ba);
  const bard = vecDot(ba, dir);
  const baoa = vecDot(ba, oa);
  const rdoa = vecDot(dir, oa);
  const oaoa = vecDot(oa, oa);
  let best = null;
  if (baba > 1e-9) {
    const k2 = baba - bard * bard;
    const k1 = baba * rdoa - baoa * bard;
    const k0 = baba * oaoa - baoa * baoa - radius * radius * baba;
    if (Math.abs(k2) > 1e-9) {
      const disc = k1 * k1 - k2 * k0;
      if (disc > 0) {
        const t = (-k1 - Math.sqrt(disc)) / k2;
        const along = baoa + t * bard;
        if (t > 0 && along > 0 && along < baba) best = t;
      }
    }
  }
  for (const cap of [a, b6]) {
    const oc = vecSub(origin, cap);
    const bq = vecDot(oc, dir);
    const cq = vecDot(oc, oc) - radius * radius;
    const disc = bq * bq - cq;
    if (disc > 0) {
      const t = -bq - Math.sqrt(disc);
      if (t > 0 && (best === null || t < best)) best = t;
    }
  }
  return best;
}
function lookDirectionFrom(dir) {
  const len = Math.hypot(dir.x, dir.y, dir.z);
  if (len < 1e-6) return { x: 0, y: 0, z: -1 };
  return { x: dir.x / len, y: dir.y / len, z: dir.z / len };
}
function aimDirection(yaw, pitch, weapon, ads, seed, spreadScale2 = 1) {
  const base = lookDirection(yaw, pitch);
  const spread = (ads ? weapon.adsSpread : weapon.spread) * spreadScale2;
  if (spread <= 0) return base;
  const r = mulberry32(seed);
  const angle = r() * Math.PI * 2;
  const radius = Math.sqrt(r()) * spread;
  const up = Math.abs(base.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const right = normalize(cross(base, up));
  const realUp = cross(right, base);
  return normalize({
    x: base.x + (right.x * Math.cos(angle) + realUp.x * Math.sin(angle)) * radius,
    y: base.y + (right.y * Math.cos(angle) + realUp.y * Math.sin(angle)) * radius,
    z: base.z + (right.z * Math.cos(angle) + realUp.z * Math.sin(angle)) * radius
  });
}
function cross(a, b6) {
  return {
    x: a.y * b6.z - a.z * b6.y,
    y: a.z * b6.x - a.x * b6.z,
    z: a.x * b6.y - a.y * b6.x
  };
}
function normalize(a) {
  const len = Math.hypot(a.x, a.y, a.z);
  return len > 1e-6 ? { x: a.x / len, y: a.y / len, z: a.z / len } : { x: 0, y: 0, z: -1 };
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function damageAt(weapon, distance, headshot) {
  let dmg = weapon.damage;
  if (distance > weapon.effectiveRange) {
    const over = distance - weapon.effectiveRange;
    const falloff = Math.max(0, 1 - over / (weapon.effectiveRange * 2));
    dmg *= 0.4 + 0.6 * falloff;
  }
  if (headshot) dmg *= weapon.headMultiplier;
  return dmg;
}
function meleeStrike(eye, dir, spec, candidates, overrides) {
  const range = overrides?.range ?? spec.meleeRange ?? spec.effectiveRange;
  const cosArc = Math.cos(overrides?.arc ?? spec.meleeArc ?? 0);
  const aim = vecNormalize(dir);
  let best = null;
  for (const c of candidates) {
    const dx = c.lower.x - eye.x;
    const dz = c.lower.z - eye.z;
    const flat = Math.hypot(dx, dz);
    const skin = Math.max(0, flat - c.radius);
    const slope = Math.hypot(aim.x, aim.z) > 1e-6 ? aim.y / Math.hypot(aim.x, aim.z) : 0;
    const pointY = clamp(eye.y + slope * skin, c.lower.y, c.upper.y);
    const point = flat > 1e-6 ? { x: eye.x + dx / flat * skin, y: pointY, z: eye.z + dz / flat * skin } : { x: c.lower.x, y: pointY, z: c.lower.z };
    const toTarget = vecSub(point, eye);
    const distance = vecLength(toTarget);
    if (distance <= 1e-6 || distance > range) continue;
    if (vecDot(aim, vecScale(toTarget, 1 / distance)) < cosArc) continue;
    if (best && distance >= best.distance) continue;
    best = {
      id: c.id,
      distance,
      point,
      headshot: point.y - c.feetY >= (c.headMinHeight ?? HEAD_MIN_HEIGHT)
    };
  }
  return best;
}

// E:/GithubProject/dead_kill/shared/src/items.ts
var ItemError = class extends Error {
};
var ITEM_DEFS = [
  { id: 1, key: "ammo_45lc", name: ".45 \u957F\u67EF\u5C14\u7279", kind: "ammo", w: 1, h: 1, stack: 30, weight: 0.02, value: 3, model: "ammo-box" },
  { id: 2, key: "ammo_12g", name: "12 \u53F7\u9730\u5F39", kind: "ammo", w: 1, h: 1, stack: 20, weight: 0.05, value: 5, model: "ammo-box" },
  { id: 3, key: "medkit_small", name: "\u5C0F\u6025\u6551\u5305", kind: "med", w: 1, h: 2, stack: 1, weight: 0.4, value: 45, model: "medkit", use: { heal: 35, timeMs: 2600 } },
  { id: 4, key: "medkit_large", name: "\u6218\u5730\u533B\u7597\u5305", kind: "med", w: 2, h: 2, stack: 1, weight: 1.1, value: 120, model: "medkit", use: { heal: 90, timeMs: 5200 } },
  { id: 5, key: "valuable_watch", name: "\u94F6\u6000\u8868", kind: "valuable", w: 1, h: 1, stack: 1, weight: 0.15, value: 180, model: "valuable" },
  { id: 6, key: "valuable_icon", name: "\u9540\u91D1\u5723\u50CF", kind: "valuable", w: 1, h: 2, stack: 1, weight: 0.6, value: 320, model: "valuable" },
  { id: 7, key: "key_sawmill", name: "\u952F\u6728\u5382\u94A5\u5319", kind: "key", w: 1, h: 1, stack: 1, weight: 0.02, value: 0, model: "key" },
  { id: 8, key: "material_gear", name: "\u9EC4\u94DC\u9F7F\u8F6E", kind: "material", w: 1, h: 1, stack: 8, weight: 0.2, value: 25, model: "material" },
  { id: 9, key: "part_scope4", name: "4\xD7 \u955C", kind: "part", w: 2, h: 1, stack: 1, weight: 0.5, value: 260, model: "scope4" },
  { id: 10, key: "part_brake", name: "\u5236\u9000\u5668", kind: "part", w: 1, h: 1, stack: 1, weight: 0.2, value: 90, model: "brake" },
  { id: 11, key: "bag_small", name: "\u5E06\u5E03\u80CC\u5305", kind: "container", w: 3, h: 3, stack: 1, weight: 0.9, value: 80, model: "bag", grid: { cols: 4, rows: 4 } },
  { id: 13, key: "valuable_liquor", name: "\u79C1\u917F\u70C8\u9152", kind: "valuable", w: 1, h: 2, stack: 1, weight: 0.8, value: 90, model: "valuable" },
  { id: 12, key: "weapon_winfield", name: "\u6E29\u83F2\u5C14\u5FB7\u6760\u6746\u6B65\u67AA", kind: "weapon", w: 4, h: 2, stack: 1, weight: 3.6, value: 400, model: "rifle" }
];
var DEF_BY_ID = new Map(ITEM_DEFS.map((def) => [def.id, def]));
var DEF_BY_KEY = new Map(ITEM_DEFS.map((def) => [def.key, def]));
function itemDef(id) {
  return DEF_BY_ID.get(id) ?? null;
}
function itemDefByKey(key) {
  return DEF_BY_KEY.get(key) ?? null;
}
function footprint(def, rotated) {
  return rotated ? { w: def.h, h: def.w } : { w: def.w, h: def.h };
}
function createGrid(cols, rows2) {
  return { cols, rows: rows2, items: [] };
}
function occupiedAt(container, x, y, skipUid = -1) {
  for (const placed of container.items) {
    if (placed.item.uid === skipUid) continue;
    const def = itemDef(placed.item.def);
    if (!def) continue;
    const { w, h } = footprint(def, placed.rotated);
    if (x >= placed.x && x < placed.x + w && y >= placed.y && y < placed.y + h) return placed;
  }
  return null;
}
function canPlace(container, instance, x, y, rotated = false, skipUid = -1) {
  const def = itemDef(instance.def);
  if (!def) return false;
  const { w, h } = footprint(def, rotated);
  if (x < 0 || y < 0 || x + w > container.cols || y + h > container.rows) return false;
  for (let gy = y; gy < y + h; gy++) {
    for (let gx = x; gx < x + w; gx++) {
      if (occupiedAt(container, gx, gy, skipUid) !== null) return false;
    }
  }
  return true;
}
function findSlot(container, instance, skipUid = -1) {
  for (const rotated of [false, true]) {
    const def = itemDef(instance.def);
    if (!def) return null;
    const { w, h } = footprint(def, rotated);
    for (let y = 0; y + h <= container.rows; y++) {
      for (let x = 0; x + w <= container.cols; x++) {
        if (canPlace(container, instance, x, y, rotated, skipUid)) return { x, y, rotated };
      }
    }
  }
  return null;
}
function addItem(container, instance) {
  const def = itemDef(instance.def);
  if (!def) throw new ItemError(`unknown def ${instance.def}`);
  let remaining = instance.count;
  const items = container.items.map((placed) => ({ ...placed, item: { ...placed.item } }));
  if (def.stack > 1) {
    for (const placed of items) {
      if (remaining <= 0) break;
      if (placed.item.def !== instance.def) continue;
      const room = def.stack - placed.item.count;
      if (room <= 0) continue;
      const moved = Math.min(room, remaining);
      placed.item.count += moved;
      remaining -= moved;
    }
  }
  if (remaining <= 0) {
    if (def.stack === 1) throw new ItemError("stack of one: cannot merge");
    return { ...container, items };
  }
  const slot = findSlot(container, { ...instance, count: remaining });
  if (!slot) throw new ItemError("no space");
  items.push({ item: { ...instance, count: remaining }, x: slot.x, y: slot.y, rotated: slot.rotated });
  return { ...container, items };
}
function removeItem(container, uid) {
  const index = container.items.findIndex((placed) => placed.item.uid === uid);
  if (index === -1) throw new ItemError("uid not found");
  const items = container.items.slice();
  const [taken] = items.splice(index, 1);
  return { container: { ...container, items }, item: taken.item };
}
function splitStack(container, uid, count) {
  const placed = container.items.find((entry) => entry.item.uid === uid);
  if (!placed) throw new ItemError("uid not found");
  if (!Number.isInteger(count) || count < 1 || count > placed.item.count) throw new ItemError("bad count");
  const items = container.items.map(
    (entry) => entry.item.uid === uid ? { ...entry, item: { ...entry.item, count: entry.item.count - count } } : entry
  );
  const item = { ...placed.item, uid: -1, count };
  return { container: { ...container, items: items.filter((entry) => entry.item.count > 0) }, item };
}
function totalWeight(container) {
  let weight = 0;
  for (const placed of container.items) {
    const def = itemDef(placed.item.def);
    if (!def) continue;
    weight += def.weight * placed.item.count;
    if (placed.item.inside) weight += totalWeight(placed.item.inside);
  }
  return weight;
}
function totalValue(container) {
  let value = 0;
  for (const placed of container.items) {
    const def = itemDef(placed.item.def);
    if (!def) continue;
    value += def.value * placed.item.count;
    if (placed.item.inside) value += totalValue(placed.item.inside);
  }
  return value;
}

// E:/GithubProject/dead_kill/shared/src/loot.ts
var LOOT_CASH = {
  crate: [40, 120],
  sack: [25, 70],
  corpse: [60, 160]
};
var LOOT_DROPS = [
  { id: LOOT_ITEM.Bandage, chance: 0.45 },
  { id: LOOT_ITEM.Ammo, chance: 0.4 },
  { id: LOOT_ITEM.Liquor, chance: 0.2 },
  { id: LOOT_ITEM.Watch, chance: 0.1 }
];
var LOOT_SEED_BASE = 40503;
function rollLoot(spotIndex, kind, seed = 0) {
  const rand = mulberry32(LOOT_SEED_BASE + seed + spotIndex);
  const [low, high] = LOOT_CASH[kind];
  const cash = low + Math.floor(rand() * (high - low + 1));
  const items = [];
  for (const drop of LOOT_DROPS) {
    if (rand() < drop.chance) items.push({ id: drop.id, count: 1 });
  }
  return { cash, items };
}
var LOOT_ITEM_KEY = {
  [LOOT_ITEM.Bandage]: "medkit_small",
  [LOOT_ITEM.Ammo]: "ammo_45lc",
  [LOOT_ITEM.Liquor]: "valuable_liquor",
  [LOOT_ITEM.Watch]: "valuable_watch"
};

// E:/GithubProject/dead_kill/shared/src/lagcomp.ts
function rewindTickFor(currentTick, ackedTick, maxRewindMs = MAX_REWIND_MS) {
  if (ackedTick <= 0) return currentTick;
  const safeMax = Math.max(0, Math.min(MAX_REWIND_MS, maxRewindMs));
  const maxRewindTicks = Math.floor(safeMax / TICK_MS);
  const floor = currentTick - maxRewindTicks;
  const interpTicks = Math.round(INTERP_DELAY_MS / TICK_MS);
  const target = Math.max(ackedTick - interpTicks, floor);
  return Math.min(target, currentTick);
}
function rewindTargets(frame, actors, shooterId) {
  const out = [];
  for (const other of actors) {
    if (other.id === shooterId || !other.alive) continue;
    const entry = frame?.entries.find((e) => e.playerId === other.id);
    const cx = entry ? entry.bx : other.center.x;
    const cy = entry ? entry.by : other.center.y;
    const cz = entry ? entry.bz : other.center.z;
    const halfHeight = Math.max(0.05, other.center.y - other.feetY - PLAYER_RADIUS);
    const top = cy + halfHeight + PLAYER_RADIUS;
    const mid = (PLAYER_HALF_HEIGHT + PLAYER_CROUCH_HALF_HEIGHT) / 2;
    const headMinHeight = top - (halfHeight < mid ? 0.35 : 0.45);
    out.push({
      playerId: other.id,
      a: { x: cx, y: cy - halfHeight, z: cz },
      b: { x: cx, y: cy + halfHeight, z: cz },
      feetY: cy - halfHeight - PLAYER_RADIUS,
      headMinHeight
    });
  }
  return out;
}

// E:/GithubProject/dead_kill/shared/src/snapshotView.ts
function projectPlayer(src) {
  return {
    id: src.id,
    x: src.x,
    y: src.y,
    z: src.z,
    vx: src.vx,
    vy: src.vy,
    vz: src.vz,
    yaw: src.yaw,
    pitch: src.pitch,
    health: src.health,
    flags: src.flags,
    team: src.team,
    weaponId: src.weaponId,
    ammo: src.ammo,
    reserve: src.reserve,
    slot: src.slot,
    ackSeq: 0
  };
}
function attachAck(view, receiverId, ackSeq) {
  for (let i = 0; i < view.length; i++) {
    const entry = view[i];
    if (entry.id !== receiverId) continue;
    entry.ackSeq = ackSeq;
    return i;
  }
  return -1;
}
function clearAck(view, index) {
  const entry = view[index];
  if (entry !== void 0) entry.ackSeq = 0;
}

// E:/GithubProject/dead_kill/shared/src/match.ts
var PHASE_CODES = {
  hunt: 0,
  banish: 1,
  extract: 2,
  over: 3
};
var EVENT_NONE = 0;
var EVENT_SUPPLY = 1;
var EVENT_BLOODMOON = 2;
var MATCH_SECONDS = 900;
var CLUE_TOTAL = 3;
var CLUE_HOLD_MS = 4e3;
var CLUE_DECAY_RATE = 0.5;
var CLUE_RADIUS = 3.2;
var BANISH_MS = 25e3;
var LAIR_RADIUS = 4.5;
var EXTRACT_MS = 2e4;
var EXTRACT_RADIUS = 6;
var MATCH_RESET_MS = 12e3;
function lairOf(level) {
  const clues = level.clues ?? [];
  if (clues.length === 0) return { x: 0, z: 0 };
  let sx = 0;
  let sz = 0;
  for (const clue of clues) {
    sx += clue.x;
    sz += clue.z;
  }
  return { x: sx / clues.length, z: sz / clues.length };
}
function createMatchState() {
  return {
    phase: "hunt",
    modifier: 0,
    cluesFound: 0,
    clueMask: 0,
    clueProgress: 0,
    clueIndex: -1,
    lairRevealed: false,
    banishProgress: 0,
    bountyCarrier: 0,
    extractIndex: -1,
    extractProgress: 0,
    secondsLeft: MATCH_SECONDS,
    outcome: "none",
    overTick: 0,
    event: EVENT_NONE,
    eventX: 0,
    eventZ: 0,
    eventSeconds: 0,
    doorsMask: 0,
    trapsMask: 0,
    lightsMask: 255,
    nestsMask: 0
  };
}
var OBJECTIVE_SIZE = 1 + 1 + 1 + 1 + 1 + 1 + 1 + 1 + // kind, phase, cluesFound, cluesTotal, flags, clueIndex, clueProgress, banish
2 + // bountyCarrier (u16)
1 + 1 + // extractIndex, extractProgress
2 + // secondsLeft (u16)
1 + 1 + // clueMask, modifier
1 + 2 + 2 + 2 + // event, eventX, eventZ, eventSeconds
1 + 1 + 1 + 1;
var OBJECTIVE_FLAG_LAIR = 1 << 0;
var OBJECTIVE_FLAG_ESCAPED = 1 << 1;
var OBJECTIVE_FLAG_DEAD = 1 << 2;
var NO_EXTRACT = 255;
function byte01(value) {
  return Math.max(0, Math.min(255, Math.round(value * 255)));
}
function encodeObjective(packet) {
  const buffer = new ArrayBuffer(OBJECTIVE_SIZE);
  const view = new DataView(buffer);
  let flags = 0;
  if (packet.lairRevealed) flags |= OBJECTIVE_FLAG_LAIR;
  if (packet.outcome === "escaped") flags |= OBJECTIVE_FLAG_ESCAPED;
  if (packet.outcome === "dead") flags |= OBJECTIVE_FLAG_DEAD;
  view.setUint8(0, Msg.Objective);
  view.setUint8(1, PHASE_CODES[packet.phase]);
  view.setUint8(2, Math.max(0, Math.min(255, packet.cluesFound)));
  view.setUint8(3, Math.max(0, Math.min(255, packet.cluesTotal)));
  view.setUint8(4, flags);
  view.setUint8(5, packet.clueIndex < 0 ? NO_EXTRACT : packet.clueIndex);
  view.setUint8(6, byte01(packet.clueProgress));
  view.setUint8(7, byte01(packet.banishProgress));
  view.setUint16(8, Math.max(0, packet.bountyCarrier) >>> 0, true);
  view.setUint8(10, packet.extractIndex < 0 ? NO_EXTRACT : packet.extractIndex);
  view.setUint8(11, byte01(packet.extractProgress));
  view.setUint16(12, Math.max(0, Math.min(65535, packet.secondsLeft)), true);
  view.setUint8(14, Math.max(0, Math.min(255, packet.clueMask)));
  view.setUint8(15, Math.max(0, Math.min(255, packet.modifier)));
  view.setUint8(16, Math.max(0, Math.min(255, packet.event)));
  view.setInt16(17, Math.round(packet.eventX), true);
  view.setInt16(19, Math.round(packet.eventZ), true);
  view.setUint16(21, Math.max(0, Math.min(65535, packet.eventSeconds)), true);
  view.setUint8(23, Math.max(0, Math.min(255, packet.doorsMask)));
  view.setUint8(24, Math.max(0, Math.min(255, packet.trapsMask)));
  view.setUint8(25, Math.max(0, Math.min(255, packet.lightsMask)));
  view.setUint8(26, Math.max(0, Math.min(255, packet.nestsMask)));
  return buffer;
}

// E:/GithubProject/dead_kill/shared/src/contracts.ts
var CONTRACT_NONE = 0;
var CONTRACT_HUNT = 1;
var CONTRACT_SEARCH = 2;
var CONTRACT_EXTRACT = 3;
var CONTRACT_BOSS = 4;
var CONTRACT_KNIFE = 5;
var CONTRACTS = [
  {
    id: CONTRACT_NONE,
    key: "none",
    name: "\u4E0D\u63A5\u5408\u540C",
    target: 0,
    reward: 0,
    desc: "\u8F7B\u88C5\u4E0A\u9635\uFF0C\u4E0D\u7ED9\u81EA\u5DF1\u52A0\u76EE\u6807\u3002"
  },
  {
    id: CONTRACT_HUNT,
    key: "hunt",
    name: "\u6E05\u527F",
    target: 2,
    reward: 150,
    desc: "\u730E\u6740 2 \u53EA\u602A\u7269\u3002\u903C\u4F60\u8FCE\u4E0A\u53BB\uFF0C\u800C\u4E0D\u662F\u7ED5\u5F00\u3002"
  },
  {
    id: CONTRACT_SEARCH,
    key: "search",
    name: "\u641C\u522E",
    target: 2,
    reward: 120,
    desc: "\u641C\u5B8C 2 \u4E2A\u70B9\u3002\u903C\u4F60\u8FDB\u5EFA\u7B51\u3001\u53BB\u8FB9\u7F18\u3002"
  },
  {
    id: CONTRACT_EXTRACT,
    key: "extract",
    name: "\u62BC\u8FD0",
    target: 1,
    reward: 200,
    desc: "\u5E26\u7740\u8D4F\u91D1\u6210\u529F\u64A4\u79BB\u4E00\u6B21\u3002\u903C\u4F60\u6D3B\u7740\u628A\u4E1C\u897F\u5E26\u51FA\u53BB\u3002"
  },
  {
    id: CONTRACT_BOSS,
    key: "boss",
    name: "\u5C60\u592B",
    target: 1,
    reward: 300,
    desc: "\u4EB2\u624B\u6253\u6B7B\u8840\u5DE2\u7684 Boss\u3002\u5168\u56FE\u6700\u786C\u7684\u9AA8\u5934\uFF0C\u4E5F\u6700\u503C\u94B1\u3002"
  },
  {
    id: CONTRACT_KNIFE,
    key: "knife",
    name: "\u5200\u950B",
    target: 1,
    reward: 250,
    desc: "\u7528\u730E\u5200\u51FB\u6740\u4E00\u540D\u730E\u4EBA\u3002\u5B89\u9759\u3001\u8FD1\u8EAB\u3001\u6CA1\u6709\u7B2C\u4E8C\u6B21\u673A\u4F1A\u3002"
  }
];
function contractOf(id) {
  return CONTRACTS[id] ?? CONTRACTS[0];
}
function clampContract(id) {
  return Number.isFinite(id) && id >= 0 && id < CONTRACTS.length ? Math.floor(id) : CONTRACT_NONE;
}

// E:/GithubProject/dead_kill/shared/src/inventory.ts
var POCKET_COLS = 4;
var POCKET_ROWS = 1;
var BACKPACK_COLS = 4;
var BACKPACK_ROWS = 4;
var STASH_COLS = 10;
var STASH_ROWS = 20;
var PREP_COLS = 4;
var PREP_ROWS = 4;
function createRaidInventory() {
  return {
    pockets: createGrid(POCKET_COLS, POCKET_ROWS),
    backpack: createGrid(BACKPACK_COLS, BACKPACK_ROWS)
  };
}
function createStash() {
  return {
    grid: createGrid(STASH_COLS, STASH_ROWS),
    prep: createGrid(PREP_COLS, PREP_ROWS)
  };
}
function containerOf(inv, slot) {
  return slot === "pockets" ? inv.pockets : inv.backpack;
}
function locate(inv, uid) {
  for (const slot of ["backpack", "pockets"]) {
    const placed = containerOf(inv, slot).items.find((entry) => entry.item.uid === uid);
    if (placed) return { slot, placed };
  }
  return null;
}
function moveWithin(from, to, uid, x, y, rotated) {
  const placed = from.items.find((entry) => entry.item.uid === uid);
  if (!placed) return { ok: false, error: "\u7269\u54C1\u4E0D\u5728\u8FD9\u4E2A\u5BB9\u5668\u91CC", from, to, merged: 0, moved: false };
  const def = itemDef(placed.item.def);
  if (!def) return { ok: false, error: "\u672A\u77E5\u7269\u54C1", from, to, merged: 0, moved: false };
  const same = from === to;
  if (def.stack > 1) {
    const stackTarget = stackAt(to, x, y, uid);
    if (stackTarget && stackTarget.item.def === placed.item.def) {
      const room = def.stack - stackTarget.item.count;
      if (room > 0) {
        const merged = Math.min(room, placed.item.count);
        const targetUid = stackTarget.item.uid;
        const left = placed.item.count - merged;
        if (same) {
          const items = to.items.flatMap((entry) => {
            if (entry.item.uid === targetUid) {
              return [{ ...entry, item: { ...entry.item, count: entry.item.count + merged } }];
            }
            if (entry.item.uid === uid) {
              return left > 0 ? [{ ...entry, item: { ...entry.item, count: left } }] : [];
            }
            return [entry];
          });
          const next = { ...to, items };
          return { ok: true, from: next, to: next, merged, moved: left === 0 };
        }
        const nextTo2 = {
          ...to,
          items: to.items.map(
            (entry) => entry.item.uid === targetUid ? { ...entry, item: { ...entry.item, count: entry.item.count + merged } } : entry
          )
        };
        const nextFrom2 = left > 0 ? { ...from, items: from.items.map((entry) => entry.item.uid === uid ? { ...entry, item: { ...entry.item, count: left } } : entry) } : { ...from, items: from.items.filter((entry) => entry.item.uid !== uid) };
        return { ok: true, from: nextFrom2, to: nextTo2, merged, moved: left === 0 };
      }
    }
  }
  if (!canPlace(to, placed.item, x, y, rotated, uid)) {
    return { ok: false, error: "\u8FD9\u4E00\u683C\u653E\u4E0D\u4E0B", from, to, merged: 0, moved: false };
  }
  if (same) {
    const next = {
      ...from,
      items: from.items.map((entry) => entry.item.uid === uid ? { ...entry, x, y, rotated } : entry)
    };
    return { ok: true, from: next, to: next, merged: 0, moved: true };
  }
  const nextFrom = { ...from, items: from.items.filter((entry) => entry.item.uid !== uid) };
  const nextTo = { ...to, items: [...to.items, { item: placed.item, x, y, rotated }] };
  return { ok: true, from: nextFrom, to: nextTo, merged: 0, moved: true };
}
function splitWithin(container, uid, count, nextUid) {
  const placed = container.items.find((entry) => entry.item.uid === uid);
  if (!placed) return { ok: false, error: "\u7269\u54C1\u4E0D\u5728\u8FD9\u4E2A\u5BB9\u5668\u91CC" };
  const def = itemDef(placed.item.def);
  if (!def || def.stack <= 1) return { ok: false, error: "\u8FD9\u4EF6\u4E0D\u80FD\u62C6" };
  try {
    const { container: next, item } = splitStack(container, uid, count);
    const placedItem = { ...item, uid: nextUid() };
    const slot = findSlot(next, placedItem);
    if (!slot) return { ok: false, error: "\u6CA1\u6709\u7A7A\u4F4D\u653E\u62C6\u51FA\u6765\u7684\u90A3\u4E00\u4EFD" };
    return {
      ok: true,
      container: { ...next, items: [...next.items, { item: placedItem, x: slot.x, y: slot.y, rotated: slot.rotated }] },
      item: placedItem
    };
  } catch (error) {
    return { ok: false, error: error instanceof ItemError ? error.message : "\u62C6\u5206\u5931\u8D25" };
  }
}
function moveItem(inv, req) {
  const found = locate(inv, req.uid);
  if (!found) return { ok: false, inventory: inv, error: "\u7269\u54C1\u4E0D\u5728\u8EAB\u4E0A" };
  const from = containerOf(inv, found.slot);
  const to = containerOf(inv, req.to);
  const result = moveWithin(from, to, req.uid, req.x, req.y, req.rotated);
  if (!result.ok) return { ok: false, inventory: inv, error: result.error ?? "\u65E0\u6CD5\u79FB\u52A8" };
  return {
    ok: true,
    inventory: put(inv, found.slot, req.to, result.from, result.to),
    merged: result.merged,
    moved: result.moved
  };
}
function put(inv, fromSlot, toSlot, from, to) {
  if (fromSlot === toSlot) {
    return { ...inv, [fromSlot]: to };
  }
  return { ...inv, [fromSlot]: from, [toSlot]: to };
}
function stackAt(container, x, y, skipUid) {
  for (const placed of container.items) {
    if (placed.item.uid === skipUid) continue;
    const def = itemDef(placed.item.def);
    if (!def) continue;
    const w = placed.rotated ? def.h : def.w;
    const h = placed.rotated ? def.w : def.h;
    if (x >= placed.x && x < placed.x + w && y >= placed.y && y < placed.y + h) return placed;
  }
  return null;
}
function splitItem(inv, uid, count, nextUid) {
  const found = locate(inv, uid);
  if (!found) return { ok: false, inventory: inv, error: "\u7269\u54C1\u4E0D\u5728\u8EAB\u4E0A" };
  const source = containerOf(inv, found.slot);
  const result = splitWithin(source, uid, count, nextUid);
  if (!result.ok) return { ok: false, inventory: inv, error: result.error };
  return { ok: true, inventory: { ...inv, [found.slot]: result.container }, item: result.item };
}
function dropItem(inv, uid) {
  const found = locate(inv, uid);
  if (!found) return { ok: false, inventory: inv, item: null };
  const next = containerOf(inv, found.slot);
  return {
    ok: true,
    inventory: { ...inv, [found.slot]: { ...next, items: next.items.filter((entry) => entry.item.uid !== uid) } },
    item: found.placed.item
  };
}
function tryAddToContainer(container, item) {
  try {
    return addItem(container, item);
  } catch {
    return null;
  }
}
function tryAddItem(inv, item) {
  for (const slot of ["backpack", "pockets"]) {
    const next = tryAddToContainer(containerOf(inv, slot), item);
    if (next) return { ...inv, [slot]: next };
  }
  return null;
}
function packContainer(container) {
  const merged = [];
  for (const placed of container.items) {
    const def = itemDef(placed.item.def);
    if (!def) continue;
    let left = placed.item.count;
    if (def.stack > 1) {
      for (const target of merged) {
        if (target.def !== placed.item.def) continue;
        const room = def.stack - target.count;
        if (room <= 0) continue;
        const take = Math.min(room, left);
        target.count += take;
        left -= take;
        if (left <= 0) break;
      }
    }
    if (left > 0) merged.push({ ...placed.item, count: left });
  }
  const sorted = merged.map((item) => ({ item, def: itemDef(item.def) })).filter((entry) => entry.def !== void 0).sort((a, b6) => {
    const areaA = a.def.w * a.def.h;
    const areaB = b6.def.w * b6.def.h;
    if (areaA !== areaB) return areaB - areaA;
    if (a.def.w !== b6.def.w) return b6.def.w - a.def.w;
    return a.item.uid - b6.item.uid;
  });
  const packed = createGrid(container.cols, container.rows);
  for (const entry of sorted) {
    const slot = findSlot(packed, entry.item);
    if (!slot) return container;
    packed.items.push({ item: entry.item, x: slot.x, y: slot.y, rotated: slot.rotated });
  }
  return packed;
}
function sanitizeContainer(raw, cols, rows2) {
  const container = createGrid(cols, rows2);
  if (!raw || typeof raw !== "object") return container;
  const source = raw;
  if (!Array.isArray(source.items)) return container;
  const seen = /* @__PURE__ */ new Set();
  const items = [];
  for (const entry of source.items) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry.item;
    if (!item || typeof item !== "object") continue;
    const uid = Number(item.uid);
    const def = itemDef(Number(item.def));
    if (!Number.isFinite(uid) || uid <= 0 || seen.has(uid) || !def) continue;
    const x = Math.max(0, Math.floor(Number(entry.x) || 0));
    const y = Math.max(0, Math.floor(Number(entry.y) || 0));
    const rotated = entry.rotated === true;
    const count = Math.max(1, Math.min(def.stack, Math.floor(Number(item.count) || 1)));
    const width = rotated ? def.h : def.w;
    const height = rotated ? def.w : def.h;
    if (x + width > cols || y + height > rows2) continue;
    const candidate = { uid, def: def.id, count };
    if (item.inside) candidate.inside = sanitizeContainer(item.inside, item.inside.cols ?? 1, item.inside.rows ?? 1);
    if (!canPlace({ ...container, items }, candidate, x, y, rotated)) continue;
    seen.add(uid);
    items.push({ item: candidate, x, y, rotated });
  }
  container.items = items;
  return container;
}
function sanitizeStash(raw) {
  const source = raw ?? {};
  return {
    grid: sanitizeContainer(source.grid, STASH_COLS, STASH_ROWS),
    prep: sanitizeContainer(source.prep, PREP_COLS, PREP_ROWS)
  };
}

// E:/GithubProject/dead_kill/shared/src/matchDriver.ts
var MatchDriver = class {
  state = createMatchState();
  level;
  actors;
  lair;
  /** 本驱动自己的 tick 计数（从 0 起），只用来换算倒计时与各阶段时长。 */
  tick = 0;
  /** 世界事件只触发一次。 */
  supplyDone = false;
  bloodMoonDone = false;
  supplyUntilTick = 0;
  constructor(level, actors) {
    this.level = level;
    this.actors = actors;
    this.lair = lairOf(level);
  }
  get lairPosition() {
    return this.lair;
  }
  /** 关卡里的实际线索条数。打包用真实值，而不是常量 —— 改关卡不必再改常量。 */
  get clueCount() {
    return this.level.clues?.length ?? CLUE_TOTAL;
  }
  toPacket() {
    const s = this.state;
    return {
      phase: s.phase,
      cluesFound: s.cluesFound,
      clueMask: s.clueMask,
      cluesTotal: this.clueCount,
      lairRevealed: s.lairRevealed,
      clueIndex: s.clueIndex,
      clueProgress: s.clueProgress,
      banishProgress: s.banishProgress,
      bountyCarrier: s.bountyCarrier,
      extractIndex: s.extractIndex,
      extractProgress: s.extractProgress,
      secondsLeft: s.secondsLeft,
      outcome: s.outcome,
      modifier: s.modifier,
      event: s.event,
      eventX: s.eventX,
      eventZ: s.eventZ,
      eventSeconds: s.eventSeconds,
      doorsMask: s.doorsMask,
      trapsMask: s.trapsMask,
      lightsMask: s.lightsMask,
      nestsMask: s.nestsMask
    };
  }
  /**
   * 每 tick 调一次。
   *
   * 顺序有意：先结算计时与复盘，再推进**当前阶段**的交互。切阶段之后本 tick
   * 直接 `return`，这样不会出现"一帧内连跨两个阶段"（集齐最后一条线索的同 tick
   * 又开始放逐）导致 HUD 少一次过渡。
   */
  step() {
    const s = this.state;
    this.tick++;
    if (s.phase === "over") {
      const overTicks = Math.ceil(MATCH_RESET_MS / TICK_MS);
      if (s.overTick !== 0 && this.tick - s.overTick >= overTicks) this.reset();
      return;
    }
    const secondsLeft = Math.max(0, MATCH_SECONDS - Math.floor(this.tick * TICK_MS / 1e3));
    s.secondsLeft = secondsLeft;
    if (secondsLeft === 0) {
      s.outcome = "dead";
      s.phase = "over";
      s.overTick = this.tick;
      s.extractProgress = 0;
      s.extractIndex = -1;
      return;
    }
    this.stepEvents(secondsLeft);
    if (s.phase === "hunt") this.stepHunt();
    else if (s.phase === "banish") this.stepBanish();
    else this.stepExtract();
  }
  /**
   * 世界事件排期：每局都不同，但由 tick 决定，两端 + 重放完全一致。
   *
   * - 补给空投：开局 5 分钟，落点是离图心最近的区域（所有人都会去抢）。
   * - 血月：最后 3 分钟，怪更多、收益更高。
   */
  stepEvents(secondsLeft) {
    const s = this.state;
    if (s.phase === "over") return;
    const elapsed = MATCH_SECONDS - secondsLeft;
    if (!this.supplyDone && elapsed >= 300) {
      this.supplyDone = true;
      const spot = this.supplyPoint();
      s.event = EVENT_SUPPLY;
      s.eventX = spot.x;
      s.eventZ = spot.z;
      this.supplyUntilTick = this.tick + Math.ceil(1e4 / TICK_MS);
      s.eventSeconds = 10;
      return;
    }
    if (!this.bloodMoonDone && secondsLeft <= 180) {
      this.bloodMoonDone = true;
      s.event = EVENT_BLOODMOON;
      s.eventSeconds = secondsLeft;
      return;
    }
    if (s.event === EVENT_SUPPLY) {
      s.eventSeconds = Math.max(0, Math.ceil((this.supplyUntilTick - this.tick) * TICK_MS / 1e3));
      if (s.eventSeconds <= 0) s.event = EVENT_NONE;
    } else if (s.event === EVENT_BLOODMOON) {
      s.eventSeconds = secondsLeft;
    }
  }
  supplyPoint() {
    const zones = this.level.zones ?? [];
    if (zones.length === 0) return { x: 0, z: 0 };
    let best = zones[0];
    for (const zone of zones) {
      if (Math.hypot(zone.x, zone.z) < Math.hypot(best.x, best.z)) best = zone;
    }
    return { x: best.x, z: best.z };
  }
  // ------------------------------------------------------------ 三个阶段
  stepHunt() {
    const s = this.state;
    const clues = this.level.clues ?? [];
    if (clues.length === 0) return;
    let bestIndex = -1;
    let bestDistance = CLUE_RADIUS * CLUE_RADIUS;
    for (let i = 0; i < clues.length; i++) {
      if ((s.clueMask & 1 << i) !== 0) continue;
      const clue = clues[i];
      for (const actor of this.actors.players()) {
        if (!actor.alive || actor.downed === true) continue;
        const dx = actor.feet.x - clue.x;
        const dz = actor.feet.z - clue.z;
        const distance = dx * dx + dz * dz;
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = i;
        }
      }
    }
    if (bestIndex < 0) {
      s.clueProgress = Math.max(0, s.clueProgress - TICK_MS / CLUE_HOLD_MS * CLUE_DECAY_RATE);
      s.clueIndex = -1;
      return;
    }
    if (s.clueIndex >= 0 && s.clueIndex !== bestIndex) s.clueProgress = 0;
    s.clueIndex = bestIndex;
    s.clueProgress += TICK_MS / CLUE_HOLD_MS;
    if (s.clueProgress < 1) return;
    s.clueProgress = 0;
    s.clueIndex = -1;
    s.clueMask |= 1 << bestIndex;
    s.cluesFound = countBits(s.clueMask);
    if (s.cluesFound >= clues.length) {
      s.cluesFound = clues.length;
      s.lairRevealed = true;
      s.phase = "banish";
    }
  }
  stepBanish() {
    const s = this.state;
    if (!this.actors.bossDown()) {
      s.banishProgress = Math.max(0, s.banishProgress - TICK_MS / BANISH_MS * CLUE_DECAY_RATE);
      return;
    }
    let occupant = null;
    for (const actor of this.actors.players()) {
      if (!actor.alive) continue;
      const dx = actor.feet.x - this.lair.x;
      const dz = actor.feet.z - this.lair.z;
      const distance = Math.hypot(dx, dz);
      if (distance > LAIR_RADIUS) continue;
      if (occupant === null || distance < occupant.distance) {
        occupant = { id: actor.id, distance };
      }
    }
    if (occupant === null) {
      s.banishProgress = Math.max(0, s.banishProgress - TICK_MS / BANISH_MS * CLUE_DECAY_RATE);
      return;
    }
    s.banishProgress += TICK_MS / BANISH_MS;
    if (s.banishProgress < 1) return;
    s.banishProgress = 1;
    s.bountyCarrier = occupant.id;
    s.phase = "extract";
  }
  stepExtract() {
    const s = this.state;
    const extracts = this.level.extracts ?? [];
    const carrier = this.carrier();
    if (extracts.length === 0) {
      s.bountyCarrier = 0;
      s.banishProgress = 0;
      s.phase = "banish";
      return;
    }
    if (carrier === null) {
      s.bountyCarrier = 0;
      s.extractIndex = -1;
      s.extractProgress = 0;
      if (!this.actors.bountyOnGround()) {
        s.banishProgress = 0;
        s.phase = "banish";
      }
      return;
    }
    if (carrier.downed) {
      s.extractIndex = -1;
      s.extractProgress = Math.max(0, s.extractProgress - TICK_MS / EXTRACT_MS * CLUE_DECAY_RATE);
      return;
    }
    let bestIndex = -1;
    let bestDistance = EXTRACT_RADIUS * EXTRACT_RADIUS;
    for (let i = 0; i < extracts.length; i++) {
      const extract = extracts[i];
      const dx = carrier.x - extract.x;
      const dz = carrier.z - extract.z;
      const distance = dx * dx + dz * dz;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = i;
      }
    }
    if (bestIndex < 0) {
      s.extractIndex = -1;
      s.extractProgress = Math.max(0, s.extractProgress - TICK_MS / EXTRACT_MS * CLUE_DECAY_RATE);
      return;
    }
    s.extractIndex = bestIndex;
    s.extractProgress += TICK_MS / EXTRACT_MS;
    if (s.extractProgress < 1) return;
    s.extractProgress = 1;
    s.outcome = "escaped";
    s.phase = "over";
    s.overTick = this.tick;
  }
  // ------------------------------------------------------------ 内部
  carrier() {
    if (this.state.bountyCarrier === 0) return null;
    for (const actor of this.actors.players()) {
      if (actor.id !== this.state.bountyCarrier) continue;
      if (!actor.alive) return null;
      return {
        id: actor.id,
        x: actor.feet.x,
        z: actor.feet.z,
        downed: actor.downed === true
      };
    }
    return null;
  }
  reset() {
    this.state.phase = "hunt";
    this.state.cluesFound = 0;
    this.state.clueMask = 0;
    this.state.clueProgress = 0;
    this.state.clueIndex = -1;
    this.state.lairRevealed = false;
    this.state.banishProgress = 0;
    this.state.bountyCarrier = 0;
    this.state.extractIndex = -1;
    this.state.extractProgress = 0;
    this.state.secondsLeft = MATCH_SECONDS;
    this.state.outcome = "none";
    this.state.overTick = 0;
    this.state.event = EVENT_NONE;
    this.state.eventX = 0;
    this.state.eventZ = 0;
    this.state.eventSeconds = 0;
    this.state.doorsMask = 0;
    this.state.trapsMask = 0;
    this.state.lightsMask = 255;
    this.state.nestsMask = 0;
    this.supplyDone = false;
    this.bloodMoonDone = false;
    this.supplyUntilTick = 0;
    this.tick = 0;
  }
};
function countBits(mask) {
  let count = 0;
  for (let bits = mask; bits !== 0; bits >>>= 1) count += bits & 1;
  return count;
}

// E:/GithubProject/dead_kill/shared/src/maps/kit.ts
var STEP = 0.4;
function snap(v) {
  return Math.round(v / STEP) * STEP;
}
function mulberry322(seed) {
  let a = seed >>> 0;
  return function next() {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
var BrushSet = class {
  list = [];
  /** 立在地面上的方块：给底面与顶面高度。 */
  slab(x, z, hx, hz, bottom, top, material = "wood") {
    this.list.push({ x, y: (bottom + top) / 2, z, hx, hy: (top - bottom) / 2, hz, material });
    return this;
  }
  /** 同上，绕 Y 轴转过 rotY（斜放的木箱、船体、斜墙）。 */
  slabR(x, z, hx, hz, bottom, top, rotY, material = "wood") {
    this.list.push({ x, y: (bottom + top) / 2, z, hx, hy: (top - bottom) / 2, hz, material, rotY });
    return this;
  }
  /** 悬空方块：直接给中心与三轴半长。屋顶、屋脊、铁轨、横杆、吊臂走这里。 */
  span(x, y, z, hx, hy, hz, material = "wood", rotY) {
    const b6 = { x, y, z, hx, hy, hz, material };
    if (rotY !== void 0) b6.rotY = rotY;
    this.list.push(b6);
    return this;
  }
  /** 纯装饰片：不参与碰撞，高度压在 0.12m 以下，只做地面上的一道线。 */
  decal(x, z, hx, hz, material = "mud", top = 0.08) {
    this.list.push({ x, y: top / 2, z, hx, hy: top / 2, hz, material, noCollide: true });
    return this;
  }
  /**
   * 纯视觉细节盒：窗框、门框、檐口、踢脚线、屋脊压条都走这里。
   *
   * `noCollide` 同时意味着：不生成碰撞体、不参与穿透、不进 Rapier。它只是
   * 让“一个盒子”看起来像“一面有门窗的墙”—— 视觉与判定仍然同源，只是
   * 判定仍然由下面那些大盒子负责。
   */
  detail(x, y, z, hx, hy, hz, material = "wood") {
    this.list.push({ x, y, z, hx, hy, hz, material, noCollide: true });
    return this;
  }
  /**
   * 沿 X 方向的墙（墙轴 = x，法线 = z）。gaps 是门洞区间。
   *
   * 墙被切成若干段而不是"整面墙 + 一个洞"：碰撞体只能是凸形状 ——
   * 一个带洞的盒子在 Rapier 里就是一块实心墙。
   */
  wallX(z, from, to, bottom, top, opts = {}) {
    return this.wall("x", z, from, to, bottom, top, opts);
  }
  /** 沿 Z 方向的墙（墙轴 = z，法线 = x）。参数语义同 wallX。 */
  wallZ(x, from, to, bottom, top, opts = {}) {
    return this.wall("z", x, from, to, bottom, top, opts);
  }
  /**
   * 墙的共用实现：先按门洞/窗洞的并集切成整高墙段，再给窗洞补窗台与过梁。
   *
   * 为什么要求窗台/过梁落在 0.4m 网格：窗台本身是"能站上去的台面"。
   * 1.2m 的窗台跨不上去（超过 0.4 台阶），但 0.8m 的可以 —— 设计时如果
   * 写 0.75，玩家会看到一条"应该能踩、实际卡住"的边。
   */
  wall(axis, fixed, from, to, bottom, top, opts) {
    const t = opts.t ?? 0.6;
    const material = opts.material ?? "stone";
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const doors = [...opts.gaps ?? []];
    const windows = [...opts.windows ?? []];
    const cuts = [];
    for (const [g0, g1] of [...doors, ...windows.map((w) => w.gap)]) {
      const a = Math.max(lo, Math.min(hi, Math.min(g0, g1)));
      const b6 = Math.max(lo, Math.min(hi, Math.max(g0, g1)));
      if (b6 - a > 1e-6) cuts.push([a, b6]);
    }
    cuts.sort((p, q) => p[0] - q[0]);
    const merged = [];
    for (const [a, b6] of cuts) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1] + 1e-6) last[1] = Math.max(last[1], b6);
      else merged.push([a, b6]);
    }
    const seg = (a, b6, y0, y1) => {
      if (b6 - a <= 1e-6 || y1 - y0 <= 1e-6) return;
      if (axis === "x") this.slab((a + b6) / 2, fixed, (b6 - a) / 2, t / 2, y0, y1, material);
      else this.slab(fixed, (a + b6) / 2, t / 2, (b6 - a) / 2, y0, y1, material);
    };
    const trimMat = material === "wood" ? "stone" : "wood";
    const trim = (a0, a1, y0, y1, protrude, mat = trimMat) => {
      if (a1 - a0 <= 1e-6 || y1 - y0 <= 1e-6) return;
      const depth = t / 2 + protrude;
      if (axis === "x") this.detail((a0 + a1) / 2, (y0 + y1) / 2, fixed, (a1 - a0) / 2, (y1 - y0) / 2, depth, mat);
      else this.detail(fixed, (y0 + y1) / 2, (a0 + a1) / 2, depth, (y1 - y0) / 2, (a1 - a0) / 2, mat);
    };
    const solidSegments = [];
    const fullSeg = (a, b6) => {
      if (b6 - a <= 1e-6) return;
      seg(a, b6, bottom, top);
      solidSegments.push([a, b6]);
    };
    let cursor = lo;
    for (const [a, b6] of merged) {
      fullSeg(cursor, a);
      cursor = Math.max(cursor, b6);
    }
    fullSeg(cursor, hi);
    for (const w of windows) {
      const wa = Math.max(lo, Math.min(hi, Math.min(w.gap[0], w.gap[1])));
      const wb = Math.max(lo, Math.min(hi, Math.max(w.gap[0], w.gap[1])));
      if (wb - wa <= 1e-6) continue;
      if (doors.some(([d0, d1]) => Math.max(d0, d1) > wa + 1e-6 && Math.min(d0, d1) < wb - 1e-6)) continue;
      const sill = Math.max(bottom, Math.min(top, w.sill));
      const head = Math.max(bottom, Math.min(top, w.top));
      seg(wa, wb, bottom, sill);
      seg(wa, wb, head, top);
      const fw = 0.1;
      trim(wa, wa + fw, sill, head, 0.035);
      trim(wb - fw, wb, sill, head, 0.035);
      trim(wa, wb, head - fw, head, 0.035);
      trim(wa, wb, sill, sill + fw, 0.035);
      trim(wa - 0.1, wb + 0.1, sill - 0.08, sill, 0.12, "stone");
      const mid = (wa + wb) / 2;
      trim(mid - 0.03, mid + 0.03, sill, head, 0.02);
      const midY = (sill + head) / 2;
      trim(wa, wb, midY - 0.03, midY + 0.03, 0.02);
    }
    for (const [d0, d1] of doors) {
      const da = Math.max(lo, Math.min(hi, Math.min(d0, d1)));
      const db = Math.max(lo, Math.min(hi, Math.max(d0, d1)));
      if (db - da <= 0.4) continue;
      const doorTop = Math.min(top, bottom + 2.4);
      trim(da, da + 0.12, bottom, doorTop, 0.05);
      trim(db - 0.12, db, bottom, doorTop, 0.05);
      trim(da, db, doorTop, doorTop + 0.16, 0.05);
      trim(da, db, bottom, bottom + 0.06, 0.08, "stone");
    }
    if (top - bottom >= 2.2) {
      for (const [a, b6] of solidSegments) {
        if (b6 - a < 1.6) continue;
        trim(a, b6, bottom, bottom + 0.12, 0.03);
        trim(a, b6, top - 0.14, top, 0.08);
      }
    }
    return this;
  }
  /** 台阶：count 级，每级 0.4m 高、depth 深，沿 x 轴抬升。 */
  stairX(z, x0, dir, count, width, material = "stone", depth = 1.2) {
    for (let i = 0; i < count; i++) {
      this.slab(x0 + dir * depth * (i + 0.5), z, depth / 2, width / 2, 0, STEP * (i + 1), material);
    }
    return this;
  }
  /** 台阶的 z 轴版本。 */
  stairZ(x, z0, dir, count, width, material = "stone", depth = 1.2) {
    for (let i = 0; i < count; i++) {
      this.slab(x, z0 + dir * depth * (i + 0.5), width / 2, depth / 2, 0, STEP * (i + 1), material);
    }
    return this;
  }
  /**
   * 铁栅栏（沿 X）：立柱落地，两道横杆悬空。
   *
   * 横杆做成实体：这张图里栅栏就是"看得见、过不去、能挡子弹"的矮墙，
   * 而不是膝盖高的装饰 —— 墓园需要一条能贴身的边界，隔着栏杆对枪，
   * 才谈得上"翻不翻"。
   */
  fenceX(z, from, to, height, opts = {}) {
    const th = 0.12;
    const material = opts.material ?? "metal";
    const step = opts.step ?? 3.2;
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const n = Math.max(1, Math.round((hi - lo) / step));
    for (let i = 0; i <= n; i++) {
      this.slab(lo + (hi - lo) * i / n, z, th / 2, th / 2, 0, height, material);
    }
    this.span((lo + hi) / 2, height - 0.2, z, (hi - lo) / 2, 0.06, th / 2, material);
    this.span((lo + hi) / 2, height * 0.5, z, (hi - lo) / 2, 0.06, th / 2, material);
    return this;
  }
  /** 铁栅栏（沿 Z）。 */
  fenceZ(x, from, to, height, opts = {}) {
    const th = 0.12;
    const material = opts.material ?? "metal";
    const step = opts.step ?? 3.2;
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const n = Math.max(1, Math.round((hi - lo) / step));
    for (let i = 0; i <= n; i++) {
      this.slab(x, lo + (hi - lo) * i / n, th / 2, th / 2, 0, height, material);
    }
    this.span(x, height - 0.2, (lo + hi) / 2, th / 2, 0.06, (hi - lo) / 2, material);
    this.span(x, height * 0.5, (lo + hi) / 2, th / 2, 0.06, (hi - lo) / 2, material);
    return this;
  }
  /**
   * 树：树干 + 一块树冠。
   *
   * 树干 0.8m 见方，树冠是一整块叶子方块（漫画描边风格里叶子就该是
   * 硬体块，而不是几百个面片）。树干够粗才断得住视线：0.4m 的柱子摆成
   * 一排也挡不住一条 200m 的枪线，那等于没种。
   */
  tree(x, z, trunkTop = 4.8, crownTop = 8, material = "wood") {
    this.slab(x, z, 0.4, 0.4, 0, trunkTop, material);
    this.span(x, (trunkTop + crownTop) / 2, z, 1.6, (crownTop - trunkTop) / 2, 1.6, "foliage");
    return this;
  }
  /** 干草捆：foliage 的矮方墩，蹲下全藏、站直能露头。 */
  hay(x, z, hx, hz, top = 1.6) {
    return this.slab(x, z, hx, hz, 0, top, "foliage");
  }
};
function treelineX(s, z, from, to, opts = {}) {
  const spacing = opts.spacing ?? 6;
  const jitter = opts.jitter ?? 1.6;
  const rnd3 = mulberry322(opts.seed ?? 7842321);
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const n = Math.max(1, Math.round((hi - lo) / spacing));
  for (let i = 0; i <= n; i++) {
    const x = lo + (hi - lo) * i / n;
    if (opts.gaps?.some(([g0, g1]) => x > g0 - 1.2 && x < g1 + 1.2)) continue;
    s.tree(x + (rnd3() - 0.5) * jitter, z + (rnd3() - 0.5) * jitter, opts.trunkTop ?? 4.8, opts.crownTop ?? 8, "wood");
  }
}
function treelineZ(s, x, from, to, opts = {}) {
  const spacing = opts.spacing ?? 6;
  const jitter = opts.jitter ?? 1.6;
  const rnd3 = mulberry322(opts.seed ?? 3390242);
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const n = Math.max(1, Math.round((hi - lo) / spacing));
  for (let i = 0; i <= n; i++) {
    const z = lo + (hi - lo) * i / n;
    if (opts.gaps?.some(([g0, g1]) => z > g0 - 1.2 && z < g1 + 1.2)) continue;
    s.tree(x + (rnd3() - 0.5) * jitter, z + (rnd3() - 0.5) * jitter, opts.trunkTop ?? 4.8, opts.crownTop ?? 8, "wood");
  }
}
function perimeterBerm(s, half, opts = {}) {
  const inset = opts.inset ?? 2;
  const amp = opts.amp ?? 2;
  const seg = opts.seg ?? 12;
  const hw = opts.halfWidth ?? 2.4;
  const top = opts.top ?? 3.2;
  const mat = opts.material ?? "stone";
  const r = half - inset - amp;
  const edge = (axis, sign) => {
    const len = r * 2;
    const n = Math.max(2, Math.round(len / seg));
    for (let i = 0; i < n; i++) {
      const t0 = -r + len * i / n;
      const t1 = -r + len * (i + 1) / n;
      const mid = (t0 + t1) / 2;
      const halfLen = (t1 - t0) / 2 + hw;
      const off = sign * (r + (i % 2 === 0 ? -amp : amp));
      if (axis === "x") s.span(mid, top / 2, off, halfLen, top / 2, hw, mat);
      else s.span(off, top / 2, mid, hw, top / 2, halfLen, mat);
    }
  };
  edge("x", -1);
  edge("x", 1);
  edge("z", -1);
  edge("z", 1);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      s.span(sx * (r + amp), (top + 0.4) / 2, sz * (r + amp), hw + amp, (top + 0.4) / 2, hw + amp, mat);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      s.span(sx * r, (top + 0.8) / 2, sz * r, hw + 0.6, (top + 0.8) / 2, hw + 0.6, mat);
    }
  }
}
function scatterCover(s, half, opts = {}) {
  const spacing = opts.spacing ?? 36;
  const jitter = opts.jitter ?? 6;
  const rnd3 = mulberry322(opts.seed ?? 12648430);
  const avoid = opts.avoid ?? [];
  let placed = 0;
  const start = -half + spacing / 2;
  for (let gx = 0; start + gx * spacing < half; gx++) {
    for (let gz = 0; start + gz * spacing < half; gz++) {
      const off = gx % 2 === 0 ? 0 : spacing / 2;
      const x = start + gx * spacing + (rnd3() - 0.5) * jitter;
      const z = start + gz * spacing + off + (rnd3() - 0.5) * jitter;
      if (Math.abs(x) > half - 4 || Math.abs(z) > half - 4) continue;
      if (avoid.some((a) => (x - a.x) ** 2 + (z - a.z) ** 2 < (a.r + 4) ** 2)) continue;
      const hx = (opts.minHalf ?? 1.6) + rnd3() * ((opts.maxHalf ?? 3.4) - (opts.minHalf ?? 1.6));
      const hz = (opts.minHalf ?? 1.6) + rnd3() * ((opts.maxHalf ?? 3.4) - (opts.minHalf ?? 1.6));
      const top = snap((opts.minTop ?? 1.6) + rnd3() * ((opts.maxTop ?? 2.8) - (opts.minTop ?? 1.6)));
      s.slab(x, z, hx, hz, 0, top, opts.material ?? "mud");
      if (rnd3() < 0.3) s.slab(x + (rnd3() - 0.5) * 2, z + (rnd3() - 0.5) * 2, hx * 0.5, hz * 0.5, top, snap(top + 0.4), opts.material ?? "stone");
      placed++;
    }
  }
  return placed;
}
function translate(list, dx, dz) {
  for (const b6 of list) {
    b6.x += dx;
    b6.z += dz;
  }
  return list;
}

// E:/GithubProject/dead_kill/shared/src/maps/cover.ts
function applyCover(level, opts = {}) {
  const pad = opts.pad ?? 4;
  const spots = [
    ...(level.zones ?? []).map((z) => ({ x: z.x, z: z.z, r: z.radius + 2 })),
    ...level.spawns.map((p) => ({ x: p.x, z: p.z, r: pad })),
    ...(level.nests ?? []).map((p) => ({ x: p.x, z: p.z, r: pad })),
    ...(level.clues ?? []).map((p) => ({ x: p.x, z: p.z, r: pad })),
    ...(level.extracts ?? []).map((p) => ({ x: p.x, z: p.z, r: pad }))
  ];
  const set = new BrushSet();
  const n = scatterCover(set, level.boundsHalf, {
    spacing: opts.spacing ?? 34,
    avoid: spots,
    material: opts.material ?? "mud",
    seed: opts.seed ?? 20958
  });
  level.boxes.push(...set.list);
  return n;
}

// E:/GithubProject/dead_kill/shared/src/maps/zone_farm.ts
function buildFarm(set, ox, oz) {
  const s = new BrushSet();
  const rnd3 = mulberry322(2050684);
  s.wallX(-18, -18, -6, 0, 3.2, {
    t: 0.4,
    material: "wood",
    gaps: [[-9.4, -6.8]],
    windows: [{ gap: [-15.4, -13.4], sill: 1.2, top: 2.4 }]
  });
  s.wallZ(-18, -18, -2, 0, 3.2, {
    t: 0.4,
    material: "wood",
    gaps: [[-8.6, -6]],
    windows: [{ gap: [-15, -13], sill: 1.2, top: 2.4 }]
  });
  s.wallZ(-6, -18, -2, 0, 3.2, {
    t: 0.4,
    material: "wood",
    gaps: [[-12.4, -9.4]],
    windows: [{ gap: [-16.4, -14.4], sill: 1.2, top: 2.4 }]
  });
  s.wallX(-2, -18, -6, 0, 3.2, {
    t: 0.4,
    material: "wood",
    gaps: [[-14, -11.6]],
    windows: [{ gap: [-9.6, -7.6], sill: 1.2, top: 2.4 }]
  });
  s.span(-12, 3.5, -10, 6.3, 0.2, 8.3, "wood");
  for (const z of [-15, -11, -7]) s.span(-12, 3.2, z, 5.8, 0.1, 0.16, "wood");
  s.slab(-16.6, -5, 0.6, 0.6, 0, 5.6, "stone");
  s.wallZ(-12, -14, -6, 0, 3.2, { t: 0.2, material: "wood", gaps: [[-11, -8.6]] });
  s.slab(-15, -14, 2.5, 3.5, 0, 0.4, "wood");
  s.slab(-16.2, -14.6, 0.8, 0.8, 0.4, 1.6, "wood");
  s.slab(-11, -16.8, 1.6, 0.5, 0, 0.8, "stone");
  s.slab(-15.2, -7.2, 1.5, 0.7, 0, 0.8, "wood");
  s.slab(-17, -8, 0.6, 1, 0, 0.4, "wood");
  s.slab(-7.6, -16.6, 0.7, 0.7, 0, 1.2, "wood");
  s.slab(-14.6, -0.6, 0.2, 0.2, 0, 2.8, "wood");
  s.slab(-11, -0.6, 0.2, 0.2, 0, 2.8, "wood");
  s.span(-12.8, 2.9, -0.6, 2.2, 0.1, 0.9, "wood");
  s.wallZ(4, 10, 22, 0, 4.8, { t: 0.4, material: "wood", gaps: [[14.4, 17.6]] });
  s.wallZ(20, 10, 22, 0, 4.8, { t: 0.4, material: "wood", gaps: [[18, 20.4]] });
  s.wallX(10, 4, 20, 0, 4.8, {
    t: 0.4,
    material: "wood",
    windows: [
      { gap: [8.8, 11.2], sill: 1.2, top: 2.8 },
      { gap: [13.6, 16], sill: 1.2, top: 2.8 }
    ]
  });
  s.wallX(22, 4, 20, 0, 4.8, { t: 0.4, material: "wood", gaps: [[11.2, 13.6]] });
  s.span(12, 5, 16, 8.4, 0.4, 6.4, "wood");
  for (const z of [12, 16, 20]) s.span(12, 4.5, z, 7.8, 0.1, 0.16, "wood");
  s.slab(12, 12.5, 7.2, 2.5, 2, 2.4, "wood");
  s.stairZ(18.4, 11, 1, 6, 1.6, "wood", 0.8);
  s.span(12, 2.8, 15, 7.2, 0.4, 0.08, "wood");
  s.wallX(17, 11, 19.4, 0, 2.4, { t: 0.2, material: "wood", gaps: [[12.2, 14.6]] });
  s.slab(8, 18.4, 1, 0.8, 0, 1.2, "wood");
  s.slab(9.8, 18.8, 0.6, 0.6, 0, 0.8, "wood");
  s.slab(18, 19, 1.4, 0.5, 0, 0.8, "wood");
  s.slab(5.6, 20.4, 0.6, 0.6, 0, 1.6, "metal");
  s.hay(6.4, 12.4, 1.4, 1, 1.6);
  s.hay(7.6, 13.6, 1, 1, 1.2);
  s.hay(18.4, 8.8, 1.4, 1.4, 1.2);
  s.slab(30, -34, 3.2, 3.2, 0, 8, "stone");
  s.span(30, 8.4, -34, 3.6, 0.4, 3.6, "metal");
  s.slab(30, -37.2, 1.2, 0.4, 0, 1.2, "metal");
  s.slab(-2, 12, 1.2, 1.2, 0, 0.8, "stone");
  s.span(-2, 2.4, 12, 1.4, 0.2, 1.4, "wood");
  s.slab(-3.2, 12, 0.2, 0.2, 0.8, 3.2, "wood");
  s.slab(-0.8, 12, 0.2, 0.2, 0.8, 3.2, "wood");
  s.wallX(24, -22, -6, 0, 2, { t: 0.6, material: "stone", gaps: [[-14, -10]] });
  s.wallZ(-22, 24, 38, 0, 2, { t: 0.6, material: "stone", gaps: [[30, 34]] });
  s.wallZ(8, -5, 13, 0, 2.4, { t: 0.6, material: "stone" });
  s.wallX(12, -11, 8, 0, 3.2, { t: 0.6, material: "wood" });
  s.wallZ(-20, 1, 15, 0, 3.6, { t: 0.6, material: "stone" });
  s.wallZ(24, -3, 15, 0, 4.4, { t: 0.7, material: "stone" });
  s.wallX(-4, -6, 2, 0, 2, { t: 0.6, material: "wood" });
  s.wallX(-22, 12, 24, 0, 3.2, { t: 0.6, material: "stone" });
  s.wallX(20, -20, -8, 0, 2.8, { t: 0.8, material: "mud" });
  s.wallZ(28, 16, 28, 0, 2, { t: 0.6, material: "stone" });
  s.slab(-4, 2, 0.5, 0.5, 0, 1.2, "wood");
  s.slab(-3.1, 3.3, 0.4, 0.4, 0, 0.8, "wood");
  s.slab(12.5, -2, 0.75, 0.75, 0, 1.6, "wood");
  s.slab(13.4, -2.7, 0.45, 0.45, 0, 0.8, "wood");
  s.slab(18, 12, 1.1, 1.1, 0, 2.4, "wood");
  s.slab(-24, -2, 1.2, 1.2, 0, 2.4, "stone");
  s.slab(6, -8, 1.6, 0.8, 0, 0.8, "mud");
  s.slab(20, 2, 1.2, 0.6, 0, 0.8, "mud");
  s.slab(-22, 22, 1.4, 0.6, 0, 0.8, "mud");
  s.slab(2, -14, 0.9, 0.9, 0, 1.2, "metal");
  s.slab(26, -12.5, 0.7, 0.7, 0, 1.6, "metal");
  s.hay(-9, 14, 2.2, 1.4, 1.6);
  s.hay(-7.2, 15.6, 1.4, 1.2, 1.6);
  s.hay(-26, 12, 1.8, 1.2, 1.6);
  s.stairX(20, 7, 1, 3, 2.8, "stone", 1.4);
  s.slab(19, 20, 3.2, 4, 0, 1.6, "stone");
  s.slab(19, 16.4, 3.2, 0.3, 1.6, 2.4, "stone");
  const stumps = [
    [-30, 24, 5.2],
    [30, 28, 6],
    [-32, -26, 5.2],
    [30, -28, 6.4],
    [-28, -10, 4.4],
    [4, 28, 5.6],
    [36, 4, 5.2],
    [-36, 32, 5.2]
  ];
  for (const [x, z, top] of stumps) s.slab(x, z, 0.45, 0.45, 0, top, "wood");
  for (let i = 0; i < 10; i++) {
    s.decal(-20 + rnd3() * 44, -22 + rnd3() * 30, 0.6 + rnd3() * 1.2, 0.2 + rnd3() * 0.3, i % 3 === 0 ? "stone" : "wood");
  }
  set.list.push(...translate(s.list, ox, oz));
}

// E:/GithubProject/dead_kill/shared/src/maps/zone_mill.ts
function buildMill(set, ox, oz, opts = {}) {
  const s = new BrushSet();
  const rnd3 = mulberry322(opts.seed ?? 3873399);
  const hays = opts.hays ?? 26;
  s.slab(-8, -10, 4, 4, 0, 8, "stone");
  s.slab(-8, -10, 3, 3, 8, 12, "wood");
  s.span(-8, 12.6, -10, 3.6, 0.6, 3.6, "metal", Math.PI / 4);
  s.slab(-8, -14.6, 1.2, 0.6, 0, 1.2, "wood");
  s.slab(-9.4, -14.2, 0.4, 0.4, 0, 2.4, "wood");
  s.slab(-6.6, -14.2, 0.4, 0.4, 0, 2.4, "wood");
  s.span(-8, 10, -14.6, 5.2, 0.16, 0.16, "wood");
  s.span(-8, 10, -14.6, 0.16, 5.2, 0.16, "wood");
  s.span(-8, 10, -14.9, 0.7, 0.7, 0.4, "metal");
  s.wallZ(2, -13, -3, 0, 6, { t: 0.4, material: "wood", gaps: [[-10.4, -7.6]] });
  s.wallZ(18, -13, -3, 0, 6, { t: 0.4, material: "wood", gaps: [[-11.6, -9.2]] });
  s.wallX(-13, 2, 18, 0, 6, {
    t: 0.4,
    material: "wood",
    windows: [
      { gap: [5, 7.2], sill: 1.6, top: 3.6 },
      { gap: [10, 12.2], sill: 1.6, top: 3.6 }
    ]
  });
  s.wallX(-3, 2, 18, 0, 6, {
    t: 0.4,
    material: "wood",
    gaps: [[8, 10.4]],
    windows: [{ gap: [13, 15], sill: 1.6, top: 3.6 }]
  });
  s.span(10, 6.8, -11, 8.2, 0.8, 3.2, "wood");
  s.span(10, 6.8, -5, 8.2, 0.8, 3.2, "wood");
  s.span(10, 7.6, -8, 8.2, 0.2, 0.3, "wood");
  for (const z of [-11, -6]) s.span(10, 5.7, z, 7.6, 0.1, 0.16, "wood");
  s.slab(10, -10.75, 7, 2.25, 2.8, 3.2, "wood");
  s.stairZ(16, -12.9, 1, 8, 1.6, "wood", 0.6);
  s.span(10, 3.6, -8.5, 7, 0.4, 0.08, "wood");
  s.wallZ(10, -8, -3, 0, 2.4, { t: 0.2, material: "wood", gaps: [[-6, -4]] });
  s.slab(4, -11.5, 0.8, 0.8, 0, 1.2, "wood");
  s.slab(5.8, -11.5, 0.6, 0.6, 0, 0.8, "wood");
  s.slab(14, -4.5, 1.4, 0.5, 0, 0.8, "wood");
  s.slab(6, -4.4, 0.6, 0.6, 0, 1.6, "metal");
  s.hay(4, -4.2, 1.2, 0.9, 1.6);
  s.slab(1.2, -8, 1.4, 2.2, 0, 0.8, "wood");
  s.slab(5.6, -3, 2, 0.4, 0, 1.6, "wood");
  s.slab(-2, 10, 2.4, 1.6, 0, 1.6, "metal");
  s.span(-2, 2.6, 10, 2.6, 0.25, 0.3, "metal");
  s.slab(1.2, 10, 1.2, 1.4, 0, 0.8, "metal");
  s.slab(-4.4, 10, 0.8, 1.2, 0, 0.4, "metal");
  s.slab(-2, 12.2, 2.4, 0.4, 1.6, 2.4, "metal");
  s.wallZ(-14, 10, 16, 0, 3.2, {
    t: 0.4,
    material: "wood",
    windows: [{ gap: [12, 14], sill: 1.2, top: 2.4 }]
  });
  s.wallZ(-6, 10, 16, 0, 3.2, {
    t: 0.4,
    material: "wood",
    windows: [{ gap: [12, 14], sill: 1.2, top: 2.4 }]
  });
  s.wallX(10, -14, -6, 0, 3.2, {
    t: 0.4,
    material: "wood",
    gaps: [[-11.4, -8.6]],
    windows: [{ gap: [-13.4, -12], sill: 1.2, top: 2.4 }]
  });
  s.wallX(16, -14, -6, 0, 3.2, {
    t: 0.4,
    material: "wood",
    gaps: [[-13.6, -11.6]],
    windows: [{ gap: [-10.4, -7.6], sill: 0.8, top: 2.4 }]
  });
  s.span(-10, 3.6, 13, 4.2, 0.2, 3.2, "wood");
  for (const z of [11, 13, 15]) s.span(-10, 3.3, z, 3.8, 0.1, 0.16, "wood");
  s.wallX(13, -14, -6, 0, 3.2, { t: 0.2, material: "wood", gaps: [[-10, -8]] });
  s.slab(-10, 11.2, 1.6, 0.4, 0, 0.8, "wood");
  s.slab(-12.2, 14.8, 1.2, 0.6, 0, 0.8, "wood");
  s.slab(-7.4, 11.2, 0.6, 0.6, 0, 1.2, "wood");
  s.slab(-13, 11, 0.5, 1.2, 0, 0.4, "wood");
  s.wallX(22, -18, -2, 0, 2, { t: 0.6, material: "stone" });
  s.wallZ(-18, 6, 22, 0, 2, { t: 0.6, material: "stone" });
  s.wallZ(20, 6, 22, 0, 2, { t: 0.6, material: "stone" });
  const rolls = [[4, 16], [-8, 18], [16, 4], [-16, -2], [12, 20], [-20, 12]];
  for (const [x, z] of rolls) s.hay(x, z, 1.6, 1.6, rnd3() < 0.5 ? 1.2 : 1.6);
  for (let i = 0; i < hays; i++) {
    const x = -24 + rnd3() * 48;
    const z = -22 + rnd3() * 46;
    if (Math.abs(x + 8) < 5.4 && Math.abs(z + 10) < 5.4) continue;
    if (Math.abs(x - 10) < 9.4 && Math.abs(z + 8) < 6.4) continue;
    if (Math.abs(x + 10) < 5 && Math.abs(z - 13) < 4.4) continue;
    if (Math.abs(x + 2) < 4.4 && Math.abs(z - 10) < 3.2) continue;
    s.hay(x, z, 1.2 + rnd3() * 0.5, 1.2 + rnd3() * 0.5, rnd3() < 0.5 ? 1.2 : 1.6);
  }
  for (let i = 0; i < 8; i++) {
    s.decal(-16 + rnd3() * 34, -14 + rnd3() * 30, 0.8 + rnd3(), 0.3 + rnd3() * 0.4, i % 2 === 0 ? "wood" : "stone");
  }
  set.list.push(...translate(s.list, ox, oz));
}

// E:/GithubProject/dead_kill/shared/src/maps/zone_chapel.ts
function buildChapel(set, ox, oz, opts = {}) {
  const s = new BrushSet();
  const rnd3 = mulberry322(opts.seed ?? 46202862);
  const tablets = opts.tablets ?? 48;
  s.wallX(-18, -14, 10, 0, 6.4, { t: 0.8, material: "stone", gaps: [[-6, -3], [3, 6]] });
  s.wallX(-6, -14, 10, 0, 6.4, { t: 0.8, material: "stone", gaps: [[-2, 2]] });
  s.wallZ(10, -18, -6, 0, 6.4, { t: 0.8, material: "stone", gaps: [[-13, -11]] });
  s.slab(-4.5, -18, 1.5, 0.4, 0, 3.6, "stone");
  s.slab(4.5, -18, 1.5, 0.4, 0, 3.6, "stone");
  s.slab(-4.5, -18, 1.5, 0.4, 5.6, 6.4, "stone");
  s.slab(4.5, -18, 1.5, 0.4, 5.6, 6.4, "stone");
  s.span(-2, 7.6, -15.2, 12.4, 0.3, 4.2, "stone");
  s.span(-2, 7.6, -8.8, 12.4, 0.3, 4.2, "stone");
  s.span(-2, 9.2, -12, 12.4, 0.3, 0.3, "stone");
  for (let i = 0; i < 3; i++) {
    s.slab(-6 + i * 5.2, -12, 0.4, 4.4, 0, 0.8, "wood");
    s.slab(-6 + i * 5.2, -12, 1.4, 4.4, 0, 0.4, "wood");
  }
  s.slab(6, -12, 2, 4, 0, 0.8, "stone");
  s.wallZ(14, -15, -10, 0, 3.2, {
    t: 0.5,
    material: "stone",
    windows: [{ gap: [-13.5, -11.5], sill: 1.2, top: 2.4 }]
  });
  s.wallX(-15, 10, 14, 0, 3.2, { t: 0.5, material: "stone" });
  s.wallX(-10, 10, 14, 0, 3.2, { t: 0.5, material: "stone" });
  s.span(12, 3.4, -12.5, 2.4, 0.2, 2.9, "stone");
  s.slab(12.6, -14.2, 0.8, 0.6, 0, 0.8, "stone");
  s.slab(11, -13, 0.4, 0.4, 0, 1.2, "wood");
  s.wallZ(-22, -18, -10, 0, 4.8, { t: 0.6, material: "stone" });
  s.wallZ(-14, -18, -10, 0, 4.8, { t: 0.6, material: "stone", gaps: [[-15, -13]] });
  s.wallX(-18, -22, -14, 0, 4.8, {
    t: 0.6,
    material: "stone",
    windows: [{ gap: [-20, -18], sill: 2.4, top: 3.6 }]
  });
  s.wallX(-10, -22, -14, 0, 4.8, { t: 0.6, material: "stone" });
  s.slab(-18, -14, 4, 4, 4.8, 14, "stone");
  s.slab(-19.6, -11.4, 0.8, 0.8, 0, 1.2, "wood");
  s.slab(-16.4, -15.8, 1.2, 0.4, 0, 0.8, "stone");
  s.slab(-18, -9.2, 1.6, 0.6, 0, 0.8, "stone");
  s.span(-18, 14.4, -14, 4.6, 0.4, 4.6, "stone");
  s.span(-18, 15.6, -14, 3, 0.8, 3, "stone", Math.PI / 4);
  s.span(-18, 17.6, -14, 1.6, 1.2, 1.6, "stone", Math.PI / 4);
  s.span(-18, 19.2, -14, 0.4, 0.4, 0.4, "metal", Math.PI / 4);
  s.fenceX(24, -24, 20, 1.6, { step: 3.4 });
  s.fenceZ(-24, -2, 24, 1.6, { step: 3.4 });
  s.fenceZ(20, -2, 24, 1.6, { step: 3.4 });
  s.fenceX(-2, -24, -3, 1.6, { step: 3.4 });
  s.fenceX(-2, 1, 20, 1.6, { step: 3.4 });
  const cols = Math.max(1, Math.ceil(Math.sqrt(tablets * 1.2)));
  let placed = 0;
  for (let row = 0; row < 40 && placed < tablets; row++) {
    for (let col = 0; col < cols && placed < tablets; col++) {
      const x = -20 + col * 3 + (rnd3() - 0.5) * 0.6;
      const z = 2 + row * 3.6 + (rnd3() - 0.5) * 0.6;
      if (x > 17 || z > 21) continue;
      if (Math.abs(x) < 1.6) continue;
      placed++;
      const tall = rnd3() < 0.5;
      const rot = (rnd3() - 0.5) * 0.22;
      s.span(x, tall ? 0.6 : 0.4, z, tall ? 0.45 : 0.55, tall ? 0.6 : 0.4, 0.16, "stone", rot);
    }
  }
  for (let i = 0; i < 4; i++) s.slab(-16 + i * 10, 21.2, 1.2, 0.6, 0, 0.4, "stone");
  s.wallZ(13, 5, 11, 0, 3.2, {
    t: 0.4,
    material: "stone",
    windows: [{ gap: [7, 9], sill: 1.2, top: 2.4 }]
  });
  s.wallZ(19, 5, 11, 0, 3.2, { t: 0.4, material: "stone" });
  s.wallX(5, 13, 19, 0, 3.2, {
    t: 0.4,
    material: "stone",
    windows: [{ gap: [15, 17], sill: 1.2, top: 2.4 }]
  });
  s.wallX(11, 13, 19, 0, 3.2, { t: 0.4, material: "stone", gaps: [[15, 17]] });
  s.span(16, 3.4, 8, 3.4, 0.2, 3.4, "stone");
  s.slab(16, 11.2, 1.6, 0.4, 0, 0.4, "stone");
  s.slab(16, 6.2, 1.2, 0.5, 0, 0.8, "stone");
  s.slab(14.2, 9.4, 0.4, 0.4, 0, 1.2, "wood");
  const cypress = [
    [-23.2, -1],
    [-23.2, 10],
    [20.8, 26.4],
    [22.4, -1],
    [-14, 26.4],
    [2, 26.4],
    [-6, 0.2],
    [10, 26.4]
  ];
  for (const [x, z] of cypress) s.tree(x, z, 5.6, 9.6, "wood");
  set.list.push(...translate(s.list, ox, oz));
}

// E:/GithubProject/dead_kill/shared/src/maps/zone_swamp.ts
function buildSwamp(set, ox, oz, water4, opts = {}) {
  const s = new BrushSet();
  const rnd3 = mulberry322(opts.seed ?? 369022);
  const reeds = opts.reeds ?? 44;
  s.slab(-21, -14, 9, 1.6, 0, 0.4, "wood");
  s.slab(-12, -7, 1.6, 7, 0, 0.4, "wood");
  s.slab(-5, 0, 7, 1.6, 0, 0.4, "wood");
  s.slab(2, 7, 1.6, 7, 0, 0.4, "wood");
  s.slab(6, 14, 4, 1.6, 0, 0.4, "wood");
  const postX = [-28, -20, -12, -4, 4, 10];
  for (const x of postX) s.slab(x, -14, 0.25, 0.25, 0, 1.6, "wood");
  for (const z of [-14, -7, 0]) s.slab(2, z, 0.25, 0.25, 0, 1.6, "wood");
  for (const z of [-10, -2]) s.slab(-12, z, 0.25, 0.25, 0, 1.6, "wood");
  s.fenceX(-15.7, -30, -12, 1.2, { material: "wood", step: 6 });
  s.fenceX(15.7, -4, 10, 1.2, { material: "wood", step: 6 });
  const hullRot = 0.44;
  s.slabR(14, -16, 10, 3.4, 0, 1.2, hullRot, "wood");
  s.slabR(14, -16, 9.2, 2.2, 0.8, 1.2, hullRot + 0.02, "wood");
  s.slabR(5, -19, 2.6, 2.6, 0, 1.6, hullRot, "wood");
  s.span(20, 6.2, -12.2, 0.35, 4.2, 0.35, "wood", hullRot);
  s.slabR(24, -12, 2.2, 2.2, 0, 1.2, hullRot, "wood");
  s.slabR(14, -16, 6, 0.6, 1.2, 2.4, hullRot, "wood");
  s.slab(20, -8, 1.2, 1.2, 0, 0.8, "metal");
  s.slabR(8, -12, 1.6, 1.6, 0, 0.8, 0.3, "metal");
  s.slab(11, 18, 4, 3, 0, 0.8, "wood");
  s.slab(15.4, 18, 1.6, 2, 0, 0.4, "wood");
  s.slab(11, 21.4, 4, 0.6, 0.8, 1.6, "wood");
  s.slab(7.2, 18, 0.3, 0.3, 0, 2.4, "wood");
  for (let i = 0; i < reeds; i++) {
    const x = -30 + rnd3() * 60;
    const z = -28 + rnd3() * 56;
    if (Math.abs(z + 14) < 3 && x < -11) continue;
    if (Math.abs(x + 12) < 2.6 && z < 0.5) continue;
    if (Math.abs(z) < 2.6 && x < 2.6) continue;
    if (Math.abs(x - 2) < 2.6 && z > -0.5) continue;
    if (Math.abs(z - 14) < 2.6 && x > 1) continue;
    if (Math.abs(x - 11) < 5 && Math.abs(z - 18) < 4) continue;
    if (Math.abs(x - 14) < 12 && Math.abs(z + 16) < 7) continue;
    s.slab(x, z, 0.8 + rnd3() * 1.2, 0.8 + rnd3() * 1.2, 0, rnd3() < 0.5 ? 0.8 : 1.2, "foliage");
  }
  s.wallZ(-31, -26, 6, 0, 1.2, { t: 1.2, material: "mud", gaps: [[-14, -9]] });
  s.wallX(-31, -22, 14, 0, 1.2, { t: 1.2, material: "mud", gaps: [[-4, 1]] });
  s.wallX(31, -12, 20, 0, 1.6, { t: 1.2, material: "mud" });
  if (opts.water !== false) {
    water4.push({ x: -22 + ox, z: 6 + oz, hx: 8, hz: 6 });
    water4.push({ x: 2 + ox, z: -24 + oz, hx: 7, hz: 5, rotY: 0.2 });
    water4.push({ x: 22 + ox, z: 4 + oz, hx: 6, hz: 8 });
  }
  set.list.push(...translate(s.list, ox, oz));
}

// E:/GithubProject/dead_kill/shared/src/maps/zone_quarry.ts
function buildQuarry(set, ox, oz, opts = {}) {
  const s = new BrushSet();
  const rnd3 = mulberry322(opts.seed ?? 2654435769);
  const rubble = opts.rubble ?? 56;
  s.slab(0, -6, 12, 8, 0, 1.2, "stone");
  s.slab(0, -6, 9, 6, 1.2, 2.4, "stone");
  s.slab(0, -6, 6, 4, 2.4, 3.6, "stone");
  s.slab(0, 1.6, 12, 0.4, 1.2, 2, "stone");
  s.slab(0, -0.4, 9, 0.4, 2.4, 3.2, "stone");
  s.slab(0, -2.4, 6, 0.4, 3.6, 4.4, "stone");
  s.stairX(-6, -15.6, 1, 3, 4, "stone", 1.2);
  for (let i = 0; i < 3; i++) s.slab(-11.5 + i, -6, 0.5, 2, 1.2, 1.6 + i * 0.4, "stone");
  for (let i = 0; i < 3; i++) s.slab(-8.5 + i, -6, 0.5, 1.6, 2.4, 2.8 + i * 0.4, "stone");
  s.slab(16, -16, 1.2, 1.2, 0, 10, "metal");
  s.slab(16, -16, 2, 2, 0, 0.4, "stone");
  s.span(16, 10.4, -16, 6.2, 0.3, 0.5, "metal", 0.3);
  s.span(16, 10.4, -16, 2.2, 0.25, 1.4, "metal");
  s.slab(11.4, -13.4, 0.9, 0.9, 0, 0.8, "metal");
  s.span(21.4, 6.2, -17.6, 0.08, 4, 0.08, "metal");
  s.span(21.4, 2.4, -17.6, 0.6, 0.6, 0.6, "metal");
  s.slab(-18, 8, 4, 3, 0, 1.2, "stone");
  s.slab(-18, 12.4, 2.4, 3, 0, 0.8, "stone");
  s.slab(18, 6, 3, 4, 0, 1.6, "stone");
  s.slab(22, 10, 2, 2, 0, 0.4, "stone");
  s.slab(-4, 18, 8, 2, 0, 2, "stone");
  s.slab(-24, -2, 2, 6, 0, 2.4, "stone");
  s.slab(24, -22, 3, 3, 0, 3.2, "stone");
  s.wallZ(-22, -24, -16, 0, 2.8, { t: 0.4, material: "wood" });
  s.wallZ(-14, -24, -16, 0, 2.8, {
    t: 0.4,
    material: "wood",
    windows: [{ gap: [-21.4, -19.4], sill: 1.2, top: 2.4 }]
  });
  s.wallX(-24, -22, -14, 0, 2.8, {
    t: 0.4,
    material: "wood",
    windows: [{ gap: [-19.4, -17.4], sill: 1.2, top: 2.4 }]
  });
  s.wallX(-16, -22, -14, 0, 2.8, { t: 0.4, material: "wood", gaps: [[-19, -16.6]] });
  s.span(-18, 3, -20, 4.4, 0.2, 4.4, "wood");
  s.slab(-20.4, -22.4, 1.2, 0.5, 0, 0.8, "wood");
  s.slab(-15.6, -17.2, 0.6, 0.6, 0, 1.2, "wood");
  s.slab(-20.8, -17, 0.5, 0.5, 0, 1.6, "metal");
  for (let i = 0; i < rubble; i++) {
    const x = -26 + rnd3() * 52;
    const z = -26 + rnd3() * 52;
    if (Math.abs(x) < 16.4 && z > -15 && z < 3) continue;
    if (Math.abs(x - 16) < 3 && Math.abs(z + 16) < 3) continue;
    if (Math.abs(x + 4) < 9.4 && Math.abs(z - 18) < 2.6) continue;
    if (Math.abs(x + 18) < 4.8 && Math.abs(z + 20) < 4.8) continue;
    const tall = rnd3() < 0.4;
    s.slab(x, z, 0.6 + rnd3() * 1.4, 0.6 + rnd3() * 1.4, 0, tall ? 0.8 : 0.4, "stone");
  }
  for (let i = 0; i < 10; i++) {
    s.decal(-24 + rnd3() * 46, 2 + rnd3() * 22, 1 + rnd3() * 1.6, 0.35 + rnd3() * 0.3, "stone");
  }
  set.list.push(...translate(s.list, ox, oz));
}

// E:/GithubProject/dead_kill/shared/src/maps/zone_station.ts
function buildStation(set, ox, oz, opts = {}) {
  const s = new BrushSet();
  const rnd3 = mulberry322(opts.seed ?? 85622289);
  const coal = opts.coal ?? 30;
  s.decal(0, -6.7, 54, 0.09, "metal", 0.12);
  s.decal(0, -5.3, 54, 0.09, "metal", 0.12);
  for (let x = -52; x <= 52; x += 2.4) s.decal(x, -6, 0.12, 1.4, "wood", 0.1);
  s.slab(0, 5, 17, 3, 0, 1.2, "wood");
  s.stairZ(-13, 9.2, -1, 3, 6, "wood", 1.2);
  s.stairZ(13, 9.2, -1, 3, 6, "wood", 1.2);
  s.slab(0, 1.6, 17, 0.4, 1.2, 1.6, "wood");
  for (const x of [-14, -2, 10, 20]) s.slab(x, 3.4, 0.3, 0.3, 1.2, 4.8, "metal");
  s.span(-9, 5, 4.6, 9, 0.2, 2.6, "metal");
  s.span(15, 5, 4.6, 7, 0.2, 2.6, "metal");
  s.slab(-2, 3.4, 0.3, 0.3, 4.8, 5.6, "metal");
  s.slabR(-16, -6, 7, 1.6, 0, 3.2, 0.05, "metal");
  s.slabR(-16, -6, 6.6, 1.4, 3.2, 3.6, 0.05, "metal");
  s.slabR(-23.4, -6, 0.6, 1.6, 0, 3.2, 0.05, "metal");
  s.slabR(14, -9, 6, 1.6, 0, 1.6, -0.5, "metal");
  s.slabR(14, -9, 5.6, 0.4, 1.6, 2, -0.5, "metal");
  s.slabR(34, -3, 5.6, 1.6, 0, 2.8, 0.35, "metal");
  s.slabR(34, -3, 5.2, 1.4, 2.8, 3.2, 0.35, "metal");
  s.slabR(-8, -8.4, 0.8, 0.8, 0, 1.6, 0.2, "metal");
  s.slabR(20, -12, 0.8, 0.8, 0, 1.6, -0.3, "metal");
  s.slabR(8, -6.2, 0.8, 0.8, 0, 1.6, 0.9, "metal");
  const legs = [[46, 0], [49.2, 0], [46, 3.2], [49.2, 3.2]];
  for (const [x, z] of legs) s.slab(x, z, 0.2, 0.2, 0, 12, "metal");
  for (const y of [3.2, 6.4, 9.6]) {
    s.span(47.6, y, 0, 1.6, 0.12, 0.12, "metal");
    s.span(47.6, y, 3.2, 1.6, 0.12, 0.12, "metal");
    s.span(46, y, 1.6, 0.12, 0.12, 1.6, "metal");
    s.span(49.2, y, 1.6, 0.12, 0.12, 1.6, "metal");
  }
  s.span(47.6, 12.4, 1.6, 2, 1.2, 1.6, "metal");
  s.slab(47.6, 1.6, 2.4, 2.4, 0, 1.2, "stone");
  s.wallZ(-40, 8, 16, 0, 3.6, {
    t: 0.6,
    material: "stone",
    windows: [{ gap: [11, 13], sill: 1.2, top: 2.4 }]
  });
  s.wallZ(-28, 8, 16, 0, 3.6, {
    t: 0.6,
    material: "stone",
    windows: [{ gap: [11, 13], sill: 1.2, top: 2.4 }]
  });
  s.wallX(8, -40, -28, 0, 3.6, {
    t: 0.6,
    material: "stone",
    gaps: [[-36, -32]],
    windows: [{ gap: [-39, -37], sill: 1.2, top: 2.4 }]
  });
  s.wallX(16, -40, -28, 0, 3.6, {
    t: 0.6,
    material: "stone",
    windows: [{ gap: [-37, -35], sill: 1.2, top: 2.4 }]
  });
  s.span(-37, 3.8, 12, 3.2, 0.2, 4.2, "wood");
  s.wallX(12, -40, -28, 0, 2.4, { t: 0.2, material: "wood", gaps: [[-36, -34]] });
  s.slab(-34, 10, 1.2, 0.8, 0, 0.8, "wood");
  s.slab(-38.2, 14.4, 1, 0.6, 0, 0.8, "wood");
  s.slab(-29.6, 14.6, 0.6, 0.6, 0, 1.2, "wood");
  s.slab(-33, 14.8, 0.8, 0.5, 0, 0.4, "wood");
  s.wallZ(30, 9, 15, 0, 3.2, { t: 0.4, material: "wood", gaps: [[11, 13.4]] });
  s.wallZ(38, 9, 15, 0, 3.2, {
    t: 0.4,
    material: "wood",
    windows: [{ gap: [11, 13], sill: 1.2, top: 2.4 }]
  });
  s.wallX(9, 30, 38, 0, 3.2, {
    t: 0.4,
    material: "wood",
    windows: [{ gap: [32, 34], sill: 1.2, top: 2.4 }]
  });
  s.wallX(15, 30, 38, 0, 3.2, { t: 0.4, material: "wood" });
  s.span(34, 3.4, 12, 4.4, 0.2, 4.4, "wood");
  s.slab(32, 13.8, 1.2, 0.5, 0, 0.8, "wood");
  s.slab(36.4, 13.6, 0.6, 0.6, 0, 1.2, "wood");
  s.slab(31.4, 10.4, 0.5, 0.5, 0, 1.6, "metal");
  s.slab(36.8, 10.2, 0.8, 0.8, 0, 0.8, "wood");
  for (let i = 0; i < coal; i++) {
    const x = 6 + rnd3() * 46;
    const z = -20 + rnd3() * 16;
    if (Math.abs(x - 14) < 7.6 && Math.abs(z + 9) < 3.4) continue;
    if (Math.abs(x - 34) < 6.6 && Math.abs(z + 3) < 3.6) continue;
    if (x > 44 && z > -2) continue;
    s.slab(x, z, 0.9 + rnd3() * 1.3, 0.9 + rnd3() * 1.3, 0, rnd3() < 0.5 ? 0.4 : 0.8, "mud");
  }
  s.slab(-18, 5, 1.2, 1.2, 1.2, 2.8, "wood");
  s.slab(17, 5, 1, 1, 1.2, 2.4, "metal");
  s.slab(-24, 5, 1.6, 1.6, 0, 1.2, "wood");
  s.slab(24, 5, 1.4, 1.4, 0, 1.2, "wood");
  set.list.push(...translate(s.list, ox, oz));
}

// E:/GithubProject/dead_kill/shared/src/maps/marsh.ts
var boxes = new BrushSet();
var water = [];
buildFarm(boxes, 0, 0);
buildMill(boxes, -88, -88);
buildChapel(boxes, 88, -88);
buildSwamp(boxes, -88, 88, water);
buildQuarry(boxes, 88, 88);
buildStation(boxes, 0, 98);
var b = new BrushSet();
treelineX(b, -88, -58, 58, { spacing: 5.5, gaps: [[-6, 0]], seed: 6657 });
treelineZ(b, 88, -54, 56, { spacing: 6, gaps: [[-20, -14]], seed: 11010 });
treelineX(b, 88, -56, 56, { spacing: 5.5, gaps: [[6, 12]], seed: 15363 });
treelineZ(b, -88, -56, 56, { spacing: 6, gaps: [[10, 16]], seed: 19716 });
perimeterBerm(b, 130, { material: "mud", top: 3.2 });
b.wallX(-96, -50, -8, 0, 1.2, { t: 1.2, material: "mud", gaps: [[-28, -22]] });
b.wallX(-96, 8, 50, 0, 1.2, { t: 1.2, material: "mud" });
b.wallX(56, -56, -18, 0, 1.6, { t: 1.2, material: "stone", gaps: [[-40, -34]] });
b.wallX(56, -6, 56, 0, 1.6, { t: 1.2, material: "stone" });
b.slab(-4, -104, 3, 3, 0, 9.6, "metal");
b.span(-4, 10.4, -104, 4.2, 1.2, 4.2, "metal");
b.slab(-4, -100.4, 1.2, 0.4, 0, 1.2, "metal");
b.slab(34, -104, 4, 2, 0, 1.6, "wood");
b.slab(30, -104, 2, 2, 0, 0.8, "metal");
b.slab(-34, 62, 3, 2.4, 0, 1.2, "wood");
b.slab(20, 60, 2.4, 2.4, 0, 0.8, "mud");
boxes.list.push(...b.list);
var LEVEL_MARSH = {
  id: "marsh-p0",
  name: "\u6CBC\u6CFD\u519C\u820D",
  bossKind: "boss",
  biome: "swamp",
  groundY: 0,
  boundsHalf: 130,
  groundMaterial: "mud",
  fogColor: 2305077,
  fogDensity: 92e-4,
  boxes: boxes.list,
  water,
  // 三盏堤岸灯：夜里给出生走廊一个暖色参照，同时不把中央场地照亮。
  lamps: [
    { x: -4, z: -108, rotY: 0, name: "\u5317\u5824\u706F" },
    { x: 108, z: 4, rotY: Math.PI / 2, name: "\u4E1C\u5824\u706F" },
    { x: 4, z: 112, rotY: Math.PI, name: "\u7AD9\u573A\u706F" }
  ],
  zones: [
    { name: "\u519C\u820D", x: 0, z: 0, radius: 40 },
    { name: "\u78E8\u574A\u8C37\u4ED3", x: -88, z: -88, radius: 27 },
    { name: "\u6559\u5802\u5893\u56ED", x: 88, z: -88, radius: 31 },
    { name: "\u6CBC\u6CFD\u6808\u6865", x: -88, z: 88, radius: 32 },
    { name: "\u91C7\u77F3\u573A", x: 88, z: 88, radius: 29 },
    { name: "\u706B\u8F66\u7AD9\u5E9F\u589F", x: 0, z: 98, radius: 20 }
  ],
  spawns: [
    { x: 0, y: 0, z: -114 },
    // 北缘正中（外缘土堤内侧 8m）
    { x: 114, y: 0, z: 0 },
    // 东缘
    { x: -114, y: 0, z: 0 },
    // 西缘
    { x: 0, y: 0, z: 118 },
    // 南缘（站场外，站场尽头与土堤之间）
    { x: -44, y: 0, z: -56 },
    // 北带西段走廊
    { x: 44, y: 0, z: -56 },
    // 北带东段走廊
    { x: -52, y: 0, z: 44 },
    // 西南走廊
    { x: 52, y: 0, z: 44 },
    // 东南走廊
    { x: -100, y: 0, z: -20 },
    // 西带中段
    { x: 96, y: 0, z: -30 }
    // 东带中段
  ],
  nests: [
    { kind: "grunt", x: 112, z: -108 },
    // 教堂区东南角：绕钟楼的必经点
    // 东带中段是教堂 ↔ 采石场的唯一通道：一条没有掩体的长走廊，正是一个枪手
    // 该站的位置 —— 逼玩家要么绕远、要么先把他打掉。
    { kind: "gunner", x: 110, z: 40 },
    { kind: "hound", x: -104, z: 40 }
    // 西带中段：磨坊 ↔ 沼泽之间
  ],
  clues: [
    { x: -88, z: -64, hint: "\u78E8\u574A\u9662\u95E8\u5916\u7684\u8F66\u8F99\u91CC\u5D4C\u7740\u534A\u622A\u4EBA\u9AA8\uFF0C\u4E00\u8DEF\u62D6\u5411\u4E1C\u5317" },
    { x: 46, z: 84, hint: "\u7AD9\u573A\u4E1C\u4FA7\u7684\u788E\u77F3\u88AB\u8840\u6CE1\u8F6F\u4E86\uFF0C\u811A\u5370\u901A\u5411\u91C7\u77F3\u573A\u7684\u788E\u77F3\u5806" },
    { x: -36, z: 96, hint: "\u82A6\u82C7\u88AB\u538B\u5012\u4E00\u7247\uFF0C\u6CE5\u6C34\u91CC\u6D6E\u7740\u4E00\u4EF6\u6495\u70C2\u7684\u730E\u88C5" }
  ],
  extracts: [
    { name: "\u7070\u70EC\u6E21\u53E3", x: -112, z: 30 },
    // 西缘：沼泽边的老渡口
    { name: "\u6C89\u949F\u6808\u6865", x: 112, z: -30 },
    // 东缘：教堂地下的旧栈桥
    { name: "\u767D\u9AA8\u6EE9", x: 0, z: -118 }
    // 北缘：水塔背后
  ]
};
applyCover(LEVEL_MARSH, { spacing: 20, material: "mud", seed: 20958 });

// E:/GithubProject/dead_kill/shared/src/maps/chapel.ts
var boxes2 = new BrushSet();
var water2 = void 0;
buildChapel(boxes2, 0, 0, { tablets: 64, seed: 31793 });
var b2 = new BrushSet();
treelineX(b2, -60, -70, 70, { spacing: 6, gaps: [[-4, 4], [30, 36]], seed: 4513 });
treelineX(b2, 62, -70, 70, { spacing: 6, gaps: [[-30, -24], [10, 16]], seed: 8882 });
treelineZ(b2, -66, -58, 60, { spacing: 6.5, gaps: [[-20, -14]], seed: 13251 });
treelineZ(b2, 66, -58, 60, { spacing: 6.5, gaps: [[18, 24]], seed: 17620 });
perimeterBerm(b2, 100, { material: "stone", top: 3.2 });
b2.wallZ(-40, -26, -14, 0, 3.2, { t: 0.5, material: "stone" });
b2.wallZ(-26, -26, -14, 0, 3.2, { t: 0.5, material: "stone" });
b2.wallX(-26, -40, -26, 0, 3.2, { t: 0.5, material: "stone", gaps: [[-34, -32]] });
b2.wallX(-14, -40, -26, 0, 3.2, { t: 0.5, material: "stone", gaps: [[-36, -30]] });
b2.span(-33, 3.4, -20, 7.2, 0.2, 6.4, "stone");
b2.slab(-30, -22, 1.6, 0.8, 0, 0.8, "wood");
b2.slab(-36, -16, 1.2, 1.2, 0, 0.4, "wood");
b2.stairX(40, 34, 1, 3, 5, "stone", 1.2);
b2.slab(41, 40, 4, 4, 0, 1.2, "stone");
b2.slab(41, 40, 2.4, 3, 1.2, 2.4, "stone");
b2.slab(41, 37.4, 0.6, 0.6, 1.2, 3.6, "stone");
b2.slab(41, 42.6, 0.6, 0.6, 1.2, 3.6, "stone");
b2.span(41, 3.8, 40, 2.4, 0.4, 0.8, "stone");
b2.slab(46, 40, 1.6, 1.6, 0, 0.8, "stone");
var posts = [[-12, 34], [12, 34], [-12, 46], [12, 46], [-12, 58], [12, 58], [-46, 8], [-46, 20], [46, 8], [46, -8]];
for (const [x, z] of posts) b2.slab(x, z, 0.5, 0.5, 0, 2, "stone");
boxes2.list.push(...b2.list);
var LEVEL_CHAPEL = {
  id: "chapel-night",
  name: "\u6559\u5802\u5893\u56ED",
  bossKind: "bellkeeper",
  biome: "church",
  groundY: 0,
  boundsHalf: 100,
  groundMaterial: "stone",
  fogColor: 1054240,
  fogDensity: 0.016,
  boxes: boxes2.list,
  // 钟楼塔尖的风向标：给 20m 的石塔一个金属收尾，远远看也有"这是教堂"的尖。
  heroes: [{ asset: "weather_vane", x: -18, z: -14, y: 19.6 }],
  // 中殿南门：4m 门洞，推开才能进出中殿。
  doors: [{ x: 0, z: -6, hx: 2, hz: 0.14, height: 3.2, name: "\u4E2D\u6BBF\u5357\u95E8" }],
  // 墓园石板路上的捕兽夹：逼人贴着墓碑走，而不是沿中线直线推进。
  traps: [
    { x: 4, z: 18 },
    { x: -8, z: 24 },
    { x: 12, z: 2 }
  ],
  lamps: [
    { x: 0, z: 14, name: "\u5893\u56ED\u706F" },
    { x: -30, z: -14, name: "\u5BBF\u820D\u706F" },
    { x: 16, z: 8, name: "\u7960\u5802\u706F" }
  ],
  zones: [
    { name: "\u6559\u5802\u4E0E\u5893\u56ED", x: 0, z: 0, radius: 32 },
    { name: "\u4FEE\u58EB\u5BBF\u820D", x: -33, z: -20, radius: 16 },
    { name: "\u5730\u4E0B\u5893\u5BA4", x: 41, z: 40, radius: 14 },
    // 这个 marker 原来落在 z=66 林带的门洞 [18,24] 正前方，会形成一条 65m 直看穿的门缝；
    // 移到林带外侧（z=78）后，教堂 ↔ 林带这条视线必然被林带本身切断。
    { name: "\u5916\u5708\u6797\u5E26", x: 58, z: 60, radius: 14 }
  ],
  spawns: [
    { x: 0, y: 0, z: 80 },
    { x: 80, y: 0, z: 0 },
    { x: -80, y: 0, z: 0 },
    { x: -80, y: 0, z: -80 },
    { x: 80, y: 0, z: -80 }
  ],
  nests: [
    { kind: "grunt", x: 58, z: 52 },
    // 地下墓室侧后：拿线索的人必须贴脸过
    // 西南林带缺口：从缺口进墓地的人要先穿过他的射界。
    { kind: "gunner", x: -52, z: 42 },
    { kind: "hound", x: 0, z: -64 }
    // 北侧：中殿背后的唯一退路
  ],
  clues: [
    { x: 0, z: 34, hint: "\u5893\u56ED\u5357\u95E8\u5916\u7684\u77F3\u677F\u4E0A\u523B\u7740\u65B0\u7684\u540D\u5B57\uFF0C\u58A8\u8FD8\u6CA1\u5E72" },
    { x: -50, z: -30, hint: "\u5BBF\u820D\u7684\u5E8A\u677F\u88AB\u6380\u5F00\uFF0C\u5E95\u4E0B\u662F\u4E00\u5F20\u753B\u6EE1\u7BAD\u5934\u7684\u56FE" },
    { x: 46, z: -14, hint: "\u949F\u697C\u4E0B\u7684\u788E\u77F3\u5806\u91CC\u6709\u4E2A\u94C1\u76D2\uFF0C\u9501\u5DF2\u7ECF\u88AB\u4EBA\u64AC\u4E86" }
  ],
  extracts: [
    { name: "\u897F\u6797\u9053", x: -84, z: 34 },
    { name: "\u4E1C\u6797\u9053", x: 84, z: -34 },
    { name: "\u5893\u5BA4\u540E\u95E8", x: 0, z: -84 }
  ],
  water: water2
};
applyCover(LEVEL_CHAPEL, { spacing: 22, material: "stone", seed: 31793 });

// E:/GithubProject/dead_kill/shared/src/maps/quarry.ts
var boxes3 = new BrushSet();
var rnd = mulberry322(24789);
buildQuarry(boxes3, 0, -18, { rubble: 64, seed: 2385 });
var b3 = new BrushSet();
perimeterBerm(b3, 100, { material: "stone", top: 3.2 });
b3.slab(10, 26, 2.4, 8, 0, 0.4, "wood");
b3.slabR(14, 34, 10, 2, 0, 1.2, 0.28, "wood");
b3.slabR(24, 44, 10, 2, 0, 1.6, 0.3, "wood");
for (const [x, z] of [[8, 30], [18, 38], [28, 47]]) b3.slab(x, z, 0.4, 0.4, 0, 3.2, "metal");
b3.span(20, 3.6, 40, 14, 0.3, 1.2, "metal", 0.3);
b3.decal(0, 62, 58, 2.2, "mud", 0.12);
for (let i = 0; i < 8; i++) {
  b3.slab(-42 + i * 12, 62, 0.5, 2.4, 0, 0.8, "wood");
}
b3.slab(0, 58, 3, 0.6, 0, 1.6, "stone");
b3.slab(0, 66, 3, 0.6, 0, 1.6, "stone");
b3.wallZ(-52, 40, 56, 0, 2.8, { t: 0.5, material: "wood" });
b3.wallZ(-60, 40, 56, 0, 2.8, { t: 0.5, material: "wood", gaps: [[47, 51]] });
b3.wallX(40, -60, -52, 0, 2.8, { t: 0.5, material: "wood" });
b3.wallX(56, -60, -52, 0, 2.8, { t: 0.5, material: "wood" });
b3.span(-56, 3.2, 48, 4.4, 0.4, 8.4, "metal", 0.06);
b3.slab(-56, 44, 1.2, 0.8, 0, 0.4, "wood");
b3.slab(-66, 62, 5, 3, 0, 2.4, "stone");
b3.slab(-58, 68, 3, 2, 0, 1.6, "stone");
b3.slab(60, 62, 5, 3, 0, 2.4, "stone");
b3.slab(52, 68, 3, 2, 0, 1.6, "stone");
b3.slab(-18, 70, 4, 2.4, 0, 1.2, "mud");
b3.slab(18, 70, 4, 2.4, 0, 1.2, "mud");
b3.slab(-70, -10, 3, 6, 0, 1.6, "stone");
b3.slab(70, 20, 3, 6, 0, 1.6, "stone");
treelineX(b3, -84, -60, 60, { spacing: 6.5, gaps: [[20, 26]], seed: 28527 });
treelineX(b3, 76, -70, 70, { spacing: 6, gaps: [[-8, -2]], seed: 24158 });
treelineZ(b3, 88, -50, 50, { spacing: 7, gaps: [[-16, -10]], seed: 28784 });
treelineZ(b3, -88, -40, 40, { spacing: 7, gaps: [[-6, 0]], seed: 33153 });
for (let i = 0; i < 12; i++) {
  const x = -50 + rnd() * 100;
  const z = 54 + rnd() * 16;
  b3.slab(x, z, 0.8 + rnd(), 0.6 + rnd() * 0.6, 0, rnd() < 0.5 ? 0.4 : 0.8, "metal");
}
boxes3.list.push(...b3.list);
var LEVEL_QUARRY = {
  id: "quarry-dust",
  name: "\u91C7\u77F3\u573A\uFF08\u5C18\u571F\uFF09",
  bossKind: "golem",
  biome: "quarry",
  groundY: 0,
  boundsHalf: 100,
  groundMaterial: "stone",
  fogColor: 3815984,
  fogDensity: 0.011,
  boxes: boxes3.list,
  // 吊臂顶的警示灯：10m 高的铁塔在石粉雾里本来只是一根灰柱，红点给它一个"顶"。
  heroes: [{ asset: "signal_lamp", x: 16, z: -34, y: 10 }],
  // 料场灯：石粉雾里的一排暖点，给"哪边是料场"一个夜间坐标。
  lamps: [
    { x: 62, z: 24, rotY: Math.PI, name: "\u4E1C\u6599\u573A\u706F" },
    { x: -62, z: 24, rotY: 0, name: "\u897F\u6599\u573A\u706F" },
    { x: 4, z: 74, rotY: Math.PI / 2, name: "\u77FF\u8F66\u9053\u706F" }
  ],
  zones: [
    { name: "\u4E09\u5C42\u9636\u68AF\u77F3\u53F0", x: 0, z: -24, radius: 20 },
    { name: "\u77FF\u77F3\u6E9C\u69FD", x: 20, z: 40, radius: 18 },
    { name: "\u5DE5\u4EBA\u68DA\u5C4B", x: -56, z: 48, radius: 12 },
    { name: "\u77FF\u8F66\u9053", x: 0, z: 62, radius: 40 }
  ],
  spawns: [
    { x: 66, y: 0, z: 20 },
    // 东料场
    { x: -66, y: 0, z: 20 },
    // 西料场
    { x: -62, y: 0, z: -56 },
    // 西北角
    { x: 62, y: 0, z: -56 },
    // 东北角
    { x: 0, y: 0, z: 78 }
    // 矿车道尽头
  ],
  nests: [
    // 溜槽脚下：坑内少见的开阔面，站在这儿能把整条溜槽通道压住。
    { kind: "gunner", x: 34, z: 44 },
    { kind: "grunt", x: -36, z: 46 },
    // 棚屋北侧
    { kind: "hound", x: -20, z: -66 }
    // 坑口背后的死角（离西北/东北出生点都 >43m）
  ],
  clues: [
    { x: 0, z: 30, hint: "\u6E9C\u69FD\u7684\u6728\u677F\u4E0A\u5168\u662F\u65B0\u6293\u75D5\uFF0C\u4E00\u8DEF\u901A\u5411\u5751\u53E3" },
    { x: -26, z: -46, hint: "\u788E\u77F3\u5806\u91CC\u538B\u7740\u534A\u53EA\u9774\u5B50\uFF0C\u978B\u5E26\u88AB\u4EBA\u89E3\u5F00\u4E86" },
    { x: 44, z: -10, hint: "\u70AE\u773C\u91CC\u585E\u7740\u4E00\u5F20\u7EB8\u6761\uFF1A\u5B83\u4E0D\u5728\u5751\u5E95" }
  ],
  extracts: [
    { name: "\u897F\u6599\u9053", x: -84, z: -8 },
    { name: "\u4E1C\u6599\u9053", x: 84, z: 8 },
    { name: "\u5F03\u5751\u53E3", x: 0, z: -80 }
  ]
};
applyCover(LEVEL_QUARRY, { spacing: 22, material: "stone", seed: 40503 });

// E:/GithubProject/dead_kill/shared/src/maps/station.ts
var boxes4 = new BrushSet();
var rnd2 = mulberry322(32481);
buildStation(boxes4, 0, 0, { coal: 34, seed: 20912 });
var b4 = new BrushSet();
perimeterBerm(b4, 110, { material: "mud", top: 3.2 });
var rows = [-46, 30];
for (const z of rows) {
  for (let i = 0; i < 7; i++) {
    const x = -48 + i * 16;
    if (i === 5) continue;
    b4.slab(x, z, 3.2, 2.4, 0, rnd2() < 0.5 ? 2.4 : 3.2, "metal");
    b4.slab(x, z, 3.4, 2.6, 0, 0.4, "metal");
  }
}
for (let i = 0; i < 14; i++) {
  b4.slab(-60 + rnd2() * 120, 12 + rnd2() * 44, 0.9 + rnd2(), 0.9 + rnd2(), 0, rnd2() < 0.5 ? 0.4 : 0.8, "mud");
}
b4.wallZ(-62, -34, -20, 0, 6, { t: 0.6, material: "stone" });
b4.wallZ(-38, -34, -20, 0, 6, { t: 0.6, material: "stone" });
b4.wallX(-34, -62, -38, 0, 6, { t: 0.6, material: "stone", gaps: [[-53, -47]] });
b4.span(-50, 6.4, -27, 12.4, 0.3, 7.4, "metal");
b4.span(-50, 4.6, -27, 10, 0.3, 0.5, "metal");
b4.slab(-56, -22, 1.6, 1.2, 0, 0.8, "wood");
b4.slab(28, -46, 2.4, 2.4, 0, 10, "metal");
b4.span(28, 10.8, -46, 3.6, 1.2, 3.6, "metal");
b4.slab(24, -46, 2, 1.6, 0, 0.4, "stone");
b4.wallZ(-84, -12, 6, 0, 3.6, { t: 0.6, material: "stone" });
b4.wallZ(-70, -12, 6, 0, 3.6, { t: 0.6, material: "stone" });
b4.wallX(-12, -84, -70, 0, 3.6, { t: 0.6, material: "stone", gaps: [[-80, -76]] });
b4.wallX(6, -84, -70, 0, 3.6, { t: 0.6, material: "stone" });
b4.span(-77, 3.8, -3, 7.4, 0.2, 9.4, "stone");
treelineX(b4, 84, -80, 80, { spacing: 6.5, gaps: [[-10, -4]], seed: 35466 });
treelineZ(b4, -94, -50, 60, { spacing: 7, gaps: [[14, 20]], seed: 39835 });
treelineZ(b4, 94, -50, 60, { spacing: 7, gaps: [[-30, -24]], seed: 44204 });
boxes4.list.push(...b4.list);
var LEVEL_STATION = {
  id: "station-dusk",
  name: "\u706B\u8F66\u7AD9\u5E9F\u589F",
  bossKind: "conductor",
  biome: "station",
  groundY: 0,
  boundsHalf: 110,
  groundMaterial: "wood",
  fogColor: 2764595,
  fogDensity: 0.012,
  boxes: boxes4.list,
  // 信号塔顶的红灯：站场里唯一在雾里发光的点，也是"往哪走"的夜航标。
  heroes: [{ asset: "signal_lamp", x: 47.6, z: 1.6, y: 13.6 }],
  // 站台/货场灯：雨夜里月台两侧各有一盏，中央站台一盏。
  lamps: [
    { x: 4, z: 80, rotY: Math.PI, name: "\u7AD9\u53F0\u706F" },
    { x: 82, z: 24, rotY: Math.PI, name: "\u8D27\u573A\u4E1C\u706F" },
    { x: -82, z: 24, rotY: 0, name: "\u8D27\u573A\u897F\u706F" }
  ],
  zones: [
    { name: "\u6708\u53F0\u4E0E\u7AD9\u53F0", x: 0, z: 5, radius: 24 },
    { name: "\u8D27\u8FD0\u573A", x: 0, z: 30, radius: 40 },
    { name: "\u673A\u8F66\u5E93", x: -50, z: -27, radius: 16 },
    { name: "\u4FE1\u53F7\u6240", x: -77, z: -3, radius: 12 }
  ],
  spawns: [
    { x: 0, y: 0, z: 84 },
    { x: 86, y: 0, z: 20 },
    { x: -86, y: 0, z: 20 },
    { x: 48, y: 0, z: -84 },
    { x: -48, y: 0, z: -84 }
  ],
  nests: [
    { kind: "grunt", x: 8, z: -38 },
    // 站场背后的调度台（集装箱排后面）
    // 货场东角：集装箱之间的一整片空地，枪手在这里能把装卸区封住。
    { kind: "gunner", x: 74, z: 62 },
    { kind: "hound", x: -74, z: 62 }
    // 货场西角
  ],
  clues: [
    { x: 0, z: -70, hint: "\u8C03\u5EA6\u53F0\u4E0A\u644A\u7740\u4E00\u672C\u884C\u8F66\u65E5\u5FD7\uFF0C\u6700\u540E\u4E00\u9875\u88AB\u6495\u8D70\u4E86" },
    { x: -60, z: 44, hint: "\u96C6\u88C5\u7BB1\u7F1D\u91CC\u6709\u8840\u8165\u5473\uFF0C\u94C1\u76AE\u4E0A\u5168\u662F\u722A\u5B50\u5370" },
    { x: 60, z: 44, hint: "\u7164\u5806\u88AB\u5228\u5F00\u4E00\u4E2A\u6D1E\uFF0C\u91CC\u9762\u6709\u5543\u5269\u7684\u9AA8\u5934" }
  ],
  extracts: [
    { name: "\u897F\u573A\u95E8", x: -96, z: -20 },
    { name: "\u4E1C\u573A\u95E8", x: 96, z: -20 },
    { name: "\u5C94\u9053\u5C3D\u5934", x: 0, z: 96 }
  ]
};
applyCover(LEVEL_STATION, { spacing: 22, material: "mud", seed: 20911 });

// E:/GithubProject/dead_kill/shared/src/maps/zone_pine.ts
function ghost(s, x, z, hx, hz, bottom, top, rotY = 0) {
  const b6 = {
    x,
    y: (bottom + top) / 2,
    z,
    hx,
    hy: (top - bottom) / 2,
    hz,
    material: "wood",
    noRender: true
  };
  if (rotY) b6.rotY = rotY;
  s.list.push(b6);
}
function enterableCabin(s, x, z, rotY) {
  const HX = 3.4;
  const HZ = 2.75;
  const T = 0.22;
  const H = 2.8;
  const door = 0.7;
  const c = Math.cos(rotY);
  const sn = Math.sin(rotY);
  const put2 = (lx, lz, hx, hz) => {
    ghost(s, x + lx * c - lz * sn, z + lx * sn + lz * c, hx, hz, 0, H, rotY);
  };
  put2(0, -HZ, HX, T);
  put2(-(HX + door) / 2, HZ, (HX - door) / 2, T);
  put2((HX + door) / 2, HZ, (HX - door) / 2, T);
  put2(-HX, 0, T, HZ);
  put2(HX, 0, T, HZ);
}
function bridge(s, x, z, hx, hz, rotY = 0) {
  s.slabR(x, z, hx, hz, 0, 0.8, rotY, "wood");
  const c = Math.cos(rotY);
  const sn = Math.sin(rotY);
  for (const side of [-1, 1]) {
    const lx = side * (hx - 0.1);
    s.span(x + lx * c, 1.4, z + lx * sn, 0.06, 0.6, hz, "wood", rotY);
  }
}
function buildCamp(s) {
  enterableCabin(s, -10, -5, 0);
  enterableCabin(s, 9, -9, -0.35);
  enterableCabin(s, 12, 5, 2.5);
  s.slab(-1, -2, 1, 1, 0, 0.4, "stone");
  s.span(-1, 1.2, -2, 0.7, 0.8, 0.7, "stone");
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    s.slab(Math.cos(a) * 2.6, Math.sin(a) * 2.6, 0.45, 0.45, 0, 0.4, "stone");
  }
  for (const z of [-6.5, -3.5, 0.5, 3.5]) {
    for (const x of [-3.2, 0, 3.2]) s.slab(x, z, 0.15, 0.15, 0, 2, "wood");
    s.span(0, 1.9, z, 3.4, 0.08, 0.08, "wood");
  }
  s.slab(6, 0, 1.4, 0.6, 0, 1.2, "wood");
  s.slab(8, 1.5, 0.8, 0.8, 0, 0.8, "wood");
  s.slab(9.2, 2.2, 0.6, 0.6, 0, 0.4, "wood");
  s.slab(5, 3.2, 1, 0.5, 0, 1.6, "wood");
}
function buildSawmill(s) {
  const X = 58;
  const Z = -36;
  ghost(s, X, Z - 3.45, 4.5, 0.25, 0, 3.6);
  for (const dz of [-3.45, 3.45]) {
    for (const dx of [-0.2, 4.2]) ghost(s, X + dx, Z + dz, 0.22, 0.22, 0, 3.6);
  }
  s.slab(X - 2.4, Z + 1, 1.5, 1, 0, 0.8, "wood");
  s.slab(X + 6, Z - 8, 2, 9, 0, 0.8, "wood");
  s.slab(X + 15, Z - 8, 2.2, 2.2, 0, 0.8, "wood");
  s.slab(X + 6, Z - 15, 0.25, 0.25, 0, 5.2, "metal");
  s.span(X + 10, 5, Z - 15, 4.2, 0.15, 0.15, "metal");
  ghost(s, X + 8, Z - 9, 0.5, 1.2, 0, 4.4);
}
function buildSlope(s) {
  const X = 46;
  const Z = 54;
  s.slab(X + 6, Z + 4, 9, 8, 0, 0.8, "stone");
  s.slab(X + 12, Z + 8, 5, 5, 0, 1.2, "stone");
  s.slab(X + 16, Z + 12, 3, 3, 0, 1.6, "stone");
  s.stairX(Z + 4, X - 2, 1, 2, 4, "stone", 1.2);
  s.span(X + 2, 0.9, Z - 2, 8, 0.12, 0.35, "wood", -0.18);
  s.span(X + 2, 0.9, Z - 4, 8, 0.12, 0.35, "wood", -0.18);
  const rnd3 = mulberry322(31260);
  for (let i = 0; i < 14; i++) {
    const x = X - 6 + rnd3() * 22;
    const z = Z - 8 + rnd3() * 18;
    s.slab(x, z, 0.3 + rnd3() * 0.5, 0.3 + rnd3() * 0.5, 0, 0.4, "wood");
  }
}
function buildBurned(s) {
  const X = -54;
  const Z = 40;
  s.wallX(Z - 3, X - 4, X + 3, 0, 2.4, { t: 0.4, material: "wood", gaps: [[X - 1, X + 1]] });
  s.wallZ(X - 4, Z - 3, Z + 3, 0, 2.4, { t: 0.4, material: "wood" });
  s.span(X + 1, 1.6, Z + 1, 3.4, 0.18, 0.3, "wood", 0.7);
  s.span(X - 2, 3.2, Z - 6, 2.6, 0.16, 0.24, "wood", -0.4);
  const rnd3 = mulberry322(15517);
  for (let i = 0; i < 12; i++) {
    const x = X - 10 + rnd3() * 20;
    const z = Z - 10 + rnd3() * 18;
    s.slab(x, z, 0.25, 0.25, 0, snap(1.2 + rnd3() * 2.4), "wood");
  }
}
function buildRoad(s) {
  const X = -58;
  const Z = -46;
  s.slab(X - 5, Z, 1, 12, 0, 1.2, "mud");
  s.slab(X + 5, Z, 1, 12, 0, 1.2, "mud");
  bridge(s, X, Z + 2, 3, 8, 0);
  s.slab(X - 3.2, Z - 10, 0.25, 0.25, 0, 3.2, "wood");
  s.slab(X + 3.2, Z - 10, 0.25, 0.25, 0, 3.2, "wood");
  s.span(X, 3, Z - 10, 3.4, 0.15, 0.2, "wood");
  s.span(X + 1.5, 0.6, Z - 4, 2.4, 0.2, 0.25, "wood", 0.4);
  s.span(X - 1, 0.6, Z - 1, 2.4, 0.2, 0.25, "wood", -0.3);
}
function buildRidge(s) {
  const X = 0;
  const Z = -72;
  s.slab(X, Z, 8, 6, 0, 0.8, "stone");
  s.slab(X - 4, Z - 3, 4, 3, 0, 1.2, "stone");
  s.slab(X + 4, Z - 4, 3, 2, 0, 1.6, "stone");
  s.stairX(Z, X - 8, 1, 3, 3, "stone", 1.2);
  const rnd3 = mulberry322(24107);
  for (let i = 0; i < 10; i++) {
    const x = X - 12 + rnd3() * 24;
    const z = Z - 7 + rnd3() * 12;
    s.slab(x, z, 0.3 + rnd3() * 0.8, 0.3 + rnd3() * 0.8, 0, 0.4, "stone");
  }
}
function buildPineCamp(set, ox, oz) {
  const s = new BrushSet();
  buildCamp(s);
  buildSawmill(s);
  buildSlope(s);
  buildBurned(s);
  buildRoad(s);
  buildRidge(s);
  for (const b6 of s.list) {
    b6.x += ox;
    b6.z += oz;
  }
  set.list.push(...s.list);
}
function pineWater() {
  return [{ x: 72, z: -52, hx: 11, hz: 7, rotY: 0.3 }];
}

// E:/GithubProject/dead_kill/shared/src/maps/pine_camp.ts
var boxes5 = new BrushSet();
buildPineCamp(boxes5, 0, 0);
var paths = new BrushSet();
paths.decal(6, 48, 2.8, 36, "mud", 0.06);
paths.decal(2, 16, 2.6, 8, "mud", 0.06);
paths.decal(26, -12, 12, 2.2, "mud", 0.06);
paths.decal(44, -22, 10, 2, "mud", 0.06);
paths.decal(18, 30, 8, 2.2, "mud", 0.06);
paths.decal(30, 44, 9, 2, "mud", 0.06);
boxes5.list.push(...paths.list);
var b5 = new BrushSet();
treelineZ(b5, 32, -52, -14, { spacing: 6.5, gaps: [[-36, -28]], seed: 7937 });
treelineX(b5, 30, 10, 42, { spacing: 6, gaps: [[20, 27]], seed: 7938 });
treelineZ(b5, -32, 12, 58, { spacing: 6.5, gaps: [[30, 37]], seed: 7939 });
treelineX(b5, -30, -52, -20, { spacing: 6, gaps: [[-41, -34]], seed: 7940 });
treelineX(b5, -58, -30, 30, { spacing: 6.5, gaps: [[-5, 7]], seed: 7941 });
b5.wallX(14, 36, 74, 0, 1.6, { t: 1, material: "mud", gaps: [[64, 70]] });
treelineX(b5, 18, 34, 76, { spacing: 5.5, gaps: [[64, 70]], seed: 7942 });
treelineX(b5, -92, -88, 88, { spacing: 7, gaps: [[-48, -34]], seed: 10753 });
treelineX(b5, 92, -88, 88, { spacing: 7, gaps: [[-8, 4], [10, 24]], seed: 10754 });
treelineZ(b5, 92, -88, 88, { spacing: 7, gaps: [[-8, 8], [32, 48]], seed: 10755 });
treelineZ(b5, -92, -88, 88, { spacing: 7, gaps: [[-32, -16], [-16, -2], [64, 80]], seed: 10756 });
perimeterBerm(b5, 100, { material: "mud", top: 3.2 });
boxes5.list.push(...b5.list);
var water3 = pineWater();
var heroes = [
  // 营地：三栋木屋都可进入，碰撞门洞与 log_cabin_a 的门对齐
  { asset: "log_cabin_a", x: -10, z: -5, rotY: 0 },
  { asset: "log_cabin_a", x: 9, z: -9, rotY: -0.35 },
  { asset: "log_cabin_a", x: 12, z: 5, rotY: 2.5 },
  { asset: "bonfire", x: 0, z: 0 },
  { asset: "lantern_post", x: -6, z: 2, rotY: Math.PI / 2 },
  { asset: "lantern_post", x: 6, z: -2, rotY: -Math.PI / 2 },
  { asset: "lantern_post", x: 0, z: 10 },
  { asset: "log_pile", x: 5, z: 4, rotY: 0.3 },
  { asset: "log_pile", x: -13, z: 2, rotY: 1.4 },
  // 锯木厂
  { asset: "sawmill_a", x: 58, z: -36 },
  // 水车：斜对着沉木池，从主营地就能看见这个 5m 高的轮子。
  { asset: "water_wheel", x: 66, z: -45, rotY: 0.35 },
  { asset: "log_pile", x: 64, z: -45, rotY: Math.PI / 2 },
  { asset: "log_pile", x: 68.5, z: -47, rotY: Math.PI / 2 + 0.25 },
  { asset: "log_pile", x: 61, z: -47.5, rotY: 0.1 },
  { asset: "lantern_post", x: 53, z: -33, rotY: Math.PI },
  // 伐木坡
  { asset: "stump", x: 40, z: 52 },
  { asset: "stump", x: 44, z: 60 },
  { asset: "stump", x: 50, z: 48 },
  { asset: "stump", x: 55, z: 62 },
  { asset: "log_pile", x: 42, z: 58, rotY: 1.2 },
  { asset: "rock_a", x: 52, z: 66, scale: 0.8 },
  // 烧焦林
  { asset: "pine_dead", x: -60, z: 34, scale: 1.1 },
  { asset: "pine_dead", x: -48, z: 46, scale: 1.3 },
  { asset: "pine_dead", x: -57, z: 50, scale: 0.9 },
  { asset: "log_pile", x: -50, z: 36, rotY: -0.6 },
  { asset: "rock_a", x: -46, z: 42, scale: 0.7 },
  // 运输道
  { asset: "log_pile", x: -55, z: -42, rotY: 0.2 },
  { asset: "lantern_post", x: -61, z: -50, rotY: 0.4 },
  { asset: "rock_a", x: -66, z: -38, scale: 0.6 },
  // 北岭
  { asset: "rock_a", x: -5, z: -74, scale: 1.2 },
  { asset: "rock_a", x: 6, z: -70, scale: 0.9 },
  { asset: "pine_dead", x: 2, z: -76, scale: 1.2 }
];
var PROP_COLLIDERS = {
  // 尺寸按 generated/manifest.json 的模型包围盒对齐：
  // log_pile 2.5×1.32×3.336、rock_a 2.29×1.64×2.176、stump 1.616×0.894×1.569。
  // 旧值把原木堆的 Z 向缩到 0.75（模型 1.67），玩家能走进可见原木里。
  log_pile: { hx: 1.25, hy: 0.66, hz: 1.67, material: "wood" },
  rock_a: { hx: 1.12, hy: 0.82, hz: 1.09, material: "stone" },
  stump: { hx: 0.8, hy: 0.45, hz: 0.78, material: "wood" },
  lantern_post: { hx: 0.13, hy: 1.8, hz: 0.13, material: "metal" },
  pine_dead: { hx: 0.28, hy: 2.4, hz: 0.28, material: "foliage" }
};
for (const hero of heroes) {
  const spec = PROP_COLLIDERS[hero.asset];
  if (!spec) continue;
  const scale = hero.scale ?? 1;
  const top = Math.max(0.4, Math.round(spec.hy * 2 * scale / 0.4) * 0.4);
  boxes5.list.push({
    x: hero.x,
    y: top / 2,
    z: hero.z,
    hx: spec.hx * scale,
    hy: top / 2,
    hz: spec.hz * scale,
    rotY: hero.rotY,
    noRender: true,
    material: spec.material
  });
}
var LEVEL_PINE_CAMP = {
  id: "pine-camp-night",
  name: "\u677E\u6797\u8425\u5730",
  bossKind: "golem",
  biome: "forest",
  groundY: 0,
  boundsHalf: 100,
  groundMaterial: "mud",
  // 雾比教堂淡一档：松林要靠树干的层次读距离，雾太浓会糊成一块。
  fogColor: 1450026,
  fogDensity: 0.0125,
  boxes: boxes5.list,
  heroes,
  water: water3,
  doors: [{ x: -10, z: -2.75, hx: 0.7, hz: 0.12, height: 2.2, rotY: 0, name: "\u730E\u5C4B\u95E8" }],
  // 土路上的捕兽夹：主路不再是可以直线冲刺的安全路线。
  traps: [
    { x: 6, z: 40 },
    { x: 30, z: 24 },
    { x: -12, z: 16 }
  ],
  // 油灯：营地与两条土路各一盏，夜里是路标，也可以被打灭。
  lamps: [
    { x: 0, z: 6, name: "\u8425\u5730\u706F" },
    { x: 26, z: -12, name: "\u952F\u6728\u5382\u706F" },
    { x: -34, z: 30, name: "\u7126\u6797\u706F" },
    { x: -58, z: -48, name: "\u8FD0\u8F93\u9053\u706F" }
  ],
  zones: [
    { name: "\u4E3B\u8425\u5730", x: 0, z: 0, radius: 30 },
    { name: "\u952F\u6728\u5382", x: 58, z: -36, radius: 22 },
    { name: "\u4F10\u6728\u5761", x: 46, z: 54, radius: 24 },
    { name: "\u70E7\u7126\u6797", x: -54, z: 40, radius: 24 },
    { name: "\u8FD0\u8F93\u9053", x: -58, z: -46, radius: 24 },
    { name: "\u5317\u5CAD", x: 0, z: -72, radius: 20 }
  ],
  spawns: [
    { x: 16, y: 0, z: 88 },
    { x: 88, y: 0, z: 0 },
    { x: -88, y: 0, z: -8 },
    { x: -40, y: 0, z: -88 },
    { x: 88, y: 0, z: 60 },
    { x: -88, y: 0, z: 72 }
  ],
  nests: [
    { kind: "grunt", x: -6, z: 12 },
    // 营地西侧晾木架后
    { kind: "gunner", x: 62, z: -30 },
    // 锯木厂送料台
    { kind: "hound", x: -56, z: 44 },
    // 焚屋残墙
    { kind: "grunt", x: 38, z: 58 },
    // 伐木坡脚下
    { kind: "gunner", x: -58, z: -30 },
    // 运输道桥头
    { kind: "hound", x: 14, z: -72 }
    // 北岭东侧岩脊
  ],
  clues: [
    { x: -4, z: 4, hint: "\u7BDD\u706B\u8FB9\u7684\u96EA\u5730\u4E0A\u6709\u4E00\u4E32\u62D6\u75D5\uFF0C\u901A\u5411\u667E\u6728\u67B6\u540E\u9762" },
    { x: 58, z: -26, hint: "\u952F\u6728\u5382\u7684\u9001\u6599\u53F0\u4E0A\u9489\u7740\u4E00\u5F20\u4F10\u6728\u961F\u7684\u6392\u73ED\u8868\uFF0C\u6700\u540E\u4E00\u884C\u88AB\u4EBA\u5212\u6389\u4E86" },
    { x: -52, z: 40, hint: "\u711A\u5C4B\u91CC\u53EA\u5269\u534A\u9762\u5899\uFF0C\u5899\u4E0A\u7684\u5F71\u5B50\u6BD4\u4EBA\u591A\u4E86\u4E24\u4E2A" }
  ],
  extracts: [
    { name: "\u5357\u6797\u9053", x: 0, z: 86 },
    { name: "\u897F\u6E21\u53E3", x: -86, z: -24 },
    { name: "\u4E1C\u5CAD\u9053", x: 84, z: 40 }
  ]
};
applyCover(LEVEL_PINE_CAMP, { spacing: 24, material: "mud", seed: 986714 });

// E:/GithubProject/dead_kill/shared/src/level.ts
var MARSH_SEARCH_SPOTS = [
  // ---- 农场(0,0)：农舍/谷仓/青贮塔，全图最"有人气"的一片，新手第一波搜刮在这里
  // 农舍东侧储物间内：门口被后仓木台占住，这块是房间里唯一能站直的角落。
  { x: -8.8, z: -11, kind: "crate", rotY: 0.3 },
  // 谷仓西门外的干草堆旁：谷仓本身是实心的（里面不给进），所以货只能堆在门口。
  { x: 10, z: 6.4, kind: "sack", rotY: -0.6 },
  // 青贮塔爬梯脚下：塔基 6.4×6.4 的实心柱，只有外面这一圈能站人。
  { x: 24.6, z: -34, kind: "sack", rotY: 2.1 },
  // ---- 磨坊(-88,-88)：风车塔门台阶、院子里的打包机与草捆
  // 风车塔正南的木台阶前：塔门朝南，进屋前必须先经过这个点（也意味着必经之地）。
  { x: -96, z: -105.5, kind: "sack", rotY: 0 },
  // 院子里的干草打包机旁：打包机是实心的，箱子摆在它北侧的过道上。
  { x: -88, z: -73, kind: "crate", rotY: 0.9 },
  // 院子西南角草捆堆旁的尸体：磨坊是"打到一半"的地方，尸体比箱子更像证据。
  { x: -108, z: -92, kind: "corpse", rotY: -1.2 },
  // ---- 教堂与墓园(88,-88)：中殿/钟楼/祠堂
  // 墓园中央石板路（墓碑刻意让开 |x|<1.6，形成一条直通祭坛的走道）。
  { x: 88, z: -78, kind: "corpse", rotY: 1.6 },
  // 钟楼东侧的塔脚：钟楼是 8×8 的实心塔，货压在它背风的东面。
  { x: 76.5, z: -97.5, kind: "crate", rotY: -0.4 },
  // 祠堂与家族墓台之间：墓园最深的一角，搜完要走很久才能回到大门。
  { x: 104, z: -73.5, kind: "sack", rotY: 2.6 },
  // ---- 沼泽(-88,88)：码头与水边
  // 木码头南侧的货堆：码头顶面 0.8m 是能走上去的，货只能摆在码头外的泥地上。
  { x: -77, z: 100.5, kind: "sack", rotY: 0.2 },
  // 西部水洼东岸、泥堤与之字栈道之间的干泥地：沼泽里唯一不用下水就能翻的一箱。
  { x: -98.5, z: 100.5, kind: "crate", rotY: 1.1 },
  // ---- 采石场(88,88)：料场与吊臂塔
  // 南料墙前的空地：三层台面都在北边，这里是台面下唯一开阔的落脚点。
  { x: 88, z: 98, kind: "crate", rotY: -0.8 },
  // 吊臂塔南侧的碎石空地：塔座 4×4 实心、配重压在西南、碎石山堵住东北，
  // 这里是塔下一整圈里唯一能站人的缺口。
  { x: 94, z: 60, kind: "sack", rotY: 0.7 },
  // ---- 车站(0,98)：月台尽头与铁轨
  // 月台西尽头堆货旁：再往西就是站房废墟，这个点正好卡在两片建筑中间。
  { x: -21, z: 99, kind: "crate", rotY: -0.3 },
  // 铁轨南侧：车厢与月台之间的道砟带，是伏击月台上的人最好的位置。
  { x: 10, z: 97, kind: "corpse", rotY: 3 },
  // ---- 灰烬渡口(-112,30) + 猎犬巢(-104,40)：撤离点与巢穴之间
  // 撤退路线上最后一块能搜的地方：搜它就等于把后背留给追兵 —— 这是全图
  // 赌注最大的一个点，所以给 corpse（现金最高）。
  { x: -108, z: 35, kind: "corpse", rotY: -2.4 }
];
LEVEL_MARSH.searchSpots = MARSH_SEARCH_SPOTS;
var AUTO_KINDS = ["crate", "sack", "corpse", "sack", "crate", "corpse"];
function boxFootprintDistance(b6, x, z) {
  const dx = x - b6.x;
  const dz = z - b6.z;
  const c = Math.cos(b6.rotY ?? 0);
  const s = Math.sin(b6.rotY ?? 0);
  const lx = dx * c + dz * s;
  const lz = -dx * s + dz * c;
  return Math.hypot(Math.max(0, Math.abs(lx) - b6.hx), Math.max(0, Math.abs(lz) - b6.hz));
}
function waterDistance(w, x, z) {
  return boxFootprintDistance({ x: w.x, y: 0, z: w.z, hx: w.hx, hy: 1, hz: w.hz, rotY: w.rotY }, x, z);
}
function nearObjective(level, x, z) {
  const points = [
    ...level.clues ?? [],
    ...level.extracts ?? [],
    ...level.nests ?? [],
    ...level.spawns ?? []
  ];
  return points.some((p) => Math.hypot(p.x - x, p.z - z) < 4);
}
function autoSpotValid(level, x, z) {
  if (Math.abs(x) > level.boundsHalf - 4 || Math.abs(z) > level.boundsHalf - 4) return false;
  const bandLow = level.groundY + 0.05;
  const bandHigh = level.groundY + PLAYER_HALF_HEIGHT * 2 + PLAYER_RADIUS * 2;
  for (const b6 of level.boxes) {
    if (b6.noCollide) continue;
    if (b6.y + b6.hy <= bandLow || b6.y - b6.hy >= bandHigh) continue;
    if (boxFootprintDistance(b6, x, z) < 1.6) return false;
  }
  for (const w of level.water ?? []) {
    if (waterDistance(w, x, z) < 0.5) return false;
  }
  return !nearObjective(level, x, z);
}
var AUTO_NEST_KINDS = ["grunt", "hound", "gunner"];
function autoClueNests(level) {
  const nests = level.nests ?? (level.nests = []);
  for (const clue of level.clues ?? []) {
    if (nests.some((n) => Math.hypot(n.x - clue.x, n.z - clue.z) < 14)) continue;
    let placed = false;
    for (const r of [9, 11, 13]) {
      for (const angle of [0.4, 1.1, 1.8, 2.5, 3.2, 3.9, 4.6, 5.3]) {
        const x = clue.x + Math.cos(angle) * r;
        const z = clue.z + Math.sin(angle) * r;
        if (!autoSpotValid(level, x, z)) continue;
        if (level.spawns.some((s) => Math.hypot(s.x - x, s.z - z) < 35)) continue;
        if (nests.some((n) => Math.hypot(n.x - x, n.z - z) < 8)) continue;
        nests.push({
          kind: AUTO_NEST_KINDS[nests.length % AUTO_NEST_KINDS.length],
          x: Math.round(x * 10) / 10,
          z: Math.round(z * 10) / 10
        });
        placed = true;
        break;
      }
      if (placed) break;
    }
  }
}
function autoSearchSpots(level) {
  const spots = [];
  const tryAdd = (x, z, minDist) => {
    if (!autoSpotValid(level, x, z)) return false;
    if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < minDist)) return false;
    spots.push({
      x: Math.round(x * 10) / 10,
      z: Math.round(z * 10) / 10,
      kind: AUTO_KINDS[spots.length % AUTO_KINDS.length],
      rotY: Math.round((spots.length * 0.9 + x * 0.01) * 100) / 100
    });
    return true;
  };
  const zones = level.zones ?? [];
  const angles = [0.3, 1.2, 2.1, 3, 3.9, 4.8, 5.7];
  for (const zone of zones) {
    let placed = 0;
    for (const ring of [0.5, 0.72, 0.92]) {
      const r = Math.max(9, Math.min(zone.radius * ring, 26));
      for (const angle of angles) {
        if (placed >= 2) break;
        if (tryAdd(zone.x + Math.cos(angle) * r, zone.z + Math.sin(angle) * r, 8)) placed++;
      }
      if (placed >= 2) break;
    }
  }
  const step = 16;
  for (let z = -level.boundsHalf + 8; z <= level.boundsHalf - 8 && spots.length < 14; z += step) {
    for (let x = -level.boundsHalf + 8; x <= level.boundsHalf - 8 && spots.length < 14; x += step) {
      tryAdd(x, z, 8);
    }
  }
  if (spots.length < 12) {
    for (let z = -level.boundsHalf + 8; z <= level.boundsHalf - 8 && spots.length < 12; z += 10) {
      for (let x = -level.boundsHalf + 8; x <= level.boundsHalf - 8 && spots.length < 12; x += 10) {
        tryAdd(x, z, 6);
      }
    }
  }
  return spots;
}
var LEVELS = {
  [LEVEL_MARSH.id]: LEVEL_MARSH,
  [LEVEL_CHAPEL.id]: LEVEL_CHAPEL,
  [LEVEL_QUARRY.id]: LEVEL_QUARRY,
  [LEVEL_STATION.id]: LEVEL_STATION,
  [LEVEL_PINE_CAMP.id]: LEVEL_PINE_CAMP
};
for (const level of Object.values(LEVELS)) {
  if (!level.searchSpots || level.searchSpots.length === 0) {
    level.searchSpots = autoSearchSpots(level);
  }
  autoClueNests(level);
}
var LEVEL_IDS = Object.keys(LEVELS);
var DEFAULT_LEVEL_ID = "marsh-p0";
function getLevel(id) {
  const level = LEVELS[id];
  if (!level) throw new Error(`\u672A\u77E5\u5173\u5361 id: ${id}\uFF08\u53EF\u9009: ${LEVEL_IDS.join(", ")}\uFF09`);
  return level;
}
var DEFAULT_LEVEL = LEVELS[DEFAULT_LEVEL_ID];

// E:/GithubProject/dead_kill/shared/src/terrain.ts
var TERRAIN_SEGMENTS = 64;
var AMPLITUDE = 1.15;
var FLAT_RADIUS = 9;
var FULL_RADIUS = 24;
function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
function hash2(ix, iz) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ h >>> 13, 1274126177);
  return ((h ^ h >>> 16) >>> 0) / 4294967296;
}
function valueNoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b6 = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return (a + (b6 - a) * ux) * (1 - uz) + (c + (d - c) * ux) * uz;
}
function boxDistance(level, x, z) {
  let best = Infinity;
  for (const b6 of level.boxes) {
    if (b6.noCollide) continue;
    const ex = b6.rotY ? Math.hypot(b6.hx, b6.hz) : b6.hx;
    const ez = b6.rotY ? Math.hypot(b6.hx, b6.hz) : b6.hz;
    const dx = Math.max(Math.abs(x - b6.x) - ex, 0);
    const dz = Math.max(Math.abs(z - b6.z) - ez, 0);
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < best) best = d;
  }
  return best;
}
function markerDistance(level, x, z) {
  let best = Infinity;
  const points = [
    ...level.spawns,
    ...level.nests ?? [],
    ...level.clues ?? [],
    ...level.extracts ?? []
  ];
  for (const p of points) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < best) best = d;
  }
  return best;
}
function waterDistance2(level, x, z) {
  let best = Infinity;
  for (const w of level.water ?? []) {
    const dx = Math.max(Math.abs(x - w.x) - w.hx, 0);
    const dz = Math.max(Math.abs(z - w.z) - w.hz, 0);
    const d = Math.hypot(dx, dz);
    if (d < best) best = d;
  }
  return best;
}
var MASK_CACHE = /* @__PURE__ */ new WeakMap();
function maskGridFor(level) {
  const cached = MASK_CACHE.get(level);
  if (cached) return cached;
  const segments = TERRAIN_SEGMENTS;
  const half = level.boundsHalf;
  const step = half * 2 / segments;
  const values = new Float32Array((segments + 1) * (segments + 1));
  let i = 0;
  for (let iz = 0; iz <= segments; iz++) {
    const z = -half + iz * step;
    for (let ix = 0; ix <= segments; ix++) {
      const x = -half + ix * step;
      const clear = Math.min(boxDistance(level, x, z), markerDistance(level, x, z), waterDistance2(level, x, z));
      values[i++] = smoothstep(FLAT_RADIUS, FULL_RADIUS, clear);
    }
  }
  const grid = { segments, half, step, values };
  MASK_CACHE.set(level, grid);
  return grid;
}
function maskAt(level, x, z) {
  const grid = maskGridFor(level);
  const gx = Math.min(grid.segments, Math.max(0, (x + grid.half) / grid.step));
  const gz = Math.min(grid.segments, Math.max(0, (z + grid.half) / grid.step));
  const ix = Math.min(grid.segments - 1, Math.floor(gx));
  const iz = Math.min(grid.segments - 1, Math.floor(gz));
  const fx = gx - ix;
  const fz = gz - iz;
  const row = grid.segments + 1;
  const a = grid.values[iz * row + ix];
  const b6 = grid.values[iz * row + ix + 1];
  const c = grid.values[(iz + 1) * row + ix];
  const d = grid.values[(iz + 1) * row + ix + 1];
  return (a + (b6 - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
}
function terrainHeightAt(level, x, z) {
  const mask = maskAt(level, x, z);
  if (mask <= 1e-4) return level.groundY;
  const n1 = valueNoise(x * 0.022, z * 0.022) - 0.5;
  const n2 = valueNoise(x * 0.061 + 11.3, z * 0.061 + 7.1) - 0.5;
  return level.groundY + (n1 * 2 * 0.85 + n2 * 2 * 0.18) * AMPLITUDE * mask;
}
function buildTerrainGrid(level) {
  const segments = TERRAIN_SEGMENTS;
  const size = level.boundsHalf * 2;
  const step = size / segments;
  const half = size / 2;
  const vertices = new Float32Array((segments + 1) * (segments + 1) * 3);
  let v = 0;
  for (let iz = 0; iz <= segments; iz++) {
    const z = -half + iz * step;
    for (let ix = 0; ix <= segments; ix++) {
      const x = -half + ix * step;
      vertices[v++] = x;
      vertices[v++] = terrainHeightAt(level, x, z);
      vertices[v++] = z;
    }
  }
  const indices = new Uint32Array(segments * segments * 6);
  let i = 0;
  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * (segments + 1) + ix;
      const b6 = a + 1;
      const c = a + (segments + 1);
      const d = c + 1;
      indices[i++] = a;
      indices[i++] = c;
      indices[i++] = b6;
      indices[i++] = b6;
      indices[i++] = c;
      indices[i++] = d;
    }
  }
  return { vertices, indices, size, segments };
}

// E:/GithubProject/dead_kill/shared/src/worldbuild.ts
import {
  ColliderDesc as ColliderDescValue,
  init as initRapier,
  World
} from "@dimforge/rapier3d-compat";
var ready = false;
async function initPhysics() {
  if (ready) return;
  await initRapier();
  ready = true;
}
function buildLevelWorld(level) {
  const world = new World({ x: 0, y: GRAVITY, z: 0 });
  const terrain = buildTerrainGrid(level);
  world.createCollider(
    ColliderDescValue.trimesh(terrain.vertices, terrain.indices).setFriction(1)
  );
  for (const b6 of level.boxes) {
    if (b6.noCollide) continue;
    const desc = ColliderDescValue.cuboid(b6.hx, b6.hy, b6.hz).setTranslation(b6.x, b6.y, b6.z).setFriction(0.8);
    if (b6.rotY) {
      const half = b6.rotY / 2;
      desc.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
    }
    world.createCollider(desc);
  }
  const doorColliders = [];
  for (const door of level.doors ?? []) {
    const half = (door.rotY ?? 0) / 2;
    const desc = ColliderDescValue.cuboid(door.hx, door.height / 2, door.hz).setTranslation(door.x, level.groundY + door.height / 2, door.z).setFriction(0.6);
    if (door.rotY) desc.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) });
    doorColliders.push(world.createCollider(desc));
  }
  DOOR_COLLIDERS.set(world, doorColliders);
  return world;
}
var DOOR_COLLIDERS = /* @__PURE__ */ new WeakMap();
function setDoorOpen(world, index, open) {
  const collider = DOOR_COLLIDERS.get(world)?.[index];
  collider?.setEnabled(!open);
}

// E:/GithubProject/dead_kill/shared/src/sim.ts
function computeMoveVelocity(input, state, dt, ads) {
  const crouch = (input.buttons & Buttons.Crouch) !== 0;
  const rawInput = Math.hypot(input.forward, input.right);
  const forwardIntent = rawInput > 1e-4 ? input.forward / rawInput : 0;
  const sprintButton = (input.buttons & Buttons.Sprint) !== 0;
  const sprinting = state.sprinting ?? (sprintButton && rawInput > 0.45 && forwardIntent > SPRINT_FORWARD_DOT && !crouch && !ads);
  let speed = SPEED_WALK;
  if (crouch) speed = SPEED_CROUCH;
  else if (ads) speed = SPEED_ADS;
  else if (sprinting) {
    const fade = state.sprintFade === void 0 ? 1 : Math.max(0, Math.min(1, state.sprintFade));
    speed = SPEED_WALK + (SPEED_SPRINT - SPEED_WALK) * fade;
  }
  const fwd = yawToForward(input.yaw);
  const right = yawToRight(input.yaw);
  const sx = input.right * STRAFE_SCALE;
  const sz = input.forward >= 0 ? input.forward : input.forward * BACK_SCALE;
  let wishLen = Math.hypot(sx, sz);
  let wishX = 0;
  let wishZ = 0;
  if (wishLen > 1e-5) {
    wishX = fwd.x * sz + right.x * sx;
    wishZ = fwd.z * sz + right.z * sx;
    const length = Math.hypot(wishX, wishZ);
    wishX /= length;
    wishZ /= length;
    if (wishLen > 1) wishLen = 1;
  } else {
    wishLen = 0;
  }
  const targetSpeed = speed * wishLen;
  let vx = state.vx;
  let vz = state.vz;
  if (state.grounded) {
    const cur = Math.hypot(vx, vz);
    const rate = rawInput < 0.02 ? STOP_DECEL : targetSpeed < cur * 0.92 ? GROUND_DECEL : GROUND_ACCEL;
    const step = rate * dt;
    const dx = wishX * targetSpeed - vx;
    const dz = wishZ * targetSpeed - vz;
    const distance = Math.hypot(dx, dz);
    if (distance <= step) {
      vx = wishX * targetSpeed;
      vz = wishZ * targetSpeed;
    } else if (distance > 1e-9) {
      vx += dx / distance * step;
      vz += dz / distance * step;
    }
  } else if (wishLen > 1e-4) {
    const speed2 = Math.hypot(vx, vz);
    const cap = Math.max(state.airCap ?? speed2, AIR_MIN_SPEED);
    const targetSpeed2 = cap * wishLen;
    const tx = wishX * targetSpeed2;
    const tz = wishZ * targetSpeed2;
    const dx = tx - vx;
    const dz = tz - vz;
    const distance = Math.hypot(dx, dz);
    const step = AIR_ACCEL * dt;
    if (distance <= step) {
      vx = tx;
      vz = tz;
    } else if (distance > 1e-9) {
      vx += dx / distance * step;
      vz += dz / distance * step;
    }
  }
  return { vx, vz, wishSpeed: targetSpeed };
}

// E:/GithubProject/dead_kill/shared/src/character.ts
import { Capsule, ColliderDesc as ColliderDesc2, Ray as Ray2, RigidBodyDesc as RigidBodyDesc2 } from "@dimforge/rapier3d-compat";
var GROUND_STICK_VY = 0;
var VAULT_LAND_OFFSETS = [0.18, 0.5, 0.85];
var Character = class {
  body;
  collider;
  controller;
  vx = 0;
  vy = 0;
  vz = 0;
  grounded = false;
  crouching = false;
  /** 冲刺状态（含 0.05s 起步延迟）。速度选择在 sim.ts 里读它。 */
  sprinting = false;
  sprintHold = 0;
  /** 冲刺退出渐变 0..1：松 Shift 后从 1 衰减到 0，速度目标随之回落。 */
  sprintFade = 1;
  /** 滑铲状态：冲刺中按下蹲触发，胶囊立刻变蹲姿。 */
  sliding = false;
  slideTime = 0;
  slideCooldown = 0;
  slideDirX = 0;
  slideDirZ = 0;
  /**
   * 滑铲中已连续离地的时长（秒）。
   *
   * 胶囊在起滑那一帧变矮，角色控制器会先报一帧"离地"再贴回地面 ——
   * 如果一离地就结束滑铲，每次滑铲都会"断一帧再重开"，玩家看到的是抖。
   * 只有真正掉了 0.08s 以上（滑出高台边缘）才结束。
   */
  slideAir = 0;
  prevCrouchHeld = false;
  /** 翻越状态：一段短促的脚本位移，期间不接受普通移动输入。 */
  vaulting = false;
  vaultTime = 0;
  vaultDirX = 0;
  vaultDirZ = 0;
  vaultFromY = 0;
  vaultToY = 0;
  vaultProgressY = 0;
  /** 翻越期水平速度：入场动量的 85%，不写死。 */
  vaultSpeed = VAULT_SPEED;
  /** 空中攀沿的冷却：避免贴着一面墙每帧重试。 */
  mantleCooldown = 0;
  /**
   * 硬着陆缓冲：从高处砸下来后的 0.16s 内不能起跑。
   *
   * 不是"惩罚玩家"，而是让落地有重量：没有这一步，从屋顶跳下来和从台阶
   * 走下来在体感上完全一样，Apex 那种"落地要有个缓冲再起跑"的节奏就没了。
   */
  landingLag = 0;
  /** 本次离地期间的最大下落速度（米/秒，正数）。 */
  fallSpeed = 0;
  /**
   * 攀爬机制已移除（2026-12-04 跑酷重做）：抓墙向上爬把动量吃掉、再把
   * 玩家钉在墙上一秒，正是"爬墙过度不自然"的来源。墙面玩法改成**蹬墙跳**
   * ——一拳弹开，切向速度保留。字段保留只是为了快照/远端动画的读取路径
   * 不用改（恒为 false）。
   */
  climbing = false;
  /** 本次离地后最近一次贴墙的法线（由碰撞结果记录），蹬墙跳的兜底判定。 */
  wallNormalX = 0;
  wallNormalZ = 0;
  /** 碰撞记录的有效期；>0 表示"刚刚确实贴着墙"。 */
  wallContactTimer = 0;
  /** 蹬墙跳冷却：允许两墙连跳，不允许对同一面墙原地无限蹬。 */
  wallJumpCooldown = 0;
  /** 本次跳跃是否已经做过"松键切断"（每次起跳重置）。 */
  jumpCutDone = false;
  /**
   * 本次离地时定格的水平速率上限（米/秒）。空中转向时目标速率取它，
   * 而不是逐帧衰减的当前速率 —— 否则 7m/s 转个弯就只剩 3.8。
   */
  airCap = 0;
  /** 跳跃容错窗口：预输入、coyote、冷却。三者都是"隐藏输入误差"的。 */
  jumpBuffer = 0;
  jumpCooldown = 0;
  coyote = 0;
  prevJumpHeld = false;
  /**
   * 一次按键只跳一次。即使输入层/重放因为丢包把 Jump 位重复送来，
   * 也必须先松开再按才能再跳 —— 这是"按住空格一直卡跳"的保险丝。
   */
  jumpLatch = false;
  /** 当前胶囊半高（蹲下与站立不同）。 */
  halfHeight;
  radius;
  standHalfHeight;
  crouchHalfHeight;
  eyeHeight;
  crouchEyeHeight;
  constructor(world, spawn, options = {}) {
    this.standHalfHeight = options.halfHeight ?? PLAYER_HALF_HEIGHT;
    this.radius = options.radius ?? PLAYER_RADIUS;
    this.crouchHalfHeight = options.crouchHalfHeight ?? PLAYER_CROUCH_HALF_HEIGHT;
    this.eyeHeight = options.eyeHeight ?? PLAYER_EYE_HEIGHT;
    this.crouchEyeHeight = options.crouchEyeHeight ?? PLAYER_CROUCH_EYE_HEIGHT;
    this.halfHeight = this.standHalfHeight;
    this.body = world.createRigidBody(
      RigidBodyDesc2.kinematicPositionBased().setTranslation(
        spawn.x,
        spawn.y + this.halfHeight + this.radius,
        spawn.z
      )
    );
    this.collider = world.createCollider(
      ColliderDesc2.capsule(this.halfHeight, this.radius).setFriction(0),
      this.body
    );
    this.controller = world.createCharacterController(CHARACTER_OFFSET);
    this.controller.enableAutostep(0.4, 0.2, true);
    this.controller.enableSnapToGround(0.3);
    this.controller.setMaxSlopeClimbAngle(50 * Math.PI / 180);
    this.controller.setMinSlopeSlideAngle(35 * Math.PI / 180);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.controller.setCharacterMass(80);
  }
  /** 脚底位置（胶囊中心减去半高与半径）。 */
  get feet() {
    const t = this.body.translation();
    const bottom = this.halfHeight + this.radius;
    return { x: t.x, y: t.y - bottom, z: t.z };
  }
  /** 眼睛位置 —— 射线起点。 */
  get eye() {
    const f = this.feet;
    return { x: f.x, y: f.y + (this.crouching ? this.crouchEyeHeight : this.eyeHeight), z: f.z };
  }
  get eyeHeightCurrent() {
    return this.crouching ? this.crouchEyeHeight : this.eyeHeight;
  }
  /**
   * 传送到某个位置。
   *
   * `keepInputState` 给**预测回滚**用：回滚会把角色拨回服务端确认的位置，
   * 再重放尚未确认的输入。如果这里把跳跃的边沿状态（prevJumpHeld / jumpLatch）
   * 清零，重放的第一帧就会把"正按住的空格"当成一次新的按下 —— 长按空格时
   * 每次网络修正都多跳一次，表现就是人物/镜头持续抖动。
   *
   * 同理，`keepInputState` 时**只拨位置**，不动滑铲/冲刺/攀爬/翻越这些动作
   * 状态机。它们记录的是"按住某个键以后持续了多久"，快照里没有、服务端也
   * 不替我们保管；回滚时清掉等于每收到一次快照就把动作打断一次。修复前实测：
   * 20Hz 快照下一次 1.15s 的滑铲只活 3 帧（滑行 5.3m，之后速度在 1.74 与
   * 2.44 之间来回跳），冲刺也永远攒不满 0.05s 起步延迟 —— 玩家体感就是
   * "人物一走一卡"。
   *
   * 复活/出生仍然用默认值，它们本来就该把输入状态全部重置。
   */
  teleport(feet, keepInputState = false) {
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    if (!keepInputState) {
      this.sprinting = false;
      this.sprintHold = 0;
      this.sprintFade = 1;
      this.sliding = false;
      this.slideTime = 0;
      this.slideCooldown = 0;
      this.vaulting = false;
      this.vaultTime = 0;
      this.mantleCooldown = 0;
      this.landingLag = 0;
      this.fallSpeed = 0;
      this.wallJumpCooldown = 0;
      this.wallContactTimer = 0;
      this.jumpCutDone = false;
      this.airCap = 0;
      this.prevCrouchHeld = false;
      this.jumpBuffer = 0;
      this.jumpCooldown = 0;
      this.coyote = 0;
      this.prevJumpHeld = false;
      this.jumpLatch = false;
    }
    this.body.setTranslation(
      {
        x: feet.x,
        y: feet.y + this.halfHeight + this.radius,
        z: feet.z
      },
      true
    );
  }
  /**
   * 预测回滚：按服务端快照恢复"动作姿态"。
   *
   * teleport(keepInputState=true) 只拨位置、保留动作状态 —— 这解决了"回滚
   * 打断滑铲"，但留下了另一半问题：**客户端的状态比服务端超前**（它已经
   * 处理了快照里还没确认的输入）。重放一旦从"超前的姿态"开始，就和当初
   * 那次推演不一致：滑铲的 slideTime 对不上、胶囊高矮对不上（蹲姿差 0.25m），
   * 于是重放出来的位置总是偏差几个厘米，每次快照又触发一次修正 ——
   * 表现就是局内滑铲"一卡一卡"、跳跃按下去先弹起来又被打回地面。
   *
   * 正确的做法是：回滚到服务端那一步的姿态，再重放未确认输入。姿态里
   * 只有这三个位在协议里（Sliding / Crouching / Sprinting），slideTime
   * 这类内部计时器没法同步，按"刚进滑铲"重建（只影响滑行的阻力曲线）。
   */
  syncAuthoritativePose(flags, rewind = 0) {
    const crouch = flags.sliding || flags.crouching;
    if (crouch !== this.crouching) {
      this.crouching = crouch;
      this.setCapsuleHalfHeight(crouch ? this.crouchHalfHeight : this.standHalfHeight);
    }
    this.sliding = flags.sliding;
    this.slideTime = Math.max(0, this.slideTime - rewind);
    this.slideAir = 0;
    this.sprinting = flags.sprinting;
    if (flags.sprinting) this.sprintFade = 1;
  }
  /**
   * 重放前清空"按键边沿"状态。
   *
   * 重放会从头再执行一遍未确认的输入，按下/松开的边沿必须回到"还没发生过"，
   * 否则重放里的那一次起跳会被上一次执行留下的 jumpLatch 吃掉 —— 玩家看到
   * 的就是"跳了一下又被拽回地面"。冷却也一起归零，否则重放出来的跳跃时刻
   * 会和当初那次推演差几帧。
   */
  resetInputEdges() {
    this.jumpLatch = false;
    this.prevJumpHeld = false;
    this.jumpBuffer = 0;
    this.prevCrouchHeld = false;
    this.jumpCooldown = 0;
    this.wallJumpCooldown = 0;
  }
  /** 用来让尸体不再阻挡子弹/射线。 */
  setColliderEnabled(enabled) {
    this.collider.setEnabled(enabled);
  }
  /**
   * 推进一帧：算出能走的位移并提交给刚体，**但不 step 世界**。
   *
   * `world.step()` 由外层在每个 tick 末尾统一调用一次。如果每个角色各 step
   * 一次，物理时间就会被乘上玩家数量 —— 两个人的世界里重力变成三倍，
   * 而且这种 bug 只在多人同时在线时才显现。
   *
   * 提交用的是 `setNextKinematicTranslation`，要等下一次 `world.step()`
   * 才真正生效。所以调用顺序必须是：所有角色 step → 一次 world.step() →
   * 读取所有人的新位置。
   */
  step(world, input, dt) {
    const wasGrounded = this.grounded;
    this.landingLag = Math.max(0, this.landingLag - dt);
    const wantsCrouch = (input.buttons & Buttons.Crouch) !== 0;
    const ads = (input.buttons & Buttons.Ads) !== 0;
    this.prevCrouchHeld = wantsCrouch;
    this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    this.wallJumpCooldown = Math.max(0, this.wallJumpCooldown - dt);
    this.wallContactTimer = Math.max(0, this.wallContactTimer - dt);
    if (this.vaulting) {
      this.stepVault(dt);
      return;
    }
    if (!this.grounded && !this.sliding && input.forward > 0.5) {
      if (this.vy <= VAULT_AIR_MAX_VY && this.mantleCooldown <= 0 && this.tryVault(world, input)) {
        this.mantleCooldown = 0.6;
        return;
      }
    }
    if (this.grounded && this.vy < 0) this.vy = GROUND_STICK_VY;
    if (this.grounded) this.airCap = 0;
    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    if (this.grounded) this.coyote = COYOTE_TIME;
    else this.coyote = Math.max(0, this.coyote - dt);
    const jumpHeld = (input.buttons & Buttons.Jump) !== 0;
    if (!jumpHeld) this.jumpLatch = false;
    if (jumpHeld && !this.prevJumpHeld && !this.jumpLatch) this.jumpBuffer = JUMP_BUFFER;
    this.prevJumpHeld = jumpHeld;
    if (!this.grounded && this.jumpBuffer > 0 && this.wallJumpCooldown <= 0 && this.tryWallJump(world, input)) {
      return;
    }
    const speedNow = Math.hypot(this.vx, this.vz);
    if (this.sliding) {
      this.slideAir = this.grounded ? 0 : this.slideAir + dt;
      if (this.slideAir > 0.08) this.endSlide(false, 0);
    } else {
      this.slideAir = 0;
    }
    if (!this.sliding && this.grounded && wantsCrouch && this.landingLag <= 0 && speedNow >= SLIDE_MIN_SPEED_TO_START && this.slideCooldown <= 0) {
      this.beginSlide(input, speedNow);
    }
    if (this.sliding) {
      const cancelled = !wantsCrouch && this.slideTime < SLIDE_DURATION && speedNow > SLIDE_EXIT_SPEED;
      if (!wantsCrouch || this.slideTime > SLIDE_DURATION || speedNow < SLIDE_EXIT_SPEED) {
        this.endSlide(cancelled);
      }
    }
    const rawInput = Math.hypot(input.forward, input.right);
    const forwardIntent = rawInput > 1e-4 ? input.forward / rawInput : 0;
    const wantSprint = !this.sliding && (input.buttons & Buttons.Sprint) !== 0 && rawInput > 0.45 && forwardIntent > SPRINT_FORWARD_DOT && !wantsCrouch && !ads && this.landingLag <= 0 && (this.grounded || this.sprinting);
    if (wantSprint) {
      this.sprintHold += dt;
      if (this.sprintHold >= SPRINT_START_DELAY) {
        this.sprinting = true;
        this.sprintFade = 1;
      }
    } else if (
      // 只松开 Shift、但仍按住前进：不要瞬间掉回步行，让冲刺速度在
      // SPRINT_FADE_TIME 内平滑回落到步行。蹲下/开镜/停手仍然立刻断。
      this.sprinting && (input.buttons & Buttons.Sprint) === 0 && rawInput > 0.45 && forwardIntent > SPRINT_FORWARD_DOT && !wantsCrouch && !ads && !this.sliding
    ) {
      this.sprintHold = 0;
      this.sprintFade = Math.max(0, this.sprintFade - dt / SPRINT_FADE_TIME);
      if (this.sprintFade <= 0) this.sprinting = false;
    } else {
      this.sprintHold = 0;
      this.sprinting = false;
      this.sprintFade = 1;
    }
    if (this.sliding) {
      this.stepSlide(input, dt);
    } else {
      const state = {
        vx: this.vx,
        vy: this.vy,
        vz: this.vz,
        grounded: this.grounded,
        sprinting: this.sprinting,
        sprintFade: this.sprintFade,
        airCap: this.airCap > 0 ? this.airCap : void 0
      };
      const move = computeMoveVelocity(input, state, dt, ads);
      this.vx = move.vx;
      this.vz = move.vz;
    }
    if (this.sliding) {
      if (!this.crouching) {
        this.setCapsuleHalfHeight(this.crouchHalfHeight);
        this.crouching = true;
      }
    } else {
      this.applyCrouch(world, wantsCrouch);
    }
    this.mantleCooldown = Math.max(0, this.mantleCooldown - dt);
    let jumpedThisTick = false;
    if (!this.vaulting && !this.jumpLatch && this.jumpBuffer > 0 && this.jumpCooldown <= 0 && (this.grounded || this.coyote > 0)) {
      let canJump = true;
      if (this.crouching) {
        if (this.canStandUp(world)) {
          this.setCapsuleHalfHeight(this.standHalfHeight);
          this.crouching = false;
        } else {
          canJump = false;
        }
      }
      if (canJump && !this.sliding && !wantsCrouch && this.tryVault(world, input)) {
        this.jumpBuffer = 0;
        this.jumpCooldown = JUMP_COOLDOWN;
        this.coyote = 0;
        this.jumpLatch = true;
        jumpedThisTick = true;
        canJump = false;
      }
      if (canJump) {
        const slideJump = this.sliding;
        if (slideJump) {
          const sp = Math.hypot(this.vx, this.vz);
          const carry = Math.max(SLIDE_MIN_ENTRY, Math.min(SLIDE_ENTRY_SPEED, sp));
          if (sp > 1e-4) {
            this.vx *= carry / sp;
            this.vz *= carry / sp;
          }
          this.sliding = false;
          this.slideTime = 0;
          this.slideCooldown = SLIDE_HOP_COOLDOWN;
        }
        this.vy = JUMP_SPEED * (slideJump ? SLIDE_JUMP_UP_MULT : 1);
        this.airCap = Math.max(this.airCap, Math.hypot(this.vx, this.vz));
        this.jumpCutDone = false;
        this.jumpBuffer = 0;
        this.jumpCooldown = JUMP_COOLDOWN;
        this.coyote = 0;
        this.grounded = false;
        this.jumpLatch = true;
        jumpedThisTick = true;
      }
    }
    if (!jumpedThisTick && !this.grounded && !this.jumpCutDone && !jumpHeld && this.vy > JUMP_CUT_MIN_VY) {
      this.vy *= JUMP_CUT_FACTOR;
      this.jumpCutDone = true;
    }
    if (!jumpedThisTick) {
      if (this.grounded && this.vy <= 0) {
        this.vy = 0;
      } else {
        this.vy += GRAVITY * dt;
        if (this.vy < -TERMINAL_SPEED) this.vy = -TERMINAL_SPEED;
      }
    }
    const desired = {
      x: this.vx * dt,
      y: this.vy * dt,
      z: this.vz * dt
    };
    this.controller.computeColliderMovement(this.collider, desired);
    const moved = this.controller.computedMovement();
    this.grounded = this.controller.computedGrounded();
    if (!this.grounded) {
      const count = this.controller.numComputedCollisions();
      for (let i = 0; i < count; i++) {
        const collision = this.controller.computedCollision(i);
        if (!collision) continue;
        const n = collision.normal1;
        const horiz = Math.hypot(n.x, n.z);
        if (horiz < 0.55 || Math.abs(n.y) > 0.55) continue;
        this.wallNormalX = n.x / horiz;
        this.wallNormalZ = n.z / horiz;
        this.wallContactTimer = WALL_CONTACT_WINDOW;
        break;
      }
    }
    if (!wasGrounded && this.grounded) {
      if (this.fallSpeed > 8) this.landingLag = 0.16;
      this.fallSpeed = 0;
    } else if (!this.grounded) {
      this.fallSpeed = Math.max(this.fallSpeed, -this.vy);
    }
    const t = this.body.translation();
    this.body.setNextKinematicTranslation({
      x: t.x + moved.x,
      y: t.y + moved.y,
      z: t.z + moved.z
    });
    this.vx = dt > 0 ? moved.x / dt : 0;
    this.vz = dt > 0 ? moved.z / dt : 0;
    if (this.grounded && this.vy < 0) this.vy = GROUND_STICK_VY;
  }
  /** 进入滑铲：方向取当前速度（速度太低时取输入方向），速度给一次爆发。 */
  beginSlide(input, currentSpeed) {
    let dx = this.vx;
    let dz = this.vz;
    let length = Math.hypot(dx, dz);
    if (length < 0.4) {
      const fwd = yawToForward(input.yaw);
      const right = yawToRight(input.yaw);
      dx = fwd.x * input.forward + right.x * input.right;
      dz = fwd.z * input.forward + right.z * input.right;
      length = Math.hypot(dx, dz);
    }
    if (length < 1e-4) return;
    dx /= length;
    dz /= length;
    const target = Math.max(SLIDE_MIN_ENTRY, Math.min(SLIDE_ENTRY_SPEED, currentSpeed * SLIDE_ENTRY_MULT));
    this.vx = dx * target;
    this.vz = dz * target;
    this.sliding = true;
    this.slideTime = 0;
    this.slideDirX = dx;
    this.slideDirZ = dz;
    this.sprinting = false;
    this.sprintHold = 0;
    if (!this.crouching) {
      this.setCapsuleHalfHeight(this.crouchHalfHeight);
      this.crouching = true;
    }
  }
  /**
   * 滑铲积分：只保留横向转向权限，速度指数衰减 + 线性制动。
   * 转向按"输入在滑行方向右侧的分量"施加，所以能拐弯但不能原地掉头。
   */
  stepSlide(input, dt) {
    this.slideTime += dt;
    let speed = Math.hypot(this.vx, this.vz);
    if (speed < SLIDE_EXIT_SPEED) {
      this.endSlide();
      return;
    }
    let dx = this.vx / speed;
    let dz = this.vz / speed;
    const fwd = yawToForward(input.yaw);
    const right = yawToRight(input.yaw);
    let wx = fwd.x * input.forward + right.x * input.right;
    let wz = fwd.z * input.forward + right.z * input.right;
    const wishLen = Math.hypot(wx, wz);
    if (wishLen > 0.05) {
      wx /= wishLen;
      wz /= wishLen;
      const lateral = wx * -dz + wz * dx;
      const steer = lateral * SLIDE_STEER * dt;
      const nx = dx - dz * steer;
      const nz = dz + dx * steer;
      const len = Math.hypot(nx, nz) || 1;
      dx = nx / len;
      dz = nz / len;
    }
    const boosting = this.slideTime < SLIDE_BOOST_TIME;
    speed = speed * Math.exp(-(boosting ? SLIDE_DRAG_LOW : SLIDE_DRAG) * dt);
    if (!boosting) speed -= SLIDE_BRAKE * dt;
    if (speed < 0) speed = 0;
    this.vx = dx * speed;
    this.vz = dz * speed;
    this.slideDirX = dx;
    this.slideDirZ = dz;
    if (this.slideTime > SLIDE_DURATION) this.endSlide();
  }
  /**
   * 结束滑铲。
   *
   * `cancelled` = 玩家主动松开蹲键（而不是超时/掉速自然结束）。取消时补
   * 一口速度：早松蹲的回报是"站起来还能跑"，而不是白白浪费一次滑铲。
   * 上限仍是入场速度，不能靠反复滑铲叠加速度。
   */
  endSlide(cancelled = false, cooldown = SLIDE_COOLDOWN) {
    if (cancelled) {
      const speed = Math.hypot(this.vx, this.vz);
      if (speed > 1e-4) {
        const target = Math.min(SLIDE_ENTRY_SPEED, speed + SLIDE_CANCEL_BOOST);
        const k = target / speed;
        this.vx *= k;
        this.vz *= k;
      }
    }
    this.sliding = false;
    this.slideTime = 0;
    this.slideCooldown = cooldown;
  }
  /**
   * 跳向 0.5~1.3m 的台面时，把它变成一次翻越。
   *
   * 判定用两条射线：胸口朝前一条找障碍，障碍上方朝下一条找台面高度。
   * 台面之上再打一条向上的射线确认胶囊放得下 —— 只高 0.2m 的檐口不是
   * "能翻过去的台子"，钻进去只会卡在半空。
   *
   * 落点探测沿射线方向打**三个深度**（0.18 / 0.5 / 0.85m）：
   * 只打固定 0.28m 时，薄墙（0.3m）刚好落在墙顶之外、厚墙（0.4~0.8m，
   * 比如教堂的石墙）却落在墙体内部 —— 从盒内往下的射线打到的是盒底，
   * 算出来的台面高度是负的，翻越直接失败。结果就是厚墙永远翻不上去，
   * 只能抓着墙皮往上爬（爬墙过度的另一个来源）。三个深度逐个试，
   * 哪个落在真实顶面上用哪个。
   */
  tryVault(world, input) {
    if (input.forward < 0.35) return false;
    const feet = this.feet;
    const fwd = yawToForward(input.yaw);
    const origin = { x: feet.x, y: feet.y + 0.55, z: feet.z };
    const dir = { x: fwd.x, y: 0, z: fwd.z };
    const hit = world.castRay(
      new Ray2(origin, dir),
      VAULT_REACH + this.radius,
      true,
      void 0,
      void 0,
      this.collider
    );
    if (!hit) return false;
    const probeTop = feet.y + VAULT_MAX_HEIGHT + 1.3;
    const probeDepth = VAULT_MAX_HEIGHT + 1.5;
    for (const depth of VAULT_LAND_OFFSETS) {
      const hx = feet.x + fwd.x * (hit.timeOfImpact + depth);
      const hz = feet.z + fwd.z * (hit.timeOfImpact + depth);
      const down = world.castRay(
        new Ray2({ x: hx, y: probeTop, z: hz }, { x: 0, y: -1, z: 0 }),
        probeDepth,
        true,
        void 0,
        void 0,
        this.collider
      );
      if (!down) continue;
      const topY = probeTop - down.timeOfImpact;
      const height = topY - feet.y;
      if (height < VAULT_MIN_HEIGHT || height > VAULT_MAX_HEIGHT) continue;
      const up = world.castRay(
        new Ray2({ x: hx, y: topY + 0.06, z: hz }, { x: 0, y: 1, z: 0 }),
        this.standHalfHeight * 2 + this.radius * 2 + 0.35,
        true,
        void 0,
        void 0,
        this.collider
      );
      if (up) continue;
      this.vaulting = true;
      this.vaultTime = 0;
      this.vaultDirX = fwd.x;
      this.vaultDirZ = fwd.z;
      this.vaultFromY = feet.y;
      this.vaultToY = topY + 0.02;
      this.vaultProgressY = 0;
      this.sliding = false;
      this.slideTime = 0;
      this.vy = 0;
      const carry = Math.hypot(this.vx, this.vz);
      const speed = Math.min(VAULT_SPEED_MAX, Math.max(VAULT_SPEED, carry * 0.85));
      this.vaultSpeed = speed;
      this.vx = fwd.x * speed;
      this.vz = fwd.z * speed;
      if (this.crouching) {
        this.setCapsuleHalfHeight(this.standHalfHeight);
        this.crouching = false;
      }
      return true;
    }
    return false;
  }
  /**
   * 翻越积分：先抬后推。
   *
   * 竖直方向用 1.35 倍的缓动提前到位，再让水平速度把身体带过去 —— 如果
   * 两者同步，胶囊会在台面边缘被挡住，表现为"贴着台子原地耸动"。
   */
  stepVault(dt) {
    this.vaultTime += dt;
    const t = Math.min(1, this.vaultTime / VAULT_TIME);
    const ease = Math.min(1, t * t * (3 - 2 * t) * 1.35);
    const targetY = this.vaultFromY + (this.vaultToY - this.vaultFromY) * ease;
    const feet = this.feet;
    const stepY = targetY - feet.y;
    this.controller.computeColliderMovement(this.collider, {
      x: this.vaultDirX * this.vaultSpeed * dt,
      y: stepY,
      z: this.vaultDirZ * this.vaultSpeed * dt
    });
    const moved = this.controller.computedMovement();
    this.grounded = this.controller.computedGrounded();
    const tr = this.body.translation();
    this.body.setNextKinematicTranslation({
      x: tr.x + moved.x,
      y: tr.y + moved.y,
      z: tr.z + moved.z
    });
    this.vx = dt > 0 ? moved.x / dt : 0;
    this.vz = dt > 0 ? moved.z / dt : 0;
    this.vy = 0;
    if (t >= 1) {
      this.vaulting = false;
      this.vaultTime = 0;
      this.vy = 0;
    }
  }
  /**
   * 蹬墙跳：空中贴着墙按跳 → 沿墙面法线弹开，切向动量保留。
   *
   * 和旧的"抓墙-向上爬"是两种哲学：
   * - 爬墙：动量清零 → 向上挪 1.3m → 掉下来，慢、粘、不可连；
   * - 蹬墙：切向速度原样带走（沿墙跑多快，弹出去就多快），法线方向补
   *   WALL_JUMP_PUSH 的推力，垂直给 WALL_JUMP_UP。两墙之间能连跳，
   *   滑铲跳带 9m/s 撞墙再蹬 → 9.6m/s 的弹射，这就是身法。
   *
   * 判定顺序：先信上一帧的碰撞法线（0.12s 内有效），再用四条射线兜底
   * —— 起跳瞬间机体可能已被控制器推开几厘米，射线保证"擦着墙按跳"
   * 也算数。
   */
  tryWallJump(world, input) {
    const normal = this.findWallNormal(world, input);
    if (!normal) return false;
    const nx = normal.x;
    const nz = normal.z;
    const into = this.vx * nx + this.vz * nz;
    let vx = this.vx - nx * Math.min(into, 0);
    let vz = this.vz - nz * Math.min(into, 0);
    vx += nx * WALL_JUMP_PUSH;
    vz += nz * WALL_JUMP_PUSH;
    const speed = Math.hypot(vx, vz);
    if (speed > WALL_JUMP_MAX_SPEED) {
      const k = WALL_JUMP_MAX_SPEED / speed;
      vx *= k;
      vz *= k;
    }
    this.vx = vx;
    this.vz = vz;
    this.vy = WALL_JUMP_UP;
    this.grounded = false;
    this.sliding = false;
    this.jumpBuffer = 0;
    this.jumpLatch = true;
    this.airCap = Math.hypot(vx, vz);
    this.jumpCutDone = true;
    this.wallJumpCooldown = WALL_JUMP_COOLDOWN;
    this.wallContactTimer = 0;
    if (this.crouching && this.canStandUp(world)) {
      this.setCapsuleHalfHeight(this.standHalfHeight);
      this.crouching = false;
    }
    return true;
  }
  /** 找身边的垂直墙面：先信最近的碰撞法线，再用四条射线兜底。 */
  findWallNormal(world, input) {
    if (this.wallContactTimer > 0) return { x: this.wallNormalX, z: this.wallNormalZ };
    const feet = this.feet;
    const y = feet.y + 1;
    const fwd = yawToForward(input.yaw);
    const right = yawToRight(input.yaw);
    const dirs = [fwd, { x: -fwd.x, z: -fwd.z }, right, { x: -right.x, z: -right.z }];
    const sp = Math.hypot(this.vx, this.vz);
    if (sp > 0.5) dirs.push({ x: this.vx / sp, z: this.vz / sp });
    const reach = this.radius + WALL_REACH;
    let best = null;
    let bestImpact = Infinity;
    for (const dir of dirs) {
      const hit = world.castRayAndGetNormal(
        new Ray2({ x: feet.x, y, z: feet.z }, { x: dir.x, y: 0, z: dir.z }),
        reach,
        true,
        void 0,
        void 0,
        this.collider
      );
      if (!hit) continue;
      const n = hit.normal;
      const horiz = Math.hypot(n.x, n.z);
      if (horiz < 0.55 || Math.abs(n.y) > 0.55) continue;
      if (hit.timeOfImpact >= bestImpact) continue;
      bestImpact = hit.timeOfImpact;
      best = { x: n.x / horiz, z: n.z / horiz };
    }
    return best;
  }
  applyCrouch(world, wantsCrouch) {
    if (wantsCrouch === this.crouching) return;
    if (wantsCrouch) {
      this.setCapsuleHalfHeight(this.crouchHalfHeight);
      this.crouching = true;
      return;
    }
    if (this.canStandUp(world)) {
      this.setCapsuleHalfHeight(this.standHalfHeight);
      this.crouching = false;
    }
  }
  canStandUp(world) {
    const extra = this.standHalfHeight - this.crouchHalfHeight;
    const t = this.body.translation();
    const probe = new Capsule(extra, this.radius * 0.9);
    const hit = world.intersectionWithShape(
      { x: t.x, y: t.y + this.crouchHalfHeight + this.radius + extra, z: t.z },
      { x: 0, y: 0, z: 0, w: 1 },
      probe,
      void 0,
      void 0,
      this.collider
    );
    return hit === null;
  }
  setCapsuleHalfHeight(halfHeight) {
    const delta = this.halfHeight - halfHeight;
    this.halfHeight = halfHeight;
    this.collider.setHalfHeight(halfHeight);
    const t = this.body.translation();
    this.body.setTranslation({ x: t.x, y: t.y - delta, z: t.z }, true);
  }
};
function stateFlagsOf(c) {
  let f = 0;
  if (c.grounded) f |= StateFlags.Grounded;
  if (c.crouching) f |= StateFlags.Crouching;
  if (c.ads) f |= StateFlags.Ads;
  if (c.alive) f |= StateFlags.Alive;
  if (c.reloading) f |= StateFlags.Reloading;
  if (c.switching) f |= StateFlags.Switching;
  if (c.sliding) f |= StateFlags.Sliding;
  if (c.vaulting) f |= StateFlags.Vaulting;
  if (c.climbing) f |= StateFlags.Climbing;
  if (c.downed) f |= StateFlags.Downed;
  if (c.audioOnly) f |= StateFlags.AudioOnly;
  if (c.sprinting) f |= StateFlags.Sprinting;
  if (c.moving) f |= StateFlags.Moving;
  return f;
}

// E:/GithubProject/dead_kill/shared/src/penetration.ts
var RULES = {
  // 木板/木箱：可以穿，但伤害明显下降。
  wood: { maxThickness: 0.5, damageScale: 0.62 },
  // 厚土墙/沙袋：比木头更吃动能。
  mud: { maxThickness: 0.35, damageScale: 0.48 },
  // 铁皮/薄金属：能穿，但只剩一小部分动能。
  metal: { maxThickness: 0.06, damageScale: 0.3 },
  // 植被：几乎不减速。
  foliage: { maxThickness: 0.75, damageScale: 0.82 },
  // 石头/混凝土：不穿。留 0 而不是 0.05，让掩体有明确的"硬/软"之分。
  stone: { maxThickness: 0, damageScale: 0 }
};
var BLOCKED = { maxThickness: 0, damageScale: 0 };
function penetrationRule(material) {
  if (material === void 0) return BLOCKED;
  return RULES[material] ?? BLOCKED;
}
function penetrationPower(kind) {
  switch (kind) {
    case "sniper":
      return 1.25;
    case "rifle":
      return 1;
    case "revolver":
      return 0.8;
    case "shotgun":
      return 0.65;
    default:
      return 0;
  }
}
function brushAt(level, point, tolerance = 0.09) {
  let best = null;
  let bestDistance = tolerance;
  for (const brush of level.boxes) {
    if (brush.noCollide) continue;
    const dx = point.x - brush.x;
    const dz = point.z - brush.z;
    let lx = dx;
    let lz = dz;
    if (brush.rotY) {
      const c = Math.cos(-brush.rotY);
      const s = Math.sin(-brush.rotY);
      lx = dx * c - dz * s;
      lz = dx * s + dz * c;
    }
    const ox = Math.max(Math.abs(lx) - brush.hx, 0);
    const oy = Math.max(Math.abs(point.y - brush.y) - brush.hy, 0);
    const oz = Math.max(Math.abs(lz) - brush.hz, 0);
    const distance = Math.hypot(ox, oy, oz);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = brush;
    }
  }
  return best;
}
function boxSpan(brush, origin, dir) {
  let ox = origin.x - brush.x;
  let oy = origin.y - brush.y;
  let oz = origin.z - brush.z;
  let dx = dir.x;
  let dy = dir.y;
  let dz = dir.z;
  if (brush.rotY) {
    const c = Math.cos(-brush.rotY);
    const s = Math.sin(-brush.rotY);
    const rx = ox * c - oz * s;
    const rz = ox * s + oz * c;
    ox = rx;
    oz = rz;
    const rdx = dx * c - dz * s;
    const rdz = dx * s + dz * c;
    dx = rdx;
    dz = rdz;
  }
  let enter = -Infinity;
  let exit = Infinity;
  const axes = [
    [ox, dx, brush.hx],
    [oy, dy, brush.hy],
    [oz, dz, brush.hz]
  ];
  for (const [o, d, half] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < -half || o > half) return null;
      continue;
    }
    let t1 = (-half - o) / d;
    let t2 = (half - o) / d;
    if (t1 > t2) {
      const temp = t1;
      t1 = t2;
      t2 = temp;
    }
    if (t1 > enter) enter = t1;
    if (t2 < exit) exit = t2;
    if (enter > exit) return null;
  }
  if (exit < 0) return null;
  return { enter: Math.max(enter, 0), exit };
}
function penetrationFor(material, kind) {
  const rule = penetrationRule(material);
  const power = penetrationPower(kind);
  if (rule.maxThickness <= 0 || power <= 0) return { maxThickness: 0, damageScale: 0 };
  return {
    maxThickness: rule.maxThickness * power,
    // 穿透能力越强，损失越少；霰弹穿木板后只剩约四成。
    damageScale: Math.max(0.12, Math.min(1, rule.damageScale * (0.7 + 0.3 * power)))
  };
}

// E:/GithubProject/dead_kill/shared/src/ai.ts
var BOSS_NAMES = {
  grunt: "\u6CBC\u6CFD\u884C\u5C38",
  hound: "\u6CBC\u6CFD\u730E\u72AC",
  gunner: "\u6301\u67AA\u884C\u5C38",
  boss: "\u5C60\u592B",
  bellkeeper: "\u6572\u949F\u4EBA",
  golem: "\u77F3\u5FC3\u5DE8\u50CF",
  conductor: "\u672B\u73ED\u8F66\u957F"
};
function isBossKind(kind) {
  return kind === "boss" || kind === "bellkeeper" || kind === "golem" || kind === "conductor";
}
function bossNameOf(kind) {
  return BOSS_NAMES[kind];
}
var MONSTER_SPECS = {
  grunt: {
    kind: "grunt",
    maxHealth: 120,
    speed: 4.4,
    attackRange: 1.8,
    attackDamage: 22,
    attackIntervalMs: 1100,
    aggroRange: 16,
    leashRange: 26,
    radius: 0.45,
    height: 1.85
  },
  hound: {
    kind: "hound",
    maxHealth: 70,
    speed: 6.1,
    attackRange: 1.5,
    attackDamage: 14,
    attackIntervalMs: 750,
    aggroRange: 24,
    leashRange: 36,
    radius: 0.34,
    height: 1
  },
  /**
   * 屠夫（沼泽农舍）：线索集齐后在血巢刷出来的 Boss。
   *
   * 它不需要新机制，需要的是"必须正面处理"的体量 + 一次可躲的冲锋：
   *  - 血 1200：温菲尔德躯干 75，16 发身体命中；仍然逼你补弹/换枪，
   *    但不会因为无限备弹变成一场 20 发以上的站桩。
   *  - 速度 4.6 略快于玩家走路 4.2、慢于冲刺 6.4：正常后退会被它贴上，
   *    必须用冲刺换距离；逃跑的代价仍然是放逐时间。
   *  - 一刀 65 / 1.6s：站着对拼三刀就死，必须一边绕一边打。
   *  - 冲锋前摇 550ms、锁定方向而不是追踪：看见它停住就横移，能躲。
   *  - aggroRange 80 / leashRange 200：进了血巢就没有它看不见你的地方。
   *  - 身高 3.3、半径 0.9：剪影上就该和普通行尸完全不同，隔着雾也认得出。
   */
  boss: {
    kind: "boss",
    maxHealth: 1200,
    speed: 4.6,
    attackRange: 3.8,
    attackDamage: 65,
    attackIntervalMs: 1600,
    aggroRange: 80,
    leashRange: 200,
    radius: 0.9,
    height: 3.3,
    charge: {
      minRange: 5,
      maxRange: 22,
      windupMs: 550,
      durationMs: 850,
      speedScale: 2.25,
      damage: 95,
      cooldownMs: 6500
    }
  },
  /**
   * 敲钟人（教堂墓园）：慢、窄、高，靠钟声控制距离。
   *
   * 它不追人。玩家进 8m 就被钟声震一下 —— 这逼进攻方在"进圈打头"和
   * "在圈外磨血"之间做选择。钟声有 900ms 蓄力，看见它把钟举起来就能退。
   */
  bellkeeper: {
    kind: "bellkeeper",
    maxHealth: 1500,
    speed: 3.6,
    attackRange: 3.6,
    attackDamage: 52,
    attackIntervalMs: 1500,
    aggroRange: 85,
    leashRange: 210,
    radius: 0.72,
    height: 3.4,
    pulse: {
      radius: 8,
      damage: 48,
      windupMs: 900,
      cooldownMs: 5600,
      maxRange: 9
    }
  },
  /**
   * 石心巨像（采石场）：最慢、最硬、最重。
   *
   * 2200 血 + 0.72 子弹减伤，硬打要三十多发；但它的砸地前摇有 1.1 秒、
   * 半径 7m，玩家有足够时间跑出圈。它是"别站在它面前"的考试，不是 DPS 木桩。
   */
  golem: {
    kind: "golem",
    maxHealth: 2200,
    speed: 3.1,
    attackRange: 4.4,
    attackDamage: 82,
    attackIntervalMs: 2e3,
    aggroRange: 75,
    leashRange: 190,
    radius: 1.15,
    height: 3.9,
    bulletResist: 0.72,
    pulse: {
      radius: 7,
      damage: 60,
      windupMs: 1100,
      cooldownMs: 7200,
      maxRange: 8.5
    }
  },
  /**
   * 末班车长（火车站废墟）：唯一会拉开距离、用信号枪点名的 Boss。
   *
   * 贴脸会被它后撤，躲远会被它一枪一枪点；半血时吹哨召来两只猎犬，
   * 把"绕圈磨血"的玩家逼回掩体。它血量最低（1400），因为枪线本身就是压力。
   */
  conductor: {
    kind: "conductor",
    maxHealth: 1400,
    speed: 4.2,
    attackRange: 20,
    attackDamage: 42,
    attackIntervalMs: 1500,
    aggroRange: 95,
    leashRange: 230,
    radius: 0.78,
    height: 3.4,
    keepDistance: 8,
    ranged: {
      damage: 26,
      spreadRad: 0.022,
      aimMs: 850,
      falloffNear: 8,
      falloffFar: 26,
      falloffMin: 0.4,
      weaponId: 1
    },
    summon: {
      healthPct: 0.55,
      kind: "hound",
      count: 2
    }
  },
  /**
   * 持枪行尸：会拿枪的那种"人"。它是**唯一**让玩家不能无视怪物的原因 ——
   * 近战怪可以绕着走，一个站在 20m 外打你的人不行。
   *
   * 数值仍然是照着玩家的枪反推的：
   *  - 血 110 < 温菲尔德躯干 75 × 2，两枪必死、一枪不死（和 grunt 同一节奏：
   *    你可以先还一枪再决定要不要断开视线）。
   *  - 速度 3.6 < 走路 4.2：**正常走路就能拉开距离**。它逼你动起来，但不追杀，
   *    因为一个跑得比你快的枪手等于没有选择。
   *  - 伤害 15 / 1.5s（满命中 ≈ 10 dps）：站着不动挨五枪才死，你有一整个
   *    换弹周期的时间决定要不要拆它。
   *  - aggroRange 30 但攻击距离 16：它要**走过来**才开枪，这一段路就是玩家
   *    听见脚步、看见剪影、绕到掩体后面的时间。
   *  - 瞄准 900ms、散布 2°：站在开阔地不动会被打，跑动/侧移基本打不中。
   */
  gunner: {
    kind: "gunner",
    maxHealth: 110,
    speed: 3.6,
    attackRange: 16,
    // 贴到脸上时改用它：一把枪在 1m 内反而打不中，近身啃你更符合观感。
    attackDamage: 16,
    attackIntervalMs: 1500,
    aggroRange: 30,
    leashRange: 34,
    radius: 0.45,
    height: 1.85,
    ranged: {
      damage: 15,
      spreadRad: 0.035,
      aimMs: 900,
      falloffNear: 10,
      falloffFar: 30,
      falloffMin: 0.45,
      weaponId: 1
    }
  }
};
var AGGRO_WINDUP_MS = 350;
var TARGET_SWITCH_RATIO = 0.8;
var HOME_ARRIVE_RADIUS = 1.2;
var RETURN_SPEED_FACTOR = 0.55;
var WANDER_DAMPING = 4;
var WANDER_ACCEL = 6;
var WANDER_SPEED_FACTOR = 0.25;
var SPAWN_SCATTER = 0.7;
var REPOSITION_SPEED_FACTOR = 0.7;
var MELEE_PANIC_RANGE = 2.2;
var LOSE_TARGET_MS = 2500;
var MONSTER_SEARCH_MS = 8e3;
var PERCEPTION_INTERVAL_MS = 120;
var INVESTIGATE_SPEED_FACTOR = 0.78;
var SEARCH_ARRIVE_RADIUS = 2;
var SEARCH_ORBIT_RADIUS = 2.4;
var SEARCH_ORBIT_RATE = 0.55;
var SEARCH_SPEED_FACTOR = 0.32;
var NOISE_MEMORY_MS = 3500;
function cooldownTicks(spec) {
  return Math.max(1, Math.ceil(spec.attackIntervalMs / TICK_MS));
}
function stepMonster(monster, senses, rng) {
  const spec = MONSTER_SPECS[monster.kind];
  const players = senses.players;
  const tick = senses.tick;
  const dtMs = senses.dtMs;
  const canAttack = senses.canAttack ?? true;
  const aggroRange = spec.aggroRange * (senses.senseScale ?? 1);
  if (monster.state === "dead" || monster.health <= 0) {
    monster.state = "dead";
    monster.health = 0;
    monster.vx = 0;
    monster.vz = 0;
    monster.targetId = 0;
    monster.aggroMs = 0;
    return { hit: null, shot: null, pulse: null, summon: null, attacked: false, aggroed: false };
  }
  const wasAggro = monster.targetId !== 0;
  const homeDist = Math.hypot(monster.x - monster.homeX, monster.z - monster.homeZ);
  const ranged = spec.ranged;
  const see = senses.visible ?? null;
  const canSee = (p) => see === null ? true : see(p);
  const returningHome = monster.state === "idle" && homeDist > HOME_ARRIVE_RADIUS;
  let curDist = -1;
  let curX = 0;
  let curZ = 0;
  if (monster.targetId !== 0) {
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.id !== monster.targetId) continue;
      if (p.alive) {
        const d = Math.hypot(p.x - monster.x, p.z - monster.z);
        if (d <= spec.leashRange) {
          curDist = d;
          curX = p.x;
          curZ = p.z;
        }
      }
      break;
    }
  }
  let bestId = 0;
  let bestDist = Infinity;
  let bestX = 0;
  let bestZ = 0;
  const wasSearching = monster.state === "investigate" || monster.state === "search";
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (!p.alive) continue;
    const d = Math.hypot(p.x - monster.x, p.z - monster.z);
    if (d > aggroRange) continue;
    if ((ranged !== void 0 || wasSearching) && see !== null && !canSee(p)) continue;
    if (d < bestDist) {
      bestDist = d;
      bestId = p.id;
      bestX = p.x;
      bestZ = p.z;
    }
  }
  let targetId = 0;
  let targetX = 0;
  let targetZ = 0;
  let targetDist = 0;
  if (curDist >= 0) {
    if (bestId !== 0 && bestId !== monster.targetId && bestDist < curDist * TARGET_SWITCH_RATIO) {
      targetId = bestId;
      targetX = bestX;
      targetZ = bestZ;
      targetDist = bestDist;
    } else {
      targetId = monster.targetId;
      targetX = curX;
      targetZ = curZ;
      targetDist = curDist;
    }
  } else if (!returningHome) {
    targetId = bestId;
    targetX = bestX;
    targetZ = bestZ;
    targetDist = bestDist;
  }
  if (targetId === 0) {
    monster.targetId = 0;
    monster.aggroMs = 0;
  } else {
    if (targetId !== monster.targetId) {
      monster.aggroMs = 0;
      monster.lastKnownX = targetX;
      monster.lastKnownZ = targetZ;
      monster.lastKnownTick = tick;
      monster.lastKnownTargetId = targetId;
      monster.losVisible = false;
      monster.losTick = -1;
    }
    monster.targetId = targetId;
    monster.aggroMs += dtMs;
  }
  const perceptionTicks = Math.max(1, Math.round(PERCEPTION_INTERVAL_MS / TICK_MS));
  const loseTicks = Math.ceil(LOSE_TARGET_MS / TICK_MS);
  const searchTicks = Math.ceil(MONSTER_SEARCH_MS / TICK_MS);
  const noiseTicks = Math.ceil(NOISE_MEMORY_MS / TICK_MS);
  let targetVisible = false;
  if (targetId !== 0) {
    const due = (tick + monster.id % perceptionTicks) % perceptionTicks === 0;
    if (due || targetDist <= spec.attackRange) {
      for (let i = 0; i < players.length; i++) {
        const p = players[i];
        if (p.id !== targetId) continue;
        targetVisible = p.alive && canSee(p);
        monster.losVisible = targetVisible;
        monster.losTick = tick;
        break;
      }
    } else {
      targetVisible = monster.losVisible === true;
    }
    if (targetVisible) {
      monster.lastKnownX = targetX;
      monster.lastKnownZ = targetZ;
      monster.lastKnownTick = tick;
      monster.lastKnownTargetId = targetId;
    } else {
      const last = monster.lastKnownTick ?? tick;
      if (tick - last > loseTicks) {
        monster.targetId = 0;
        monster.aggroMs = 0;
        monster.losVisible = false;
        monster.state = "investigate";
        monster.searchUntilTick = tick + searchTicks;
      }
    }
  }
  let goalX = monster.x;
  let goalZ = monster.z;
  let goalSpeed = 0;
  let speedCap = spec.speed;
  let wander = false;
  let attacked = false;
  let hit = null;
  let shot = null;
  let pulse = null;
  let summon = null;
  if (homeDist > spec.leashRange) {
    monster.state = "idle";
    monster.targetId = 0;
    monster.aggroMs = 0;
    monster.lastKnownX = void 0;
    monster.lastKnownZ = void 0;
    monster.lastKnownTargetId = 0;
    monster.searchUntilTick = void 0;
    monster.noiseTick = void 0;
    goalX = monster.homeX;
    goalZ = monster.homeZ;
    goalSpeed = spec.speed;
  } else if (monster.targetId === 0 && (monster.state === "investigate" || monster.state === "search")) {
    const noiseFresh = monster.noiseTick !== void 0 && monster.noiseTick > 0 && tick - monster.noiseTick <= noiseTicks;
    if (noiseFresh) {
      monster.lastKnownX = monster.noiseX;
      monster.lastKnownZ = monster.noiseZ;
      monster.searchUntilTick = Math.max(monster.searchUntilTick ?? 0, tick + searchTicks);
    }
    monster.noiseTick = void 0;
    const until = monster.searchUntilTick ?? 0;
    const lx = monster.lastKnownX ?? monster.homeX;
    const lz = monster.lastKnownZ ?? monster.homeZ;
    if (tick >= until) {
      monster.noiseTick = void 0;
      monster.state = "idle";
      monster.lastKnownX = void 0;
      monster.lastKnownZ = void 0;
      monster.lastKnownTargetId = 0;
      monster.searchUntilTick = void 0;
    } else {
      const d = Math.hypot(lx - monster.x, lz - monster.z);
      if (d > SEARCH_ARRIVE_RADIUS) {
        monster.state = "investigate";
        goalX = lx;
        goalZ = lz;
        goalSpeed = spec.speed * INVESTIGATE_SPEED_FACTOR;
      } else {
        monster.state = "search";
        const angle = tick * TICK_MS / 1e3 * SEARCH_ORBIT_RATE + monster.id;
        goalX = lx + Math.cos(angle) * SEARCH_ORBIT_RADIUS;
        goalZ = lz + Math.sin(angle) * SEARCH_ORBIT_RADIUS;
        goalSpeed = spec.speed * SEARCH_SPEED_FACTOR;
      }
    }
  } else if (monster.targetId === 0) {
    const noiseFresh = monster.noiseTick !== void 0 && monster.noiseTick > 0 && tick - monster.noiseTick <= noiseTicks;
    if (noiseFresh && !returningHome && monster.noiseX !== void 0 && monster.noiseZ !== void 0) {
      monster.state = "investigate";
      monster.lastKnownX = monster.noiseX;
      monster.lastKnownZ = monster.noiseZ;
      monster.lastKnownTargetId = 0;
      monster.lastKnownTick = tick;
      monster.searchUntilTick = tick + searchTicks;
      monster.noiseTick = void 0;
      goalX = monster.noiseX;
      goalZ = monster.noiseZ;
      goalSpeed = spec.speed * INVESTIGATE_SPEED_FACTOR;
    } else {
      monster.state = "idle";
      if (returningHome) {
        goalX = monster.homeX;
        goalZ = monster.homeZ;
        goalSpeed = spec.speed * RETURN_SPEED_FACTOR;
      } else {
        wander = true;
      }
    }
  } else {
    if (spec.summon !== void 0 && monster.summonUsed !== true && monster.health <= spec.maxHealth * spec.summon.healthPct) {
      monster.summonUsed = true;
      summon = { kind: spec.summon.kind, count: spec.summon.count };
      attacked = true;
      if (tick >= (monster.specialUntilTick ?? 0)) {
        monster.specialUntilTick = tick + Math.ceil(700 / TICK_MS);
        monster.specialFireTick = tick;
        monster.specialFired = true;
      }
    }
    const specialUntil = monster.specialUntilTick ?? 0;
    if (tick < specialUntil) {
      monster.state = "special";
      const fireTick = monster.specialFireTick ?? 0;
      if (spec.charge !== void 0) {
        if (tick < fireTick) {
          goalSpeed = 0;
        } else {
          speedCap = spec.speed * spec.charge.speedScale;
          goalSpeed = speedCap;
          const dirX = monster.specialDirX ?? 0;
          const dirZ = monster.specialDirZ ?? 0;
          goalX = monster.x + dirX * 50;
          goalZ = monster.z + dirZ * 50;
          if (monster.specialFired !== true && targetDist <= spec.attackRange + 0.6) {
            monster.specialFired = true;
            attacked = true;
            hit = { playerId: monster.targetId, damage: spec.charge.damage };
            monster.nextAttackTick = tick + cooldownTicks(spec);
            monster.specialUntilTick = tick + 1;
          }
        }
      } else if (spec.pulse !== void 0) {
        goalSpeed = 0;
        if (monster.specialFired !== true && tick >= fireTick) {
          monster.specialFired = true;
          attacked = true;
          pulse = {
            x: monster.x,
            y: monster.y,
            z: monster.z,
            radius: spec.pulse.radius,
            damage: spec.pulse.damage
          };
        }
      }
    } else {
      let started = false;
      if (spec.charge !== void 0 && tick >= (monster.nextSpecialTick ?? 0) && monster.aggroMs >= AGGRO_WINDUP_MS && targetDist >= spec.charge.minRange && targetDist <= spec.charge.maxRange) {
        const dx = targetX - monster.x;
        const dz = targetZ - monster.z;
        const len = Math.hypot(dx, dz) || 1;
        const windupTicks = Math.max(1, Math.ceil(spec.charge.windupMs / TICK_MS));
        const durationTicks = Math.max(1, Math.ceil(spec.charge.durationMs / TICK_MS));
        monster.specialDirX = dx / len;
        monster.specialDirZ = dz / len;
        monster.specialFireTick = tick + windupTicks;
        monster.specialUntilTick = tick + windupTicks + durationTicks;
        monster.nextSpecialTick = tick + Math.ceil(spec.charge.cooldownMs / TICK_MS);
        monster.nextAttackTick = tick + windupTicks + durationTicks + Math.ceil(350 / TICK_MS);
        monster.specialFired = false;
        monster.state = "special";
        goalSpeed = 0;
        started = true;
      } else if (spec.pulse !== void 0 && tick >= (monster.nextSpecialTick ?? 0) && monster.aggroMs >= AGGRO_WINDUP_MS && targetDist <= spec.pulse.maxRange) {
        const windupTicks = Math.max(1, Math.ceil(spec.pulse.windupMs / TICK_MS));
        monster.specialFireTick = tick + windupTicks;
        monster.specialUntilTick = tick + windupTicks + Math.ceil(250 / TICK_MS);
        monster.nextSpecialTick = tick + Math.ceil(spec.pulse.cooldownMs / TICK_MS);
        monster.nextAttackTick = tick + windupTicks + Math.ceil(350 / TICK_MS);
        monster.specialFired = false;
        monster.state = "special";
        goalSpeed = 0;
        started = true;
      }
      if (!started) {
        if (ranged !== void 0 && !targetVisible) {
          monster.state = "chase";
          goalX = targetX;
          goalZ = targetZ;
          goalSpeed = spec.speed * REPOSITION_SPEED_FACTOR;
        } else if (ranged !== void 0 && spec.keepDistance !== void 0 && targetDist < spec.keepDistance) {
          monster.state = "chase";
          const dx = monster.x - targetX;
          const dz = monster.z - targetZ;
          const len = Math.hypot(dx, dz) || 1;
          goalX = monster.x + dx / len * 8;
          goalZ = monster.z + dz / len * 8;
          goalSpeed = spec.speed * 0.65;
        } else if (ranged !== void 0 && targetDist > spec.attackRange) {
          monster.state = "chase";
          goalX = targetX;
          goalZ = targetZ;
          goalSpeed = spec.speed;
        } else if (ranged !== void 0) {
          monster.state = "attack";
          goalSpeed = 0;
          const aimMs = Math.max(AGGRO_WINDUP_MS, ranged.aimMs);
          if (canAttack && monster.aggroMs >= aimMs && tick >= monster.nextAttackTick) {
            attacked = true;
            if (targetDist <= MELEE_PANIC_RANGE) {
              hit = { playerId: monster.targetId, damage: spec.attackDamage };
            } else {
              shot = { playerId: monster.targetId };
            }
            monster.nextAttackTick = tick + cooldownTicks(spec);
          }
        } else if (targetDist > spec.attackRange) {
          monster.state = "chase";
          goalX = targetX;
          goalZ = targetZ;
          goalSpeed = spec.speed;
        } else if (!targetVisible) {
          monster.state = "chase";
          goalX = targetX;
          goalZ = targetZ;
          goalSpeed = spec.speed * REPOSITION_SPEED_FACTOR;
        } else {
          monster.state = "attack";
          goalSpeed = 0;
          if (canAttack && monster.aggroMs >= AGGRO_WINDUP_MS && tick >= monster.nextAttackTick) {
            attacked = true;
            hit = { playerId: monster.targetId, damage: spec.attackDamage };
            monster.nextAttackTick = tick + cooldownTicks(spec);
          }
        }
      }
    }
  }
  if (wander) {
    const dtSec = dtMs / 1e3;
    const damp = Math.max(0, 1 - WANDER_DAMPING * dtSec);
    monster.vx *= damp;
    monster.vz *= damp;
    const angle = rng() * Math.PI * 2;
    monster.vx += Math.cos(angle) * WANDER_ACCEL * dtSec;
    monster.vz += Math.sin(angle) * WANDER_ACCEL * dtSec;
    const maxWander = spec.speed * WANDER_SPEED_FACTOR;
    const len = Math.hypot(monster.vx, monster.vz);
    if (len > maxWander) {
      const s = maxWander / len;
      monster.vx *= s;
      monster.vz *= s;
    }
  } else if (goalSpeed <= 0) {
    monster.vx = 0;
    monster.vz = 0;
  } else {
    const dx = goalX - monster.x;
    const dz = goalZ - monster.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-4) {
      monster.vx = 0;
      monster.vz = 0;
    } else {
      const speed = goalSpeed < speedCap ? goalSpeed : speedCap;
      monster.vx = dx / dist * speed;
      monster.vz = dz / dist * speed;
    }
  }
  return {
    hit,
    shot,
    pulse,
    summon,
    attacked,
    // 从"没有目标"变成"有目标"就算 aggro：包括一进范围就贴脸、
    // 直接跳过 chase 落到 attack 的情况，玩家同样该听到那声叫。
    aggroed: !wasAggro && monster.targetId !== 0
  };
}
function monsterAtPosition(kind, home, id) {
  const spec = MONSTER_SPECS[kind];
  return {
    id,
    kind,
    state: "idle",
    x: home.x,
    y: home.y,
    z: home.z,
    vx: 0,
    vz: 0,
    health: spec.maxHealth,
    homeX: home.x,
    homeZ: home.z,
    // 0 = "冷却早就好了"。第一次攻击的真实延迟由 aggroMs 的愣神窗口负责，
    // 别在这里再叠一层等待，否则新刷的怪会站着发呆整整一个攻击间隔。
    nextAttackTick: 0,
    targetId: 0,
    aggroMs: 0,
    specialUntilTick: 0,
    specialFireTick: 0,
    specialDirX: 0,
    specialDirZ: 0,
    specialFired: false,
    nextSpecialTick: 0,
    summonUsed: false
  };
}
function spawnMonster(kind, id, home, rng) {
  const spec = MONSTER_SPECS[kind];
  const angle = rng() * Math.PI * 2;
  const r = Math.sqrt(rng()) * SPAWN_SCATTER;
  const x = home.x + Math.cos(angle) * r;
  const z = home.z + Math.sin(angle) * r;
  const monster = monsterAtPosition(kind, { x, y: home.y, z }, id);
  monster.nextAttackTick = Math.floor(rng() * cooldownTicks(spec));
  return monster;
}
function damageMonster(monster, damage, tick) {
  if (monster.state === "dead" || monster.health <= 0) return false;
  monster.health -= damage > 0 ? damage : 0;
  if (monster.health > 0) return false;
  monster.health = 0;
  monster.state = "dead";
  monster.vx = 0;
  monster.vz = 0;
  monster.targetId = 0;
  monster.aggroMs = 0;
  monster.nextAttackTick = tick;
  return true;
}
function monsterHurtbox(monster) {
  const spec = MONSTER_SPECS[monster.kind];
  const halfHeight = Math.max(0, spec.height / 2 - spec.radius);
  return {
    x: monster.x,
    y: monster.y + halfHeight + spec.radius,
    z: monster.z,
    radius: spec.radius,
    halfHeight
  };
}

// E:/GithubProject/dead_kill/shared/src/traits.ts
var Trait = {
  /** 百臂巨人：近战伤害与挥刀间隔。 */
  HundredHands: 1 << 0,
  /** 左右开工：转轮射速与切枪。 */
  Ambidextrous: 1 << 1,
  /** 快手：搜刮与包扎用时。 */
  QuickHand: 1 << 2,
  /** 硬皮：受到伤害。 */
  Bulwark: 1 << 3,
  /** 铁腕：散布半径。 */
  IronGrip: 1 << 4,
  /** 拾荒者：搜刮现金。 */
  Scavenger: 1 << 5,
  /** 强健：生命上限。 */
  Vigor: 1 << 6,
  /** 处刑者：对残血目标的伤害。 */
  Executioner: 1 << 7,
  /** 铁石心肠：受到怪物的伤害。 */
  Stoic: 1 << 8,
  /** 食腐者：击杀怪物回血。 */
  Carrion: 1 << 9
};
var TRAIT_MAX_LEVEL = 3;
var TRAITS = [
  {
    bit: Trait.HundredHands,
    index: 0,
    name: "\u767E\u81C2\u5DE8\u4EBA",
    en: "HUNDRED HANDS",
    levels: ["\u8FD1\u6218\u4F24\u5BB3 +15%\uFF0C\u6325\u5200\u95F4\u9694 -10%", "\u8FD1\u6218\u4F24\u5BB3 +30%\uFF0C\u6325\u5200\u95F4\u9694 -20%", "\u8FD1\u6218\u4F24\u5BB3 +50%\uFF0C\u6325\u5200\u95F4\u9694 -30%"]
  },
  {
    bit: Trait.Ambidextrous,
    index: 1,
    name: "\u5DE6\u53F3\u5F00\u5DE5",
    en: "AMBIDEXTROUS",
    levels: ["\u8F6C\u8F6E\u5C04\u901F +10%\uFF0C\u5207\u67AA\u5FEB 15%", "\u8F6C\u8F6E\u5C04\u901F +20%\uFF0C\u5207\u67AA\u5FEB 28%", "\u8F6C\u8F6E\u5C04\u901F +30%\uFF0C\u5207\u67AA\u5FEB 40%"]
  },
  {
    bit: Trait.IronGrip,
    index: 2,
    name: "\u94C1\u8155",
    en: "IRON GRIP",
    levels: ["\u6240\u6709\u67AA\u68B0\u6563\u5E03 -10%", "\u6240\u6709\u67AA\u68B0\u6563\u5E03 -18%", "\u6240\u6709\u67AA\u68B0\u6563\u5E03 -25%"]
  },
  {
    bit: Trait.Bulwark,
    index: 3,
    name: "\u786C\u76AE",
    en: "BULWARK",
    // 爆头不吃减伤：这条只保护躯干/四肢，避免“满级硬皮吃步枪爆头不死”。
    levels: ["\u8EAF\u5E72\u53D7\u5230\u7684\u4F24\u5BB3 -6%", "\u8EAF\u5E72\u53D7\u5230\u7684\u4F24\u5BB3 -11%", "\u8EAF\u5E72\u53D7\u5230\u7684\u4F24\u5BB3 -15%"]
  },
  {
    bit: Trait.Vigor,
    index: 4,
    name: "\u5F3A\u5065",
    en: "VIGOR",
    levels: ["\u751F\u547D\u4E0A\u9650 +20", "\u751F\u547D\u4E0A\u9650 +35", "\u751F\u547D\u4E0A\u9650 +50"]
  },
  {
    bit: Trait.Executioner,
    index: 5,
    name: "\u5904\u5211\u8005",
    en: "EXECUTIONER",
    levels: ["\u5BF9\u751F\u547D\u4F4E\u4E8E 40% \u7684\u76EE\u6807\u4F24\u5BB3 +15%", "\u5BF9\u751F\u547D\u4F4E\u4E8E 40% \u7684\u76EE\u6807\u4F24\u5BB3 +25%", "\u5BF9\u751F\u547D\u4F4E\u4E8E 40% \u7684\u76EE\u6807\u4F24\u5BB3 +35%"]
  },
  {
    bit: Trait.QuickHand,
    index: 6,
    name: "\u5FEB\u624B",
    en: "DEXTERITY",
    levels: ["\u641C\u522E\u4E0E\u5305\u624E\u7528\u65F6 -10%", "\u641C\u522E\u4E0E\u5305\u624E\u7528\u65F6 -20%", "\u641C\u522E\u4E0E\u5305\u624E\u7528\u65F6 -30%"]
  },
  {
    bit: Trait.Stoic,
    index: 7,
    name: "\u94C1\u77F3\u5FC3\u80A0",
    en: "STOIC",
    levels: ["\u53D7\u5230\u602A\u7269\u4F24\u5BB3 -12%", "\u53D7\u5230\u602A\u7269\u4F24\u5BB3 -22%", "\u53D7\u5230\u602A\u7269\u4F24\u5BB3 -32%"]
  },
  {
    bit: Trait.Carrion,
    index: 8,
    name: "\u98DF\u8150\u8005",
    en: "CARRION",
    levels: ["\u51FB\u6740\u602A\u7269\u56DE\u590D 8 \u751F\u547D", "\u51FB\u6740\u602A\u7269\u56DE\u590D 14 \u751F\u547D", "\u51FB\u6740\u602A\u7269\u56DE\u590D 20 \u751F\u547D"]
  },
  {
    bit: Trait.Scavenger,
    index: 9,
    name: "\u62FE\u8352\u8005",
    en: "SCAVENGER",
    levels: ["\u641C\u522E\u73B0\u91D1 +8%", "\u641C\u522E\u73B0\u91D1 +16%", "\u641C\u522E\u73B0\u91D1 +25%"]
  }
];
var MAX_TRAITS = 3;
var TRAIT_FX = {
  meleeDamage: [1.15, 1.3, 1.5],
  meleeInterval: [0.9, 0.8, 0.7],
  revolverInterval: [0.9, 0.8, 0.7],
  switchTime: [0.85, 0.72, 0.6],
  actionTime: [0.9, 0.8, 0.7],
  damageTaken: [0.94, 0.89, 0.85],
  spread: [0.9, 0.82, 0.75],
  lootCash: [1.08, 1.16, 1.25],
  maxHealth: [20, 35, 50],
  executeBonus: [1.15, 1.25, 1.35],
  monsterDamage: [0.88, 0.78, 0.68],
  carrionHeal: [8, 14, 20]
};
var EXECUTE_BELOW = 0.4;
var TRAIT_COST = [120, 320, 760];
function valueAt(table, level) {
  return table[normalizeLevel(level) - 1] ?? 1;
}
function normalizeLevel(level) {
  if (!Number.isFinite(level)) return 0;
  return Math.max(0, Math.min(TRAIT_MAX_LEVEL, Math.trunc(level)));
}
function traitLevel(packed, bit) {
  const spec = TRAITS.find((entry) => entry.bit === bit);
  if (spec === void 0) return 0;
  return packed >>> spec.index * 2 & 3;
}
function setTraitLevel(packed, bit, level) {
  const spec = TRAITS.find((entry) => entry.bit === bit);
  if (spec === void 0) return packed;
  const shift = spec.index * 2;
  const cleared = packed & ~(3 << shift);
  return cleared | normalizeLevel(level) << shift;
}
function normalizeTraitLevels(packed) {
  if (!Number.isFinite(packed)) return 0;
  let out = 0;
  for (const spec of TRAITS) {
    const level = packed >>> spec.index * 2 & 3;
    if (level > 0) out = setTraitLevel(out, spec.bit, level);
  }
  return out >>> 0;
}
function clampSelectionToOwned(selected, owned) {
  let out = 0;
  for (const spec of TRAITS) {
    const level = Math.min(traitLevel(selected, spec.bit), traitLevel(owned, spec.bit));
    if (level > 0) out = setTraitLevel(out, spec.bit, level);
  }
  return clampTraitLevels(out);
}
function clampTraitLevels(packed, limit = MAX_TRAITS) {
  const valid = normalizeTraitLevels(packed);
  let out = 0;
  let taken = 0;
  for (const spec of TRAITS) {
    const level = traitLevel(valid, spec.bit);
    if (level === 0) continue;
    if (taken >= limit) break;
    out = setTraitLevel(out, spec.bit, level);
    taken++;
  }
  return out;
}
function traitUpgradeCost(level) {
  const next = normalizeLevel(level);
  if (next >= TRAIT_MAX_LEVEL) return 0;
  return TRAIT_COST[next] ?? 0;
}
function switchScale(packed) {
  const level = traitLevel(packed, Trait.Ambidextrous);
  return level > 0 ? valueAt(TRAIT_FX.switchTime, level) : 1;
}
function spreadScale(packed) {
  const level = traitLevel(packed, Trait.IronGrip);
  return level > 0 ? valueAt(TRAIT_FX.spread, level) : 1;
}
function damageTakenScale(packed) {
  const level = traitLevel(packed, Trait.Bulwark);
  return level > 0 ? valueAt(TRAIT_FX.damageTaken, level) : 1;
}
function monsterDamageScale(packed) {
  const level = traitLevel(packed, Trait.Stoic);
  return level > 0 ? valueAt(TRAIT_FX.monsterDamage, level) : 1;
}
function actionScale(packed) {
  const level = traitLevel(packed, Trait.QuickHand);
  return level > 0 ? valueAt(TRAIT_FX.actionTime, level) : 1;
}
function lootCashScale(packed) {
  const level = traitLevel(packed, Trait.Scavenger);
  return level > 0 ? valueAt(TRAIT_FX.lootCash, level) : 1;
}
function meleeDamageScale(packed) {
  const level = traitLevel(packed, Trait.HundredHands);
  return level > 0 ? valueAt(TRAIT_FX.meleeDamage, level) : 1;
}
function maxHealthBonus(packed) {
  const level = traitLevel(packed, Trait.Vigor);
  return level > 0 ? valueAt(TRAIT_FX.maxHealth, level) : 0;
}
function executeScale(packed) {
  const level = traitLevel(packed, Trait.Executioner);
  return level > 0 ? valueAt(TRAIT_FX.executeBonus, level) : 1;
}
function carrionHeal(packed) {
  const level = traitLevel(packed, Trait.Carrion);
  return level > 0 ? valueAt(TRAIT_FX.carrionHeal, level) : 0;
}
function fireIntervalScale(kind, packed) {
  if (kind === "knife") {
    const level = traitLevel(packed, Trait.HundredHands);
    return level > 0 ? valueAt(TRAIT_FX.meleeInterval, level) : 1;
  }
  if (kind === "revolver") {
    const level = traitLevel(packed, Trait.Ambidextrous);
    return level > 0 ? valueAt(TRAIT_FX.revolverInterval, level) : 1;
  }
  return 1;
}

// E:/GithubProject/dead_kill/shared/src/modifiers.ts
var MODIFIERS = [
  {
    id: 0,
    key: "calm",
    name: "\u6B7B\u5BC2",
    en: "DEAD CALM",
    desc: "\u98CE\u505C\u4E86\u3002\u96FE\u6563\u5F97\u5F00\uFF0C\u4E5F\u610F\u5473\u7740\u522B\u4EBA\u8001\u8FDC\u5C31\u770B\u5F97\u89C1\u4F60\u3002",
    fogScale: 0.55,
    fogTint: 3422773,
    monsterScale: 1,
    cashScale: 1,
    time: "night",
    hour: "19:00"
  },
  {
    id: 1,
    key: "fog",
    name: "\u6D53\u96FE",
    en: "THICK FOG",
    desc: "\u4E09\u5341\u6B65\u5916\u53EA\u5269\u8F6E\u5ED3\u3002\u67AA\u58F0\u6BD4\u4EBA\u5F71\u5148\u5230\u3002",
    fogScale: 2.3,
    fogTint: 4936268,
    monsterScale: 1,
    cashScale: 1.1,
    time: "night",
    hour: "19:00"
  },
  {
    id: 2,
    key: "storm",
    name: "\u9AA4\u96E8",
    en: "SQUALL",
    desc: "\u96E8\u628A\u811A\u6B65\u548C\u67AA\u58F0\u90FD\u7CCA\u6210\u4E00\u7247\uFF0C\u8C01\u90FD\u542C\u4E0D\u6E05\u8C01\u5728\u54EA\u3002",
    fogScale: 1.4,
    fogTint: 3949634,
    monsterScale: 1.15,
    cashScale: 1.15,
    time: "night",
    hour: "19:00"
  },
  {
    id: 3,
    key: "swarm",
    name: "\u866B\u6F6E",
    en: "THE SWARM",
    desc: "\u6CBC\u6CFD\u91CC\u7684\u4E1C\u897F\u4ECA\u665A\u5168\u51FA\u6765\u4E86\u3002\u94B1\u4E5F\u591A\u3002",
    fogScale: 0.85,
    fogTint: 4277814,
    monsterScale: 1.6,
    cashScale: 1.3,
    time: "night",
    hour: "19:00"
  },
  // ---- 07:00 白昼版：同一张图、另一套光照。随机抽到白天时，雾色整体提亮，
  // 体积雾的月光散射换成太阳暖光；Visibility 仍然由雾量决定，不是换一张图。
  {
    id: 4,
    key: "calm",
    name: "\u767D\u663C",
    en: "DAYLIGHT",
    desc: "\u65E5\u5934\u628A\u5F71\u5B50\u538B\u77ED\u3002\u770B\u5F97\u8FDC\uFF0C\u4E5F\u66F4\u5BB9\u6613\u88AB\u770B\u89C1\u3002",
    fogScale: 0.5,
    fogTint: 10465454,
    monsterScale: 1,
    cashScale: 1,
    time: "day",
    hour: "07:00"
  },
  {
    id: 5,
    key: "fog",
    name: "\u6668\u96FE",
    en: "MORNING FOG",
    desc: "\u592A\u9633\u8FD8\u538B\u5728\u96FE\u4E0B\u9762\u3002\u5149\u5148\u5230\uFF0C\u4EBA\u540E\u5230\u3002",
    fogScale: 1.5,
    fogTint: 12766146,
    monsterScale: 1,
    cashScale: 1.1,
    time: "day",
    hour: "07:00"
  },
  {
    id: 6,
    key: "storm",
    name: "\u767D\u663C\u9AA4\u96E8",
    en: "DAY SQUALL",
    desc: "\u96E8\u628A\u65E5\u5149\u78E8\u6210\u4E00\u5C42\u7070\u3002\u67AA\u58F0\u4F20\u5F97\u6BD4\u4EBA\u5F71\u8FDC\u3002",
    fogScale: 1.1,
    fogTint: 9412262,
    monsterScale: 1.15,
    cashScale: 1.15,
    time: "day",
    hour: "07:00"
  },
  {
    id: 7,
    key: "swarm",
    name: "\u65E5\u95F4\u866B\u6F6E",
    en: "DAY SWARM",
    desc: "\u592A\u9633\u5E95\u4E0B\uFF0C\u6CBC\u6CFD\u91CC\u7684\u4E1C\u897F\u5168\u51FA\u6765\u4E86\u3002",
    fogScale: 0.85,
    fogTint: 11121038,
    monsterScale: 1.6,
    cashScale: 1.3,
    time: "day",
    hour: "07:00"
  }
];
function getModifier(id) {
  return MODIFIERS[id] ?? MODIFIERS[0];
}
function isTimeBand(value) {
  return value === "day" || value === "night";
}
function modifierIdsOfTime(time) {
  const out = [];
  for (const m of MODIFIERS) if (m.time === time) out.push(m.id);
  return out;
}
function rollModifier(rand, time) {
  const pool = time ? modifierIdsOfTime(time) : [];
  if (pool.length === 0) return Math.floor(rand() * MODIFIERS.length) % MODIFIERS.length;
  return pool[Math.floor(rand() * pool.length) % pool.length];
}

// E:/GithubProject/dead_kill/server/src/profile.ts
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
function parseStashAction(raw) {
  if (!raw || typeof raw !== "object") return null;
  const o = raw;
  if (o.op === "pack") {
    const area2 = o.area === "grid" || o.area === "prep" ? o.area : null;
    if (!area2) return null;
    return { op: "pack", area: area2 };
  }
  const uid = Number(o.uid);
  if (!Number.isInteger(uid) || uid <= 0 || uid > 2147483647) return null;
  const area = (v) => v === "grid" || v === "prep" ? v : null;
  const coord = (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 255 ? n : null;
  };
  if (o.op === "move") {
    const from = area(o.area);
    const to = area(o.to);
    const x = coord(o.x);
    const y = coord(o.y);
    if (!from || !to || x === null || y === null) return null;
    return { op: "move", area: from, uid, to, x, y, rotated: o.rotated === true };
  }
  if (o.op === "split") {
    const from = area(o.area);
    const count = Number(o.count);
    if (!from || !Number.isInteger(count) || count <= 0) return null;
    return { op: "split", area: from, uid, count };
  }
  if (o.op === "sell") {
    const from = area(o.area);
    if (!from) return null;
    return { op: "sell", area: from, uid };
  }
  if (o.op === "autoPrep") return { op: "autoPrep", uid };
  return null;
}
var MAX_COINS = 9999999;
var MAX_PROFILES = 512;
function defaultPath() {
  return resolve(process.cwd(), ".data", "profiles.json");
}
function sanitizeProfileId(raw) {
  if (typeof raw !== "string") return "";
  const id = raw.trim();
  if (!id) return "";
  if (/^[a-zA-Z0-9_.:@-]{1,128}$/.test(id)) return id;
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `h_${(hash >>> 0).toString(36)}`;
}
var ProfileStore = class {
  profiles = /* @__PURE__ */ new Map();
  path;
  dirty = false;
  constructor(path = defaultPath()) {
    this.path = path;
    this.load();
  }
  get(id) {
    const key = sanitizeProfileId(id) || "anon";
    const existing = this.profiles.get(key);
    if (existing) return existing;
    if (this.profiles.size >= MAX_PROFILES) {
      const fallback = this.profiles.get("anon");
      if (fallback) return fallback;
      const anon = this.createProfile("anon");
      this.profiles.set("anon", anon);
      this.dirty = true;
      this.save();
      return anon;
    }
    const profile = this.createProfile(key);
    this.profiles.set(key, profile);
    this.dirty = true;
    this.save();
    return profile;
  }
  createProfile(id) {
    const profile = {
      id,
      coins: STARTING_COINS,
      traitOwned: 0,
      attachmentOwned: 0,
      extrasOwned: 0,
      stash: createStash(),
      nextItemUid: 1,
      updatedAt: Date.now()
    };
    this.seedStarterStash(profile);
    return profile;
  }
  /**
   * 新手仓库：两卷绷带、一盒子弹、一块怀表。
   *
   * 空仓库会让玩家第一次打开仓库时以为功能坏了；给太多又会让"搜刮"失去意义。
   * 老档案（升级前没存过 stash）在 load 时也走这里补一次 —— 不然老玩家打开
   * 仓库看到一片空白，第一反应是"我的东西被吞了"。
   */
  seedStarterStash(profile) {
    for (const [key, count] of [["medkit_small", 2], ["ammo_45lc", 30], ["valuable_watch", 1]]) {
      const def = itemDefByKey(key);
      if (!def) continue;
      const next = tryAddToContainer(profile.stash.grid, { uid: profile.nextItemUid++, def: def.id, count });
      if (next) profile.stash.grid = next;
    }
  }
  view(id) {
    const p = this.get(id);
    return {
      coins: p.coins,
      traitOwned: p.traitOwned,
      attachmentOwned: p.attachmentOwned,
      extrasOwned: p.extrasOwned
    };
  }
  buyTrait(id, bit) {
    const p = this.get(id);
    if (!TRAITS.some((spec) => spec.bit === bit)) {
      return { ok: false, profile: p, error: "\u672A\u77E5\u5929\u8D4B" };
    }
    const level = traitLevel(p.traitOwned, bit);
    if (level >= TRAIT_MAX_LEVEL) return { ok: false, profile: p, error: "\u5DF2\u6EE1\u7EA7" };
    const cost = traitUpgradeCost(level);
    if (cost <= 0) return { ok: false, profile: p, error: "\u4E0D\u53EF\u5347\u7EA7" };
    if (p.coins < cost) return { ok: false, profile: p, error: `\u91D1\u5E01\u4E0D\u8DB3\uFF08\u9700\u8981 $${cost}\uFF09` };
    p.coins -= cost;
    p.traitOwned = setTraitLevel(p.traitOwned, bit, level + 1);
    p.updatedAt = Date.now();
    this.dirty = true;
    this.save();
    return { ok: true, profile: p, cost };
  }
  buyAttachment(id, attachmentId) {
    const p = this.get(id);
    const spec = attachmentById(attachmentId);
    if (!spec) return { ok: false, profile: p, error: "\u672A\u77E5\u914D\u4EF6" };
    const bit = attachmentBit(attachmentId);
    if (bit === 0) return { ok: false, profile: p, error: "\u672A\u77E5\u914D\u4EF6" };
    if (spec.cost <= 0 || (p.attachmentOwned & bit) !== 0) {
      return { ok: true, profile: p, cost: 0 };
    }
    if (p.coins < spec.cost) return { ok: false, profile: p, error: `\u91D1\u5E01\u4E0D\u8DB3\uFF08\u9700\u8981 $${spec.cost}\uFF09` };
    p.coins -= spec.cost;
    p.attachmentOwned = (p.attachmentOwned | bit) >>> 0;
    p.updatedAt = Date.now();
    this.dirty = true;
    this.save();
    return { ok: true, profile: p, cost: spec.cost };
  }
  buyExtras(id, bit) {
    const p = this.get(id);
    const cost = bit === 1 ? EXTRAS_COST_BANDAGE : bit === 2 ? EXTRAS_COST_AMMO : 0;
    if (cost <= 0) return { ok: false, profile: p, error: "\u672A\u77E5\u8865\u7ED9" };
    if ((p.extrasOwned & bit) !== 0) return { ok: true, profile: p, cost: 0 };
    if (p.coins < cost) return { ok: false, profile: p, error: `\u91D1\u5E01\u4E0D\u8DB3\uFF08\u9700\u8981 $${cost}\uFF09` };
    p.coins -= cost;
    p.extrasOwned |= bit;
    p.updatedAt = Date.now();
    this.dirty = true;
    this.save();
    return { ok: true, profile: p, cost };
  }
  /**
   * 领取已付款的随身补给：只发客户端这次选中的位，发完即清。
   *
   * 不清的话同一份补给会在每次 Loadout/重连时重复发放；全清又会把玩家
   * 买了但这次没选的补给吞掉。按交集清是最小惊讶。
   */
  consumeExtras(id, selectedMask) {
    const p = this.get(id);
    const granted = p.extrasOwned & selectedMask & 3;
    if (granted === 0) return 0;
    p.extrasOwned &= ~granted;
    p.updatedAt = Date.now();
    this.dirty = true;
    this.save();
    return granted;
  }
  settle(id, earned) {
    const p = this.get(id);
    const gain = Math.max(0, Math.min(MAX_COINS, Math.round(earned)));
    p.coins = Math.min(MAX_COINS, p.coins + gain);
    p.updatedAt = Date.now();
    this.dirty = true;
    this.save();
    return p;
  }
  /** 仓库只读视图（HTTP 直接序列化；客户端只展示，不做本地裁决）。 */
  stashView(id) {
    return this.get(id).stash;
  }
  /**
   * 取出出击准备栏：返回原容器并清空。
   *
   * 这就是塔科夫的风险面 —— 带出去的东西**在进局那一刻**就从仓库消失了，
   * 死了不会回来。如果等到撤离才扣，玩家可以带满仓库打十局、一局不撤也不亏。
   */
  takePrep(id) {
    const p = this.get(id);
    if (p.stash.prep.items.length === 0) return null;
    const prep = p.stash.prep;
    p.stash.prep = createGrid(prep.cols, prep.rows);
    p.updatedAt = Date.now();
    this.dirty = true;
    this.save();
    return prep;
  }
  /**
   * 撤离入库：把背包里的东西全部搬进仓库。
   *
   * 仓库满时按基准价折成金币（而不是让玩家带出来的东西凭空消失）。
   * 所有物品**重新发号**：世界里的 uid 从 100 万起，与档案号段不能混。
   */
  depositItems(id, items) {
    const p = this.get(id);
    let stored = 0;
    let overflowValue = 0;
    for (const item of items) {
      const def = itemDef(item.def);
      if (!def) continue;
      const fresh = { ...item, uid: this.takeUid(p) };
      const next = tryAddToContainer(p.stash.grid, fresh);
      if (next) {
        p.stash.grid = next;
        stored += fresh.count;
      } else {
        overflowValue += def.value * item.count;
      }
    }
    if (overflowValue > 0) p.coins = Math.min(MAX_COINS, p.coins + Math.floor(overflowValue));
    p.updatedAt = Date.now();
    this.dirty = true;
    this.save();
    return { stored, overflowValue };
  }
  /** 仓库内操作（移动/拆分/出售/一键放准备栏）。 */
  stashAction(id, action) {
    const p = this.get(id);
    const fail = (error) => ({ stash: p.stash, coins: p.coins, error });
    const commit = (area, container2) => {
      if (area === "grid") p.stash.grid = container2;
      else p.stash.prep = container2;
    };
    const areaOf = (area) => area === "grid" ? p.stash.grid : p.stash.prep;
    if (action.op === "move") {
      const fromArea = p.stash.grid.items.some((entry) => entry.item.uid === action.uid) ? "grid" : "prep";
      const from = areaOf(fromArea);
      const to = areaOf(action.to);
      const result = moveWithin(from, to, action.uid, action.x, action.y, action.rotated);
      if (!result.ok) return fail(result.error ?? "\u65E0\u6CD5\u79FB\u52A8");
      if (fromArea === action.to) {
        commit(action.to, result.to);
      } else {
        commit(fromArea, result.from);
        commit(action.to, result.to);
      }
      this.dirty = true;
      this.save();
      return { stash: p.stash, coins: p.coins };
    }
    if (action.op === "split") {
      const container2 = areaOf(action.area);
      const result = splitWithin(container2, action.uid, action.count, () => this.takeUid(p));
      if (!result.ok) return fail(result.error);
      commit(action.area, result.container);
      this.dirty = true;
      this.save();
      return { stash: p.stash, coins: p.coins };
    }
    if (action.op === "autoPrep") {
      const placed2 = p.stash.grid.items.find((entry) => entry.item.uid === action.uid);
      if (!placed2) return fail("\u7269\u54C1\u4E0D\u5728\u4ED3\u5E93\u91CC");
      const slot = findSlot(p.stash.prep, placed2.item);
      if (!slot) return fail("\u51FA\u51FB\u51C6\u5907\u680F\u5DF2\u6EE1");
      const result = moveWithin(p.stash.grid, p.stash.prep, action.uid, slot.x, slot.y, slot.rotated);
      if (!result.ok) return fail(result.error ?? "\u65E0\u6CD5\u79FB\u52A8");
      p.stash.grid = result.from;
      p.stash.prep = result.to;
      this.dirty = true;
      this.save();
      return { stash: p.stash, coins: p.coins };
    }
    if (action.op === "pack") {
      const packed = packContainer(areaOf(action.area));
      commit(action.area, packed);
      this.dirty = true;
      this.save();
      return { stash: p.stash, coins: p.coins, notice: "\u5DF2\u6574\u7406" };
    }
    const container = areaOf(action.area);
    const placed = container.items.find((entry) => entry.item.uid === action.uid);
    if (!placed) return fail("\u7269\u54C1\u4E0D\u5728\u4ED3\u5E93\u91CC");
    const def = itemDef(placed.item.def);
    if (!def) return fail("\u672A\u77E5\u7269\u54C1");
    try {
      const removed = removeItem(container, action.uid);
      commit(action.area, removed.container);
      const gain = def.value * removed.item.count;
      p.coins = Math.min(MAX_COINS, p.coins + gain);
      p.updatedAt = Date.now();
      this.dirty = true;
      this.save();
      return { stash: p.stash, coins: p.coins, notice: `\u5356\u51FA ${def.name} \xD7${removed.item.count} \xB7 +$${gain}` };
    } catch {
      return fail("\u7269\u54C1\u4E0D\u5728\u4ED3\u5E93\u91CC");
    }
  }
  /**
   * 档案内发号：1..999_999（世界用 100 万起）。
   *
   * 跑到上限时扫描仓库找空号而不是直接回绕到 1 —— 回绕会和已在仓库里的
   * 物品撞号，那会让两件东西共用一个 uid，之后任何拖拽都会定位错乱。
   */
  takeUid(p) {
    if (p.nextItemUid < 999999) return p.nextItemUid++;
    const used = /* @__PURE__ */ new Set();
    const walk = (container) => {
      for (const placed of container.items) {
        used.add(placed.item.uid);
        if (placed.item.inside) walk(placed.item.inside);
      }
    };
    walk(p.stash.grid);
    walk(p.stash.prep);
    let uid = 1;
    while (used.has(uid)) uid++;
    return uid;
  }
  /** 测试/诊断：当前档案数。 */
  get size() {
    return this.profiles.size;
  }
  load() {
    if (!this.path || !existsSync(this.path)) return;
    try {
      const raw = JSON.parse(readFileSync(this.path, "utf8"));
      for (const profile of raw.profiles ?? []) {
        const id = sanitizeProfileId(profile.id);
        if (!id) continue;
        const legacy = profile.stash === void 0;
        const stash = sanitizeStash(profile.stash);
        const restored = {
          id,
          coins: Math.max(0, Math.min(MAX_COINS, Math.round(profile.coins ?? STARTING_COINS))),
          traitOwned: (profile.traitOwned ?? 0) >>> 0,
          attachmentOwned: (profile.attachmentOwned ?? 0) >>> 0,
          extrasOwned: (profile.extrasOwned ?? 0) & 3,
          stash,
          nextItemUid: Math.max(1, Math.floor(Number(profile.nextItemUid) || 1)),
          updatedAt: profile.updatedAt ?? Date.now()
        };
        if (legacy) this.seedStarterStash(restored);
        this.profiles.set(id, restored);
      }
    } catch {
      this.profiles.clear();
    }
  }
  save() {
    if (!this.path || !this.dirty) return;
    this.dirty = false;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.tmp`;
      const payload = JSON.stringify({ version: 1, profiles: [...this.profiles.values()] });
      writeFileSync(tmp, payload, "utf8");
      renameSync(tmp, this.path);
    } catch (error) {
      console.warn("[profile] \u6863\u6848\u843D\u76D8\u5931\u8D25", error);
      this.dirty = true;
    }
  }
};

// E:/GithubProject/dead_kill/server/src/world.ts
import { Capsule as Capsule2, ColliderDesc as ColliderDesc3, Ray as Ray3, RigidBodyDesc as RigidBodyDesc3 } from "@dimforge/rapier3d-compat";
var STATE_CODES = {
  idle: MonsterStateCode.Idle,
  investigate: MonsterStateCode.Investigate,
  chase: MonsterStateCode.Chase,
  attack: MonsterStateCode.Attack,
  search: MonsterStateCode.Search,
  special: MonsterStateCode.Special,
  dead: MonsterStateCode.Dead
};
var MAX_ATTACKERS = 3;
var ATTACK_TOKEN_MS = 1250;
var RALLY_RADIUS = 18;
var KIND_CODES = {
  grunt: MonsterKindCode.Grunt,
  hound: MonsterKindCode.Hound,
  gunner: MonsterKindCode.Gunner,
  boss: MonsterKindCode.Boss,
  bellkeeper: MonsterKindCode.Bellkeeper,
  golem: MonsterKindCode.Golem,
  conductor: MonsterKindCode.Conductor
};
var MONSTER_EYE_RATIO = 0.84;
var IDENTITY_ROTATION = { x: 0, y: 0, z: 0, w: 1 };
function hashSeed(id) {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
var SEARCH_MOVE_TOLERANCE = 1.1;
var LOOT_RATE = 10;
var BOSS_ID_OFFSET = 2048;
var MAX_BUFFERED_BYTES = 256 * 1024;
var MAX_INPUTS_PER_SECOND = 66;
var World2 = class {
  id;
  level;
  physics;
  players = /* @__PURE__ */ new Map();
  /** team -> 出生点下标。同队共享这个锚点；首个队员入场时确定。 */
  teamSpawnIndex = /* @__PURE__ */ new Map();
  /** 碰撞体 handle → 玩家，射线打中之后要知道打的是谁。 */
  byCollider = /* @__PURE__ */ new Map();
  monsters = [];
  monstersByCollider = /* @__PURE__ */ new Map();
  /** 怪物决策用的"能看到谁"列表，每 tick 复用同一个数组避免 GC。 */
  senses = [];
  /**
   * 传给 stepMonster 的入参对象，同样每 tick 复用。
   *
   * visible 回调只对枪手生效（近战怪不关心视线），它读 sightX/Y/Z 这三个
   * 每只怪开跑前刷新的字段 —— 用一个闭包而不是每只怪造一个对象，
   * 是为了让最热的怪物循环保持零分配。
   */
  aiInput = {
    players: this.senses,
    tick: 0,
    dtMs: TICK_MS,
    visible: (player) => this.gunnerSees(player),
    canAttack: true,
    senseScale: 1
  };
  /**
   * 攻击令牌：怪物 id → 到期 tick。
   *
   * 只统计"真的出手了"的怪（AI 返回 hit/shot），不按状态计数 —— 一只在
   * 冷却里站着的怪不应该占名额。令牌到期后自动释放，下一次出手重新申请。
   */
  attackTokens = /* @__PURE__ */ new Map();
  /** 当前正在决策的枪手的眼睛位置（由 stepMonsters 填，见 aiInput）。 */
  sightX = 0;
  sightY = 0;
  sightZ = 0;
  /**
   * 玩法主流：天气/战利品位、刷怪位置与种类、怪物游荡、弹道扩散、Boss 召唤。
   *
   * 用内核的 `Rng`（xoshiro128**）而不是 mulberry32：客户端表现层用的是同一套，
   * 两端共用一种 PRNG 才谈得上"同种子同轨迹"。状态可以导出（`state()`），
   * 这是以后做录像回放与观战的前提。
   *
   * `rng` 这个函数式门面保留下来，是因为两百多处调用都写成了 `this.rng()`。
   */
  stream;
  rng;
  /**
   * 出生点选择专用的独立流。
   *
   * 单独一条：选点会消耗随机数，如果和玩法主流共用，加一个出生点判断就会
   * 让本局的怪物刷新顺序整体错位 —— 同一个种子再也复现不出同一局。
   */
  spawnRng;
  /**
   * 线索 / 放逐 / 撤离的状态机。
   *
   * 单独一个类而不是散在 World 的字段里：这段逻辑两端都要用（客户端拿同一份
   * 常量画 HUD），写在一处才好对照。World 只负责"把玩家位置喂进去、把包发出去"。
   */
  match;
  /**
   * 本局的环境修饰 id（见 shared/src/modifiers.ts）。每局开始重抽一次。
   *
   * 抽签用的是世界自己的 rng，而不是 Math.random：同一房间连续两局可以从
   * 同一个种子复现；跨局重开时再抽一次，避免第二局是上一局的复刻。
   */
  modifier;
  /** 大厅指定的时段；开局固化，整局不变（含 reset 后的下一局）。 */
  timeBand;
  /** 本局战利品骰子的偏移。测试要复现同一个点掉什么，就得拿着它去算。 */
  lootSeed;
  /** 本局搜索点：关卡自带的 + 补给空投动态追加的。 */
  spots = [];
  /** 每扇门的开关状态（下标与 level.doors 对齐）。 */
  doorOpen = [];
  /** 每个捕兽夹是否已经弹开（下标与 level.traps 对齐）。 */
  trapSprung = [];
  /** 油灯：灯头碰撞体、碰撞体→下标映射、是否还亮着。 */
  lampColliders = [];
  lampByCollider = /* @__PURE__ */ new Map();
  lampLit = [];
  /** 巢穴：骨堆碰撞体、映射、是否被打掉。 */
  nestColliders = [];
  nestByCollider = /* @__PURE__ */ new Map();
  nestDestroyed = [];
  supplySpawned = false;
  bloodMoonSpawned = false;
  escapeCredited = false;
  /** 血巢的 Boss 是否已经刷过。一局只刷一次，死了就不再刷。 */
  bossSpawned = false;
  /** Boss 是否已经被打死 —— 放逐进度的门禁（见 server/src/match.ts 的 stepBanish）。 */
  bossDefeated = false;
  /** 场上的 Boss 实体，用来在重开一局时清场。 */
  bossEntity = null;
  /** 本局血巢 Boss 的种类（由地图决定，见 LevelDef.bossKind）。 */
  bossKind;
  /** 召唤怪的 id 游标，从 Boss id 之后顺延，避免和普通怪撞号。 */
  nextSummonId = BOSS_ID_OFFSET + 1;
  /** 上次广播出去的目标包字节，用来判断要不要重发（见 publishObjective）。 */
  lastObjective = null;
  history = [];
  /**
   * 已经被搜过的点（下标）。**全场共享**：一个箱子只能被开一次，谁先搜到谁拿，
   * 别人再去就是空的 —— 这是让 16 个点值得抢的原因。
   */
  searchedSpots = /* @__PURE__ */ new Set();
  /** 动态尸体缓存：静态搜刮点之外，玩家死亡留下的可搜物。 */
  bodyCaches = [];
  /** 下一个尸体缓存 id；-1 是"没有"，所以从 -2 开始。 */
  nextBodyId = -2;
  /**
   * 背包物品发号：世界内唯一，跨局不重置。
   *
   * 从 100 万起而不是 1：档案（仓库/出击准备栏）用自己的发号器从 1 开始，
   * 带进来的物品保留原 uid 才能保住玩家摆的位次；两个号段不重叠，背包里
   * 就不会出现"两件不同东西同一个 uid"这种会把定位逻辑搞崩的情况。
   */
  nextItemUid = 1e6;
  /** 上一 tick 的比赛阶段，用来识别 over → hunt 的重开并清掉上一局的尸体。 */
  lastMatchPhase = "hunt";
  pendingEvents = [];
  onEmpty;
  onSettle;
  /** 进局时取出出击准备栏（档案侧已扣）。 */
  onRaidStart;
  /** 撤离时把背包物品交给档案入库。 */
  onExtract;
  /** 本局终局结算只跑一次。 */
  matchSettled = false;
  /** 已经报过错的阶段：同一处每 tick 刷屏会把日志和性能一起拖死。 */
  phaseErrors = /* @__PURE__ */ new Set();
  /** 兴趣管理：4Hz 刷新的视线缓存（接收者:目标）。 */
  visiblePlayers = /* @__PURE__ */ new Set();
  visibleMonsters = /* @__PURE__ */ new Set();
  nextPlayerId = 1;
  tick = 0;
  timer = null;
  lastPumpAt = 0;
  /**
   * 服务端卡顿自检：最近 240 个样本（约 4 秒）的 tick 耗时 / 泵空转间隔 /
   * 各阶段耗时。玩家报"多台设备同时卡"时，这三列数字能把责任落到
   * 事件循环（pumpGap）、某个阶段（phases）或网络（只有它没有对应读数）。
   */
  stepTimes = [];
  pumpGaps = [];
  phaseTimes = /* @__PURE__ */ new Map();
  /**
   * 固定步长换算。与客户端共用 `shared/kernel` 的同一个类，只是各用各的策略：
   * 服务端一次最多补 `MAX_CATCHUP_TICKS` 步（追不上就丢积压），客户端上限是
   * 一包输入能装下的步数。共享的只有算术，策略仍然是两端各自的。
   */
  clock = new FixedClock({
    hz: TICK_RATE,
    maxSubsteps: MAX_CATCHUP_TICKS,
    maxFrameDt: 0.1
  });
  /**
   * 一个 tick 内的阶段顺序。
   *
   * 以前这九段是 `step()` 里从上到下的一串调用，顺序只写在注释里：
   * 谁都不能看出"怪必须在玩家输入之前动"，只有改错一次、看见命中差一 tick 才知道。
   * 现在顺序是数据（deps 决定），`with('fixedUpdate')` 缓存后每 tick 只做一次数组遍历。
   */
  phases = new SystemRegistry();
  ctx;
  emptySince = 0;
  stopped = false;
  constructor(options) {
    this.id = options.id;
    this.level = options.level ?? DEFAULT_LEVEL;
    this.bossKind = this.level.bossKind ?? "boss";
    this.spots = [...this.level.searchSpots ?? []];
    this.doorOpen = (this.level.doors ?? []).map(() => false);
    this.trapSprung = (this.level.traps ?? []).map(() => false);
    this.onEmpty = options.onEmpty;
    this.onSettle = options.onSettle;
    this.onRaidStart = options.onRaidStart;
    this.onExtract = options.onExtract;
    this.timeBand = options.timeBand ?? null;
    this.physics = buildLevelWorld(this.level);
    for (const [i, lamp] of (this.level.lamps ?? []).entries()) {
      const baseY = lamp.y ?? this.level.groundY;
      const collider = this.physics.createCollider(
        ColliderDesc3.ball(0.22).setTranslation(lamp.x, baseY + 2.35, lamp.z).setSensor(true)
      );
      this.lampColliders.push(collider);
      this.lampByCollider.set(collider.handle, i);
    }
    this.lampLit = (this.level.lamps ?? []).map(() => true);
    for (const [i, nest] of (this.level.nests ?? []).entries()) {
      if (i >= 8) break;
      const collider = this.physics.createCollider(
        ColliderDesc3.ball(0.7).setTranslation(nest.x, this.level.groundY + 0.6, nest.z).setSensor(true)
      );
      this.nestColliders.push(collider);
      this.nestByCollider.set(collider.handle, i);
    }
    this.nestDestroyed = (this.level.nests ?? []).slice(0, 8).map(() => false);
    const seed = hashSeed(this.id);
    this.stream = new Rng(seed);
    this.rng = () => this.stream.float();
    this.spawnRng = forkFor(seed, "spawn");
    this.modifier = rollModifier(this.rng, this.timeBand);
    this.lootSeed = Math.floor(this.rng() * 2147483647);
    this.match = new MatchDriver(this.level, {
      players: () => this.aliveActors(),
      bossDown: () => this.bossDefeated,
      bountyOnGround: () => this.bodyCaches.some((cache) => cache.bounty)
    });
    this.match.state.modifier = this.modifier;
    this.match.state.lightsMask = this.lampLit.length >= 8 ? 255 : (1 << this.lampLit.length) - 1;
    this.spawnMonsters();
    this.ctx = { time: this.clock.time, world: this };
    this.phases.add("lifecycle", { fixedUpdate: () => this.beginTick() }).add("monsters", { fixedUpdate: () => this.stepMonsters() }, ["lifecycle"]).add("inputs", { fixedUpdate: () => this.stepInputs() }, ["monsters"]).add("physics", { fixedUpdate: () => this.physics.step() }, ["inputs"]).add("interactions", { fixedUpdate: () => this.stepInteractions() }, ["physics"]).add("extract", { fixedUpdate: () => this.stepPersonalExtract() }, ["interactions"]).add("history", { fixedUpdate: () => this.pushHistory() }, ["interactions"]).add("match", { fixedUpdate: () => this.stepMatch() }, ["history"]).add("objective", { fixedUpdate: () => this.stepObjective() }, ["match"]).add("broadcast", { fixedUpdate: () => this.stepBroadcast() }, ["objective"]);
  }
  // ------------------------------------------------------------ 生命周期
  start() {
    if (this.timer) return;
    this.stopped = false;
    this.lastPumpAt = performance.now();
    this.clock.reset();
    this.timer = setInterval(() => this.pump(), 1);
  }
  stop() {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
  /**
   * 彻底销毁：停 tick + 释放 Rapier WASM 内存。
   *
   * stop() 只停定时器，Rapier 的 WASM World/碰撞体仍占着内存；房间回收时
   * 必须调 dispose()，否则 512MB 容器会在房间 churn 后慢慢涨到 OOM。
   */
  dispose() {
    this.stop();
    try {
      this.physics.free();
    } catch {
    }
    this.players.clear();
    this.monsters.length = 0;
    this.monstersByCollider.clear();
    this.byCollider.clear();
    this.bodyCaches.length = 0;
    this.pendingEvents.length = 0;
  }
  /** 空置了多久（毫秒）；非空返回 0。注册表用它回收没人玩的房间。 */
  idleFor(nowMs) {
    if (this.players.size > 0) return 0;
    return nowMs - this.emptySince;
  }
  get playerCount() {
    return this.players.size;
  }
  get tickCount() {
    return this.tick;
  }
  pump() {
    const now = performance.now();
    if (this.lastPumpAt > 0) pushSample(this.pumpGaps, now - this.lastPumpAt);
    const steps = this.clock.advance((now - this.lastPumpAt) / 1e3);
    this.lastPumpAt = now;
    for (let i = 0; i < steps; i++) this.step();
  }
  // ------------------------------------------------------------ 怪物
  /**
   * 刷怪：巢穴从"每处固定一只"改成**候选点池**。
   *
   * 以前是 for 一遍 nests，一个巢穴一只、种类照关卡写死 —— 打过两把的人一进门
   * 就知道东边走廊里蹲着枪手。现在每个点都从池里抽，位置带 ±9m 抖动、种类按权重
   * 抽（grunt 52% / hound 26% / gunner 22%），总数按本局 modifier 缩放，并且**不刷
   * 在出生点 22m 内**：随机不等于把怪丢在人脸上。
   *
   * id 从 `MONSTER_ID_BASE` 起算，和玩家 id 共用 u16 空间但两段互不重叠：
   * `DeathEvent.killerId` 只有一个字段，各占一套编号就得为"被怪咬死"多造一种事件。
   */
  /** 清空本局所有怪（含 Boss/召唤物），跨局重建时用。 */
  clearMonsters() {
    for (const entity of this.monsters) {
      this.monstersByCollider.delete(entity.collider.handle);
      try {
        this.physics.removeRigidBody(entity.body);
      } catch {
      }
    }
    this.monsters.length = 0;
    this.attackTokens.clear();
    this.bossEntity = null;
    this.bossSpawned = false;
    this.bossDefeated = false;
    this.nextSummonId = BOSS_ID_OFFSET + 1;
  }
  spawnMonsters() {
    const nests = this.level.nests ?? [];
    if (nests.length === 0) return;
    const modifier = getModifier(this.modifier);
    const total = Math.max(3, Math.min(16, Math.round(nests.length * 3 * modifier.monsterScale)));
    for (let i = 0; i < total; i++) {
      const spot = this.rollNestSpot(nests);
      const home = { x: spot.x, y: this.level.groundY, z: spot.z };
      const data = spawnMonster(this.rollNestKind(), MONSTER_ID_BASE + i, home, this.rng);
      this.monsters.push(this.createMonsterEntity(data));
    }
    this.physics.propagateModifiedBodyPositionsToColliders();
  }
  /** 抽一个巢穴点并加抖动，最多试 6 次避开出生点。 */
  rollNestSpot(nests) {
    const spawns = this.level.spawns;
    const half = this.level.boundsHalf - 4;
    let best = { x: nests[0].x, z: nests[0].z };
    for (let attempt = 0; attempt < 6; attempt++) {
      const nest = nests[Math.floor(this.rng() * nests.length)] ?? nests[0];
      const x = Math.max(-half, Math.min(half, nest.x + (this.rng() - 0.5) * 18));
      const z = Math.max(-half, Math.min(half, nest.z + (this.rng() - 0.5) * 18));
      best = { x, z };
      let tooClose = false;
      for (const spawn of spawns) {
        if (Math.hypot(spawn.x - x, spawn.z - z) < 22) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      const bandLow = this.level.groundY + 0.05;
      const bandHigh = this.level.groundY + PLAYER_HALF_HEIGHT * 2 + PLAYER_RADIUS * 2;
      let blocked = false;
      for (const box of this.level.boxes) {
        if (box.noCollide) continue;
        if (box.y + box.hy <= bandLow || box.y - box.hy >= bandHigh) continue;
        if (boxFootprintDistance(box, x, z) < 1.2) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      for (const water4 of this.level.water ?? []) {
        if (waterDistance(water4, x, z) < 0.4) {
          blocked = true;
          break;
        }
      }
      if (!blocked) return best;
    }
    return best;
  }
  /** 种类权重：行尸是基本盘，猎犬逼人换位，枪手负责"不能无视"。 */
  rollNestKind() {
    const roll = this.rng();
    if (roll < 0.52) return "grunt";
    if (roll < 0.78) return "hound";
    return "gunner";
  }
  createMonsterEntity(data) {
    const hurt = monsterHurtbox(data);
    const body = this.physics.createRigidBody(
      RigidBodyDesc3.fixed().setTranslation(hurt.x, hurt.y, hurt.z)
    );
    const collider = this.physics.createCollider(
      ColliderDesc3.capsule(hurt.halfHeight, hurt.radius),
      body
    );
    const entity = {
      data,
      kindCode: KIND_CODES[data.kind],
      body,
      collider,
      // 胶囊实例复用：每 tick 都拿它做一次 shape cast，新建对象会一直喂 GC。
      shape: new Capsule2(hurt.halfHeight, hurt.radius),
      radius: hurt.radius,
      halfHeight: hurt.halfHeight,
      yaw: 0,
      respawnTick: 0,
      stuckTicks: 0,
      detourUntilTick: 0,
      detourSign: 1
    };
    this.monstersByCollider.set(collider.handle, entity);
    return entity;
  }
  stepMonsters() {
    this.senses.length = 0;
    for (const player of this.players.values()) {
      if (!player.alive) continue;
      const feet = player.character.feet;
      this.senses.push({ id: player.id, x: feet.x, z: feet.z, alive: true });
    }
    const fogScale = getModifier(this.modifier).fogScale;
    this.aiInput.senseScale = Math.max(0.55, Math.min(1.15, 1.15 - (fogScale - 1) * 0.35));
    this.aiInput.tick = this.tick;
    for (const [id, expiry] of this.attackTokens) {
      if (expiry <= this.tick) this.attackTokens.delete(id);
    }
    let moved = false;
    for (const entity of this.monsters) {
      const data = entity.data;
      if (data.state === "dead") continue;
      const spec = MONSTER_SPECS[data.kind];
      this.sightX = data.x;
      this.sightY = data.y + spec.height * MONSTER_EYE_RATIO;
      this.sightZ = data.z;
      this.aiInput.canAttack = this.attackTokens.has(data.id) || this.attackTokens.size < MAX_ATTACKERS;
      const result = stepMonster(data, this.aiInput, this.rng);
      if (result.hit !== null || result.shot !== null) {
        this.attackTokens.set(data.id, this.tick + Math.ceil(ATTACK_TOKEN_MS / TICK_MS));
      }
      if (result.aggroed && data.targetId !== 0) {
        const rallyTarget = this.players.get(data.targetId);
        if (rallyTarget && rallyTarget.alive) {
          const feet = rallyTarget.character.feet;
          this.alertMonsters(feet.x, feet.z, RALLY_RADIUS);
        }
      }
      if (isBossKind(data.kind) && data.state !== "special") this.applyBossSteering(entity);
      const dx = data.vx * TICK_DT;
      const dz = data.vz * TICK_DT;
      let blocked = { x: false, z: false };
      if (dx !== 0 || dz !== 0) {
        blocked = this.slideMonster(entity, dx, dz);
        if (blocked.x) data.vx = 0;
        if (blocked.z) data.vz = 0;
        const realX = blocked.x ? 0 : dx;
        const realZ = blocked.z ? 0 : dz;
        if (realX !== 0 || realZ !== 0) entity.yaw = Math.atan2(-realX, -realZ);
        moved = true;
      }
      if (isBossKind(data.kind)) this.trackBossStuck(entity, blocked, dx, dz);
      if (this.snapMonsterGround(entity)) moved = true;
      this.syncMonsterBody(entity);
      if (data.state === "attack" && data.targetId !== 0) {
        const aim = this.players.get(data.targetId);
        if (aim && aim.alive) {
          const fx = aim.character.feet;
          entity.yaw = Math.atan2(-(fx.x - data.x), -(fx.z - data.z));
        }
      }
      if (result.hit) {
        const victim = this.players.get(result.hit.playerId);
        if (victim) {
          const feet = victim.character.feet;
          this.damagePlayerByMonster(
            entity,
            result.hit.playerId,
            result.hit.damage,
            { x: feet.x, y: feet.y + 1, z: feet.z }
          );
        }
      }
      if (result.shot) this.monsterShot(entity, result.shot.playerId);
      if (result.pulse) this.bossPulse(entity, result.pulse);
      if (result.summon) this.summonMonsters(entity, result.summon.kind, result.summon.count);
    }
    if (moved) this.physics.propagateModifiedBodyPositionsToColliders();
  }
  /**
   * 把 (x,z) 处的动静告诉附近还没锁定目标的怪。
   *
   * 不覆盖已锁定目标的怪：正在追人的怪不该被一声枪响叫走。也不叫醒尸体。
   * 噪声只写位置与 tick，由共享 AI 决定转 investigate 还是继续巡逻。
   */
  alertMonsters(x, z, radius) {
    if (radius <= 0) return;
    const r2 = radius * radius;
    for (const entity of this.monsters) {
      const data = entity.data;
      if (data.state === "dead" || data.targetId !== 0) continue;
      const dx = data.x - x;
      const dz = data.z - z;
      if (dx * dx + dz * dz > r2) continue;
      data.noiseX = x;
      data.noiseZ = z;
      data.noiseTick = this.tick;
    }
  }
  /** 枪手的眼睛/枪口位置。见 MONSTER_EYE_RATIO。 */
  monsterEye(entity) {
    const spec = MONSTER_SPECS[entity.data.kind];
    return {
      x: entity.data.x,
      y: entity.data.y + spec.height * MONSTER_EYE_RATIO,
      z: entity.data.z
    };
  }
  /**
   * 枪手此刻能不能看见这个玩家。
   *
   * 只判**静态几何**遮挡：玩家与怪物自己的碰撞体一律不算遮挡物 —— 队友站在
   * 中间不该替人挡枪，怪物之间互相遮挡更会变成一堵看不见的墙。这和 tryFire
   * 里那条 filter 是同一套约定，两边不能各写一套。
   */
  gunnerSees(player) {
    const target = this.players.get(player.id);
    if (!target || !target.alive) return false;
    const eye = target.character.eye;
    const dx = eye.x - this.sightX;
    const dy = eye.y - this.sightY;
    const dz = eye.z - this.sightZ;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-3) return true;
    const blocked = traceShot(this.physics, {
      origin: { x: this.sightX, y: this.sightY, z: this.sightZ },
      dir: { x: dx / dist, y: dy / dist, z: dz / dist },
      maxDistance: dist - 0.12,
      classify: () => null,
      filter: (collider) => this.targetOf(collider) === null
    });
    return !blocked.hit;
  }
  /**
   * 枪手开一枪：散布 → 打墙 → 打胶囊 → 事件 → 扣血。
   *
   * 判定顺序与玩家开火一致（先拿遮挡距离，再比胶囊），但**不做延迟补偿**：
   * 怪物的每一枪都是"现在"打出的，且它瞄的是玩家此刻的位置 —— 给 AI 加
   * 延迟补偿只会让 200ms 延迟的玩家被一段看不见的历史位置打中。
   */
  monsterShot(entity, playerId) {
    const ranged = MONSTER_SPECS[entity.data.kind].ranged;
    if (ranged === void 0) return;
    const eye = this.monsterEye(entity);
    const victim = this.players.get(playerId);
    const aim = victim && victim.alive ? victim.character.eye : null;
    let dir;
    if (aim) {
      dir = vecNormalize({ x: aim.x - eye.x, y: aim.y - eye.y, z: aim.z - eye.z });
    } else {
      dir = { x: -Math.sin(entity.yaw), y: 0, z: -Math.cos(entity.yaw) };
    }
    const angle = this.rng() * Math.PI * 2;
    const spread = Math.sqrt(this.rng()) * Math.tan(ranged.spreadRad);
    const up = Math.abs(dir.y) > 0.95 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const right = vecNormalize(vecCross(dir, up));
    const realUp = vecCross(right, dir);
    dir = vecNormalize(
      vecAdd(
        dir,
        vecAdd(
          vecScale(right, Math.cos(angle) * spread),
          vecScale(realUp, Math.sin(angle) * spread)
        )
      )
    );
    const maxDistance = ranged.falloffFar + 8;
    const wall = traceShot(this.physics, {
      origin: eye,
      dir,
      maxDistance,
      classify: () => null,
      filter: (collider) => this.targetOf(collider) === null
    });
    let distance = wall.hit ? wall.distance : maxDistance;
    let hitDistance = null;
    if (victim && victim.alive) {
      const feet = victim.character.feet;
      const lower = { x: feet.x, y: feet.y + PLAYER_RADIUS, z: feet.z };
      const upper = {
        x: feet.x,
        y: feet.y + PLAYER_RADIUS + PLAYER_HALF_HEIGHT * 2,
        z: feet.z
      };
      const d = rayCapsule(eye, dir, lower, upper, PLAYER_RADIUS);
      if (d !== null && d < distance) {
        hitDistance = d;
        distance = d;
      }
    }
    this.pendingEvents.push({
      kind: EventKind.MonsterShot,
      monsterId: entity.data.id,
      origin: eye,
      dir,
      distance,
      hit: hitDistance !== null
    });
    if (hitDistance === null || !victim) return;
    const over = Math.max(0, hitDistance - ranged.falloffNear);
    const span = Math.max(1e-3, ranged.falloffFar - ranged.falloffNear);
    const falloff = Math.max(ranged.falloffMin, 1 - over / span * (1 - ranged.falloffMin));
    this.damagePlayerByMonster(entity, victim.id, ranged.damage * falloff, {
      x: eye.x + dir.x * hitDistance,
      y: eye.y + dir.y * hitDistance,
      z: eye.z + dir.z * hitDistance
    });
  }
  /**
   * Boss 的范围脉冲：钟声/砸地。
   *
   * 先广播事件（客户端画冲击环），再逐人判距离与遮挡。遮挡用怪物中心到
   * 玩家胸口的一条射线：隔着墙被震掉半管血是玩家无法从画面里读出来的伤害。
   */
  bossPulse(entity, pulse) {
    this.pendingEvents.push({
      kind: EventKind.BossPulse,
      monsterId: entity.data.id,
      x: pulse.x,
      y: pulse.y,
      z: pulse.z,
      radius: pulse.radius
    });
    const origin = { x: pulse.x, y: pulse.y + 1.4, z: pulse.z };
    for (const victim of this.players.values()) {
      if (!victim.alive) continue;
      const feet = victim.character.feet;
      const dx = feet.x - pulse.x;
      const dz = feet.z - pulse.z;
      const distance = Math.hypot(dx, dz);
      if (distance > pulse.radius) continue;
      const chest = { x: feet.x, y: feet.y + 1, z: feet.z };
      const wall = traceShot(this.physics, {
        origin,
        dir: vecNormalize({ x: chest.x - origin.x, y: chest.y - origin.y, z: chest.z - origin.z }),
        maxDistance: Math.max(0.1, distance),
        classify: () => null,
        filter: (collider) => this.targetOf(collider) === null
      });
      if (wall.hit) continue;
      const falloff = Math.max(0.45, 1 - 0.55 * (distance / Math.max(1e-3, pulse.radius)));
      this.damagePlayerByMonster(entity, victim.id, pulse.damage * falloff, {
        x: feet.x,
        y: feet.y + 0.8,
        z: feet.z
      });
    }
  }
  /** Boss 召唤：在它周围 2.4m 的圆上站起来，落点仍然要过一遍地形检查。 */
  summonMonsters(entity, kind, count) {
    if (count <= 0) return;
    const baseAngle = this.rng() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const angle = baseAngle + i / count * Math.PI * 2;
      const x = entity.data.x + Math.cos(angle) * 2.4;
      const z = entity.data.z + Math.sin(angle) * 2.4;
      const data = spawnMonster(
        kind,
        MONSTER_ID_BASE + this.nextSummonId++,
        { x, y: entity.data.y, z },
        this.rng
      );
      this.monsters.push(this.createMonsterEntity(data));
    }
    this.physics.propagateModifiedBodyPositionsToColliders();
    this.broadcastText(`${bossNameOf(entity.data.kind)}\u5439\u54CD\u4E86\u54E8\u5B50 \xB7 \u730E\u72AC\u5E94\u58F0\u800C\u6765`);
  }
  broadcastText(text) {
    for (const player of this.players.values()) this.sendText(player, text);
  }
  /**
   * 怪物扣玩家血：近战与子弹共用这一个入口。
   *
   * 以前近战咬人只减血、不发事件，被打的人既没有受伤方向也没有命中点血花 ——
   * 客户端根本不知道是谁从背后咬的。现在两种伤害都发一条 Hit：attackerId 填
   * 怪物的 id（它和玩家共用一套 id 空间，客户端只拿它做归属判断，不查名字）。
   */
  damagePlayerByMonster(entity, playerId, damage, point) {
    const victim = this.players.get(playerId);
    if (!victim || !victim.alive) return;
    const dmg = Math.round(damage * damageTakenScale(victim.traits) * monsterDamageScale(victim.traits));
    if (dmg <= 0) return;
    victim.health -= dmg;
    this.pendingEvents.push({
      kind: EventKind.Hit,
      attackerId: entity.data.id,
      victimId: victim.id,
      damage: dmg,
      headshot: false,
      point
    });
    if (victim.health <= 0) {
      victim.health = 0;
      this.kill(victim, entity.data.id, false);
    }
  }
  /**
   * 怪物踩到的地面高度。每 tick 从脚上方 1m 向下打一条射线。
   *
   * 只允许 0.45m 的抬升：这是"能上台阶、不能爬墙"的分界。下降不设限
   * （从月台/栈桥走下来应当直接落地），但也不会追随到地面以下的虚空：
   * 射线没打中就不改 y，其余交给关卡边界。
   */
  snapMonsterGround(entity) {
    const data = entity.data;
    const fromY = data.y + 1;
    const ray = new Ray3({ x: data.x, y: fromY, z: data.z }, { x: 0, y: -1, z: 0 });
    const surface = this.physics.castRay(
      ray,
      4,
      true,
      void 0,
      void 0,
      void 0,
      void 0,
      (collider) => !this.byCollider.has(collider.handle) && !this.monstersByCollider.has(collider.handle)
    );
    if (!surface) return false;
    const floor = fromY - surface.timeOfImpact + 0.01;
    if (floor > data.y + 0.45) return false;
    if (Math.abs(floor - data.y) < 1e-3) return false;
    data.y = floor;
    return true;
  }
  /**
   * Boss 绕障：连续撞墙 20 tick（约 0.33s）后，把下一次追击方向旋转 90°，
   * 贴着墙滑出去；40 tick 后恢复直线。左右方向交替，卡在凹角里也能自己出来。
   *
   * 这是"没有寻路"的最低成本补救，不是真正的导航：它只解决门口/箱角这类
   * 单块凸起，解决不了整栋建筑的内外门。那需要导航网格，超出这次改动的范围。
   */
  applyBossSteering(entity) {
    if (this.tick >= entity.detourUntilTick) return;
    const vx = entity.data.vx;
    const vz = entity.data.vz;
    if (vx === 0 && vz === 0) return;
    entity.data.vx = -vz * entity.detourSign;
    entity.data.vz = vx * entity.detourSign;
  }
  trackBossStuck(entity, blocked, dx, dz) {
    const wanted = (dx !== 0 || dz !== 0) && blocked.x && blocked.z;
    if (!wanted) {
      entity.stuckTicks = 0;
      return;
    }
    entity.stuckTicks++;
    if (entity.stuckTicks < 20 || this.tick < entity.detourUntilTick) return;
    entity.stuckTicks = 0;
    entity.detourSign = -entity.detourSign;
    entity.detourUntilTick = this.tick + 40;
  }
  /**
   * 逐轴移动，撞上就归零那一维（和 `Character.step` 撞墙的处理一致）。
   *
   * 用 `castShape` 而不是 `intersectionWithShape`：需要知道"这一小步会不会撞上"，
   * 而在目标位置做重叠检测的话，贴着墙站着会被判成撞、于是永远走不了。
   * `stopAtPenetration` 传 false —— 胶囊底正好贴着地面，传 true 会让起步瞬间
   * 就因为与地面的初始接触被判定成撞墙，怪物原地不动。
   *
   * 水平的低台阶（<=0.45m）先抬高探针再试一次：Boss 的胶囊半径 0.9~1.15m，
   * 不这么做连月台边都上不去，只会贴着台阶原地推。
   */
  slideMonster(entity, dx, dz) {
    return {
      x: dx !== 0 ? !this.moveMonsterAxis(entity, dx, 0) : false,
      z: dz !== 0 ? !this.moveMonsterAxis(entity, 0, dz) : false
    };
  }
  /** 尝试移动一轴；返回 true = 真的移动了。 */
  moveMonsterAxis(entity, dx, dz) {
    const data = entity.data;
    const centerY = data.y + entity.halfHeight + entity.radius;
    const move = { x: dx, y: 0, z: dz };
    const hit = this.physics.castShape(
      { x: data.x, y: centerY, z: data.z },
      IDENTITY_ROTATION,
      move,
      entity.shape,
      0,
      1,
      false,
      void 0,
      void 0,
      entity.collider
    );
    if (!hit) {
      data.x += dx;
      data.z += dz;
      return true;
    }
    const stepUp = 0.45;
    const stepHit = this.physics.castShape(
      { x: data.x, y: centerY + stepUp, z: data.z },
      IDENTITY_ROTATION,
      move,
      entity.shape,
      0,
      1,
      false,
      void 0,
      void 0,
      entity.collider
    );
    if (stepHit) return false;
    data.y += stepUp;
    data.x += dx;
    data.z += dz;
    return true;
  }
  /** 把 AI 给的坐标写到碰撞体上。y 是脚底，胶囊中心要加半高 + 半径。 */
  syncMonsterBody(entity) {
    const data = entity.data;
    entity.body.setTranslation(
      { x: data.x, y: data.y + entity.halfHeight + entity.radius, z: data.z },
      false
    );
  }
  killMonster(entity, killerId) {
    this.attackTokens.delete(entity.data.id);
    const isBoss = isBossKind(entity.data.kind);
    entity.respawnTick = 0;
    entity.collider.setEnabled(false);
    this.pendingEvents.push({
      kind: EventKind.MonsterDeath,
      monsterId: entity.data.id,
      killerId,
      monsterKind: entity.kindCode
    });
    const killer = this.players.get(killerId);
    if (isBoss && killer) {
      this.advanceContract(killer, 1, CONTRACT_BOSS);
    }
    if (isBoss) {
      this.bossDefeated = true;
      for (const player of this.players.values()) {
        this.sendText(player, `${bossNameOf(entity.data.kind)}\u5012\u4E0B \xB7 \u8840\u5DE2\u53EF\u4EE5\u653E\u9010`);
      }
      return;
    }
    if (killer) {
      this.advanceContract(killer, 1, CONTRACT_HUNT);
      killer.carriedValue = Math.min(65535, killer.carriedValue + MONSTER_KILL_REWARD);
      this.sendText(killer, `\u6E05\u527F +$${MONSTER_KILL_REWARD}`);
    }
    const heal = killer === void 0 ? 0 : carrionHeal(killer.traits);
    if (killer !== void 0 && killer.alive && heal > 0) {
      killer.health = Math.min(killer.maxHealth, killer.health + heal);
      this.sendText(killer, `\u98DF\u8150 +${heal}`);
    }
  }
  /**
   * 血巢的 Boss：线索集齐后刷在**血巢质心**。
   *
   * 放在质心而不是另设一个 bossSpawn 点：玩家已经被三条线索引导着算出了这个
   * 位置（光柱也在那），Boss 从"你刚算出来的地方"站起来，比从地图另一头冲过来
   * 更有"你把它挖出来了"的因果感。
   */
  spawnBoss() {
    if (this.bossSpawned) return;
    this.bossSpawned = true;
    const lair = this.match.lairPosition;
    const home = this.findBossSpawn(lair, MONSTER_SPECS[this.bossKind].radius);
    const data = spawnMonster(this.bossKind, MONSTER_ID_BASE + BOSS_ID_OFFSET, home, this.rng);
    const entity = this.createMonsterEntity(data);
    this.monsters.push(entity);
    this.bossEntity = entity;
    this.physics.propagateModifiedBodyPositionsToColliders();
    const name = bossNameOf(this.bossKind);
    for (const player of this.players.values()) this.sendText(player, `\u8840\u5DE2\u82CF\u9192 \xB7 ${name}\u51FA\u7B3C`);
    this.snapMonsterGround(entity);
    this.syncMonsterBody(entity);
  }
  /**
   * 给 Boss 找一块能站的地面。
   *
   * 从质心开始按 2m 一圈向外找：射线取地面高度，再查"站在这个高度上会不会
   * 撞到墙"。只拒绝与 Boss 躯干相交的盒子（台面本身不算障碍），因此月台、
   * 石阶顶面仍然可以站。找不到就退回质心 —— 至少不会因为搜索失败而不刷 Boss。
   */
  findBossSpawn(lair, radius) {
    const spec = MONSTER_SPECS[this.bossKind];
    const candidates = [lair];
    for (let ring = 1; ring <= 4; ring++) {
      const d = ring * 2;
      for (let i = 0; i < 12; i++) {
        const a = i / 12 * Math.PI * 2;
        candidates.push({ x: lair.x + Math.cos(a) * d, z: lair.z + Math.sin(a) * d });
      }
    }
    for (const c of candidates) {
      if (Math.abs(c.x) > this.level.boundsHalf - radius || Math.abs(c.z) > this.level.boundsHalf - radius) {
        continue;
      }
      const floor = this.floorAt(c.x, c.z);
      const low = floor + 0.15;
      const high = floor + spec.height * 0.82;
      let blocked = false;
      for (const box of this.level.boxes) {
        if (box.noCollide) continue;
        const top = box.y + box.hy;
        const bottom = box.y - box.hy;
        if (top <= low || bottom >= high) continue;
        if (boxFootprintDistance(box, c.x, c.z) < radius + 0.25) {
          blocked = true;
          break;
        }
      }
      if (!blocked) return { x: c.x, y: floor, z: c.z };
    }
    return { x: lair.x, y: this.level.groundY, z: lair.z };
  }
  /** 从上方打一条垂直射线取地面；没有实体地面就用关卡的地面高度。 */
  floorAt(x, z) {
    const fromY = this.level.groundY + 4;
    const ray = new Ray3({ x, y: fromY, z }, { x: 0, y: -1, z: 0 });
    const surface = this.physics.castRay(
      ray,
      14,
      true,
      void 0,
      void 0,
      void 0,
      void 0,
      (collider) => !this.byCollider.has(collider.handle) && !this.monstersByCollider.has(collider.handle)
    );
    return surface ? fromY - surface.timeOfImpact + 0.02 : this.level.groundY;
  }
  /** 一局结束、匹配重置时把 Boss 清场：下一局是新一轮的线索。 */
  despawnBoss() {
    const entity = this.bossEntity;
    this.bossEntity = null;
    this.bossSpawned = false;
    this.bossDefeated = false;
    this.nextSummonId = BOSS_ID_OFFSET + 1;
    if (entity === null) return;
    const index = this.monsters.indexOf(entity);
    if (index >= 0) this.monsters.splice(index, 1);
    this.monstersByCollider.delete(entity.collider.handle);
    this.physics.removeRigidBody(entity.body);
  }
  /** 射线打中的碰撞体属于谁。死掉的不算目标 —— 尸体不挡子弹这条对怪也一样。 */
  targetOf(collider) {
    const player = this.byCollider.get(collider.handle);
    if (player) return player.alive ? { kind: "player", player } : null;
    const monster = this.monstersByCollider.get(collider.handle);
    if (monster && monster.data.state !== "dead") return { kind: "monster", monster };
    return null;
  }
  // ------------------------------------------------------------ 玩家进出
  /**
   * 把一条新连接接到已有角色上（断线重连 / 半开连接接管）。
   *
   * 两种情况都会走到这里：
   *  - 断线保留期内同一账号回来（`detachedAt > 0`）；
   *  - 旧 socket 还没被网络层关掉，新连接已经带着同一账号进来。旧实现只在
   *    第一种情况接管，第二种会新建一个角色，旧角色则留在世界里继续接收
   *    快照 —— 玩家看到的就是"本体在原地、控制者灵魂出窍"的幽灵人。
   *
   * 无论是哪一种，**会话级的输入状态都必须从零开始**：新客户端的 seq 从 1
   * 计数，而旧会话可能已经几千。ackSeq 不清零的话，新会话的每一个输入都会
   * 被 receiveInput 当成"重发的旧包"丢掉 —— 客户端预测仍然能走（灵魂出窍），
   * 但服务端的身体不动、打不中、别人也看不到你在哪。
   */
  resumePlayer(existing, socket, nickname, partyId = "") {
    const stale = existing.socket;
    existing.socket = socket;
    existing.detachedAt = 0;
    existing.nickname = nickname;
    existing.partyId = partyId.slice(0, 24);
    existing.queue.length = 0;
    existing.ackSeq = 0;
    existing.ackedTick = 0;
    existing.lastSnapshotTick = 0;
    existing.lastSnapshotSentAt = 0;
    existing.snapshotSentAt.clear();
    existing.rttMs = 0;
    existing.inputBudget = MAX_INPUTS_PER_SECOND;
    existing.inputBudgetTick = this.tick;
    existing.lastInput = { ...existing.lastInput, forward: 0, right: 0, buttons: 0 };
    existing.interact = false;
    existing.prevInteract = false;
    existing.heal = false;
    existing.ads = false;
    existing.heavyHeld = false;
    existing.reviveTargetId = 0;
    existing.reviveMs = 0;
    existing.searchMs = 0;
    existing.searchSpotId = -1;
    existing.searchAnchor = null;
    existing.healMs = 0;
    existing.healAnchor = null;
    if (!existing.alive) this.respawn(existing);
    existing.lastLoot = null;
    this.lastObjective = null;
    this.emptySince = 0;
    if (stale !== socket && stale.readyState === 1) {
      try {
        stale.close(4002, "\u8BE5\u89D2\u8272\u5DF2\u5728\u65B0\u7684\u8FDE\u63A5\u4E2D\u7EE7\u7EED\u6E38\u620F");
      } catch {
      }
    }
    this.broadcastNames();
  }
  /**
   * 全量昵称名单：加入 / 离开 / 改名时广播。
   *
   * 只在 roster 变化时发，不跟 20Hz 快照。客户端拿它替换「猎人 #id」，
   * 击杀播报、队友列表、房间列表都读同一份名字。
   */
  broadcastNames() {
    if (this.players.size === 0) return;
    const entries = [];
    for (const player of this.players.values()) entries.push({ id: player.id, name: player.nickname });
    const buffer = encodeNames(entries);
    for (const player of this.players.values()) this.send(player, buffer);
  }
  /**
   * 这条连接是否仍是该角色的当前会话。
   *
   * 重连接管后，旧连接可能还有几个包在路上。它们绝不能进入同一个输入队列：
   * 旧 seq 会把 ackSeq 推高，新会话的输入随后全部被当成重复包丢掉。
   */
  ownsPlayer(playerId, socket) {
    return this.players.get(playerId)?.socket === socket;
  }
  addPlayer(socket, nickname, userId = "", partyId = "", profileId = userId) {
    if (userId !== "") {
      for (const existing of this.players.values()) {
        if (existing.userId !== userId) continue;
        this.resumePlayer(existing, socket, nickname, partyId);
        return { id: existing.id, spawn: existing.character.feet, resumed: true };
      }
    }
    if (this.players.size >= MAX_PLAYERS) return null;
    const spawnEntry = this.pickSpawnEntry();
    const spawn = spawnEntry.spawn;
    const player = {
      id: this.nextPlayerId++,
      nickname,
      socket,
      userId,
      profileId,
      detachedAt: 0,
      character: new Character(this.physics, spawn),
      yaw: 0,
      pitch: 0,
      lastInput: {
        seq: 0,
        dtMs: TICK_MS,
        forward: 0,
        right: 0,
        yaw: 0,
        pitch: 0,
        buttons: 0
      },
      health: MAX_HEALTH,
      alive: true,
      respawnTick: 0,
      ads: false,
      reloading: false,
      reloadDoneTick: 0,
      heavyHeld: false,
      heavyUntilTick: 0,
      loadout: createLoadout(DEFAULT_WEAPON_ID),
      ackSeq: 0,
      ackedTick: 0,
      lastSnapshotTick: 0,
      lastSnapshotSentAt: 0,
      snapshotSentAt: /* @__PURE__ */ new Map(),
      rttMs: 0,
      queue: [],
      inputBudget: MAX_INPUTS_PER_SECOND,
      inputBudgetTick: 0,
      shotCounter: 0,
      carriedValue: 0,
      // 出生背包 = 空背包 + 出生绷带（重生/换局也走 newInventory）。
      inventory: this.newInventory(),
      lastInventory: null,
      searchSpotId: -1,
      searchMs: 0,
      searchAnchor: null,
      nearSpotId: -1,
      interact: false,
      prevInteract: false,
      nearDoorId: -1,
      traits: 0,
      maxHealth: MAX_HEALTH,
      heal: false,
      healMs: 0,
      healAnchor: null,
      lastLoot: null,
      team: 0,
      squad: 0,
      teamLocked: false,
      partyId: partyId.slice(0, 24),
      teamSlot: 0,
      spawnIndex: spawnEntry.index,
      downed: false,
      bleedDoneTick: 0,
      reviveTargetId: 0,
      reviveMs: 0,
      extrasApplied: false,
      contract: CONTRACT_NONE,
      contractProgress: 0,
      contractDone: false,
      extracted: false,
      extractedAtTick: 0,
      extractIndex: -1,
      extractProgress: 0,
      settled: false,
      killRewarded: false
    };
    const prep = this.onRaidStart?.(player.profileId) ?? null;
    if (prep) {
      player.inventory = {
        pockets: player.inventory.pockets,
        backpack: { ...prep, cols: player.inventory.backpack.cols, rows: player.inventory.backpack.rows }
      };
    }
    this.players.set(player.id, player);
    this.byCollider.set(player.character.collider.handle, player);
    this.physics.step();
    this.emptySince = 0;
    if (partyId) this.assignTeam(player);
    this.broadcastNames();
    this.publishInventory(player);
    return { id: player.id, spawn: { ...player.character.feet }, resumed: false };
  }
  removePlayer(playerId, socket) {
    const player = this.players.get(playerId);
    if (!player) return;
    if (socket !== void 0 && player.socket !== socket) return;
    this.byCollider.delete(player.character.collider.handle);
    this.physics.removeCharacterController(player.character.controller);
    this.physics.removeRigidBody(player.character.body);
    this.players.delete(playerId);
    if (this.players.size === 0) {
      this.emptySince = Date.now();
      this.stop();
      this.onEmpty?.(this.id);
    }
    this.broadcastNames();
  }
  /**
   * 异常断开：不立刻删角色，保留 DISCONNECT_GRACE_MS 等待同一账号回来。
   *
   * 保留期间清空输入队列并松开所有按键，否则掉线那一刻按住的 W/左键会让角色
   * 继续跑、继续开枪。角色仍留在物理世界里，可能被怪/别人打死 —— 这是合理的，
   * 掉线不是无敌。
   */
  detachPlayer(playerId, socket) {
    const player = this.players.get(playerId);
    if (!player) return;
    if (socket !== void 0 && player.socket !== socket) return;
    player.detachedAt = Date.now();
    player.queue.length = 0;
    player.lastInput = { ...player.lastInput, forward: 0, right: 0, buttons: 0 };
    player.interact = false;
    player.heal = false;
    player.ads = false;
  }
  /**
   * 收到切槽请求。
   *
   * 换弹中允许切枪，并且**直接打断换弹**：玩家按 2/3/1 就是"我现在不想
   * 换了"。旧实现静默拒绝，客户端却已经本地切了，快照再把人拉回去 ——
   * 表现就是"换弹时切不动枪"。打断即放弃这次装填，不补弹。
   */
  receiveSwitchSlot(playerId, slot) {
    const player = this.players.get(playerId);
    if (!player || !player.alive) return;
    const accepted = requestSwitch(player.loadout, slot, this.tick, switchScale(player.traits));
    if (!accepted) return;
    if (player.reloading) {
      player.reloading = false;
      player.reloadDoneTick = 0;
    }
    this.abortHeal(player);
  }
  /**
   * 这次 Loadout 是否真的会发放随身补给。
   *
   * 服务端在扣款/消耗档案里的 extras 之前先问这一句：开过枪或已经发过补给
   * 的玩家不会再发一次，不能让他重发配装包白嫖。
   */
  canLoadExtras(playerId) {
    const player = this.players.get(playerId);
    return !!player && player.loadout.lastFireTick <= 0 && !player.extrasApplied;
  }
  /**
   * 收到玩家的主武器选择。
   *
   * 只在"还没开过枪"时接受：打到一半换成狙击枪，等于白送一次满弹配装 ——
   * `lastFireTick` 恰好就是这个事实（createLoadout 把它设成 -1e9，第一次
   * 真正开火之后才变成当前 tick）。重生时 resetLoadout 会把它还原，所以
   * 死了之后仍然可以在菜单外重新挑，只是那一局已经打出去的枪作数。
   */
  receiveLoadout(playerId, weaponId, traits = 0, contract = 0, extras = 0, attachment = 0, squad = 0, partyId = "", build) {
    const player = this.players.get(playerId);
    if (!player) return;
    if (player.loadout.lastFireTick > 0) {
      const unchanged = weaponId === player.loadout.primaryId && clampAttachment(attachment) === player.loadout.attachment;
      if (!unchanged) this.sendText(player, "\u5DF2\u7ECF\u5F00\u8FC7\u67AA \xB7 \u914D\u88C5\u9501\u5B9A");
      return;
    }
    player.traits = clampTraitLevels(traits);
    const wasFull = player.health >= player.maxHealth;
    player.maxHealth = MAX_HEALTH + maxHealthBonus(player.traits);
    player.health = wasFull ? player.maxHealth : Math.min(player.health, player.maxHealth);
    if (!player.extrasApplied) {
      player.extrasApplied = true;
      if ((extras & 1) !== 0) {
        this.giveItem(player, "medkit_small", 2);
        this.sendText(player, "\u968F\u8EAB\u8865\u7ED9\uFF1A\u7EF7\u5E26 +2");
      }
      if ((extras & 2) !== 0) {
        const spec = heldWeapon(player.loadout);
        player.loadout.reserveBySlot[0] = (player.loadout.reserveBySlot[0] ?? 0) + (spec.kind === "knife" ? 0 : spec.magazine);
        this.sendText(player, "\u968F\u8EAB\u8865\u7ED9\uFF1A\u5907\u5F39 +1 \u5323");
      }
    }
    const nextContract = clampContract(contract);
    if (nextContract !== player.contract) {
      player.contract = nextContract;
      player.contractProgress = 0;
      player.contractDone = false;
      const spec = contractOf(nextContract);
      if (spec.target > 0) this.sendText(player, `\u5408\u540C\u300C${spec.name}\u300D\xB7 ${spec.desc}\uFF08\u5956\u52B1 ${spec.reward}\uFF09`);
    }
    if (!player.teamLocked) {
      player.squad = squad > 0 ? 1 : 0;
      player.partyId = partyId.slice(0, 24);
      this.assignTeam(player);
      player.teamLocked = true;
    }
    const primary = isPrimaryChoice(weaponId) ? weaponId : DEFAULT_WEAPON_ID;
    const attach = clampAttachment(attachment);
    const nextBuild = sanitizeBuild(primary, build?.slots);
    const sameBuild = nextBuild.weaponId === player.loadout.build.weaponId && ["sight", "muzzle", "magazine", "stock"].every(
      (slot) => (nextBuild.slots[slot] ?? 0) === (player.loadout.build.slots[slot] ?? 0)
    );
    if (primary === player.loadout.primaryId && attach === player.loadout.attachment && sameBuild) return;
    player.loadout = createLoadout(primary, attach, nextBuild);
    player.reloading = false;
  }
  /** 收到一个输入包。只入队，真正的模拟在 tick 里做。 */
  receiveInput(playerId, inputs, ackedTick) {
    const player = this.players.get(playerId);
    if (!player) return;
    const maxSent = player.lastSnapshotTick > 0 ? player.lastSnapshotTick : this.tick;
    player.ackedTick = Math.max(0, Math.min(ackedTick, maxSent));
    const sentAt = player.snapshotSentAt.get(player.ackedTick) ?? player.lastSnapshotSentAt;
    if (sentAt > 0) {
      const sample = Math.max(0, Math.min(500, performance.now() - sentAt));
      player.rttMs = player.rttMs === 0 ? sample : player.rttMs * 0.8 + sample * 0.2;
    }
    if (this.tick - player.inputBudgetTick >= TICK_RATE) {
      player.inputBudgetTick = this.tick;
      player.inputBudget = MAX_INPUTS_PER_SECOND;
    }
    for (const input of inputs) {
      if (input.seq <= player.ackSeq) continue;
      if (player.inputBudget <= 0) break;
      player.inputBudget--;
      player.queue.push(input);
    }
    if (player.queue.length > MAX_INPUTS_PER_TICK * 2) {
      player.queue.splice(0, player.queue.length - MAX_INPUTS_PER_TICK);
    }
  }
  // ------------------------------------------------------------ tick
  /**
   * 前进恰好一个 tick：按注册顺序跑完九个固定步阶段。
   *
   * 这里不读时钟 —— 一个 tick 就是一个 tick，"真实时间够不够"是 pump 的事。
   * 测试直接调它推进，所以它可以被跑得比墙钟快得多。
   */
  recordStepCost(ms) {
    pushSample(this.stepTimes, ms);
  }
  recordPhaseCost(id, ms) {
    let list = this.phaseTimes.get(id);
    if (!list) {
      list = [];
      this.phaseTimes.set(id, list);
    }
    pushSample(list, ms);
  }
  /**
   * 服务端自检读数（`/api/game/diag`）。
   *
   * 采样窗口是最近 240 个 tick（4 秒），足够覆盖一次 GC 停顿或一次同步写盘，
   * 又不会把一小时前的异常永远留在 p99 里。
   */
  diagnostics() {
    const phases = {};
    for (const [id, list] of this.phaseTimes) phases[id] = sampleStats(list);
    return {
      id: this.id,
      tick: this.tick,
      players: this.players.size,
      monsters: this.monsters.length,
      step: sampleStats(this.stepTimes),
      pumpGap: sampleStats(this.pumpGaps),
      phases,
      phaseErrors: [...this.phaseErrors]
    };
  }
  step() {
    const phases = this.phases.with("fixedUpdate");
    const stepStartedAt = performance.now();
    for (let i = 0; i < phases.length; i++) {
      const phase = phases[i];
      const startedAt = performance.now();
      try {
        phase.system.fixedUpdate?.(TICK_DT, this.ctx);
      } catch (error) {
        if (!this.phaseErrors.has(phase.id)) {
          this.phaseErrors.add(phase.id);
          console.error(`[world ${this.id}] phase ${phase.id} failed`, error);
        }
      }
      this.recordPhaseCost(phase.id, performance.now() - startedAt);
    }
    this.recordStepCost(performance.now() - stepStartedAt);
  }
  /** 阶段 1：tick 计数、尸体过期、断线超时。 */
  beginTick() {
    this.tick++;
    if (this.tick % 3 === 0) this.refreshInterest();
    if (this.bodyCaches.length > 0) {
      this.bodyCaches = this.bodyCaches.filter((cache) => cache.expiresTick > this.tick);
    }
    if (this.tick % 30 === 0) {
      const now = Date.now();
      for (const player of this.players.values()) {
        if (player.detachedAt > 0 && now - player.detachedAt >= DISCONNECT_GRACE_MS) {
          this.removePlayer(player.id);
        }
      }
    }
    if (this.tick % 30 === 0) {
      const gone = [];
      for (const player of this.players.values()) {
        if (player.extracted && this.tick - player.extractedAtTick > 300) gone.push(player.id);
      }
      for (const id of gone) this.removePlayer(id);
    }
  }
  /**
   * 阶段 3：消费玩家输入与复活。
   *
   * 排在怪物之后：这样同一 tick 里玩家的射线看到的是本 tick 的怪，反过来会
   * 永远差一 tick，表现为"明明擦着边打过去却判定命中"。
   */
  stepInputs() {
    for (const player of this.players.values()) {
      if (player.extracted) continue;
      if (!player.alive) {
        if (this.tick >= player.respawnTick) this.respawn(player);
        continue;
      }
      const burst = player.queue.length >= MAX_INPUTS_PER_TICK;
      if (burst) {
        let consumed = 0;
        let latest = null;
        let pressed = 0;
        while (player.queue.length > 0 && consumed < MAX_INPUTS_PER_TICK) {
          const input = player.queue.shift();
          consumed++;
          pressed |= input.buttons & (Buttons.Fire | Buttons.Reload | Buttons.Jump | Buttons.Interact | Buttons.Heal | Buttons.Ads | Buttons.Crouch);
          player.ackSeq = input.seq;
          latest = input;
        }
        if (latest !== null) {
          this.applyInput(player, { ...latest, buttons: latest.buttons | pressed });
        } else {
          this.characterStep(player, player.lastInput);
        }
      } else if (player.queue.length > 0) {
        const input = player.queue.shift();
        player.ackSeq = input.seq;
        this.applyInput(player, input);
      } else {
        this.characterStep(player, player.lastInput);
      }
      this.tickTimers(player);
    }
  }
  /** 打掉一个巢穴：碰撞体失效、位图更新、射手拿赏金。 */
  destroyNest(index, shooter) {
    this.nestDestroyed[index] = true;
    this.nestColliders[index]?.setEnabled(false);
    let mask = 0;
    for (let i = 0; i < this.nestDestroyed.length; i++) if (this.nestDestroyed[i]) mask |= 1 << i;
    this.match.state.nestsMask = mask & 255;
    shooter.carriedValue = Math.min(65535, shooter.carriedValue + 50);
    this.sendText(shooter, "\u5DE2\u7A74\u88AB\u6467\u6BC1 +$50 \xB7 \u8840\u6708\u4F1A\u5C11\u5237\u4E00\u53EA");
  }
  /** 打灭一盏油灯：灯头碰撞体失效，位图更新，射手得到一句反馈。 */
  breakLamp(index, shooter) {
    this.lampLit[index] = false;
    this.lampColliders[index]?.setEnabled(false);
    let mask = 0;
    for (let i = 0; i < this.lampLit.length; i++) if (this.lampLit[i]) mask |= 1 << i;
    this.match.state.lightsMask = mask & 255;
    const name = this.level.lamps?.[index]?.name ?? "\u6CB9\u706F";
    this.sendText(shooter, `${name}\u88AB\u6253\u706D\u4E86`);
  }
  /**
   * 编队：partyId 优先，其次双人 squad 的相邻配对，单人各自一队。
   *
   * 同 partyId 的两人无视入场顺序与中间夹进来的路人，强制同队；队伍
   * 出生点锚定首个队员抽到的 spawn 下标，第二个队员入场时直接落到同一
   * 出生区（左右各偏 0.9m）。重生也读同一个锚点。
   */
  assignTeam(player) {
    if (player.partyId) {
      if (player.team > 0 && player.team < 1e3) {
        this.joinTeam(player, player.team);
        return;
      }
      let team = 0;
      for (const other of this.players.values()) {
        if (other.id === player.id || other.partyId !== player.partyId) continue;
        if (other.team > 0 && other.team < 1e3) {
          team = other.team;
          break;
        }
      }
      if (!team) {
        const used2 = /* @__PURE__ */ new Set();
        for (const other of this.players.values()) {
          if (other.team > 0 && other.team < 1e3) used2.add(other.team);
        }
        team = 1;
        while (used2.has(team) && team < 200) team++;
      }
      const members = [...this.players.values()].filter(
        (other) => other.id !== player.id && other.team === team
      );
      if (members.length >= 2) {
        player.team = 1e3 + player.id;
        return;
      }
      this.joinTeam(player, team);
      return;
    }
    if (player.squad === 0) {
      player.team = 1e3 + player.id;
      return;
    }
    const counts = /* @__PURE__ */ new Map();
    for (const other of this.players.values()) {
      if (other.id === player.id || other.squad === 0 || other.partyId) continue;
      if (other.team <= 0 || other.team >= 1e3) continue;
      counts.set(other.team, (counts.get(other.team) ?? 0) + 1);
    }
    for (const [team, n] of counts) {
      if (n < 2) {
        this.joinTeam(player, team);
        return;
      }
    }
    const used = /* @__PURE__ */ new Set();
    for (const other of this.players.values()) {
      if (other.team > 0 && other.team < 1e3) used.add(other.team);
    }
    let next = 1;
    for (const team of counts.keys()) next = Math.max(next, team + 1);
    while (used.has(next) && next < 200) next++;
    this.joinTeam(player, next);
  }
  /** 把玩家放进 team，并保证同队共享出生点。重复调用保持原槽位。 */
  joinTeam(player, team) {
    const sameTeam = player.team === team;
    player.team = team;
    if (!sameTeam) {
      let slot = 0;
      for (const other of this.players.values()) {
        if (other.id === player.id || other.team !== team) continue;
        slot++;
      }
      player.teamSlot = Math.min(1, slot);
    }
    if (!sameTeam) {
      if (!this.teamSpawnIndex.has(team)) {
        this.teamSpawnIndex.set(team, player.spawnIndex);
      }
      const spawn = this.teamSpawn(team, player.teamSlot);
      if (spawn) player.character.teleport(spawn);
    }
  }
  hasLivingTeammate(victim) {
    if (victim.team <= 0 || victim.team >= 1e3) return false;
    for (const other of this.players.values()) {
      if (other.id === victim.id || !other.alive || other.downed) continue;
      if (other.team === victim.team) return true;
    }
    return false;
  }
  /** 致命伤但还有队友：倒地 30 秒，等救援。 */
  enterDowned(victim) {
    victim.downed = true;
    victim.health = 1;
    victim.bleedDoneTick = this.tick + Math.ceil(DOWNED_BLEED_MS / TICK_MS);
    victim.reloading = false;
    victim.ads = false;
    victim.heavyHeld = false;
    this.sendText(victim, "\u4F60\u5012\u4E0B\u4E86 \xB7 \u7B49\u5F85\u961F\u53CB\u6551\u63F4\uFF0830 \u79D2\uFF09");
    for (const other of this.players.values()) {
      if (other.team === victim.team && other.id !== victim.id && other.alive) {
        this.sendText(other, "\u961F\u53CB\u5012\u4E0B\u4E86 \xB7 \u9760\u8FD1\u6309\u4F4F E \u6551\u63F4");
      }
    }
  }
  /** 按住 E 救起附近的倒地队友。 */
  stepRevive(player) {
    if (!player.alive || player.downed || !player.interact) {
      player.reviveTargetId = 0;
      player.reviveMs = 0;
      return;
    }
    const feet = player.character.feet;
    let best = null;
    let bestDist = REVIVE_RADIUS;
    for (const other of this.players.values()) {
      if (other.id === player.id || !other.alive || !other.downed) continue;
      if (player.team <= 0 || player.team !== other.team) continue;
      const otherFeet = other.character.feet;
      const d = Math.hypot(otherFeet.x - feet.x, otherFeet.z - feet.z);
      if (d < bestDist) {
        bestDist = d;
        best = other;
      }
    }
    if (!best) {
      player.reviveTargetId = 0;
      player.reviveMs = 0;
      return;
    }
    if (player.reviveTargetId !== best.id) {
      player.reviveTargetId = best.id;
      player.reviveMs = 0;
    }
    player.reviveMs += TICK_MS;
    if (player.reviveMs >= REVIVE_MS) {
      best.downed = false;
      best.bleedDoneTick = 0;
      best.health = Math.max(40, Math.round(best.maxHealth * REVIVE_HEALTH_FRACTION));
      player.reviveTargetId = 0;
      player.reviveMs = 0;
      this.sendText(player, "\u6551\u63F4\u5B8C\u6210");
      this.sendText(best, "\u4F60\u88AB\u961F\u53CB\u6551\u8D77");
    }
  }
  /**
   * 捕兽夹：踩中一次扣血并弹开。
   *
   * 触发半径 0.75m（夹子半径约 0.5m + 玩家半径），只检查活人；弹开状态
   * 随目标包下发，客户端据此把夹齿从"立着"切到"摊开"。
   */
  stepTraps(player) {
    if (!player.alive) return;
    const traps = this.level.traps ?? [];
    if (traps.length === 0) return;
    const feet = player.character.feet;
    for (let i = 0; i < traps.length; i++) {
      if (this.trapSprung[i]) continue;
      const trap = traps[i];
      if (Math.hypot(trap.x - feet.x, trap.z - feet.z) > 0.75) continue;
      this.trapSprung[i] = true;
      let mask = 0;
      for (let k = 0; k < this.trapSprung.length; k++) if (this.trapSprung[k]) mask |= 1 << k;
      this.match.state.trapsMask = mask & 255;
      const taken = Math.max(1, Math.round(35 * damageTakenScale(player.traits)));
      player.health -= taken;
      this.pendingEvents.push({
        kind: EventKind.Hit,
        // 0：陷阱不属于任何玩家，客户端只放受伤反馈，不会给击杀奖励。
        attackerId: 0,
        victimId: player.id,
        damage: taken,
        headshot: false,
        point: { x: trap.x, y: feet.y + 0.4, z: trap.z }
      });
      this.sendText(player, "\u8E29\u4E2D\u4E86\u6355\u517D\u5939");
      if (player.health <= 0) this.kill(player, 0, false);
      break;
    }
  }
  /**
   * 门的开关。交互键是**边沿触发**：按住 E 只开一次，不会在门口来回抽。
   * 开门 = 禁用门的碰撞体；客户端预测用同一张世界的同一批碰撞体（见
   * shared/src/worldbuild.ts 的 setDoorOpen），预测不会跑偏。
   */
  stepDoors(player) {
    if (player.downed) return;
    const doors = this.level.doors ?? [];
    let best = -1;
    let bestDist = 2.6;
    const feet = player.character.feet;
    for (let i = 0; i < doors.length; i++) {
      const door = doors[i];
      const dist = Math.hypot(door.x - feet.x, door.z - feet.z);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    player.nearDoorId = best;
    const pressed = player.interact && !player.prevInteract;
    player.prevInteract = player.interact;
    if (!pressed || best < 0 || !player.alive) return;
    this.doorOpen[best] = !this.doorOpen[best];
    setDoorOpen(this.physics, best, this.doorOpen[best]);
    let mask = 0;
    for (let i = 0; i < this.doorOpen.length; i++) if (this.doorOpen[i]) mask |= 1 << i;
    this.match.state.doorsMask = mask & 255;
    const name = doors[best].name ?? "\u95E8";
    this.sendText(player, this.doorOpen[best] ? `${name}\u6253\u5F00\u4E86` : `${name}\u5173\u4E0A\u4E86`);
    player.interact = false;
  }
  /** 阶段 5：搜刮与包扎进度。都用物理推进后的落点算，理由见各自动机。 */
  stepInteractions() {
    for (const player of this.players.values()) {
      this.stepRevive(player);
      if (player.reviveTargetId === 0) {
        this.stepDoors(player);
        this.stepSearch(player);
      }
      this.stepTraps(player);
    }
    for (const player of this.players.values()) if (player.heal) this.stepHeal(player);
  }
  /** 阶段 7：目标状态机推进 + 上一局收尾清理。 */
  stepMatch() {
    this.match.step();
    if (!this.escapeCredited && this.match.state.outcome === "escaped") {
      this.escapeCredited = true;
      const carrier = this.players.get(this.match.state.bountyCarrier);
      if (carrier) this.advanceContract(carrier, 1, CONTRACT_EXTRACT);
    }
    const matchPhase = this.match.state.phase;
    if (this.lastMatchPhase === "over" && matchPhase === "hunt") {
      this.matchSettled = false;
      this.phaseErrors.clear();
      this.bodyCaches.length = 0;
      this.pendingEvents.length = 0;
      this.lastObjective = null;
      this.modifier = rollModifier(this.rng, this.timeBand);
      this.lootSeed = Math.floor(this.rng() * 2147483647);
      this.match.state.modifier = this.modifier;
      this.clearMonsters();
      this.spawnMonsters();
      this.nextBodyId = -2;
      this.searchedSpots.clear();
      this.spots = [...this.level.searchSpots ?? []];
      this.doorOpen = (this.level.doors ?? []).map(() => false);
      for (let i = 0; i < this.doorOpen.length; i++) setDoorOpen(this.physics, i, false);
      this.match.state.doorsMask = 0;
      this.trapSprung = (this.level.traps ?? []).map(() => false);
      this.match.state.trapsMask = 0;
      this.lampLit = (this.level.lamps ?? []).map(() => true);
      for (const collider of this.lampColliders) collider.setEnabled(true);
      this.nestDestroyed = (this.level.nests ?? []).slice(0, 8).map(() => false);
      for (const collider of this.nestColliders) collider.setEnabled(true);
      this.match.state.nestsMask = 0;
      this.match.state.lightsMask = this.lampLit.length >= 8 ? 255 : (1 << this.lampLit.length) - 1;
      this.supplySpawned = false;
      this.bloodMoonSpawned = false;
      this.escapeCredited = false;
      for (const player of this.players.values()) {
        player.carriedValue = 0;
        player.inventory = this.newInventory();
        player.lastLoot = null;
        player.lastInventory = null;
        this.abortSearch(player);
        this.abortHeal(player);
        player.health = player.maxHealth;
        player.downed = false;
        player.bleedDoneTick = 0;
        player.reviveTargetId = 0;
        player.reviveMs = 0;
        player.reloading = false;
        player.ads = false;
        resetLoadout(player.loadout);
        player.teamLocked = false;
        player.respawnTick = 0;
        player.extracted = false;
        player.extractedAtTick = 0;
        player.extractIndex = -1;
        player.extractProgress = 0;
        player.settled = false;
        player.killRewarded = false;
        player.extrasApplied = false;
        player.loadout.lastFireTick = -1e9;
        player.contract = CONTRACT_NONE;
        player.contractProgress = 0;
        player.contractDone = false;
        if (!player.alive) {
          this.respawn(player);
        } else {
          player.character.teleport(this.spawnForPlayer(player));
        }
      }
    }
    this.lastMatchPhase = matchPhase;
  }
  /**
   * 个人撤离：任何活着、未倒地的非携带者站在撤离点里读满 20 秒，就能带着
   * 自己的战利品离场；携带者的撤离由 MatchDriver 统一推进并结束整局。
   *
   * 为什么放在 World 而不是 MatchDriver：MatchDriver 的状态是**全场共享**的
   * 一份（线索/放逐/赏金），而“我走了、队友还在打”是每人一份的状态。把它
   * 塞进全局状态会让 HUD 不知道进度条该画谁的。
   */
  stepPersonalExtract() {
    if (this.match.state.phase === "over") return;
    const extracts = this.level.extracts ?? [];
    if (extracts.length === 0) return;
    for (const player of this.players.values()) {
      if (player.extracted || !player.alive) continue;
      if (player.downed || player.id === this.match.state.bountyCarrier) {
        player.extractIndex = -1;
        player.extractProgress = 0;
        continue;
      }
      let bestIndex = -1;
      let bestDistance = EXTRACT_RADIUS * EXTRACT_RADIUS;
      for (let i = 0; i < extracts.length; i++) {
        const extract = extracts[i];
        const dx = player.character.feet.x - extract.x;
        const dz = player.character.feet.z - extract.z;
        const distance = dx * dx + dz * dz;
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = i;
        }
      }
      if (bestIndex < 0) {
        player.extractIndex = -1;
        player.extractProgress = Math.max(0, player.extractProgress - TICK_MS / EXTRACT_MS * 0.5);
        continue;
      }
      player.extractIndex = bestIndex;
      player.extractProgress += TICK_MS / EXTRACT_MS;
      if (player.extractProgress >= 1) this.completePersonalExtract(player);
    }
  }
  completePersonalExtract(player) {
    player.extractProgress = 1;
    player.extracted = true;
    player.extractedAtTick = this.tick;
    const loot = player.carriedValue;
    this.sendResult(player, {
      escaped: true,
      bounty: false,
      lootValue: loot,
      bountyValue: 0,
      reason: RESULT_REASON_EXTRACT
    });
    this.sendText(player, `\u64A4\u79BB\u6210\u529F \xB7 \u5E26\u51FA $${loot}`);
    player.alive = false;
    player.downed = false;
    player.respawnTick = Number.MAX_SAFE_INTEGER;
    this.depositInventory(player);
    player.carriedValue = 0;
    player.queue.length = 0;
    player.extractIndex = -1;
    player.character.setColliderEnabled(false);
    this.broadcastNames();
  }
  /** 个人结算：只发给本人；档案收入由 onSettle 持久化。 */
  sendResult(player, opts) {
    if (player.settled) return;
    player.settled = true;
    const lootValue = Math.max(0, Math.round(opts.lootValue));
    const bountyValue = Math.max(0, Math.round(opts.bountyValue));
    const earned = opts.escaped ? Math.floor((lootValue + bountyValue) / 5) : 0;
    const coinsTotal = this.onSettle?.(player.profileId, earned) ?? earned;
    try {
      this.send(
        player,
        encodeResult({
          escaped: opts.escaped,
          bounty: opts.bounty,
          lootValue,
          bountyValue,
          coinsEarned: earned,
          coinsTotal,
          reason: opts.reason
        })
      );
    } catch {
    }
  }
  /** 一局结束：给还在场的每个玩家发个人结算。携带者拿走赏金，其余没走出去的判负。 */
  settleMatch(reason, escapedMatch) {
    for (const player of this.players.values()) {
      if (player.settled || player.extracted) continue;
      const isCarrier = this.match.state.bountyCarrier === player.id;
      const escaped = escapedMatch && isCarrier;
      const hadBounty = isCarrier;
      this.sendResult(player, {
        escaped,
        bounty: hadBounty,
        lootValue: player.carriedValue,
        bountyValue: hadBounty ? BOUNTY_VALUE : 0,
        reason
      });
      player.carriedValue = 0;
      player.inventory = createRaidInventory();
      player.lastInventory = null;
    }
  }
  /** 阶段 8：Boss 生命周期与目标广播。 */
  stepObjective() {
    if (this.match.state.phase === "hunt" && this.bossSpawned) this.despawnBoss();
    else if (this.match.state.lairRevealed && !this.bossSpawned) this.spawnBoss();
    this.applyWorldEvent();
    if (this.match.state.phase === "over" && !this.matchSettled) {
      this.matchSettled = true;
      this.settleMatch(
        this.match.state.outcome === "escaped" ? RESULT_REASON_EXTRACT : RESULT_REASON_TIME,
        this.match.state.outcome === "escaped"
      );
    }
    this.publishObjective();
  }
  /** 把 MatchDriver 排好的世界事件落成实际效果。只在这一刻触发一次。 */
  applyWorldEvent() {
    const state = this.match.state;
    if (state.event === EVENT_SUPPLY && !this.supplySpawned) {
      this.supplySpawned = true;
      this.spots.push({ x: state.eventX, z: state.eventZ, kind: "crate" });
      for (const player of this.players.values()) {
        this.sendText(player, "\u8865\u7ED9\u7A7A\u6295\u5DF2\u6295\u653E \xB7 \u56FE\u5FC3\u9644\u8FD1\u51FA\u73B0\u9AD8\u4EF7\u503C\u6728\u7BB1");
      }
    }
    if (state.event === EVENT_BLOODMOON && !this.bloodMoonSpawned) {
      this.bloodMoonSpawned = true;
      this.spawnBloodMoonPack();
      for (const player of this.players.values()) {
        this.sendText(player, "\u8840\u6708\u5347\u8D77 \xB7 \u602A\u7269\u589E\u591A\uFF0C\u73B0\u91D1 +25%");
      }
    }
  }
  spawnBloodMoonPack() {
    const alive = (this.level.nests ?? []).filter((_, i) => i >= 8 || !this.nestDestroyed[i]);
    if (alive.length === 0) return;
    const count = Math.min(4, alive.length);
    for (let i = 0; i < count; i++) {
      const nest = alive[Math.floor(this.rng() * alive.length)] ?? alive[0];
      const data = spawnMonster(
        this.rollNestKind(),
        MONSTER_ID_BASE + 3072 + i,
        { x: nest.x, y: this.level.groundY, z: nest.z },
        this.rng
      );
      this.monsters.push(this.createMonsterEntity(data));
    }
  }
  /** 推进玩家合同；完成时把奖励直接加进身上的现金。 */
  advanceContract(player, amount, kind) {
    if (player.contract !== kind || player.contractDone) return;
    const spec = contractOf(kind);
    player.contractProgress = Math.min(spec.target, player.contractProgress + amount);
    if (player.contractProgress >= spec.target) {
      player.contractDone = true;
      player.carriedValue = Math.min(65535, player.carriedValue + spec.reward);
      this.sendText(player, `\u5408\u540C\u5B8C\u6210\u300C${spec.name}\u300D+${spec.reward}`);
    } else {
      this.sendText(player, `\u5408\u540C\u300C${spec.name}\u300D${player.contractProgress}/${spec.target}`);
    }
  }
  /** 阶段 9：出网节奏 —— 快照 / 战利品 / 事件。 */
  stepBroadcast() {
    if (this.tick % Math.round(TICK_RATE / SNAPSHOT_RATE) === 0) this.broadcastSnapshot();
    if (this.tick % Math.round(TICK_RATE / LOOT_RATE) === 0) this.publishLoot();
    if (this.pendingEvents.length > 0) this.flushEvents();
  }
  applyInput(player, input) {
    player.yaw = input.aimYaw ?? input.yaw;
    player.pitch = input.aimPitch ?? input.pitch;
    player.ads = (input.buttons & Buttons.Ads) !== 0;
    player.interact = (input.buttons & Buttons.Interact) !== 0;
    player.heal = (input.buttons & Buttons.Heal) !== 0;
    player.lastInput = input;
    if (player.downed) {
      input.buttons &= ~(Buttons.Fire | Buttons.Ads | Buttons.Reload | Buttons.Sprint | Buttons.Jump);
      input.forward *= DOWNED_CRAWL_SCALE;
      input.right *= DOWNED_CRAWL_SCALE;
      player.ads = false;
      player.reloading = false;
    }
    this.characterStep(player, input);
    if (!player.reloading && !isSwitching(player.loadout, this.tick) && (input.buttons & Buttons.Reload) !== 0) {
      const spec = heldWeapon(player.loadout);
      if (canReload(player.loadout)) {
        player.reloading = true;
        player.reloadDoneTick = this.tick + Math.ceil(spec.reloadMs / TICK_MS);
      }
    }
    const heldSpec = heldWeapon(player.loadout);
    const heavyHeld = isKnife(heldSpec) && (input.buttons & Buttons.Ads) !== 0;
    const heavyTriggered = heavyHeld && !player.heavyHeld;
    if (heavyTriggered) this.tryHeavyMelee(player);
    player.heavyHeld = heavyHeld;
    if (!heavyTriggered && (input.buttons & Buttons.Fire) !== 0) this.tryFire(player);
  }
  characterStep(player, input) {
    player.character.step(this.physics, input, TICK_DT);
  }
  tickTimers(player) {
    if (player.reloading && this.tick >= player.reloadDoneTick) {
      player.reloading = false;
      refillSlot(player.loadout);
    }
    if (player.downed && this.tick >= player.bleedDoneTick) {
      this.kill(player, 0, false);
    }
  }
  // ------------------------------------------------------------ 搜刮
  /**
   * 附近最近的可搜目标：静态点 0..N，或尸体缓存 -2..-64；没有返回 -1。
   *
   * 两类共用一整套搜索状态机：按住、站住、1.4 秒。尸体没有"已搜过"集合，
   * 拿走即从 bodyCaches 里删除。
   */
  nearestSpot(x, z) {
    let best = SPOT_ID_NONE;
    let bestDist = SEARCH_RADIUS;
    const spots = this.spots;
    if (spots.length > 0) {
      for (let i = 0; i < spots.length; i++) {
        if (this.searchedSpots.has(i)) continue;
        const spot = spots[i];
        const dist = Math.hypot(spot.x - x, spot.z - z);
        if (dist <= bestDist) {
          bestDist = dist;
          best = i;
        }
      }
    }
    for (const cache of this.bodyCaches) {
      const dist = Math.hypot(cache.x - x, cache.z - z);
      if (dist <= bestDist) {
        bestDist = dist;
        best = cache.id;
      }
    }
    return best;
  }
  /**
   * 推进一个玩家的搜索状态机。每 tick 一次，读的是物理推进后的真实落点。
   *
   * 三件事同时成立才算在搜：按着交互键、站在 SEARCH_RADIUS 内、没挪窝。
   * 任何一条断了进度就归零 —— 进度不允许"存着"，否则可以搜一半跑去打枪再回来
   * 接着搜，1.4 秒的风险窗口就形同虚设。
   */
  stepSearch(player) {
    const feet = player.character.feet;
    player.nearSpotId = this.nearestSpot(feet.x, feet.z);
    if (!player.alive || player.downed || !player.interact || player.nearSpotId === SPOT_ID_NONE) {
      this.abortSearch(player);
      return;
    }
    const anchor = player.searchAnchor;
    if (anchor === null) {
      player.searchAnchor = { x: feet.x, z: feet.z };
    } else if (Math.hypot(feet.x - anchor.x, feet.z - anchor.z) > SEARCH_MOVE_TOLERANCE) {
      player.searchAnchor = { x: feet.x, z: feet.z };
      player.searchMs = 0;
      player.searchSpotId = SPOT_ID_NONE;
      return;
    }
    player.searchSpotId = player.nearSpotId;
    player.searchMs += TICK_MS;
    if (player.searchMs < this.searchNeed(player)) return;
    this.completeSearch(player, player.nearSpotId);
  }
  /** 结算一个点：标记已搜、发奖、给本人一句中文提示。 */
  completeSearch(player, spotId) {
    if (spotId < SPOT_ID_NONE) {
      this.completeBodySearch(player, spotId);
      return;
    }
    const spot = this.spots[spotId];
    if (!spot) {
      this.abortSearch(player);
      return;
    }
    this.searchedSpots.add(spotId);
    const roll = rollLoot(spotId, spot.kind, this.lootSeed);
    const modifier = getModifier(this.modifier);
    const dynamic = spotId >= (this.level.searchSpots?.length ?? 0);
    const supplyK = dynamic ? 3 : 1;
    const bloodK = this.bloodMoonSpawned ? 1.25 : 1;
    let cash = Math.round(roll.cash * lootCashScale(player.traits) * modifier.cashScale * supplyK * bloodK);
    const gains = [`$${roll.cash}`];
    for (const item of roll.items) {
      if (item.id === LOOT_ITEM.Ammo) {
        addReserve(player.loadout, Math.max(1, heldWeapon(player.loadout).magazine));
        gains.push(`${LOOT_ITEM_NAME[item.id]} \xD7${item.count}`);
        continue;
      }
      const key = LOOT_ITEM_KEY[item.id];
      const def = key ? itemDefByKey(key) : null;
      const added = key ? this.giveItem(player, key, item.count) : 0;
      if (added > 0) gains.push(`${LOOT_ITEM_NAME[item.id]} \xD7${added}`);
      const lost = item.count - added;
      if (lost > 0 && def) {
        cash += def.value * lost;
        this.sendText(player, `\u80CC\u5305\u5DF2\u6EE1 \xB7 ${LOOT_ITEM_NAME[item.id]} \xD7${lost} \u6298\u7B97 $${def.value * lost}`);
      }
    }
    player.carriedValue += cash;
    this.sendText(player, `\u641C\u5230 ${gains.join("\u3001")}`);
    this.advanceContract(player, 1, CONTRACT_SEARCH);
    this.abortSearch(player);
  }
  /**
   * 搜完一具尸体：现金/物品直接进背包；如果它带着赏金，搜的人立刻成为携带者。
   *
   * 赏金不刷新 `banishProgress`，因为 Boss 已经死了；直接把阶段拉回 extract，
   * 让"杀掉携带者 → 摸尸体 → 跑路"成为一条完整链路，而不是回血巢再站 25 秒。
   */
  completeBodySearch(player, cacheId) {
    const index = this.bodyCaches.findIndex((cache2) => cache2.id === cacheId);
    if (index < 0) {
      this.abortSearch(player);
      return;
    }
    const cache = this.bodyCaches[index];
    if (cache.ownerId === player.id) {
      this.sendText(player, "\u8FD9\u662F\u4F60\u81EA\u5DF1\u7684\u5C38\u4F53 \xB7 \u65E0\u6CD5\u641C\u522E");
      this.abortSearch(player);
      return;
    }
    this.bodyCaches.splice(index, 1);
    player.carriedValue = Math.min(65535, player.carriedValue + cache.value);
    const gains = [];
    let overflowValue = 0;
    for (const item of cache.items) {
      const def = itemDef(item.def);
      if (def && this.giveItemInstance(player, item)) {
        gains.push(`${def.name} \xD7${item.count}`);
      } else if (def) {
        overflowValue += def.value * item.count;
        this.sendText(player, `\u80CC\u5305\u5DF2\u6EE1 \xB7 ${def.name} \u6298\u7B97 $${def.value * item.count}`);
      }
    }
    player.carriedValue = Math.min(65535, player.carriedValue + overflowValue);
    this.sendText(player, `\u5C38\u4F53\u641C\u522E $${cache.value}${gains.length ? " \xB7 " + gains.join("\u3001") : ""}`);
    if (cache.bounty && this.match.state.phase !== "over") {
      this.match.state.bountyCarrier = player.id;
      this.match.state.phase = "extract";
      this.match.state.extractIndex = -1;
      this.match.state.extractProgress = 0;
      this.sendText(player, "\u62FF\u5230\u8D4F\u91D1 \xB7 \u5E26\u5B83\u53BB\u64A4\u79BB");
      for (const other of this.players.values()) {
        if (other.id !== player.id) this.sendText(other, `${player.nickname} \u593A\u8D70\u4E86\u8D4F\u91D1`);
      }
    }
    this.abortSearch(player);
  }
  /** 丢掉这一轮进度。松手、走开、死亡、搜完都走这里，保证不会漏清某个字段。 */
  abortSearch(player) {
    player.searchMs = 0;
    player.searchSpotId = SPOT_ID_NONE;
    player.searchAnchor = null;
  }
  // ------------------------------------------------------------ 包扎（打药）
  /** 搜完一个点要多久。快手把 1.4 秒打成 0.98 秒。 */
  searchNeed(player) {
    return SEARCH_MS * actionScale(player.traits);
  }
  /** 扎一条绷带要多久。 */
  healNeed(player) {
    return HEAL_MS * actionScale(player.traits);
  }
  /**
   * 出生背包：空背包 + 出生绷带。
   *
   * 重生/换局都走它 —— 上一次的背包已经随着死亡掉在尸体上了，不能跨命继承。
   */
  newInventory() {
    let inv = createRaidInventory();
    const def = itemDefByKey("medkit_small");
    if (!def || STARTING_BANDAGES <= 0) return inv;
    for (let i = 0; i < STARTING_BANDAGES; i++) {
      const next = tryAddItem(inv, { uid: this.nextItemUid++, def: def.id, count: 1 });
      if (!next) break;
      inv = next;
    }
    return inv;
  }
  /**
   * 往背包里塞 `count` 件（按堆叠上限分块）。
   *
   * 返回**实际放进去**的数量：背包满时只放一部分，调用方据此把剩下的折算
   * 现金。分块而不是整堆塞：30 发上限的弹药来 100 发时，`addItem` 一次只
   * 能吃 30，不分块会直接判"放不下"。
   */
  giveItem(player, key, count) {
    const def = itemDefByKey(key);
    if (!def) return 0;
    let left = count;
    let inv = player.inventory;
    while (left > 0) {
      const chunk = Math.min(left, def.stack);
      const next = tryAddItem(inv, { uid: this.nextItemUid++, def: def.id, count: chunk });
      if (!next) break;
      inv = next;
      left -= chunk;
    }
    const added = count - left;
    if (added > 0) {
      player.inventory = inv;
      this.publishInventory(player);
    }
    return added;
  }
  /** 塞一件已有实例（尸体缓存里的真实物品）。 */
  giveItemInstance(player, item) {
    const next = tryAddItem(player.inventory, item);
    if (!next) return false;
    player.inventory = next;
    this.publishInventory(player);
    return true;
  }
  /** 背包物品 → 旧 LOOT_ITEM 枚举视图（HUD 的战利品列表用它，最多 4 类）。 */
  lootView(player) {
    const totals = /* @__PURE__ */ new Map();
    for (const container of [player.inventory.backpack, player.inventory.pockets]) {
      for (const placed of container.items) {
        const key = itemDef(placed.item.def)?.key;
        if (!key) continue;
        const id = LOOT_ITEM_BY_KEY.get(key);
        if (id === void 0) continue;
        totals.set(id, (totals.get(id) ?? 0) + placed.item.count);
      }
    }
    return [...totals.entries()].map(([id, count]) => ({ id, count })).sort((a, b6) => a.id - b6.id);
  }
  /** 组装发给本人的背包包。 */
  inventoryPacket(player) {
    const weight = totalWeight(player.inventory.backpack) + totalWeight(player.inventory.pockets);
    const value = totalValue(player.inventory.backpack) + totalValue(player.inventory.pockets);
    return {
      backpack: player.inventory.backpack,
      pockets: player.inventory.pockets,
      weight: Math.round(weight * 100) / 100,
      value,
      equipment: {
        primary: player.loadout.primarySpec.name,
        primaryAmmo: heldAmmo(player.loadout),
        primaryReserve: player.loadout.reserveBySlot[0] ?? 0,
        secondary: WEAPONS[slotWeaponId(player.loadout, 1)].name,
        melee: WEAPONS[slotWeaponId(player.loadout, 2)].name
      }
    };
  }
  /** 发背包全量；内容没变就不发（拖拽很频繁，但"没变化"更多）。 */
  publishInventory(player) {
    try {
      const buffer = encodeInventory(this.inventoryPacket(player));
      const bytes = new Uint8Array(buffer);
      const last = player.lastInventory;
      if (last !== null && last.length === bytes.length && last.every((b6, i) => b6 === bytes[i])) return;
      player.lastInventory = bytes;
      this.send(player, buffer);
    } catch (error) {
      console.warn("[world] \u80CC\u5305\u5305\u53D1\u9001\u5931\u8D25", error);
    }
  }
  /**
   * 客户端背包操作（服务端权威）。
   *
   * 只认 uid 与目标坐标，物品定义/数量永远以服务端这份为准 —— 客户端传
   * `def` 就等于把复制漏洞写进协议。失败回一条文本，不改任何状态。
   */
  applyInventoryAction(playerId, action) {
    const player = this.players.get(playerId);
    if (!player || player.extracted) return;
    switch (action.op) {
      case "move": {
        const result = moveItem(player.inventory, {
          uid: action.uid,
          to: action.to,
          x: action.x,
          y: action.y,
          rotated: action.rotated
        });
        if (!result.ok) {
          this.sendText(player, `\u65E0\u6CD5\u79FB\u52A8 \xB7 ${result.error}`);
          return;
        }
        player.inventory = result.inventory;
        break;
      }
      case "split": {
        const result = splitItem(player.inventory, action.uid, action.count, () => this.nextItemUid++);
        if (!result.ok) {
          this.sendText(player, `\u65E0\u6CD5\u62C6\u5206 \xB7 ${result.error}`);
          return;
        }
        player.inventory = result.inventory;
        break;
      }
      case "drop": {
        const result = dropItem(player.inventory, action.uid);
        if (!result.ok) return;
        player.inventory = result.inventory;
        const def = result.item ? itemDef(result.item.def) : null;
        if (def) this.sendText(player, `\u4E22\u5F03 ${def.name} \xD7${result.item.count}`);
        break;
      }
      case "pack": {
        player.inventory = {
          pockets: packContainer(player.inventory.pockets),
          backpack: packContainer(player.inventory.backpack)
        };
        break;
      }
      case "use": {
        this.sendText(player, "\u4E0D\u80FD\u76F4\u63A5\u4F7F\u7528 \xB7 \u5305\u624E\u8BF7\u6309\u4F4F F");
        return;
      }
      default:
        return;
    }
    this.publishInventory(player);
  }
  /** 撤离：背包清空，物品交给档案入库。 */
  depositInventory(player) {
    const items = [...player.inventory.backpack.items, ...player.inventory.pockets.items].map((placed) => placed.item);
    player.inventory = createRaidInventory();
    player.lastInventory = null;
    if (items.length > 0) this.onExtract?.(player.profileId, items);
  }
  /**
   * 背包里某件物品还有几个（按旧 LOOT_ITEM 枚举查）。
   *
   * HUD 的"绷带 ×N"与包扎按钮仍然按枚举取值，但账本只有背包这一份：
   * 同一件东西在背包里可能拆成好几堆（玩家手动拆过），所以要全部加起来。
   */
  itemCount(player, id) {
    const key = LOOT_ITEM_KEY[id];
    if (!key) return 0;
    const def = itemDefByKey(key);
    if (!def) return 0;
    let total = 0;
    for (const container of [player.inventory.backpack, player.inventory.pockets]) {
      const found = this.countDeep(container, def.id);
      total += found;
    }
    return total;
  }
  /** 递归统计某 def 的总数（子容器里的也算）。 */
  countDeep(container, defId) {
    let total = 0;
    for (const placed of container.items) {
      if (placed.item.def === defId) total += placed.item.count;
      if (placed.item.inside) total += this.countDeep(placed.item.inside, defId);
    }
    return total;
  }
  /**
   * 扣掉一件物品（按旧 LOOT_ITEM 枚举）。
   *
   * 先扣小堆再扣大堆：拆过的弹药会变成 10+20 两堆，从小的开始扣能让背包
   * 更早腾出格子。扣到 0 的条目整件移走（结算列表不该出现 ×0）。
   */
  consumeItem(player, id, count) {
    const key = LOOT_ITEM_KEY[id];
    const def = key ? itemDefByKey(key) : null;
    if (!def) return;
    let left = count;
    for (let guard = 0; guard < 64 && left > 0; guard++) {
      const target = this.smallestStack(player, def.id);
      if (!target) break;
      const take = Math.min(left, target.item.count);
      const nextCount = target.item.count - take;
      left -= take;
      player.inventory = this.mapInventory(player.inventory, (container) => ({
        ...container,
        items: nextCount > 0 ? container.items.map((entry) => entry.item.uid === target.item.uid ? { ...entry, item: { ...entry.item, count: nextCount } } : entry) : container.items.filter((entry) => entry.item.uid !== target.item.uid)
      }));
    }
    this.publishInventory(player);
  }
  /** 背包里该 def 数量最少的一堆（先背包后口袋）。 */
  smallestStack(player, defId) {
    let best = null;
    for (const container of [player.inventory.backpack, player.inventory.pockets]) {
      for (const placed of container.items) {
        if (placed.item.def !== defId) continue;
        if (!best || placed.item.count < best.item.count) best = placed;
      }
    }
    return best;
  }
  /** 对两个容器同时做一次不可变更新。 */
  mapInventory(inv, fn) {
    return { backpack: fn(inv.backpack), pockets: fn(inv.pockets) };
  }
  /**
   * 推进包扎进度：按住、站着、身上有绷带、血没满，四条缺一不可。
   *
   * 判定结构与 stepSearch 完全一致（锚点 + 位移容差 + 累积毫秒），刻意不合并成
   * 一个"通用进度"函数：两者在完成时的后果差得太远（一个给钱，一个改血），
   * 合并之后每处都要 if (kind === 'search')，比重复二十行更难读。
   */
  stepHeal(player) {
    if (!player.alive || player.downed) {
      this.abortHeal(player);
      return;
    }
    if (player.searchMs > 0 || player.reloading) {
      this.abortHeal(player);
      return;
    }
    if (this.itemCount(player, LOOT_ITEM.Bandage) <= 0 || player.health >= player.maxHealth) {
      this.abortHeal(player);
      return;
    }
    const feet = player.character.feet;
    const anchor = player.healAnchor;
    if (anchor === null) {
      player.healAnchor = { x: feet.x, z: feet.z };
    } else if (Math.hypot(feet.x - anchor.x, feet.z - anchor.z) > SEARCH_MOVE_TOLERANCE) {
      player.healAnchor = { x: feet.x, z: feet.z };
      player.healMs = 0;
      return;
    }
    player.healMs += TICK_MS;
    if (player.healMs < this.healNeed(player)) return;
    this.consumeItem(player, LOOT_ITEM.Bandage, 1);
    player.health = Math.min(player.maxHealth, player.health + HEAL_AMOUNT);
    this.sendText(player, `\u5305\u624E\u5B8C\u6210 +${HEAL_AMOUNT}`);
    this.abortHeal(player);
  }
  /** 丢掉这一轮包扎。松手、走开、开枪、换枪、死亡都走这里。 */
  abortHeal(player) {
    player.healMs = 0;
    player.healAnchor = null;
  }
  /**
   * 把战利品状态发给每个玩家本人。
   *
   * **10Hz 且只在内容变化时发**，理由和 publishObjective 一样但更强：
   * 这个包是 per-player 的（300 字节上限、每人一份），20Hz 全量推等于拿
   * 带宽换"什么也没变"；而搜索进度只在按住交互时变，物品只在一瞬间变，
   * 携带价值更是几分钟不动。10Hz 已经比人眼需要的（进度条）更快了。
   */
  publishLoot() {
    for (const player of this.players.values()) {
      const buffer = encodeLoot({
        value: player.carriedValue,
        searchPct: Math.min(100, Math.floor(player.searchMs / this.searchNeed(player) * 100)),
        searchSpotId: player.searchSpotId,
        nearSpotId: player.nearSpotId,
        items: this.lootView(player),
        bandages: this.itemCount(player, LOOT_ITEM.Bandage),
        healPct: Math.min(100, Math.floor(player.healMs / this.healNeed(player) * 100)),
        contract: player.contract,
        contractProgress: player.contractProgress,
        revivePct: Math.min(100, Math.floor(player.reviveMs / REVIVE_MS * 100))
      });
      const bytes = new Uint8Array(buffer);
      const last = player.lastLoot;
      if (last !== null && last.length === bytes.length && last.every((b6, i) => b6 === bytes[i])) continue;
      player.lastLoot = bytes;
      this.send(player, buffer);
    }
  }
  /** 给单个玩家的系统提示（复用 Msg.Text，不并进广播快照）。 */
  sendText(player, text) {
    this.send(player, encodeText(text));
  }
  // ------------------------------------------------------------ 射击
  /**
   * 重刀：刀上右键，单次高伤害、长冷却、更大的刀程与扇形。
   *
   * 和轻刀共用 `lastFireTick`：轻刀后立刻重刀要等 900ms，避免"轻刀接重刀"
   * 白嫖两次伤害。换弹/切枪中直接丢弃，不排队。
   */
  tryHeavyMelee(player) {
    const spec = heldWeapon(player.loadout);
    if (!isKnife(spec) || player.reloading) return;
    if (isSwitching(player.loadout, this.tick)) return;
    const cooldown = Math.ceil(
      KNIFE_HEAVY_INTERVAL_MS * fireIntervalScale("knife", player.traits) / TICK_MS
    );
    if (this.tick - player.loadout.lastFireTick < cooldown) return;
    player.loadout.lastFireTick = this.tick;
    player.heavyUntilTick = this.tick + cooldown;
    this.abortHeal(player);
    this.meleeSwing(player, spec, true);
  }
  tryFire(player) {
    const spec = heldWeapon(player.loadout);
    if (player.reloading) return;
    if (isKnife(spec) && this.tick < player.heavyUntilTick) return;
    if (!canFire(player.loadout, this.tick, fireIntervalScale(spec.kind, player.traits))) return;
    this.abortHeal(player);
    player.loadout.lastFireTick = this.tick;
    if (isKnife(spec)) {
      this.meleeSwing(player, spec);
      return;
    }
    consumeAmmo(player.loadout);
    player.shotCounter++;
    const eye = player.character.eye;
    const rewindTo = this.rewindTickFor(player);
    const rewindTargets2 = this.rewindTargets(player, rewindTo);
    const seed = (player.id << 16 ^ this.tick ^ player.shotCounter) >>> 0;
    const rand = mulberry32(seed);
    const hits = [];
    let firstDir = null;
    const MAX_PENETRATION_LAYERS = 2;
    const speed = Math.hypot(player.character.vx, player.character.vz);
    const stance = (player.character.crouching ? 0.8 : 1) * (1 + Math.min(1.5, speed / 7) * 0.9) * (player.character.grounded ? 1 : 2.2);
    const spreadFactor = spreadScale(player.traits) * stance;
    for (let pellet = 0; pellet < spec.pellets; pellet++) {
      const dir = aimDirection(
        player.yaw,
        player.pitch,
        spec,
        player.ads,
        rand() * 4294967296 >>> 0,
        spreadFactor
      );
      if (pellet === 0) firstDir = dir;
      let origin = eye;
      let travel = 0;
      let remaining = spec.effectiveRange * 3;
      let damageScale = 1;
      let target = null;
      let hitPoint = null;
      let hitDistance = 0;
      let hitFeetY = 0;
      let hitHeadMin = HEAD_MIN_HEIGHT;
      for (let layer = 0; layer <= MAX_PENETRATION_LAYERS; layer++) {
        if (remaining <= 0.05) break;
        const result = traceShot(this.physics, {
          origin,
          dir,
          maxDistance: remaining,
          exclude: player.character.collider,
          // 玩家胶囊交给下面的解析求交，引擎只负责静态几何与怪。
          filter: (collider) => {
            const hit = this.targetOf(collider);
            return hit === null || hit.kind !== "player";
          },
          classify: () => null
        });
        const segmentEnd = travel + (result.hit ? result.distance : remaining);
        let playerHit = null;
        for (const other of rewindTargets2) {
          const d = rayCapsule(eye, dir, other.a, other.b, PLAYER_RADIUS);
          if (d === null || d <= travel + 1e-4 || d >= segmentEnd - 1e-4) continue;
          if (playerHit !== null && d >= playerHit.d) continue;
          playerHit = {
            d,
            target: { kind: "player", player: this.players.get(other.playerId) },
            feetY: other.feetY,
            headMinHeight: other.headMinHeight
          };
        }
        if (playerHit !== null) {
          target = playerHit.target;
          hitDistance = playerHit.d;
          hitPoint = vecAdd(eye, vecScale(dir, playerHit.d));
          hitFeetY = playerHit.feetY;
          hitHeadMin = playerHit.headMinHeight;
          break;
        }
        if (!result.hit || !result.collider) break;
        const direct = this.targetOf(result.collider);
        if (direct !== null) {
          target = direct;
          hitDistance = travel + result.distance;
          hitPoint = result.point;
          hitFeetY = direct.kind === "monster" ? direct.monster.data.y : 0;
          hitHeadMin = direct.kind === "monster" ? direct.monster.data.y + MONSTER_SPECS[direct.monster.data.kind].height * 0.78 : HEAD_MIN_HEIGHT;
          break;
        }
        const nestIndex = this.nestByCollider.get(result.collider.handle);
        if (nestIndex !== void 0) {
          if (!this.nestDestroyed[nestIndex]) this.destroyNest(nestIndex, player);
          break;
        }
        const lampIndex = this.lampByCollider.get(result.collider.handle);
        if (lampIndex !== void 0) {
          if (this.lampLit[lampIndex]) this.breakLamp(lampIndex, player);
          break;
        }
        const brush = brushAt(this.level, result.point, 0.12);
        if (!brush) break;
        const rule = penetrationFor(brush.material, spec.kind);
        if (rule.maxThickness <= 0) break;
        const span = boxSpan(brush, origin, dir);
        if (!span) break;
        if (Math.abs(span.enter - result.distance) > 0.12) break;
        const thickness = span.exit - Math.max(span.enter, 0);
        if (thickness > rule.maxThickness || layer >= MAX_PENETRATION_LAYERS) break;
        const advance = span.exit + 0.02;
        travel += advance;
        origin = vecAdd(eye, vecScale(dir, travel));
        remaining -= advance;
        damageScale = Math.max(0.08, damageScale * rule.damageScale);
      }
      if (!target || !hitPoint) continue;
      hits.push({
        distance: hitDistance,
        headshot: hitPoint.y - hitFeetY >= hitHeadMin,
        point: hitPoint,
        target,
        damageScale
      });
    }
    this.pendingEvents.push({
      kind: EventKind.Shot,
      playerId: player.id,
      origin: eye,
      dir: firstDir ?? { x: 0, y: 0, z: -1 },
      weaponId: spec.id,
      attachment: player.loadout.attachment
    });
    if (spec.kind !== "knife") {
      this.alertMonsters(eye.x, eye.z, Math.min(48, 10 + (spec.loudness ?? 1) * 14));
    }
    for (const hit of hits) {
      this.applyHit(
        player,
        hit.target,
        damageAt(spec, hit.distance, hit.headshot) * hit.damageScale,
        hit.headshot,
        hit.point,
        spec.headMultiplier >= 2
      );
    }
  }
  /**
   * 近战挥砍：扇形判定挑最近的目标，伤害不随距离衰减（刀没有"有效射程"）。
   *
   * 照样发一个 ShotEvent：客户端要靠它播挥刀音效与刀光，否则近战完全没有
   * 反馈；weaponId 是刀的 id，客户端据此知道该放刀声而不是枪声。
   */
  meleeSwing(player, spec, heavy = false) {
    const eye = player.character.eye;
    const dir = aimDirection(player.yaw, player.pitch, spec, false, 0);
    const candidates = [];
    const byId = /* @__PURE__ */ new Map();
    for (const other of this.players.values()) {
      if (other === player || !other.alive) continue;
      const feet = other.character.feet;
      const crouching = other.character.crouching;
      const half = crouching ? PLAYER_CROUCH_HALF_HEIGHT : PLAYER_HALF_HEIGHT;
      const upper = { x: feet.x, y: feet.y + PLAYER_RADIUS + half * 2, z: feet.z };
      candidates.push({
        id: other.id,
        lower: { x: feet.x, y: feet.y + PLAYER_RADIUS, z: feet.z },
        upper,
        radius: PLAYER_RADIUS,
        feetY: feet.y,
        headMinHeight: upper.y + PLAYER_RADIUS - (crouching ? 0.35 : 0.45)
      });
      byId.set(other.id, { kind: "player", player: other });
    }
    for (const entity of this.monsters) {
      if (entity.data.state === "dead") continue;
      const hb = monsterHurtbox(entity.data);
      candidates.push({
        id: entity.data.id,
        lower: { x: hb.x, y: hb.y - hb.halfHeight, z: hb.z },
        upper: { x: hb.x, y: hb.y + hb.halfHeight, z: hb.z },
        radius: hb.radius,
        feetY: entity.data.y,
        headMinHeight: entity.data.y + MONSTER_SPECS[entity.data.kind].height * 0.78
      });
      byId.set(entity.data.id, { kind: "monster", monster: entity });
    }
    this.pendingEvents.push({
      kind: EventKind.Shot,
      playerId: player.id,
      origin: eye,
      dir,
      weaponId: spec.id
    });
    const hit = meleeStrike(
      eye,
      dir,
      spec,
      candidates,
      heavy ? { range: KNIFE_HEAVY_RANGE, arc: KNIFE_HEAVY_ARC } : void 0
    );
    if (!hit) return;
    if (hit.distance > 0.08) {
      const blocked = traceShot(this.physics, {
        origin: eye,
        dir: { x: hit.point.x - eye.x, y: hit.point.y - eye.y, z: hit.point.z - eye.z },
        maxDistance: hit.distance - 0.05,
        exclude: player.character.collider,
        classify: () => null
      });
      if (blocked.hit) return;
    }
    const target = byId.get(hit.id);
    if (!target) return;
    this.applyHit(
      player,
      target,
      damageAt(spec, Math.min(hit.distance, spec.effectiveRange), hit.headshot) * meleeDamageScale(player.traits) * (heavy ? KNIFE_HEAVY_DAMAGE_SCALE : 1),
      hit.headshot,
      hit.point
    );
  }
  /**
   * 结算一次命中：事件、扣血、死亡全走这里，子弹与刀共用。
   *
   * 单一入口是刻意的 —— 两条路径各写一遍的结果，总有一条忘了发事件
   * （客户端于是没有血雾），或者忘了判 dead。
   */
  applyHit(attacker, target, rawDamage, headshot, point, headLethal = false) {
    const dmg = Math.round(rawDamage);
    if (target.kind === "monster") {
      const entity = target.monster;
      if (entity.data.state === "dead") return;
      const resist = MONSTER_SPECS[entity.data.kind].bulletResist ?? 1;
      const applied = Math.max(1, Math.round(dmg * resist));
      this.pendingEvents.push({
        kind: EventKind.MonsterHit,
        attackerId: attacker.id,
        monsterId: entity.data.id,
        damage: applied,
        point
      });
      if (damageMonster(entity.data, applied, this.tick)) this.killMonster(entity, attacker.id);
      return;
    }
    const victim = target.player;
    if (!victim.alive) return;
    if (victim.team > 0 && attacker.team === victim.team && attacker.id !== victim.id) return;
    if (victim.downed) {
      victim.health = 0;
      this.kill(victim, attacker.id, headshot);
      return;
    }
    const ratio = victim.maxHealth > 0 ? victim.health / victim.maxHealth : 1;
    const execute = ratio < EXECUTE_BELOW ? executeScale(attacker.traits) : 1;
    const reduction = headshot ? 1 : damageTakenScale(victim.traits);
    let taken = Math.max(1, Math.round(dmg * execute * reduction));
    if (headshot && headLethal) taken = Math.max(taken, victim.health);
    const lethal = victim.health - taken <= 0;
    victim.health = Math.max(0, victim.health - taken);
    this.pendingEvents.push({
      kind: EventKind.Hit,
      attackerId: attacker.id,
      victimId: victim.id,
      damage: taken,
      headshot,
      point
    });
    if (lethal) {
      if (this.hasLivingTeammate(victim)) this.enterDowned(victim);
      else this.kill(victim, attacker.id, headshot);
    }
  }
  /** killerId 可以是玩家也可以是怪物（共用一套 id 空间），所以只传 id 不传对象。 */
  kill(victim, killerId, headshot) {
    const feet = victim.character.feet;
    const carried = victim.carriedValue;
    const loot = [...victim.inventory.backpack.items, ...victim.inventory.pockets.items].map((placed) => placed.item);
    const hadBounty = this.match.state.bountyCarrier === victim.id;
    victim.health = 0;
    victim.alive = false;
    victim.downed = false;
    victim.bleedDoneTick = 0;
    victim.reviveTargetId = 0;
    victim.reviveMs = 0;
    victim.respawnTick = this.tick + Math.ceil(RESPAWN_DELAY_MS / TICK_MS);
    victim.reloading = false;
    if (carried > 0 || loot.length > 0 || hadBounty) {
      let id = this.nextBodyId--;
      if (id < SPOT_ID_MIN) {
        const oldest = this.bodyCaches.shift();
        if (oldest) {
          id = oldest.id;
        } else {
          this.nextBodyId = -2;
          id = this.nextBodyId--;
        }
      }
      this.bodyCaches.push({
        id,
        x: feet.x,
        z: feet.z,
        value: carried,
        items: loot,
        bounty: hadBounty,
        expiresTick: this.tick + Math.ceil(BODY_CACHE_TTL_MS / TICK_MS),
        ownerId: victim.id
      });
    }
    victim.carriedValue = 0;
    victim.inventory = createRaidInventory();
    victim.lastInventory = null;
    this.abortSearch(victim);
    this.abortHeal(victim);
    victim.character.setColliderEnabled(false);
    if (killerId !== victim.id && killerId < MONSTER_ID_BASE) {
      const killer = this.players.get(killerId);
      if (killer) {
        if (heldWeapon(killer.loadout).kind === "knife") this.advanceContract(killer, 1, CONTRACT_KNIFE);
        if (!victim.killRewarded) {
          victim.killRewarded = true;
          killer.carriedValue = Math.min(65535, killer.carriedValue + KILL_REWARD);
          this.sendText(killer, `\u51FB\u6740\u5956\u52B1 +$${KILL_REWARD} \xB7 \u53BB\u5C38\u4F53\u5904\u641C\u522E`);
        }
      }
    }
    if (hadBounty) {
      this.match.state.bountyCarrier = 0;
      for (const player of this.players.values()) {
        this.sendText(player, "\u8D4F\u91D1\u6389\u843D \xB7 \u53BB\u5C38\u4F53\u5904\u593A\u53D6");
      }
    }
    this.pendingEvents.push({
      kind: EventKind.Death,
      victimId: victim.id,
      killerId,
      headshot
    });
  }
  respawn(player) {
    const spawn = this.spawnForPlayer(player);
    player.health = player.maxHealth;
    player.alive = true;
    player.downed = false;
    player.bleedDoneTick = 0;
    player.reviveTargetId = 0;
    player.reviveMs = 0;
    player.reloading = false;
    player.ads = false;
    player.heavyHeld = false;
    player.heavyUntilTick = 0;
    resetLoadout(player.loadout);
    player.character.teleport(spawn);
    player.character.setColliderEnabled(true);
    this.pendingEvents.push({ kind: EventKind.Respawn, playerId: player.id, position: spawn });
  }
  // ------------------------------------------------------------ 延迟补偿
  /**
   * 把"客户端最后收到的快照 tick"换算成回滚目标 tick。
   *
   * 客户端画出来的敌人在它自己那边还要再晚 `INTERP_DELAY_MS`（插值必须
   * 有两个样本才能插，所以画面天然落后一个快照间隔以上）。只回滚到
   * ackedTick 的话，玩家瞄的是"90ms 前的他"、服务端射的是"现在的他"：
   * 横移 5m/s 就差 0.45m，正好一个身位 —— 也就是所有射击游戏里那个
   * "明明打中了却没中"。所以这里要再往回退同样长的时间。
   *
   * 按 `MAX_REWIND_MS` 夹住上限：不夹的话，玩家伪造一个很小的 ackedTick
   * 就能把对手拽到五秒前的位置开枪，那是作弊而不是补偿。
   */
  rewindTickFor(player) {
    const maxMs = player.rttMs > 0 ? Math.min(MAX_REWIND_MS, Math.max(120, player.rttMs)) : MAX_REWIND_MS;
    return rewindTickFor(this.tick, player.ackedTick, maxMs);
  }
  /**
   * 取历史帧里其他活人的胶囊位姿（解析式延迟补偿用）。
   *
   * 没有对应历史帧时退化成当下位姿 —— 等价于"不补偿"，比凭空少一个人安全：
   * 握手后的第一发、ackSeq 还是 0 的时候都会走到这里。
   */
  rewindTargets(shooter, tick) {
    const frame = this.history.find((f) => f.tick === tick);
    const actors = [];
    for (const other of this.players.values()) {
      actors.push({
        id: other.id,
        alive: other.alive,
        center: other.character.body.translation(),
        feetY: other.character.feet.y
      });
    }
    return rewindTargets(frame, actors, shooter.id);
  }
  pushHistory() {
    const entries = [];
    for (const player of this.players.values()) {
      const t = player.character.body.translation();
      entries.push({ playerId: player.id, bx: t.x, by: t.y, bz: t.z });
    }
    this.history.push({ tick: this.tick, entries });
    if (this.history.length > SNAPSHOT_HISTORY) this.history.shift();
  }
  // ------------------------------------------------------------ 兴趣管理
  /**
   * 20Hz 刷新玩家/怪物的相互可见性。
   *
   * 只打静态几何：其他玩家/怪物的胶囊不应该挡住“我能不能看见他”，否则
   * 两个人中间夹第三个人时，前两个会互相消失。射线打不中或命中点接近目标
   * 都算可见；命中更早的墙/箱子算遮挡。
   */
  refreshInterest() {
    this.visiblePlayers.clear();
    this.visibleMonsters.clear();
    const receivers = [...this.players.values()];
    for (const receiver of receivers) {
      const from = receiver.character.eye;
      const feet = receiver.character.feet;
      for (const target of receivers) {
        if (target.id === receiver.id) continue;
        if (target.team > 0 && target.team === receiver.team) continue;
        const dist = Math.hypot(
          target.character.feet.x - feet.x,
          target.character.feet.z - feet.z
        );
        if (dist > INTEREST_FULL_RANGE) continue;
        if (this.hasLineOfSight(from, target.character.eye, 0.05)) {
          this.visiblePlayers.add(interestPairKey(receiver.id, target.id));
        }
      }
      for (const entity of this.monsters) {
        if (isBossKind(entity.data.kind)) continue;
        const hurt = monsterHurtbox(entity.data);
        const dist = Math.hypot(hurt.x - feet.x, hurt.z - feet.z);
        if (dist > INTEREST_FULL_RANGE) continue;
        if (this.hasLineOfSight(from, { x: hurt.x, y: hurt.y, z: hurt.z }, 0.05)) {
          this.visibleMonsters.add(interestPairKey(receiver.id, entity.data.id));
        }
      }
    }
  }
  /** 从 from 到 to 是否没有静态遮挡；只留 5cm 余量，贴墙目标也算被挡。 */
  hasLineOfSight(from, to, slack) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance < 0.5) return true;
    const ray = new Ray3(from, { x: dx / distance, y: dy / distance, z: dz / distance });
    const hit = this.physics.castRay(
      ray,
      distance,
      true,
      void 0,
      void 0,
      void 0,
      void 0,
      (collider) => !this.byCollider.has(collider.handle) && !this.monstersByCollider.has(collider.handle)
    );
    return hit === null || hit.timeOfImpact >= distance - slack;
  }
  /**
   * 音频层玩家：只保留“播声音需要的最小集合”。
   *
   * 位置量化到 2m；速度、朝向、槽位、队伍全部清零/不下发，姿态位只留
   * Alive/Crouching/Reloading/Sprinting/Moving/Downed。否则改客户端仍能
   * 用精确 vx/vz 把 2m 网格积分回亚米级，量化就白做了。
   */
  audioOnlyPlayerView(view) {
    const flags = view.flags & (StateFlags.Alive | StateFlags.Crouching | StateFlags.Reloading | StateFlags.Sprinting | StateFlags.Moving | StateFlags.Downed);
    return {
      ...view,
      x: quantizePosition(view.x, INTEREST_AUDIO_QUANTUM),
      y: quantizePosition(view.y, INTEREST_AUDIO_QUANTUM),
      z: quantizePosition(view.z, INTEREST_AUDIO_QUANTUM),
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      pitch: 0,
      health: 0,
      ammo: 0,
      reserve: 0,
      slot: 0,
      team: 0,
      flags: flags | StateFlags.AudioOnly
    };
  }
  /** 音频层怪物：量化位置、清朝向，客户端不画模型。 */
  audioOnlyMonsterView(view) {
    return {
      ...view,
      x: quantizePosition(view.x, INTEREST_AUDIO_QUANTUM),
      y: quantizePosition(view.y, INTEREST_AUDIO_QUANTUM),
      z: quantizePosition(view.z, INTEREST_AUDIO_QUANTUM),
      yaw: 0,
      health: 0,
      state: MonsterStateCode.AudioOnly
    };
  }
  // ------------------------------------------------------------ 下行
  broadcastSnapshot() {
    const views = [];
    for (const player of this.players.values()) {
      if (player.extracted) continue;
      const feet = player.character.feet;
      views.push(
        projectPlayer({
          id: player.id,
          x: feet.x,
          y: feet.y,
          z: feet.z,
          vx: player.character.vx,
          vy: player.character.vy,
          vz: player.character.vz,
          yaw: player.yaw,
          pitch: player.pitch,
          health: player.health,
          flags: stateFlagsOf({
            grounded: player.character.grounded,
            crouching: player.character.crouching,
            ads: player.ads,
            alive: player.alive,
            reloading: player.reloading,
            switching: isSwitching(player.loadout, this.tick),
            sliding: player.character.sliding,
            vaulting: player.character.vaulting,
            climbing: player.character.climbing,
            downed: player.downed,
            sprinting: player.character.sprinting,
            moving: Math.hypot(player.character.vx, player.character.vz) > 0.35
          }),
          team: player.team,
          weaponId: heldWeapon(player.loadout).id,
          ammo: heldAmmo(player.loadout),
          reserve: player.loadout.reserveBySlot[player.loadout.currentSlot] ?? 0,
          slot: player.loadout.currentSlot
        })
      );
    }
    const monsterViews = [];
    for (const entity of this.monsters) {
      const data = entity.data;
      monsterViews.push({
        id: data.id,
        kind: entity.kindCode,
        state: STATE_CODES[data.state],
        x: data.x,
        y: data.y,
        z: data.z,
        yaw: entity.yaw,
        health: data.health
      });
    }
    const nowMs = this.tick * TICK_MS;
    const monsterById = new Map(this.monsters.map((entity) => [entity.data.id, entity]));
    for (const receiver of this.players.values()) {
      const feet = receiver.character.feet;
      const playersFor = [];
      for (const view of views) {
        const target = this.players.get(view.id);
        if (!target) continue;
        const sameTeam = target.team > 0 && target.team === receiver.team;
        if (view.id === receiver.id || sameTeam) {
          playersFor.push(view);
          continue;
        }
        const distance = Math.hypot(view.x - feet.x, view.z - feet.z);
        const tier = interestTier(
          distance,
          this.visiblePlayers.has(interestPairKey(receiver.id, view.id)),
          false
        );
        if (tier === "full") playersFor.push(view);
        else if (tier === "audio" && (Math.hypot(target.character.vx, target.character.vz) > 0.35 || target.reloading)) {
          playersFor.push(this.audioOnlyPlayerView(view));
        }
      }
      const monstersFor = [];
      for (const view of monsterViews) {
        const distance = Math.hypot(view.x - feet.x, view.z - feet.z);
        if (view.kind >= 3) {
          monstersFor.push(view);
          continue;
        }
        const tier = interestTier(
          distance,
          this.visibleMonsters.has(interestPairKey(receiver.id, view.id)),
          false,
          { full: INTEREST_FULL_RANGE, audio: 45 }
        );
        if (tier === "full") monstersFor.push(view);
        else if (tier === "audio") {
          const entity = monsterById.get(view.id);
          const moving = entity ? Math.hypot(entity.data.vx, entity.data.vz) > 0.3 : false;
          const loud = view.state === MonsterStateCode.Attack || view.state === MonsterStateCode.Special;
          if (moving || loud) monstersFor.push(this.audioOnlyMonsterView(view));
        }
      }
      receiver.lastSnapshotTick = this.tick;
      receiver.lastSnapshotSentAt = performance.now();
      receiver.snapshotSentAt.set(this.tick, receiver.lastSnapshotSentAt);
      if (receiver.snapshotSentAt.size > 80) {
        const cutoff = this.tick - 60;
        for (const tick of receiver.snapshotSentAt.keys()) {
          if (tick < cutoff) receiver.snapshotSentAt.delete(tick);
        }
      }
      const index = attachAck(playersFor, receiver.id, receiver.ackSeq);
      this.send(
        receiver,
        encodeSnapshot({
          tick: this.tick,
          serverTime: nowMs,
          players: playersFor,
          monsters: monstersFor
        })
      );
      if (index >= 0) clearAck(playersFor, index);
    }
  }
  /**
   * 遍历存活玩家的脚底位置，给 MatchDriver 用。
   *
   * 直接返回生成器而不是数组：每 tick 调一次，60Hz 下每 tick 分配一个数组
   * 就是每秒 60 次 GC 压力，而调用方只是遍历一遍。
   */
  *aliveActors() {
    for (const player of this.players.values()) {
      yield { id: player.id, alive: player.alive, downed: player.downed, feet: player.character.feet };
    }
  }
  /**
   * 把目标状态发给所有人。
   *
   * **只在内容变化时发**：这个包 12 字节、20Hz 全场广播，看起来不多，但它是
   * 全局单份状态 —— 大多数 tick 什么也没变（线索读条时进度在变、站着不动时
   * 一秒都不变）。比对用整包字段而不是"变化标志位"，因为字段少到这个程度，
   * 逐字段比对比维护一套脏标记更不容易漏。
   */
  publishObjective() {
    const buffer = encodeObjective(this.match.toPacket());
    const bytes = new Uint8Array(buffer);
    const last = this.lastObjective;
    if (last !== null && last.length === bytes.length && last.every((b6, i) => b6 === bytes[i])) return;
    this.lastObjective = bytes;
    for (const player of this.players.values()) this.send(player, buffer);
  }
  /**
   * 事件也按兴趣层投影：精确事件只给当事人/同队/看得见的人，枪声在
   * 120m 内给量化原点（保声音、不给厘米级雷达），其余直接不下发。
   * Death/MonsterDeath 没有坐标，保留全局击杀播报。
   */
  flushEvents() {
    if (this.pendingEvents.length === 0) return;
    for (const player of this.players.values()) {
      const events = [];
      for (const event of this.pendingEvents) {
        const projected = this.projectEvent(player, event);
        if (projected) events.push(projected);
      }
      if (events.length > 0) this.send(player, encodeEvents(events));
    }
    this.pendingEvents = [];
  }
  sameTeamId(receiver, id) {
    if (id === receiver.id) return true;
    const target = this.players.get(id);
    return !!target && target.team > 0 && target.team === receiver.team;
  }
  eventDistance(receiver, point) {
    const eye = receiver.character.eye;
    return Math.hypot(point.x - eye.x, point.y - eye.y, point.z - eye.z);
  }
  quantizeEventPoint(point) {
    return {
      x: quantizePosition(point.x, INTEREST_AUDIO_QUANTUM * 2),
      y: quantizePosition(point.y, INTEREST_AUDIO_QUANTUM * 2),
      z: quantizePosition(point.z, INTEREST_AUDIO_QUANTUM * 2)
    };
  }
  projectEvent(receiver, event) {
    switch (event.kind) {
      case EventKind.Shot: {
        if (this.sameTeamId(receiver, event.playerId)) return event;
        if (this.visiblePlayers.has(interestPairKey(receiver.id, event.playerId))) return event;
        if (this.eventDistance(receiver, event.origin) > INTEREST_EVENT_AUDIO_RANGE) return null;
        return {
          ...event,
          origin: this.quantizeEventPoint(event.origin),
          dir: { x: 0, y: 0, z: 0 }
        };
      }
      case EventKind.Hit: {
        if (this.sameTeamId(receiver, event.attackerId) || this.sameTeamId(receiver, event.victimId) || this.visiblePlayers.has(interestPairKey(receiver.id, event.attackerId)) || this.visiblePlayers.has(interestPairKey(receiver.id, event.victimId))) {
          return event;
        }
        return null;
      }
      case EventKind.Respawn: {
        if (this.sameTeamId(receiver, event.playerId)) return event;
        if (this.visiblePlayers.has(interestPairKey(receiver.id, event.playerId))) return event;
        return null;
      }
      case EventKind.MonsterHit: {
        if (this.sameTeamId(receiver, event.attackerId) || this.visibleMonsters.has(interestPairKey(receiver.id, event.monsterId))) {
          return event;
        }
        return null;
      }
      case EventKind.MonsterShot: {
        if (this.visibleMonsters.has(interestPairKey(receiver.id, event.monsterId))) return event;
        if (this.eventDistance(receiver, event.origin) > INTEREST_EVENT_AUDIO_RANGE) return null;
        return {
          ...event,
          origin: this.quantizeEventPoint(event.origin),
          dir: { x: 0, y: 0, z: 0 },
          distance: Math.round(event.distance / 4) * 4
        };
      }
      case EventKind.MonsterDeath:
      case EventKind.Death:
      case EventKind.BossPulse:
        return event;
      default:
        return null;
    }
  }
  send(player, buffer) {
    if (player.socket.readyState !== 1) return;
    if (player.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      try {
        player.socket.close(4011, "\u4E0B\u884C\u79EF\u538B \xB7 \u8FDE\u63A5\u5DF2\u65AD\u5F00");
      } catch {
      }
      return;
    }
    player.socket.send(buffer);
  }
  /**
   * 选一个出生点：**优先离所有人最远的那个**，而不是纯随机。
   *
   * 纯随机会让两个人以不可忽视的概率落在同一个点上（8 个点、2 个人，
   * 撞车概率 12.5%），而出生就贴脸的结果是"刚进游戏就被背后的人打死"。
   * 取最远点是 O(出生点 × 玩家数)，16 人 8 点也就 128 次距离计算，
   * 相比它在体验上消掉的随机灾难，这笔开销不值得省。
   *
   * 同时带一点随机扰动：完全确定的出生顺序会让玩家能预测"下一个进房的人
   * 从哪来"。用较大的随机下限保证候选之间不会因为浮点相等而总是选 index 0。
   */
  pickSpawnEntry() {
    const spawns = this.level.spawns;
    if (spawns.length === 0) {
      return { spawn: { x: 0, y: this.level.groundY, z: 0 }, index: 0 };
    }
    const occupied = [];
    for (const player of this.players.values()) occupied.push(player.character.feet);
    let best = spawns[0];
    let bestIndex = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < spawns.length; i++) {
      const spawn = spawns[i];
      let nearest = Infinity;
      for (const other of occupied) {
        const d = Math.hypot(spawn.x - other.x, spawn.z - other.z);
        if (d < nearest) nearest = d;
      }
      const score = (nearest === Infinity ? 1e6 : nearest) + this.spawnRng.float() * 4;
      if (score > bestScore) {
        bestScore = score;
        best = spawn;
        bestIndex = i;
      }
    }
    return { spawn: best, index: bestIndex };
  }
  pickSpawn() {
    return this.pickSpawnEntry().spawn;
  }
  /**
   * 同队共享出生点：锚点是首个队员入场时抽到的 spawn 下标，后续队员和
   * 所有人重生都用它；两名队员在锚点左右各偏 0.9m，避免胶囊重叠。
   */
  teamSpawn(team, slot) {
    if (team <= 0 || team >= 1e3) return null;
    const index = this.teamSpawnIndex.get(team);
    if (index === void 0) return null;
    const base = this.level.spawns[index];
    if (!base) return null;
    const offset = (Math.min(1, Math.max(0, slot)) * 2 - 1) * 0.9;
    return { x: base.x + offset, y: base.y, z: base.z };
  }
  /** 重生/回合重开时的出生点：有队伍锚点就用锚点，否则抽一个并记住。 */
  spawnForPlayer(player) {
    if (player.team > 0 && player.team < 1e3) {
      const anchored = this.teamSpawn(player.team, player.teamSlot);
      if (anchored) return anchored;
    }
    const entry = this.pickSpawnEntry();
    if (player.team > 0 && player.team < 1e3 && !this.teamSpawnIndex.has(player.team)) {
      this.teamSpawnIndex.set(player.team, entry.index);
    }
    return entry.spawn;
  }
  /** 给 /api/game/status 用的自述，避免外部读私有字段。 */
  describe() {
    const roster = [];
    for (const player of this.players.values()) {
      roster.push({ id: player.id, name: player.nickname, team: player.team, alive: player.alive });
    }
    return {
      id: this.id,
      tick: this.tick,
      players: this.players.size,
      secondsLeft: this.match.state.secondsLeft,
      phase: this.match.state.phase,
      roster
    };
  }
};
function pushSample(list, value) {
  list.push(value);
  if (list.length > 240) list.shift();
}
function sampleStats(list) {
  if (list.length === 0) return { n: 0, p50: 0, p99: 0, max: 0, over30: 0 };
  const sorted = [...list].sort((a, b6) => a - b6);
  const at = (q) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 100) / 100;
  return {
    n: sorted.length,
    p50: at(0.5),
    p99: at(0.99),
    max: Math.round(sorted[sorted.length - 1] * 100) / 100,
    over30: list.filter((v) => v > 30).length
  };
}
var LOOT_ITEM_BY_KEY = new Map(
  Object.entries(LOOT_ITEM_KEY).map(([id, key]) => [key, Number(id)])
);

// E:/GithubProject/dead_kill/server/src/worlds.ts
function resolveLevelId(requested, fallback = DEFAULT_LEVEL_ID) {
  const safeFallback = Object.hasOwn(LEVELS, fallback) ? fallback : DEFAULT_LEVEL_ID;
  if (!requested) return { levelId: safeFallback, rejected: null };
  if (Object.hasOwn(LEVELS, requested)) return { levelId: requested, rejected: null };
  return { levelId: safeFallback, rejected: requested };
}
var MAX_ROOM_REGISTRATIONS = 64;
var EMPTY_ROOM_TTL_MS = 30 * 6e4;
var WorldRegistry = class {
  worlds = /* @__PURE__ */ new Map();
  /** matchId -> 关卡 id。世界被清扫掉时一起删，避免这张表无限增长。 */
  levels = /* @__PURE__ */ new Map();
  /**
   * matchId -> 时段（day / night）。没登记的 matchId 不在表里，世界全池抽。
   *
   * 和 levels 一样是世界级的属性：它决定的是"这一局是白昼还是夜"，进世界
   * 之后由 modifier 固化，客户端从目标包读回来。
   */
  times = /* @__PURE__ */ new Map();
  /** matchId -> 空房登记时间。只用于回收"创建了但一直没人进"的房间。 */
  registeredAt = /* @__PURE__ */ new Map();
  defaultLevelId;
  onSettle;
  onRaidStart;
  onExtract;
  maxActiveWorlds;
  rssLimitMb;
  rss;
  sweeper = null;
  /**
   * @param defaultLevelId 没有登记过图（旧客户端 / 直接取世界）时用哪张图。
   *   非法 id 会被静默换成 DEFAULT_LEVEL_ID —— 构造期抛错会让整个服务起不来，
   *   而"少一张图"远比"服务挂了"可接受。
   */
  constructor(defaultLevelId = DEFAULT_LEVEL_ID, options = {}) {
    this.defaultLevelId = resolveLevelId(defaultLevelId).levelId;
    this.onSettle = options.onSettle;
    this.onRaidStart = options.onRaidStart;
    this.onExtract = options.onExtract;
    this.maxActiveWorlds = Math.max(1, options.maxActiveWorlds ?? 2);
    this.rssLimitMb = Math.max(64, options.rssLimitMb ?? 380);
    this.rss = options.rss ?? (() => process.memoryUsage().rss);
  }
  /**
   * 创建新世界前的准入检查。
   *
   * 为什么必须放在 registry.get 之外：`?match=` 是客户端随便填的，WS 路径
   * 不经过 `POST /api/rooms`，所以 64 房登记上限挡不住它。一个已登录用户
   * 开 20 条连接、每条不同 match，就能建 20 个 60Hz Rapier 世界。
   */
  admit(matchId) {
    if (this.worlds.has(matchId)) return { ok: true };
    let active = 0;
    for (const world of this.worlds.values()) {
      if (world.playerCount > 0) active++;
    }
    if (active >= this.maxActiveWorlds) {
      return {
        ok: false,
        reason: `\u6D3B\u8DC3\u4E16\u754C\u5DF2\u8FBE\u4E0A\u9650\uFF08${active}/${this.maxActiveWorlds}\uFF09`
      };
    }
    const rssMb = Math.round(this.rss() / (1024 * 1024));
    if (rssMb >= this.rssLimitMb) {
      return { ok: false, reason: `\u670D\u52A1\u7AEF\u5185\u5B58\u6C34\u4F4D\u8FC7\u9AD8\uFF08${rssMb}MB / ${this.rssLimitMb}MB\uFF09` };
    }
    return { ok: true };
  }
  /**
   * 登记"这个 matchId 要进哪张图"，返回**实际**生效的关卡 id。
   *
   * 握手时调用（Hello 里带着客户端想进的图）。四种情况：
   *  - 第一次登记：采纳请求（未知 id 回落到默认图并记一条日志）。
   *  - 已登记过同一张图：幂等返回。
   *  - 已登记过**别的**图，但世界已经空了（`playerCount === 0`）：**采纳新请求**，
   *    顺手销毁那个空世界。原先这里是"一律不换"，后果是房号一旦被谁用过，
   *    这张图就被永久钉死 —— 玩家在大厅换地图卡、换的却是同一张，表现为
   *    「四张图都一样」。空世界里没有任何物理状态可保，换图是安全的。
   *  - 已登记过**别的**图且里面还有人：保持已有世界的图并记日志。不能换 ——
   *    中途换图会让先来的玩家被塞进另一套几何。
   */
  registerLevel(matchId, requested) {
    const { levelId, rejected } = resolveLevelId(requested, this.defaultLevelId);
    if (rejected !== null) {
      console.warn(
        `[worlds] \u5339\u914D ${matchId} \u8BF7\u6C42\u7684\u5173\u5361 "${rejected}" \u4E0D\u5B58\u5728\uFF0C\u56DE\u843D\u5230 ${levelId}\uFF08\u53EF\u9009: ${LEVEL_IDS.join(", ")}\uFF09`
      );
    }
    const existing = this.levels.get(matchId);
    if (existing !== void 0) {
      if (existing === levelId) return existing;
      const world = this.worlds.get(matchId);
      if (world === void 0 || world.playerCount === 0) {
        if (world) {
          world.dispose();
          this.worlds.delete(matchId);
        }
        this.levels.set(matchId, levelId);
        this.registeredAt.set(matchId, Date.now());
        console.info(`[worlds] \u5339\u914D ${matchId} \u7A7A\u573A\uFF0C\u6309\u8BF7\u6C42\u4ECE ${existing} \u6362\u6210 ${levelId}`);
        return levelId;
      }
      console.warn(
        `[worlds] \u5339\u914D ${matchId} \u5DF2\u7ECF\u5728 ${existing} \u4E0A\uFF0C\u5FFD\u7565\u65B0\u8BF7\u6C42 ${levelId}\uFF08\u4E16\u754C\u4E0D\u4E2D\u9014\u6362\u56FE\uFF1A\u91CC\u9762\u8FD8\u6709 ${world.playerCount} \u4EBA\uFF09`
      );
      return existing;
    }
    this.levels.set(matchId, levelId);
    this.registeredAt.set(matchId, Date.now());
    return levelId;
  }
  /**
   * 登记"这一局要白天还是夜里"。
   *
   * 与关卡同一套规则：**第一个进来的客户端决定**，后来的只能跟随。理由一样 ——
   * 世界一旦建好，光照/雾/怪物数量都按当时的 modifier 铺下去了，中途改时段
   * 等于把整局的氛围换掉，而玩家可能正趴在草丛里。
   *
   * 返回最终生效的时段；null = 没指定（旧客户端），由 World 自己全池抽。
   * 空场时可以改（和换图一样），这样"上一局玩的是夜、下一局想试白天"不必
   * 换个房号。
   */
  registerTime(matchId, requested) {
    const asked = isTimeBand(requested) ? requested : null;
    if (asked === null) return this.times.get(matchId) ?? null;
    const existing = this.times.get(matchId);
    if (existing === void 0 || existing === asked) {
      this.times.set(matchId, asked);
      return asked;
    }
    const world = this.worlds.get(matchId);
    if (world === void 0 || world.playerCount === 0) {
      if (world) {
        world.dispose();
        this.worlds.delete(matchId);
      }
      this.times.set(matchId, asked);
      console.info(`[worlds] \u5339\u914D ${matchId} \u7A7A\u573A\uFF0C\u65F6\u6BB5 ${existing} \u2192 ${asked}`);
      return asked;
    }
    console.warn(
      `[worlds] \u5339\u914D ${matchId} \u5DF2\u7ECF\u8DD1\u5728 ${existing}\uFF0C\u5FFD\u7565\u65F6\u6BB5\u8BF7\u6C42 ${asked}\uFF08\u91CC\u9762\u8FD8\u6709 ${world.playerCount} \u4EBA\uFF09`
    );
    return existing;
  }
  /** 这个 matchId 登记的时段；null = 没指定，世界按旧规则全池抽。 */
  timeBandOf(matchId) {
    return this.times.get(matchId) ?? null;
  }
  /** 大厅创建房间时防止撞上已有 id / 世界。 */
  has(matchId) {
    return this.levels.has(matchId) || this.worlds.has(matchId);
  }
  /** 当前登记的房间数（含空房），用于创建上限。 */
  get roomCount() {
    return this.levels.size;
  }
  /**
   * 大厅房间列表：活跃世界 + 已创建但还没人进的空房。
   *
   * 空房必须出现在列表里，否则"创建房间"之后别人在列表里永远找不到它 ——
   * 只能靠房号手输，那就等于没有房间列表。
   */
  listRooms() {
    const out = [];
    for (const world of this.worlds.values()) {
      const description = world.describe();
      out.push({ ...description, levelId: this.levelIdOf(description.id) });
    }
    for (const [id, levelId] of this.levels) {
      if (this.worlds.has(id)) continue;
      out.push({ id, levelId, players: 0, secondsLeft: 0, phase: "lobby", roster: [] });
    }
    out.sort((a, b6) => b6.players - a.players || a.id.localeCompare(b6.id));
    return out;
  }
  canCreateRoom() {
    return this.levels.size < MAX_ROOM_REGISTRATIONS;
  }
  /** 这个 matchId 实际用的关卡 id（未登记 = 默认图）。Welcome 包要用它回传。 */
  levelIdOf(matchId) {
    return this.levels.get(matchId) ?? this.defaultLevelId;
  }
  /**
   * 取一个世界，不存在就建。
   *
   * 建完立刻 `start()`：tick 循环必须在第一个玩家入场之前跑起来，
   * 否则握手到第一 tick 之间加入的玩家会看到一个静止的世界。
   */
  get(matchId) {
    let world = this.worlds.get(matchId);
    if (!world) {
      world = new World2({
        id: matchId,
        level: this.levelOf(matchId),
        timeBand: this.timeBandOf(matchId),
        onEmpty: (id) => this.scheduleSweep(id),
        onSettle: this.onSettle,
        onRaidStart: this.onRaidStart,
        onExtract: this.onExtract
      });
      this.worlds.set(matchId, world);
    }
    world.start();
    return world;
  }
  /** 当前活跃世界数，给 /api/game/status 用。满员判定、容量观测都靠它。 */
  get size() {
    return this.worlds.size;
  }
  /** 关卡对象永远来自 getLevel：保证 LevelDef 与登记的 id 一致，不会互相打架。 */
  levelOf(matchId) {
    return getLevel(this.levelIdOf(matchId));
  }
  /** 状态接口：每个世界用哪张图必须能一眼看出来，否则"谁在跑 chapel"只能靠猜。 */
  describe() {
    return {
      worlds: [...this.worlds.values()].map((w) => {
        const description = w.describe();
        return { ...description, levelId: this.levelIdOf(description.id) };
      })
    };
  }
  /**
   * 卡顿自检（`/api/game/diag`）。
   *
   * 玩家报"多台设备同时卡"时，服务端必须能自证清白或认领责任：
   * pumpGap 是事件循环的空转间隔（GC/同步写盘会让它冲到几十毫秒以上，
   * 所有房间同时停），phases 能把慢归到 AI/物理/广播某一段。
   */
  describeDiag() {
    return {
      worlds: [...this.worlds.values()].map((w) => {
        const diag = w.diagnostics();
        return { ...diag, levelId: this.levelIdOf(diag.id) };
      })
    };
  }
  /**
   * 定期清扫空世界。
   *
   * 用 30 秒的粗粒度轮询而不是给每个世界挂一个 setTimeout：
   * 世界可能被反复进出，反复 clearTimeout/setTimeout 会漏一个就永久泄漏
   * 一个 World（以及它那 8~20MB 的 WASM 内存）。轮询的代价是"多留了最多
   * 30 秒"，比泄漏便宜得多。
   */
  startSweeper() {
    if (this.sweeper) return;
    this.sweeper = setInterval(() => this.sweep(), 3e4);
    this.sweeper.unref?.();
  }
  stop() {
    if (this.sweeper) {
      clearInterval(this.sweeper);
      this.sweeper = null;
    }
    for (const world of this.worlds.values()) world.dispose();
    this.worlds.clear();
    this.levels.clear();
    this.times.clear();
  }
  scheduleSweep(_id) {
  }
  sweep() {
    const now = Date.now();
    for (const [id, world] of this.worlds) {
      if (world.idleFor(now) < WORLD_IDLE_TIMEOUT_MS) continue;
      world.dispose();
      this.worlds.delete(id);
      this.levels.delete(id);
      this.times.delete(id);
      this.registeredAt.delete(id);
    }
    for (const [id, at] of this.registeredAt) {
      if (this.worlds.has(id)) continue;
      if (now - at < EMPTY_ROOM_TTL_MS) continue;
      this.levels.delete(id);
      this.times.delete(id);
      this.registeredAt.delete(id);
    }
  }
};

// E:/GithubProject/dead_kill/server/src/game.ts
var DEFAULT_MAX_MSG_PER_SEC = 120;
function envInt(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
var ConnectionLimiter = class {
  byIp = /* @__PURE__ */ new Map();
  byUser = /* @__PURE__ */ new Map();
  maxPerIp;
  maxPerUser;
  constructor(maxPerIp = envInt("DK_MAX_WS_PER_IP", 8), maxPerUser = envInt("DK_MAX_WS_PER_USER", 4)) {
    this.maxPerIp = maxPerIp;
    this.maxPerUser = maxPerUser;
  }
  take(map, key, max) {
    const count = map.get(key) ?? 0;
    if (count >= max) return false;
    map.set(key, count + 1);
    return true;
  }
  drop(map, key) {
    const count = map.get(key) ?? 0;
    if (count <= 1) map.delete(key);
    else map.set(key, count - 1);
  }
  acquireIp(ip) {
    return this.take(this.byIp, ip, this.maxPerIp);
  }
  releaseIp(ip) {
    this.drop(this.byIp, ip);
  }
  acquireUser(userId) {
    return this.take(this.byUser, userId, this.maxPerUser);
  }
  releaseUser(userId) {
    this.drop(this.byUser, userId);
  }
};
var MAX_MESSAGE_BYTES = 4096;
function registerGame(app, options = {}) {
  const allowAnonymous = options.allowAnonymous ?? false;
  const maxPerSecond = options.maxMessagesPerSecond ?? DEFAULT_MAX_MSG_PER_SEC;
  const profiles = new ProfileStore(
    options.profilePath === void 0 ? void 0 : options.profilePath
  );
  const registry = new WorldRegistry(void 0, {
    onSettle: (userId, earned) => profiles.settle(userId, earned).coins,
    // 进局带货 / 撤离入库：档案是唯一账本，World 只负责"背包里有什么"。
    onRaidStart: (userId) => profiles.takePrep(userId),
    onExtract: (userId, items) => {
      profiles.depositItems(userId, items);
    },
    maxActiveWorlds: envInt("DK_MAX_WORLDS", 2),
    rssLimitMb: envInt("DK_MAX_RSS_MB", 380)
  });
  const limiter = new ConnectionLimiter();
  registry.startSweeper();
  app.addHook("onClose", async () => registry.stop());
  const physicsReady = initPhysics();
  const presences = /* @__PURE__ */ new Map();
  const presenceOwners = /* @__PURE__ */ new Map();
  const PRESENCE_TTL_MS = 45e3;
  const MAX_PRESENCE = 256;
  const sessionUser = (request) => options.authenticate?.(request)?.userId ?? null;
  const codeOwned = (request, code) => {
    const user = sessionUser(request);
    if (!user) return true;
    const owner = presenceOwners.get(code);
    return owner === void 0 || owner === user;
  };
  const cleanPresence = (now) => {
    for (const [code, entry] of presences) {
      if (now - entry.at > PRESENCE_TTL_MS) {
        presences.delete(code);
        presenceOwners.delete(code);
      }
    }
  };
  app.get("/api/presence", async () => {
    const now = Date.now();
    cleanPresence(now);
    return {
      ok: true,
      online: [...presences.values()].map(({ code, name, roomId, levelId }) => ({ code, name, roomId, levelId })).sort((a, b6) => a.name.localeCompare(b6.name))
    };
  });
  app.post("/api/presence", async (request, reply) => {
    const body = request.body ?? {};
    const code = sanitizePresenceCode(body.code);
    if (!code) {
      reply.code(400);
      return { ok: false, error: "\u597D\u53CB\u7801\u65E0\u6548" };
    }
    if (!codeOwned(request, code)) {
      reply.code(403);
      return { ok: false, error: "\u8BE5\u597D\u53CB\u7801\u5DF2\u88AB\u5176\u4ED6\u8D26\u53F7\u4F7F\u7528" };
    }
    if (body.leave === true) {
      presences.delete(code);
      presenceOwners.delete(code);
      return { ok: true };
    }
    const now = Date.now();
    cleanPresence(now);
    if (!presences.has(code) && presences.size >= MAX_PRESENCE) {
      reply.code(429);
      return { ok: false, error: "\u5728\u7EBF\u76EE\u5F55\u5DF2\u6EE1" };
    }
    const user = sessionUser(request);
    if (user) presenceOwners.set(code, user);
    presences.set(code, {
      code,
      name: sanitizePresenceName(body.name),
      roomId: sanitizePresenceRoom(body.roomId),
      levelId: sanitizePresenceLevel(body.levelId),
      at: now
    });
    return { ok: true };
  });
  const resolveProfileKey = (request, raw) => {
    if (options.authenticate) {
      const auth = options.authenticate(request);
      return auth ? sanitizeProfileId(auth.userId) : null;
    }
    return sanitizeProfileId(raw);
  };
  app.get("/api/profile", async (request, reply) => {
    const id = resolveProfileKey(
      request,
      request.query.profileId
    );
    if (!id) {
      reply.code(options.authenticate ? 401 : 400);
      return { ok: false, error: options.authenticate ? "\u672A\u767B\u5F55" : "\u6863\u6848 id \u65E0\u6548" };
    }
    return { ok: true, profile: profiles.view(id) };
  });
  app.get("/api/stash", async (request, reply) => {
    const id = resolveProfileKey(request, request.query.profileId);
    if (!id) {
      reply.code(options.authenticate ? 401 : 400);
      return { ok: false, error: options.authenticate ? "\u672A\u767B\u5F55" : "\u6863\u6848 id \u65E0\u6548" };
    }
    return { ok: true, coins: profiles.get(id).coins, stash: profiles.stashView(id) };
  });
  app.post("/api/stash", async (request, reply) => {
    const body = request.body ?? {};
    const id = resolveProfileKey(request, body.profileId);
    if (!id) {
      reply.code(options.authenticate ? 401 : 400);
      return { ok: false, error: options.authenticate ? "\u672A\u767B\u5F55" : "\u6863\u6848 id \u65E0\u6548" };
    }
    const action = parseStashAction(body.action);
    if (!action) {
      reply.code(400);
      return { ok: false, error: "\u975E\u6CD5\u4ED3\u5E93\u64CD\u4F5C" };
    }
    const result = profiles.stashAction(id, action);
    return {
      ok: result.error === void 0,
      error: result.error,
      notice: result.notice,
      coins: result.coins,
      stash: result.stash
    };
  });
  app.post("/api/profile/buy", async (request, reply) => {
    const body = request.body ?? {};
    const id = resolveProfileKey(request, body.profileId);
    const kind = typeof body.kind === "string" ? body.kind : "";
    const item = typeof body.id === "number" ? Math.floor(body.id) : Number(body.id);
    if (!id || !Number.isInteger(item)) {
      reply.code(400);
      return { ok: false, error: "\u6863\u6848/\u6761\u76EE\u65E0\u6548" };
    }
    const result = kind === "trait" ? profiles.buyTrait(id, item) : kind === "attachment" ? profiles.buyAttachment(id, item) : kind === "extras" ? profiles.buyExtras(id, item) : null;
    if (!result) {
      reply.code(400);
      return { ok: false, error: "\u672A\u77E5\u8D2D\u4E70\u7C7B\u578B" };
    }
    if (!result.ok) {
      reply.code(409);
      return { ok: false, error: result.error, profile: profiles.view(id) };
    }
    return {
      ok: true,
      cost: result.cost,
      profile: profiles.view(id)
    };
  });
  const parties = /* @__PURE__ */ new Map();
  const partyInvites = /* @__PURE__ */ new Map();
  const PARTY_MAX_MEMBERS = 2;
  const PARTY_TTL_MS = 2 * 60 * 6e4;
  const INVITE_TTL_MS = 6e4;
  const cleanParties = (now) => {
    for (const [id, invite] of partyInvites) {
      if (now - invite.at > INVITE_TTL_MS) partyInvites.delete(id);
    }
    for (const [id, party] of parties) {
      if (party.members.length === 0 || now - party.updatedAt > PARTY_TTL_MS) {
        parties.delete(id);
        for (const [inviteId, invite] of partyInvites) {
          if (invite.partyId === id) partyInvites.delete(inviteId);
        }
      }
    }
  };
  const partyOf = (code) => {
    for (const party of parties.values()) {
      if (party.members.some((member) => member.code === code)) return party;
    }
    return null;
  };
  const partyView = (party) => ({
    id: party.id,
    leader: party.leader,
    members: party.members.map((member) => ({ ...member })),
    roomId: party.roomId,
    levelId: party.levelId,
    launchedAt: party.launchedAt
  });
  app.get("/api/party/state", async (request, reply) => {
    const code = sanitizePresenceCode(request.query.code);
    if (code && !codeOwned(request, code)) {
      reply.code(403);
      return { ok: false, error: "\u65E0\u6743\u67E5\u770B\u8BE5\u597D\u53CB\u7801\u7684\u961F\u4F0D" };
    }
    const now = Date.now();
    cleanParties(now);
    const party = code ? partyOf(code) : null;
    return {
      ok: true,
      party: party ? partyView(party) : null,
      invites: code ? [...partyInvites.values()].filter((invite) => invite.toCode === code).map((invite) => ({
        id: invite.id,
        fromCode: invite.fromCode,
        fromName: invite.fromName
      })) : []
    };
  });
  app.post("/api/party/create", async (request, reply) => {
    const body = request.body ?? {};
    const code = sanitizePresenceCode(body.code);
    if (!code) {
      reply.code(400);
      return { ok: false, error: "\u597D\u53CB\u7801\u65E0\u6548" };
    }
    if (!codeOwned(request, code)) {
      reply.code(403);
      return { ok: false, error: "\u8BE5\u597D\u53CB\u7801\u5DF2\u88AB\u5176\u4ED6\u8D26\u53F7\u4F7F\u7528" };
    }
    const now = Date.now();
    cleanParties(now);
    const existing = partyOf(code);
    if (existing) return { ok: true, party: partyView(existing) };
    const id = createPartyId(parties);
    const party = {
      id,
      leader: code,
      members: [{ code, name: sanitizePresenceName(body.name) }],
      roomId: "",
      levelId: "",
      launchedAt: 0,
      updatedAt: now
    };
    parties.set(id, party);
    return { ok: true, party: partyView(party) };
  });
  app.post("/api/party/invite", async (request, reply) => {
    const body = request.body ?? {};
    const from = sanitizePresenceCode(body.fromCode);
    const to = sanitizePresenceCode(body.toCode);
    if (!codeOwned(request, from)) {
      reply.code(403);
      return { ok: false, error: "\u8BE5\u597D\u53CB\u7801\u5DF2\u88AB\u5176\u4ED6\u8D26\u53F7\u4F7F\u7528" };
    }
    const now = Date.now();
    cleanParties(now);
    const party = partyOf(from);
    if (!party || party.leader !== from) {
      reply.code(403);
      return { ok: false, error: "\u53EA\u6709\u961F\u957F\u53EF\u4EE5\u9080\u8BF7" };
    }
    if (!to || to === from) {
      reply.code(400);
      return { ok: false, error: "\u597D\u53CB\u7801\u65E0\u6548" };
    }
    if (party.members.some((member) => member.code === to)) {
      reply.code(409);
      return { ok: false, error: "\u5BF9\u65B9\u5DF2\u7ECF\u5728\u961F\u4F0D\u91CC" };
    }
    if (party.members.length >= PARTY_MAX_MEMBERS) {
      reply.code(409);
      return { ok: false, error: "\u961F\u4F0D\u5DF2\u6EE1" };
    }
    const target = presences.get(to);
    if (!target) {
      reply.code(404);
      return { ok: false, error: "\u597D\u53CB\u4E0D\u5728\u7EBF" };
    }
    for (const [id, invite2] of partyInvites) {
      if (invite2.partyId === party.id && invite2.toCode === to) partyInvites.delete(id);
    }
    const invite = {
      id: createInviteId(partyInvites),
      partyId: party.id,
      fromCode: from,
      fromName: party.members.find((member) => member.code === from)?.name ?? "\u961F\u957F",
      toCode: to,
      at: now
    };
    partyInvites.set(invite.id, invite);
    party.updatedAt = now;
    return { ok: true, invite: { id: invite.id } };
  });
  app.post("/api/party/accept", async (request, reply) => {
    const body = request.body ?? {};
    const code = sanitizePresenceCode(body.code);
    const inviteId = typeof body.inviteId === "string" ? body.inviteId : "";
    if (!codeOwned(request, code)) {
      reply.code(403);
      return { ok: false, error: "\u8BE5\u597D\u53CB\u7801\u5DF2\u88AB\u5176\u4ED6\u8D26\u53F7\u4F7F\u7528" };
    }
    const now = Date.now();
    cleanParties(now);
    const invite = partyInvites.get(inviteId);
    if (!code || !invite || invite.toCode !== code) {
      reply.code(404);
      return { ok: false, error: "\u9080\u8BF7\u5DF2\u5931\u6548" };
    }
    const party = parties.get(invite.partyId);
    if (!party) {
      partyInvites.delete(inviteId);
      reply.code(404);
      return { ok: false, error: "\u961F\u4F0D\u5DF2\u89E3\u6563" };
    }
    if (party.members.length >= PARTY_MAX_MEMBERS) {
      reply.code(409);
      return { ok: false, error: "\u961F\u4F0D\u5DF2\u6EE1" };
    }
    for (const [id, other] of parties) {
      if (id === party.id) continue;
      const before = other.members.length;
      other.members = other.members.filter((member) => member.code !== code);
      if (other.members.length !== before) {
        other.updatedAt = now;
        if (other.members.length === 0 || other.leader === code) {
          parties.delete(id);
          for (const [inviteKey, pending] of partyInvites) {
            if (pending.partyId === id) partyInvites.delete(inviteKey);
          }
        }
      }
    }
    const name = presences.get(code)?.name ?? sanitizePresenceName(void 0);
    party.members.push({ code, name });
    party.updatedAt = now;
    partyInvites.delete(inviteId);
    for (const [id, pending] of partyInvites) {
      if (pending.toCode === code) partyInvites.delete(id);
    }
    return { ok: true, party: partyView(party) };
  });
  app.post("/api/party/decline", async (request, reply) => {
    const body = request.body ?? {};
    const code = sanitizePresenceCode(body.code);
    if (!codeOwned(request, code)) {
      reply.code(403);
      return { ok: false, error: "\u8BE5\u597D\u53CB\u7801\u5DF2\u88AB\u5176\u4ED6\u8D26\u53F7\u4F7F\u7528" };
    }
    const inviteId = typeof body.inviteId === "string" ? body.inviteId : "";
    const invite = partyInvites.get(inviteId);
    if (invite && invite.toCode === code) partyInvites.delete(inviteId);
    return { ok: true };
  });
  app.post("/api/party/leave", async (request, reply) => {
    const body = request.body ?? {};
    const code = sanitizePresenceCode(body.code);
    if (!codeOwned(request, code)) {
      reply.code(403);
      return { ok: false, error: "\u8BE5\u597D\u53CB\u7801\u5DF2\u88AB\u5176\u4ED6\u8D26\u53F7\u4F7F\u7528" };
    }
    const now = Date.now();
    cleanParties(now);
    const party = partyOf(code);
    if (!party) return { ok: true };
    party.members = party.members.filter((member) => member.code !== code);
    party.updatedAt = now;
    if (party.members.length === 0 || party.leader === code) {
      parties.delete(party.id);
      for (const [id, invite] of partyInvites) {
        if (invite.partyId === party.id) partyInvites.delete(id);
      }
    }
    return { ok: true };
  });
  app.post("/api/party/room", async (request, reply) => {
    const body = request.body ?? {};
    const code = sanitizePresenceCode(body.code);
    if (!codeOwned(request, code)) {
      reply.code(403);
      return { ok: false, error: "\u8BE5\u597D\u53CB\u7801\u5DF2\u88AB\u5176\u4ED6\u8D26\u53F7\u4F7F\u7528" };
    }
    const party = partyOf(code);
    if (!party || party.leader !== code) {
      reply.code(403);
      return { ok: false, error: "\u53EA\u6709\u961F\u957F\u53EF\u4EE5\u9009\u623F" };
    }
    party.roomId = sanitizePresenceRoom(body.roomId);
    party.levelId = sanitizePresenceLevel(body.levelId);
    party.launchedAt = 0;
    party.updatedAt = Date.now();
    return { ok: true, party: partyView(party) };
  });
  app.post("/api/party/launch", async (request, reply) => {
    const body = request.body ?? {};
    const code = sanitizePresenceCode(body.code);
    if (!codeOwned(request, code)) {
      reply.code(403);
      return { ok: false, error: "\u8BE5\u597D\u53CB\u7801\u5DF2\u88AB\u5176\u4ED6\u8D26\u53F7\u4F7F\u7528" };
    }
    const party = partyOf(code);
    if (!party || party.leader !== code) {
      reply.code(403);
      return { ok: false, error: "\u53EA\u6709\u961F\u957F\u53EF\u4EE5\u51FA\u51FB" };
    }
    party.roomId = sanitizePresenceRoom(body.roomId);
    party.levelId = sanitizePresenceLevel(body.levelId);
    party.launchedAt = Date.now();
    party.updatedAt = party.launchedAt;
    return { ok: true, party: partyView(party) };
  });
  app.get("/api/game/status", async () => ({
    ok: true,
    protocolVersion: PROTOCOL_VERSION,
    tickRate: TICK_RATE,
    snapshotRate: SNAPSHOT_RATE,
    ...registry.describe()
  }));
  app.get("/api/game/diag", async () => ({
    ok: true,
    ...registry.describeDiag()
  }));
  app.get("/api/rooms", async () => ({
    ok: true,
    maxPlayers: MAX_PLAYERS,
    rooms: registry.listRooms()
  }));
  app.post("/api/rooms", async (request, reply) => {
    if (!registry.canCreateRoom()) {
      reply.code(409);
      return { ok: false, error: "\u623F\u95F4\u6570\u91CF\u5DF2\u8FBE\u4E0A\u9650\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5" };
    }
    const body = request.body ?? {};
    const requested = typeof body.levelId === "string" ? body.levelId : null;
    const id = createRoomId(registry);
    const { levelId } = resolveLevelId(requested);
    registry.registerLevel(id, levelId);
    return { ok: true, id, levelId };
  });
  app.get("/ws/game", { websocket: true }, (socket, request) => {
    handleConnection(socket, request, {
      registry,
      profiles,
      limiter,
      physicsReady,
      allowAnonymous,
      maxPerSecond,
      authenticate: options.authenticate,
      // partyId 只接受“这个好友码确实在该队伍里”的声明，不再让客户端
      // 随便填一个 id 就共享出生点/免友伤。
      isPartyMember: (partyId, code) => {
        if (!partyId) return true;
        const party = parties.get(partyId);
        return !!party && code !== "" && party.members.some((member) => member.code === code);
      },
      isPartyCodeOwner: (code, userId) => {
        if (!options.authenticate) return true;
        return presenceOwners.get(code) === userId;
      }
    });
  });
}
function handleConnection(socket, request, ctx) {
  const query = request.query;
  const matchId = sanitizeMatchId(query.match ?? "default");
  const clientId = sanitizeClientId(query.cid);
  if (!ctx.limiter.acquireIp(request.ip)) {
    socket.close(4029, "\u8FDE\u63A5\u6570\u8FC7\u591A \xB7 \u8BF7\u7A0D\u540E\u518D\u8BD5");
    return;
  }
  let ipHeld = true;
  let userHeld = "";
  let playerId = 0;
  let world = null;
  let closed = false;
  let profileKey = "";
  let partyCode = "";
  let tokens = ctx.maxPerSecond;
  const refill = setInterval(() => {
    tokens = ctx.maxPerSecond;
  }, 1e3);
  refill.unref?.();
  const HEARTBEAT_MS = 15e3;
  let pongSeen = true;
  const heartbeat = setInterval(() => {
    if (socket.readyState !== 1) return;
    if (!pongSeen) {
      socket.terminate();
      return;
    }
    pongSeen = false;
    try {
      socket.ping();
    } catch {
      socket.terminate();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();
  const cleanup = (detach) => {
    if (closed) return;
    closed = true;
    clearInterval(refill);
    clearInterval(heartbeat);
    if (ipHeld) {
      ctx.limiter.releaseIp(request.ip);
      ipHeld = false;
    }
    if (userHeld !== "") {
      ctx.limiter.releaseUser(userHeld);
      userHeld = "";
    }
    if (world && playerId) {
      if (detach) world.detachPlayer(playerId, socket);
      else world.removePlayer(playerId, socket);
    }
    world = null;
    playerId = 0;
  };
  socket.on("close", (code, reason) => {
    request.log.info(
      { playerId, code, reason: reason.toString(), matchId, ip: request.ip },
      "game ws closed"
    );
    cleanup(code !== 1e3 && code < 4e3);
  });
  socket.on("error", () => cleanup(true));
  socket.on("pong", () => {
    pongSeen = true;
  });
  const handshakeTimer = setTimeout(() => {
    if (!world) socket.close(4008, "\u63E1\u624B\u8D85\u65F6");
  }, 5e3);
  handshakeTimer.unref?.();
  socket.on("message", async (data) => {
    if (closed) return;
    tokens--;
    if (tokens < 0) {
      socket.close(4029, "\u6D88\u606F\u8FC7\u4E8E\u9891\u7E41");
      return;
    }
    const buffer = toArrayBuffer(data);
    if (!buffer || buffer.byteLength > MAX_MESSAGE_BYTES) {
      socket.close(4003, "\u975E\u6CD5\u6570\u636E\u5305");
      return;
    }
    if (!world) {
      await onHello(buffer);
      return;
    }
    if (buffer.byteLength < 1) return;
    if (!world.ownsPlayer(playerId, socket)) return;
    const kind = new DataView(buffer).getUint8(0);
    if (kind === Msg.SwitchSlot) {
      try {
        world.receiveSwitchSlot(playerId, decodeSwitchSlot(buffer));
      } catch {
        socket.close(4003, "\u5207\u67AA\u5305\u89E3\u6790\u5931\u8D25");
      }
      return;
    }
    if (kind === Msg.Loadout) {
      try {
        const loadout = decodeLoadout(buffer);
        const profile = ctx.profiles.get(profileKey || clientId || request.ip);
        const traits = clampSelectionToOwned(loadout.traits, profile.traitOwned);
        const build = sanitizeOwnedBuild(
          loadout.weaponId,
          loadout.build?.slots,
          profile.attachmentOwned
        );
        const extras = world.canLoadExtras(playerId) ? ctx.profiles.consumeExtras(profile.id, loadout.extras) : 0;
        const requestedParty = loadout.partyId ?? "";
        const partyId = ctx.isPartyMember(requestedParty, partyCode) ? requestedParty : "";
        world.receiveLoadout(
          playerId,
          loadout.weaponId,
          traits,
          loadout.contract,
          extras,
          loadout.attachment,
          loadout.squad,
          partyId,
          build
        );
        socket.send(
          encodeProfile({
            coins: profile.coins,
            traitOwned: profile.traitOwned,
            attachmentOwned: profile.attachmentOwned,
            extrasOwned: profile.extrasOwned,
            activeTraits: traits
          })
        );
      } catch {
        socket.close(4003, "\u9009\u67AA\u5305\u89E3\u6790\u5931\u8D25");
      }
      return;
    }
    if (kind === Msg.InventoryAction) {
      try {
        world.applyInventoryAction(playerId, decodeInventoryAction(buffer));
      } catch {
        socket.close(4003, "\u80CC\u5305\u64CD\u4F5C\u89E3\u6790\u5931\u8D25");
      }
      return;
    }
    if (kind !== Msg.Input) return;
    try {
      const packet = decodeInputPacket(buffer);
      world.receiveInput(playerId, packet.inputs.slice(0, MAX_INPUTS_PER_PACKET), packet.ackedTick);
    } catch {
      socket.close(4003, "\u8F93\u5165\u5305\u89E3\u6790\u5931\u8D25");
    }
  });
  async function onHello(buffer) {
    let hello;
    try {
      hello = decodeHello(buffer);
    } catch {
      socket.close(4003, "\u671F\u671B\u63E1\u624B\u5305");
      return;
    }
    if (hello.version !== PROTOCOL_VERSION) {
      socket.close(4001, `\u534F\u8BAE\u7248\u672C\u4E0D\u5339\u914D\uFF08\u670D\u52A1\u7AEF ${PROTOCOL_VERSION}\uFF09`);
      return;
    }
    let identity = null;
    if (ctx.authenticate) {
      identity = ctx.authenticate(request);
      if (!identity) {
        socket.close(4001, "\u672A\u767B\u5F55");
        return;
      }
    } else if (ctx.allowAnonymous) {
      identity = {
        // 优先用客户端带来的标签页 id：同一台机器开两个标签页时不会互相
        // 接管；旧客户端没有 cid 时退回 IP，行为与以前一致。
        userId: `anon:${clientId !== "" ? clientId : request.ip}`,
        nickname: hello.nickname.trim().slice(0, 16) || "\u730E\u4EBA"
      };
    } else {
      socket.close(4001, "\u672A\u914D\u7F6E\u9274\u6743");
      return;
    }
    const requestedProfile = sanitizeProfileId(hello.profileId);
    profileKey = !ctx.authenticate && requestedProfile ? requestedProfile : identity.userId;
    partyCode = sanitizePresenceCode(hello.partyCode);
    if (partyCode && !ctx.isPartyCodeOwner(partyCode, identity.userId)) partyCode = "";
    if (!ctx.limiter.acquireUser(identity.userId)) {
      socket.close(4029, "\u8BE5\u8D26\u53F7\u8FDE\u63A5\u6570\u8FC7\u591A");
      return;
    }
    userHeld = identity.userId;
    await ctx.physicsReady;
    const admission = ctx.registry.admit(matchId);
    if (!admission.ok) {
      socket.close(4010, admission.reason);
      return;
    }
    ctx.registry.registerLevel(matchId, hello.levelId);
    ctx.registry.registerTime(matchId, hello.timeBand);
    const target = ctx.registry.get(matchId);
    const requestedParty = hello.partyId ?? "";
    const partyId = ctx.isPartyMember(requestedParty, partyCode) ? requestedParty : "";
    const joined = target.addPlayer(
      socket,
      identity.nickname,
      identity.userId,
      partyId,
      profileKey
    );
    if (!joined) {
      socket.close(4009, "\u623F\u95F4\u5DF2\u6EE1");
      return;
    }
    if (!target.ownsPlayer(joined.id, socket)) {
      socket.close(4002, "\u8BE5\u89D2\u8272\u5DF2\u5728\u65B0\u7684\u8FDE\u63A5\u4E2D\u7EE7\u7EED\u6E38\u620F");
      return;
    }
    clearTimeout(handshakeTimer);
    world = target;
    playerId = joined.id;
    request.log.info(
      { playerId: joined.id, nickname: identity.nickname, matchId, ip: request.ip },
      "game joined"
    );
    socket.send(
      encodeWelcome({
        playerId: joined.id,
        tickRate: TICK_RATE,
        snapshotRate: SNAPSHOT_RATE,
        serverTime: target.tickCount * (1e3 / TICK_RATE),
        spawn: joined.spawn,
        // 回传**实际**用的图：客户端可能请求的是 chapel，但这个 matchId 的
        // 世界已经被别人按 quarry 建好了。客户端拿这个 id 校正自己的渲染。
        levelId: ctx.registry.levelIdOf(matchId)
      })
    );
  }
}
function toArrayBuffer(data) {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    const view = data;
    return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
  }
  if (Array.isArray(data)) {
    const merged = Buffer.concat(data);
    return merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength);
  }
  return null;
}
function createPartyId(parties) {
  for (let i = 0; i < 32; i++) {
    let id = "p-";
    for (let j = 0; j < 5; j++) {
      id += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
    }
    if (!parties.has(id)) return id;
  }
  return "p-" + Date.now().toString(36);
}
function createInviteId(invites) {
  for (let i = 0; i < 32; i++) {
    let id = "i-";
    for (let j = 0; j < 5; j++) {
      id += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
    }
    if (!invites.has(id)) return id;
  }
  return "i-" + Date.now().toString(36);
}
function sanitizePresenceCode(raw) {
  if (typeof raw !== "string") return "";
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 24);
}
function sanitizePresenceName(raw) {
  if (typeof raw !== "string") return "\u65E0\u540D\u730E\u4EBA";
  const name = raw.trim().replace(/\s+/g, " ").slice(0, 24);
  return name || "\u65E0\u540D\u730E\u4EBA";
}
function sanitizePresenceRoom(raw) {
  if (typeof raw !== "string") return "";
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
}
function sanitizePresenceLevel(raw) {
  if (typeof raw !== "string") return "";
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
}
var ROOM_CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
function createRoomId(registry) {
  for (let attempt = 0; attempt < 32; attempt++) {
    let id = "r-";
    for (let i = 0; i < 5; i++) {
      id += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
    }
    if (!registry.has(id)) return id;
  }
  return "r-" + Date.now().toString(36);
}
function sanitizeMatchId(raw) {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
  return cleaned || "default";
}
function sanitizeClientId(raw) {
  if (typeof raw !== "string") return "";
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 64);
}
export {
  registerGame
};
