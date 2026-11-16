// Lakeshore Town: the walkable Phaser scene. Only ever loaded with a dynamic import from GameCanvas (client side).
import * as Phaser from "phaser";
import type { ZoneId } from "../../../../../lib/visitor-events";
import { ZONES } from "../content";
import { buildTown, LAKE_TOP, MAP_H, MAP_W, ROAD_BOTTOM, ROAD_TOP, TILE, type Npc, type Town as TownMap } from "../map";
import { gameKeyBlocked } from "../keys";
import { sfx } from "../sfx";

export type TownApi = {
  /** Glow and sparkle on a building (finale lights). */
  light(zone: ZoneId, ms?: number): void;
  /** Animate gate `index` open (zone `index` cleared). */
  openGate(index: number): void;
  /** Sync markers and gates to a zone count without animation. */
  setZone(zone: number): void;
  setExtrasDone(ids: string[]): void;
  setPaused(paused: boolean): void;
  setAvatar(frame: number): void;
  /** Pan from the phone box to the player and hand over control. */
  start(): void;
  /** Finale camera: pan to a building (kept left of the call card), or back to following the player (null). */
  focus(zone: ZoneId | null): void;
};
export type TownOptions = {
  zone: number;
  avatar: number;
  extrasDone: string[];
  fontFamily: string;
  zoom: number;
  onTalk(id: string): void;
  /** Fired when the player reaches the phone box (walking up to it or pressing E/Space or tapping it). */
  onPhone(): void;
  onReady(api: TownApi): void;
};

const SPEED = 92; // px per second
const TALK_RANGE = 22;
const MOVE_KEYS: Record<string, "up" | "down" | "left" | "right"> = {
  ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
};
const OPEN_ANGLE = -140; // the boom swings up and away from the road
const C = {
  ink: "#3a1d1d", cream: "#fff3d6", gold: "#f2c14e", red: "#d64b3b", redDark: "#a8322b",
  wood: "#7a4a2a", woodLight: "#a86b3c", sand: "#ead9a6",
};
const WORLD_W = MAP_W * TILE;
const WORLD_H = MAP_H * TILE;

type GateState = { index: number; x: number; open: boolean; boom: Phaser.GameObjects.Image; lock: Phaser.GameObjects.Image };
type NpcView = { npc: Npc; sprite: Phaser.GameObjects.Sprite; shadow: Phaser.GameObjects.Image; marker: Phaser.GameObjects.Text; baseY: number };
type Target = { id: string; x: number; y: number };

function pixelTexture(scene: Phaser.Scene, key: string, rows: string[], pal: Record<string, string>) {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  const ctx = tex.getContext();
  rows.forEach((r, y) => [...r].forEach((ch, x) => {
    const c = pal[ch];
    if (c) { ctx.fillStyle = c; ctx.fillRect(x, y, 1, 1); }
  }));
  tex.refresh();
}

function canvasTexture(scene: Phaser.Scene, key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  draw(tex.getContext());
  tex.refresh();
}

export class TownScene extends Phaser.Scene {
  private opts!: TownOptions;
  private map!: TownMap;
  private player!: Phaser.GameObjects.Sprite;
  private playerShadow!: Phaser.GameObjects.Image;
  private pos = { x: 0, y: 0 };
  private vel = { x: 0, y: 0 };
  private held = new Set<string>(); // movement actions currently held: up, down, left, right
  private npcs: NpcView[] = [];
  private gates: GateState[] = [];
  private zone = 0;
  private extrasDone = new Set<string>();
  private paused = true;
  private path: { x: number; y: number }[] = [];
  private pendingTalk: string | null = null;
  private prompt!: Phaser.GameObjects.Container;
  private promptLabel!: Phaser.GameObjects.Text;
  private phoneSprite!: Phaser.GameObjects.Image;
  private phoneGlow!: Phaser.GameObjects.Image;
  private phonePointer!: Phaser.GameObjects.Container;
  private inPhone = false;
  private talkReadyAt = 0;
  private lastBump = 0;
  private stepClock = 0;
  private reportedAt = 0;
  private talkQueued = false;
  private dust!: Phaser.GameObjects.Particles.ParticleEmitter;
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private water: Phaser.GameObjects.TileSprite[] = [];
  private boards = new Map<string, { bg: Phaser.GameObjects.Graphics; key: Phaser.GameObjects.Image; draw: (cleared: boolean) => void }>();
  private glows = new Map<string, { glow: Phaser.GameObjects.Image; emitter: Phaser.GameObjects.Particles.ParticleEmitter; timer?: Phaser.Time.TimerEvent }>();
  private touch = false;

  constructor() {
    super("town");
  }

  init(data: TownOptions) {
    this.opts = data;
    this.zone = data.zone;
    this.extrasDone = new Set(data.extrasDone);
  }

  preload() {
    this.load.spritesheet("town", "/game/town.png", { frameWidth: TILE, frameHeight: TILE });
    this.load.spritesheet("chars", "/game/characters.png", { frameWidth: TILE, frameHeight: TILE });
  }

  create() {
    this.map = buildTown();
    this.touch = this.sys.game.device.input.touch;
    this.makeTextures();
    this.cameras.main.setBackgroundColor("#5ea64a");

    // Tile layers
    const tm = this.make.tilemap({ tileWidth: TILE, tileHeight: TILE, width: MAP_W, height: MAP_H });
    const ts = tm.addTilesetImage("town", "town", TILE, TILE, 0, 0)!;
    tm.createBlankLayer("ground", ts)!.putTilesAt(this.map.ground, 0, 0).setDepth(0);
    this.makeLake();
    tm.createBlankLayer("deco", ts)!.putTilesAt(this.map.deco, 0, 0).setDepth(2);
    tm.createBlankLayer("build", ts)!.putTilesAt(this.map.build, 0, 0).setDepth(3);

    this.makeBuildings();
    this.makeGates();
    this.makePhone();
    this.makeNpcs();
    this.makePlayer();
    this.makeUi();

    this.dust = this.add.particles(0, 0, "dust", {
      lifespan: 380, speed: { min: 4, max: 14 }, angle: { min: 200, max: 340 }, scale: { start: 1, end: 0.2 },
      alpha: { start: 0.7, end: 0 }, emitting: false,
    }).setDepth(9);
    this.sparks = this.add.particles(0, 0, "spark", {
      lifespan: 700, speed: { min: 20, max: 70 }, scale: { start: 1, end: 0 }, gravityY: 60,
      tint: [0xffe08a, 0xffffff, 0xf2c14e], emitting: false,
    }).setDepth(2000);

    // Input
    // Own window listeners instead of Phaser key capture: keys aimed at a focused button or field are left alone,
    // and default actions (page scroll) are only prevented for keys the game actually uses while it is running.
    const onDown = (e: KeyboardEvent) => {
      if (this.paused || gameKeyBlocked(e.target, e.code) || e.metaKey || e.ctrlKey || e.altKey) return;
      const move = MOVE_KEYS[e.code];
      if (move) { e.preventDefault(); this.held.add(move); return; }
      if (e.code === "KeyE" || e.code === "Space" || e.code === "Enter" || e.code === "NumpadEnter") {
        e.preventDefault();
        if (!e.repeat) this.talkQueued = true;
      }
    };
    const onUp = (e: KeyboardEvent) => { const move = MOVE_KEYS[e.code]; if (move) this.held.delete(move); };
    const onBlur = () => this.held.clear();
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    });
    // Queue talk presses from keydown events: a tap shorter than one frame would be lost by JustDown.
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => this.onTap(p.worldX, p.worldY));

    // Camera: start on the phone box so the goal is the first thing seen
    const cam = this.cameras.main;
    cam.setZoom(this.opts.zoom);
    cam.setBounds(0, 0, WORLD_W, WORLD_H);
    cam.setRoundPixels(true);
    cam.centerOn(this.map.phone.x, this.map.phone.y - 10);

    this.syncMarkers();
    this.opts.onReady(this.api());
  }

  // ---------- public API ----------
  private api(): TownApi {
    return {
      light: (zone, ms = 4000) => this.light(zone, ms),
      openGate: (i) => this.openGate(i),
      setZone: (z) => { this.zone = z; this.gates.forEach((g) => { if (g.index < z && !g.open) this.setGateOpen(g); }); this.syncMarkers(); },
      setExtrasDone: (ids) => { this.extrasDone = new Set(ids); this.syncMarkers(); },
      setPaused: (p) => this.setPaused(p),
      setAvatar: (f) => this.player.setFrame(f),
      start: () => this.start(),
      focus: (zone) => this.focus(zone),
    };
  }

  private start() {
    const cam = this.cameras.main;
    const done = () => {
      // Narrow views are short: aim the camera higher so the building signs stay on screen.
      const compact = cam.height / cam.zoom < 200;
      cam.startFollow(this.player, true, 0.14, 0.14, 0, compact ? 62 : 6);
      this.setPaused(false);
      this.floatText(this.pos.x, this.pos.y - 22, "Head east to the phone box!", C.cream);
    };
    if (!this.sys.isActive()) return done();
    cam.pan(this.pos.x, this.pos.y - (cam.height / cam.zoom < 200 ? 62 : 6), 1500, "Sine.easeInOut", true, (_c: Phaser.Cameras.Scene2D.Camera, t: number) => {
      if (t === 1) done();
    });
  }

  private focus(zone: ZoneId | null) {
    const cam = this.cameras.main;
    const compact = cam.height / cam.zoom < 200;
    if (!zone) {
      cam.startFollow(this.player, true, 0.14, 0.14, 0, compact ? 62 : 6);
      return;
    }
    const b = this.map.buildings.find((bb) => bb.id === zone);
    if (!b) return;
    cam.stopFollow();
    const cx = b.x * TILE + (b.tiles[0].length * TILE) / 2;
    const cy = b.y * TILE + (b.tiles.length * TILE) / 2;
    // On wide screens the call card sits on the right of the stage: keep the building in the left part of the view.
    const shift = compact ? 0 : (cam.width / cam.zoom) * 0.17;
    cam.pan(cx + shift, cy + 14, 650, "Sine.easeInOut", true);
  }

  private setPaused(p: boolean) {
    this.paused = p;
    this.held.clear();
    this.path = [];
    this.pendingTalk = null;
    this.talkQueued = false;
    if (!p) this.talkReadyAt = this.time.now + 250;
    this.prompt?.setVisible(false);
  }

  // ---------- textures (drawn in code: water, gates, phone box, mast, effects) ----------
  private makeTextures() {
    canvasTexture(this, "water", 32, 16, (g) => {
      g.fillStyle = "#4a93cf"; g.fillRect(0, 0, 32, 16);
      g.fillStyle = "#3f84bf";
      [[0, 3, 9], [14, 9, 8], [24, 13, 6], [5, 14, 5]].forEach(([x, y, w]) => g.fillRect(x, y, w, 1));
      g.fillStyle = "#8cc9ee";
      [[3, 2, 4], [18, 6, 5], [9, 11, 3], [27, 4, 3]].forEach(([x, y, w]) => g.fillRect(x, y, w, 1));
    });
    canvasTexture(this, "water2", 48, 24, (g) => {
      g.fillStyle = "#cfeeff";
      [[6, 5, 2], [30, 15, 3], [40, 3, 2], [17, 20, 2]].forEach(([x, y, w]) => g.fillRect(x, y, w, 1));
    });
    canvasTexture(this, "glow", 64, 64, (g) => {
      const r = g.createRadialGradient(32, 32, 2, 32, 32, 32);
      r.addColorStop(0, "rgba(255,226,140,1)"); r.addColorStop(0.5, "rgba(255,200,110,0.45)"); r.addColorStop(1, "rgba(255,190,90,0)");
      g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    });
    pixelTexture(this, "spark", [".w.", "www", ".w."], { w: "#ffffff" });
    pixelTexture(this, "dust", [".dd.", "dddd", "dddd", ".dd."], { d: "#f3e2b8" });
    canvasTexture(this, "shadow", 12, 5, (g) => { g.fillStyle = "rgba(40,30,20,0.28)"; g.beginPath(); g.ellipse(6, 2.5, 6, 2.5, 0, 0, Math.PI * 2); g.fill(); });
    pixelTexture(this, "lock", ["..kkk..", ".k...k.", ".k...k.", "kyyyyyk", "kyykyyk", "kyykyyk", "kyyyyyk", "kkkkkkk"], { k: C.ink, y: C.gold });
    pixelTexture(this, "post", [
      "kkkkkkkk", "kwwwwwwk", "kWwwwwWk", "kwwwwwwk", "kWwwwwWk", "kwwwwwwk", "kWwwwwWk", "kwwwwwwk", "kkkkkkkk",
    ], { k: C.ink, w: C.woodLight, W: C.wood });
    // Boom barrier: red and cream stripes, 6 x 46, hangs from its pivot across the road
    canvasTexture(this, "boom", 6, 46, (g) => {
      g.fillStyle = C.ink; g.fillRect(0, 0, 6, 46);
      for (let y = 1; y < 45; y++) { g.fillStyle = Math.floor((y - 1) / 6) % 2 === 0 ? C.red : C.cream; g.fillRect(1, y, 4, 1); }
      g.fillStyle = "rgba(255,255,255,0.35)"; g.fillRect(1, 1, 1, 44);
    });
    pixelTexture(this, "phonebox", [
      "....kkkkkkkk....",
      "...kyyrrrrrrk...",
      "..kkkkkkkkkkkk..",
      ".krrrrrrrrrrrrk.",
      ".krccccccccccrk.",
      ".krckckkckckcrk.",
      ".krccccccccccrk.",
      ".krrrrrrrrrrrrk.",
      ".krkkkkkkkkkkrk.",
      ".krkwwkwwkwwkrk.",
      ".krkwwkwwkwwkrk.",
      ".krkkkkkkkkkkrk.",
      ".krkwwkwwkwwkrk.",
      ".krkwwkwwkwwkrk.",
      ".krkkkkkkkkkkrk.",
      ".krkwwkwwkwwkrk.",
      ".krkwwkwwkwwkyk.",
      ".krkkkkkkkkkkrk.",
      ".krkwwkwwkwwkrk.",
      ".krkwwkwwkwwkrk.",
      ".krkkkkkkkkkkrk.",
      ".krrrrrrrrrrrrk.",
      ".krddddddddddrk.",
      ".kkkkkkkkkkkkkk.",
    ], { k: C.ink, r: C.red, d: C.redDark, y: "#f58a7a", c: C.cream, w: "#ffe7a8" });
    pixelTexture(this, "handset", [
      ".kk...kk.", "kyyk.kyyk", "kyyykyyyk", ".kyyyyyk.", "..kkkkk..",
    ], { k: C.ink, y: C.cream });
    pixelTexture(this, "mast", [
      "...r...", "..rrr..", "...r...", "...k...", "..kgk..", "..g.g..", "..kgk..", "..g.g..",
      ".kgkgk.", ".g...g.", ".kgkgk.", ".g...g.", "kgkgkgk", "g.....g", "kgkgkgk",
    ], { k: "#4b5563", g: "#9aa5b1", r: C.red });
    canvasTexture(this, "keycap", 13, 13, (g) => {
      g.fillStyle = C.ink; g.fillRect(1, 0, 11, 13); g.fillRect(0, 1, 13, 11);
      g.fillStyle = "#c9a46a"; g.fillRect(1, 1, 11, 11);
      g.fillStyle = C.cream; g.fillRect(1, 1, 11, 9);
    });
  }

  private makeLake() {
    const top = LAKE_TOP * TILE;
    const h = WORLD_H - top;
    const sand = this.add.graphics().setDepth(1);
    sand.fillStyle(0xead9a6).fillRect(0, top - 3, WORLD_W, 4);
    sand.fillStyle(0xd4bf86).fillRect(0, top, WORLD_W, 1);
    this.water.push(this.add.tileSprite(0, top + 1, WORLD_W, h, "water").setOrigin(0).setDepth(1));
    this.water.push(this.add.tileSprite(0, top + 1, WORLD_W, h, "water2").setOrigin(0).setDepth(1).setAlpha(0.8));
    const foam = this.add.graphics().setDepth(1);
    foam.fillStyle(0xe8f6ff, 0.9);
    for (let x = 0; x < WORLD_W; x += 6) foam.fillRect(x, top + 1, 4, 1);
    // lily pads
    const pads = this.add.graphics().setDepth(1);
    for (let i = 0; i < 26; i++) {
      const x = 24 + ((i * 97) % (WORLD_W - 48));
      const y = top + 14 + ((i * 37) % (h - 22));
      pads.fillStyle(0x3f8f45).fillCircle(x, y, 3);
      pads.fillStyle(0x6cc06a).fillCircle(x - 1, y - 1, 2);
      if (i % 4 === 0) pads.fillStyle(0xffd1e0).fillRect(x + 1, y - 2, 2, 2);
    }
    // pier where the fisher sits
    const p = this.map.pier;
    const pier = this.add.graphics().setDepth(1);
    pier.fillStyle(0x5a3a22).fillRect(p.x * TILE - 1, p.y * TILE - 2, p.w * TILE + 2, p.h * TILE + 2);
    for (let y = 0; y < p.h * TILE; y += 4) {
      pier.fillStyle(y % 8 === 0 ? 0xb07a45 : 0x9a6838).fillRect(p.x * TILE, p.y * TILE - 2 + y, p.w * TILE, 3);
    }
    pier.fillStyle(0x4a2e1a).fillRect(p.x * TILE, (p.y + p.h) * TILE - 1, 3, 4).fillRect((p.x + p.w) * TILE - 3, (p.y + p.h) * TILE - 1, 3, 4);
  }

  private text(x: number, y: number, s: string, size: number, color: string, stroke = C.ink) {
    // Pixelify Sans draws "fi" and "fl" as ligatures that read badly at this size; a zero-width non-joiner splits them.
    return this.add.text(x, y, s.replace(/f(?=[il])/g, "f\u200c"), {
      fontFamily: this.opts.fontFamily, fontSize: `${size}px`, color, stroke, strokeThickness: Math.max(2, Math.round(size / 4)),
      resolution: this.opts.zoom,
    });
  }

  private makeBuildings() {
    for (const b of this.map.buildings) {
      const w = b.tiles[0].length * TILE;
      const cx = b.x * TILE + w / 2;
      let top = b.y * TILE;
      if (b.id === "relay") {
        const mast = this.add.image(cx, top + 1, "mast").setOrigin(0.5, 1).setDepth(4);
        const beacon = this.add.image(cx, mast.y - mast.height + 2, "glow").setScale(0.18).setBlendMode(Phaser.BlendModes.ADD).setDepth(4);
        this.tweens.add({ targets: beacon, alpha: { from: 1, to: 0.2 }, duration: 700, yoyo: true, repeat: -1 });
        this.time.addEvent({ delay: 1400, loop: true, callback: () => this.radioWave(cx, mast.y - mast.height + 2) });
        top -= mast.height;
      }
      const name = this.text(cx, 0, b.name, 9, C.cream).setOrigin(0.5, 0).setDepth(1000);
      const sub = this.text(cx, 0, b.component, 7, "#ffe2a0").setOrigin(0.5, 0).setDepth(1000);
      const bw = Math.max(name.width, sub.width) + 10;
      const bh = name.height + sub.height + 2;
      const by = top - bh - 3;
      name.setY(by + 2);
      sub.setY(by + 1 + name.height);
      const bg = this.add.graphics().setDepth(999);
      const key = this.add.image(cx + bw / 2 - 1, by + 1, "town", 117).setDepth(1001).setScale(0.75).setVisible(false);
      const draw = (cleared: boolean) => {
        bg.clear();
        bg.fillStyle(0x3a1d1d).fillRoundedRect(cx - bw / 2 - 1, by - 1, bw + 2, bh + 2, 3);
        bg.fillStyle(cleared ? 0x8a5a2b : 0x7a4a2a).fillRoundedRect(cx - bw / 2, by, bw, bh, 2);
        bg.lineStyle(1, cleared ? 0xf2c14e : 0xa86b3c).strokeRoundedRect(cx - bw / 2 + 1, by + 1, bw - 2, bh - 2, 2);
        key.setVisible(cleared);
      };
      draw(false);
      this.boards.set(b.id, { bg, key, draw });
    }
    if (this.map.buildings.find((b) => b.id === "desk")) {
      const d = this.map.buildings.find((b) => b.id === "desk")!;
      // a clinic cross on the Front Desk wall
      const g = this.add.graphics().setDepth(4);
      const x = d.x * TILE + 3.5 * TILE;
      const y = d.y * TILE + 7;
      g.fillStyle(0xffffff).fillRect(x - 4, y - 1, 9, 6).fillRect(x - 1, y - 4, 3, 12);
      g.fillStyle(0x0f9d8a).fillRect(x - 3, y, 7, 4).fillRect(x, y - 3, 1, 10);
    }
    // Welcome sign text bubble target is handled as a talk target ("sign")
  }

  private radioWave(x: number, y: number) {
    if (!this.sys.isActive()) return;
    const g = this.add.graphics().setDepth(5);
    const s = { r: 3, a: 0.9 };
    this.tweens.add({
      targets: s, r: 16, a: 0, duration: 1100, ease: "Sine.easeOut",
      onUpdate: () => {
        g.clear().lineStyle(1, 0xfff3d6, s.a);
        g.beginPath(); g.arc(x, y, s.r, Phaser.Math.DegToRad(200), Phaser.Math.DegToRad(340)); g.strokePath();
      },
      onComplete: () => g.destroy(),
    });
  }

  private makeGates() {
    for (const gd of this.map.gates) {
      const x = gd.x * TILE + TILE / 2;
      const pivotY = ROAD_TOP * TILE - 1;
      this.add.image(x, pivotY + 3, "post").setOrigin(0.5, 1).setDepth(6);
      const boom = this.add.image(x, pivotY, "boom").setOrigin(0.5, 0).setDepth(5);
      const lock = this.add.image(x, pivotY - 11, "lock").setOrigin(0.5, 1).setDepth(7);
      this.tweens.add({ targets: lock, y: lock.y - 2, duration: 600, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      const g: GateState = { index: gd.index, x: gd.x, open: false, boom, lock };
      this.gates.push(g);
      if (gd.index < this.zone) this.setGateOpen(g);
    }
  }

  private setGateOpen(g: GateState) {
    g.open = true;
    g.boom.setAngle(OPEN_ANGLE);
    g.lock.setVisible(false);
    this.boards.get(ZONES[g.index].id)?.draw(true);
  }

  private openGate(index: number) {
    const g = this.gates.find((gg) => gg.index === index);
    if (!g || g.open) return;
    g.open = true;
    this.zone = Math.max(this.zone, index + 1);
    const x = g.x * TILE + TILE / 2;
    const roadMid = ((ROAD_TOP + ROAD_BOTTOM + 1) / 2) * TILE;
    this.tweens.killTweensOf(g.lock);
    sfx.gate();
    this.sparks.explode(18, g.lock.x, g.lock.y - 4);
    this.tweens.add({ targets: g.lock, y: g.lock.y - 14, angle: 360, scale: 1.8, alpha: 0, duration: 520, ease: "Cubic.easeOut" });
    this.tweens.add({
      targets: g.boom, angle: OPEN_ANGLE, duration: 760, delay: 260, ease: "Back.easeOut",
      onStart: () => this.cameras.main.shake(160, 0.003),
      onComplete: () => {
        this.dust.explode(14, x, roadMid + 10);
        this.sparks.explode(14, x, roadMid);
        this.floatText(x, ROAD_TOP * TILE - 26, "Gate open!", C.gold);
      },
    });
    this.boards.get(ZONES[index].id)?.draw(true);
    this.light(ZONES[index].id, 1800);
    this.syncMarkers();
  }

  private light(zone: ZoneId | "studio", ms: number) {
    const b = this.map.buildings.find((bb) => bb.id === zone);
    if (!b) return;
    const w = b.tiles[0].length * TILE;
    const h = b.tiles.length * TILE;
    const cx = b.x * TILE + w / 2;
    const cy = b.y * TILE + h / 2;
    let l = this.glows.get(zone);
    if (!l) {
      const glow = this.add.image(cx, cy, "glow").setBlendMode(Phaser.BlendModes.ADD).setDepth(4).setAlpha(0)
        .setDisplaySize(w * 2, h * 2);
      const emitter = this.add.particles(0, 0, "spark", {
        x: { min: b.x * TILE, max: b.x * TILE + w }, y: { min: b.y * TILE, max: b.y * TILE + h },
        lifespan: 900, speedY: { min: -32, max: -10 }, speedX: { min: -6, max: 6 }, scale: { start: 1, end: 0 },
        tint: [0xffe08a, 0xffffff], frequency: 90, emitting: false,
      }).setDepth(1500);
      l = { glow, emitter };
      this.glows.set(zone, l);
    }
    const cur = l;
    this.tweens.killTweensOf(cur.glow);
    cur.glow.setAlpha(0.25);
    this.tweens.add({ targets: cur.glow, alpha: 0.6, duration: 420, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
    cur.emitter.start();
    cur.timer?.remove();
    cur.timer = this.time.delayedCall(ms, () => {
      cur.emitter.stop();
      this.tweens.killTweensOf(cur.glow);
      this.tweens.add({ targets: cur.glow, alpha: 0, duration: 500 });
    });
  }

  private makePhone() {
    const { x, y } = this.map.phone;
    this.phoneGlow = this.add.image(x, y - 12, "glow").setBlendMode(Phaser.BlendModes.ADD).setDisplaySize(56, 56).setDepth(4).setAlpha(0.5);
    this.tweens.add({ targets: this.phoneGlow, alpha: { from: 0.35, to: 0.8 }, duration: 900, yoyo: true, repeat: -1 });
    this.add.image(x, y + 1, "shadow").setScale(1.6, 1.2).setDepth(5);
    this.phoneSprite = this.add.image(x, y, "phonebox").setOrigin(0.5, 1).setDepth(100 + y);
    const tag = this.text(x, y - 40, "Phone box", 9, C.cream).setOrigin(0.5, 1).setDepth(1000);
    const ring = this.add.image(x, y - 30, "handset").setDepth(1001);
    this.tweens.add({ targets: [ring], angle: { from: -12, to: 12 }, duration: 120, yoyo: true, repeat: 5, repeatDelay: 0, loop: -1, loopDelay: 1600 });
    void tag;
    // Edge pointer toward the phone box when it is off screen
    const label = this.text(0, 0, "Phone box", 7, C.ink, C.ink).setOrigin(1, 0.5).setStroke(C.ink, 0);
    const pw = label.width + 22;
    const bg = this.add.graphics();
    bg.fillStyle(0x3a1d1d).fillRoundedRect(-pw - 1, -8, pw + 2, 16, 4);
    bg.fillStyle(0xfff3d6).fillRoundedRect(-pw, -7, pw, 14, 3);
    bg.fillStyle(0xd64b3b).fillTriangle(-7, -4, -7, 4, -2, 0);
    label.setX(-10);
    const icon = this.add.image(-pw + 6, 0, "handset");
    this.phonePointer = this.add.container(0, 0, [bg, label, icon]).setDepth(2100).setVisible(false);
    this.tweens.add({ targets: this.phonePointer, scale: { from: 1, to: 1.06 }, duration: 600, yoyo: true, repeat: -1 });
  }

  private makeNpcs() {
    for (const npc of this.map.npcs) {
      const shadow = this.add.image(npc.x, npc.y, "shadow").setDepth(5);
      const sprite = this.add.sprite(npc.x, npc.y, "chars", npc.frame).setOrigin(0.5, 1).setDepth(100 + npc.y);
      if (npc.tint) sprite.setTint(npc.tint);
      const marker = this.text(npc.x, npc.y - 18, "!", 9, C.ink, C.ink).setOrigin(0.5, 1).setDepth(1200)
        .setStroke(C.ink, 0).setBackgroundColor(C.gold).setPadding(3, 0, 3, 0);
      this.tweens.add({ targets: marker, y: marker.y - 3, duration: 420, yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      this.tweens.add({ targets: sprite, scaleY: 0.95, duration: 900 + (npc.x % 300), yoyo: true, repeat: -1, ease: "Sine.easeInOut" });
      this.npcs.push({ npc, sprite, shadow, marker, baseY: npc.y });
    }
  }

  private syncMarkers() {
    for (const v of this.npcs) {
      const { npc } = v;
      if (npc.kind === "zone") {
        v.marker.setText("!").setBackgroundColor(C.gold).setVisible(npc.zoneIndex === this.zone);
      } else {
        v.marker.setText("?").setBackgroundColor("#9fe3ff").setVisible(!this.extrasDone.has(npc.id));
      }
    }
    const allOpen = this.zone >= ZONES.length;
    this.phoneGlow?.setAlpha(allOpen ? 0.9 : 0.5);
  }

  private makePlayer() {
    const s = this.map.spawn;
    this.pos = { x: s.x, y: s.y };
    this.playerShadow = this.add.image(s.x, s.y, "shadow").setDepth(5);
    this.player = this.add.sprite(s.x, s.y, "chars", this.opts.avatar).setOrigin(0.5, 1).setDepth(100 + s.y);
  }

  private makeUi() {
    const cap = this.add.image(0, 0, "keycap");
    this.promptLabel = this.add.text(0, -1, this.touch ? "Tap" : "E", {
      fontFamily: "ui-sans-serif, system-ui, Arial, sans-serif", fontSize: "8px", fontStyle: "bold", color: C.ink, resolution: this.opts.zoom,
    }).setOrigin(0.5);
    if (this.touch) cap.setDisplaySize(22, 13);
    this.prompt = this.add.container(0, 0, [cap, this.promptLabel]).setDepth(2000).setVisible(false);
    this.tweens.add({ targets: this.prompt, scale: { from: 1, to: 1.12 }, duration: 380, yoyo: true, repeat: -1 });
  }

  private floatText(x: number, y: number, s: string, color: string) {
    const t = this.text(x, y, s, 8, color).setOrigin(0.5, 1).setDepth(2200);
    this.tweens.add({ targets: t, y: y - 14, alpha: { from: 1, to: 0 }, duration: 1800, ease: "Cubic.easeIn", onComplete: () => t.destroy() });
  }

  private bubble(x: number, y: number, s: string) {
    const t = this.text(0, 0, s, 7, C.ink, C.cream).setOrigin(0.5, 1);
    t.setStroke(C.cream, 0);
    const w = t.width + 8;
    const h = t.height + 4;
    const g = this.add.graphics();
    g.fillStyle(0x3a1d1d).fillRoundedRect(-w / 2 - 1, -h - 1, w + 2, h + 2, 3);
    g.fillStyle(0xfff3d6).fillRoundedRect(-w / 2, -h, w, h, 3);
    g.fillStyle(0xfff3d6).fillTriangle(-3, -1, 3, -1, 0, 3);
    t.setY(-2);
    const c = this.add.container(x, y, [g, t]).setDepth(2300).setAlpha(0);
    this.tweens.add({ targets: c, alpha: 1, y: y - 3, duration: 160 });
    this.time.delayedCall(2000, () => this.tweens.add({ targets: c, alpha: 0, duration: 300, onComplete: () => c.destroy() }));
  }

  // ---------- movement ----------
  private gateAt(tx: number, ty: number): GateState | undefined {
    if (ty < ROAD_TOP || ty > ROAD_BOTTOM) return undefined;
    return this.gates.find((g) => g.x === tx && !g.open);
  }
  private tileBlocked(tx: number, ty: number) {
    if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return true;
    if (this.map.pier && ty >= LAKE_TOP && ty < LAKE_TOP + this.map.pier.h && tx >= this.map.pier.x && tx < this.map.pier.x + this.map.pier.w) return false;
    return this.map.solid[ty][tx] || !!this.gateAt(tx, ty);
  }
  private blockedAt(x: number, y: number) {
    const pts = [[x - 4, y - 4], [x + 4, y - 4], [x - 4, y - 0.5], [x + 4, y - 0.5]];
    for (const [px, py] of pts) {
      const tx = Math.floor(px / TILE);
      const ty = Math.floor(py / TILE);
      if (this.tileBlocked(tx, ty)) {
        const g = this.gateAt(tx, ty);
        if (g && this.time.now - this.lastBump > 1800) {
          this.lastBump = this.time.now;
          sfx.bump();
          this.bubble(g.x * TILE + 8, ROAD_TOP * TILE - 14, `Locked. Talk to the ${ZONES[g.index].role} first.`);
        }
        return true;
      }
    }
    return false;
  }
  private npcBlocks(nx: number, ny: number) {
    for (const v of this.npcs) {
      const d1 = Math.hypot(nx - v.npc.x, (ny - v.npc.y) * 1.4);
      const d0 = Math.hypot(this.pos.x - v.npc.x, (this.pos.y - v.npc.y) * 1.4);
      if (d1 < 9 && d1 < d0) return true;
    }
    return false;
  }

  update(time: number, delta: number) {
    const dt = Math.min(delta, 50) / 1000;
    this.water[0].tilePositionX += dt * 3;
    this.water[1].tilePositionX -= dt * 5;
    this.water[1].tilePositionY = Math.sin(time / 900) * 2;
    this.updatePointer();
    if (time - this.reportedAt > 150) {
      // Exposed for the browser check script: player feet position and whether input is paused.
      this.reportedAt = time;
      const host = this.game.canvas?.parentElement;
      host?.setAttribute("data-player", `${Math.round(this.pos.x)},${Math.round(this.pos.y)}`);
      host?.setAttribute("data-paused", String(this.paused));
    }
    if (this.paused) { this.animate(dt, false); return; }

    const h = this.held;
    let ix = (h.has("right") ? 1 : 0) - (h.has("left") ? 1 : 0);
    let iy = (h.has("down") ? 1 : 0) - (h.has("up") ? 1 : 0);
    if (ix || iy) { this.path = []; this.pendingTalk = null; }
    else if (this.path.length) {
      const wp = this.path[0];
      const dx = wp.x - this.pos.x;
      const dy = wp.y - this.pos.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 2.5) { this.path.shift(); }
      else { ix = dx / dist; iy = dy / dist; }
    }
    const len = Math.hypot(ix, iy) || 1;
    const tx = (ix / len) * SPEED;
    const ty = (iy / len) * SPEED;
    const a = Math.min(1, dt * 16);
    this.vel.x += (tx - this.vel.x) * a;
    this.vel.y += (ty - this.vel.y) * a;
    if (Math.abs(this.vel.x) < 1 && !ix) this.vel.x = 0;
    if (Math.abs(this.vel.y) < 1 && !iy) this.vel.y = 0;

    const nx = this.pos.x + this.vel.x * dt;
    if (!this.blockedAt(nx, this.pos.y) && !this.npcBlocks(nx, this.pos.y)) this.pos.x = nx;
    else this.vel.x = 0;
    const ny = this.pos.y + this.vel.y * dt;
    if (!this.blockedAt(this.pos.x, ny) && !this.npcBlocks(this.pos.x, ny)) this.pos.y = ny;
    else this.vel.y = 0;
    if (this.path.length && Math.hypot(this.vel.x, this.vel.y) < 2 && (ix || iy)) this.path = []; // stuck

    const moving = Math.hypot(this.vel.x, this.vel.y) > 8;
    if (this.vel.x < -4) this.player.setFlipX(true);
    else if (this.vel.x > 4) this.player.setFlipX(false);
    this.animate(dt, moving);
    this.updateTargets();
  }

  private animate(dt: number, moving: boolean) {
    if (moving) {
      this.stepClock += dt;
      if (this.stepClock > 0.22) { this.stepClock = 0; this.dust.explode(2, this.pos.x, this.pos.y); }
    }
    const t = this.time.now;
    const bob = moving ? -Math.abs(Math.sin(t / 70)) * 1.6 : 0;
    this.player.setPosition(this.pos.x, this.pos.y + bob);
    this.player.setAngle(moving ? Math.sin(t / 70) * 4 : 0);
    this.player.setDepth(100 + this.pos.y);
    this.playerShadow.setPosition(this.pos.x, this.pos.y);
  }

  private targets(): Target[] {
    const list: Target[] = this.npcs.map((v) => ({ id: v.npc.id, x: v.npc.x, y: v.npc.y }));
    list.push({ id: "phone", x: this.map.phone.x, y: this.map.phone.y });
    list.push({ id: "sign", x: this.map.sign.x * TILE + 8, y: this.map.sign.y * TILE + 14 });
    return list;
  }

  private nearest(): Target | null {
    let best: Target | null = null;
    let bd = TALK_RANGE;
    for (const t of this.targets()) {
      const d = Math.hypot(t.x - this.pos.x, (t.y - this.pos.y) * 1.2);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  private updateTargets() {
    const near = this.nearest();
    if (near) {
      const h = near.id === "phone" ? 30 : near.id === "sign" ? 18 : 36;
      this.prompt.setPosition(near.x + (near.id === "phone" ? 15 : 0), near.y - h).setVisible(true);
      const v = this.npcs.find((n) => n.npc.id === near.id);
      if (v) v.sprite.setFlipX(this.pos.x < v.npc.x);
    } else this.prompt.setVisible(false);

    const pressed = this.talkQueued;
    this.talkQueued = false;
    if (near && pressed && this.time.now >= this.talkReadyAt) this.talk(near.id);
    else if (this.pendingTalk && near && near.id === this.pendingTalk) { this.pendingTalk = null; this.path = []; this.talk(near.id); }

    // Walking up to the phone box opens it once per visit to it
    const ph = this.map.phone;
    const dPhone = Math.hypot(this.pos.x - ph.x, this.pos.y - (ph.y + 8));
    if (dPhone < 16 && !this.inPhone) { this.inPhone = true; this.talk("phone"); }
    else if (dPhone > 34) this.inPhone = false;
  }

  private talk(id: string) {
    if (id === "sign") {
      sfx.select();
      this.bubble(this.map.sign.x * TILE + 8, this.map.sign.y * TILE - 2, "Welcome to RelayQuest. Phone box at the east end.");
      return;
    }
    if (id === "phone") {
      this.inPhone = true;
      sfx.open();
      this.tweens.add({ targets: this.phoneSprite, scaleX: { from: 1.08, to: 1 }, scaleY: { from: 0.94, to: 1 }, duration: 260, ease: "Back.easeOut" });
      this.opts.onPhone();
      return;
    }
    const v = this.npcs.find((n) => n.npc.id === id);
    if (v) {
      this.tweens.add({ targets: v.sprite, y: v.baseY - 5, duration: 120, yoyo: true, ease: "Quad.easeOut" });
      this.sparks.explode(5, v.npc.x, v.npc.y - 18);
    }
    sfx.open();
    this.opts.onTalk(id);
  }

  private updatePointer() {
    const cam = this.cameras.main;
    const view = cam.worldView;
    const ph = this.map.phone;
    const off = view.width > 0 && ph.x > view.right - 4;
    this.phonePointer.setVisible(off && !this.paused);
    if (off) this.phonePointer.setPosition(view.right - 4, Phaser.Math.Clamp(ph.y - 12, view.top + 12, view.bottom - 12));
  }

  // ---------- tap to walk ----------
  private onTap(wx: number, wy: number) {
    if (this.paused) return;
    let goal = { x: wx, y: wy };
    let talkTo: string | null = null;
    for (const t of this.targets()) {
      const tall = t.id === "phone" ? 26 : 18;
      if (Math.abs(wx - t.x) <= 10 && wy >= t.y - tall && wy <= t.y + 4) {
        talkTo = t.id;
        goal = { x: t.x, y: t.y + 12 };
        break;
      }
    }
    if (talkTo) {
      const near = this.nearest();
      if (near && near.id === talkTo && this.time.now >= this.talkReadyAt) { this.talk(talkTo); return; }
    }
    const path = this.findPath(goal.x, goal.y);
    this.path = path;
    this.pendingTalk = talkTo;
    const ring = this.add.circle(goal.x, goal.y, 5).setStrokeStyle(1, 0xfff3d6).setDepth(8);
    this.tweens.add({ targets: ring, scale: 0.2, alpha: 0, duration: 420, onComplete: () => ring.destroy() });
  }

  private findPath(gx: number, gy: number): { x: number; y: number }[] {
    const sx = Math.floor(this.pos.x / TILE);
    const sy = Math.floor((this.pos.y - 2) / TILE);
    const gtx = Phaser.Math.Clamp(Math.floor(gx / TILE), 0, MAP_W - 1);
    const gty = Phaser.Math.Clamp(Math.floor(gy / TILE), 0, MAP_H - 1);
    const npcTile = new Set(this.npcs.map((v) => `${Math.floor(v.npc.x / TILE)},${Math.floor((v.npc.y - 2) / TILE)}`));
    const pass = (x: number, y: number) => !this.tileBlocked(x, y) && !npcTile.has(`${x},${y}`);
    const prev = new Map<number, number>();
    const key = (x: number, y: number) => y * MAP_W + x;
    const q: number[] = [key(sx, sy)];
    prev.set(key(sx, sy), -1);
    let best = key(sx, sy);
    let bestD = Math.hypot(sx - gtx, sy - gty);
    while (q.length) {
      const c = q.shift()!;
      const cx = c % MAP_W;
      const cy = Math.floor(c / MAP_W);
      const d = Math.hypot(cx - gtx, cy - gty);
      if (d < bestD) { bestD = d; best = c; }
      if (cx === gtx && cy === gty) break;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx;
        const ny = cy + dy;
        const nk = key(nx, ny);
        if (prev.has(nk) || !pass(nx, ny)) continue;
        prev.set(nk, c);
        q.push(nk);
      }
    }
    const cells: { x: number; y: number }[] = [];
    for (let c = best; c !== -1; c = prev.get(c)!) cells.unshift({ x: (c % MAP_W) * TILE + 8, y: Math.floor(c / MAP_W) * TILE + 12 });
    cells.shift(); // the tile we stand on
    const reached = best === key(gtx, gty);
    if (reached && cells.length) cells[cells.length - 1] = { x: gx, y: Math.min(gy, gty * TILE + 14) };
    // string pulling: skip waypoints we can walk to in a straight line
    const out: { x: number; y: number }[] = [];
    let from = { x: this.pos.x, y: this.pos.y };
    let i = 0;
    while (i < cells.length) {
      let j = cells.length - 1;
      while (j > i && !this.clearLine(from, cells[j])) j--;
      out.push(cells[j]);
      from = cells[j];
      i = j + 1;
    }
    return out;
  }

  private clearLine(a: { x: number; y: number }, b: { x: number; y: number }) {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4);
    for (let s = 1; s <= steps; s++) {
      const x = a.x + ((b.x - a.x) * s) / steps;
      const y = a.y + ((b.y - a.y) * s) / steps;
      for (const [px, py] of [[x - 5, y - 5], [x + 5, y - 5], [x - 5, y], [x + 5, y]]) {
        if (this.tileBlocked(Math.floor(px / TILE), Math.floor(py / TILE))) return false;
      }
    }
    return true;
  }
}

export function createTownGame(parent: HTMLElement, opts: TownOptions, view: { w: number; h: number }): Phaser.Game {
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: view.w * opts.zoom,
    height: view.h * opts.zoom,
    pixelArt: true,
    roundPixels: true,
    backgroundColor: "#5ea64a",
    banner: false,
    audio: { noAudio: true },
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    input: { keyboard: false, touch: true },
  });
  game.scene.add("town", TownScene, true, opts);
  return game;
}
