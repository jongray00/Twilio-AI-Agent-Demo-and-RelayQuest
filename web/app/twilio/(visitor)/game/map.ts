// RelayQuest town layout, built in code. Tile ids index Kenney "Tiny Town" (town.png, 12 x 11, 16 px);
// character frames index Kenney "Tiny Dungeon" (characters.png). Pure data: no Phaser, React or DOM.
import type { ZoneId } from "../../../../lib/visitor-events";
import { EXTRAS, ZONES, speakerLabel } from "./content";

export const TILE = 16;
export const MAP_W = 75;
export const MAP_H = 17;
export const ROAD_TOP = 9; // road rows 9..11
export const ROAD_BOTTOM = 11;
export const LAKE_TOP = 13; // rows 13.. are lake

export type Building = {
  id: ZoneId | "studio";
  name: string;
  component: string;
  x: number; // left tile
  y: number; // top tile
  tiles: number[][];
  doorX: number; // tile column of the door
};
export type Npc = {
  id: string; // zone id or extra id
  kind: "zone" | "extra";
  zoneIndex: number; // zone index for "zone"; zone the extra sits in for "extra"
  name: string;
  frame: number;
  tint?: number;
  x: number; // pixel coords of the feet
  y: number;
};
export type Gate = { index: number; x: number }; // gate i opens when zone i is cleared; x = tile column
export type Town = {
  ground: number[][];
  deco: number[][];
  build: number[][];
  solid: boolean[][];
  buildings: Building[];
  npcs: Npc[];
  gates: Gate[];
  phone: { x: number; y: number }; // pixel coords, feet of the phone box
  pier: { x: number; y: number; w: number; h: number }; // tiles
  spawn: { x: number; y: number };
  sign: { x: number; y: number };
};

export const AVATARS = [
  { frame: 85, label: "Kit" },
  { frame: 99, label: "Rosa" },
  { frame: 88, label: "Theo" },
];

// Tiny Town ids
const GRASS = [0, 0, 0, 0, 0, 1, 0, 0, 2];
const ROAD = { tl: 12, t: 13, tr: 14, l: 24, c: 25, r: 26, bl: 36, b: 37, br: 38 };
const FOREST = { tl: 6, t: 7, tr: 8, l: 18, c: 19, r: 20, bl: 30, b: 31, br: 32 };
const TREES = [16, 28, 4, 16, 27, 5, 28, 15];
const PEBBLE = 43;
export const FENCE = { top: 47, mid: 59, bottom: 71 };

const roofRow = (w: number, kind: "red" | "grey", top: boolean, gable = -1, dormer = -1) => {
  const [l, m, r, d, g] = kind === "red"
    ? (top ? [52, 53, 54, 55, -1] : [64, 65, 66, -1, 67])
    : (top ? [48, 49, 50, 51, -1] : [60, 61, 62, -1, 63]);
  return Array.from({ length: w }, (_, i) =>
    i === gable && !top ? g : i === dormer && top ? d : i === 0 ? l : i === w - 1 ? r : m);
};

const BUILDINGS: Building[] = [
  { // stone tower, a radio mast is drawn on top in the scene
    id: "relay", name: ZONES[0].building, component: ZONES[0].component, x: 7, y: 4, doorX: 8,
    tiles: [[99, 100, 101], [108, 125, 110], [108, 126, 110], [120, 103, 122]],
  },
  {
    id: "agent", name: ZONES[1].building, component: ZONES[1].component, x: 20, y: 5, doorX: 22,
    tiles: [roofRow(4, "red", true, -1, 1), roofRow(4, "red", false, 2), [72, 84, 86, 75]],
  },
  {
    id: "desk", name: ZONES[2].building, component: ZONES[2].component, x: 34, y: 5, doorX: 36,
    tiles: [roofRow(5, "grey", true, -1, 1), roofRow(5, "grey", false, 2), [88, 77, 90, 77, 79]],
  },
  {
    id: "studio", name: "Studio Workshop", component: "Studio", x: 42, y: 5, doorX: 43,
    tiles: [roofRow(3, "grey", true), roofRow(3, "grey", false, 1), [72, 86, 75]],
  },
  {
    id: "library", name: ZONES[3].building, component: ZONES[3].component, x: 52, y: 4, doorX: 55,
    tiles: [roofRow(6, "red", true, -1, 4), roofRow(6, "red", false, 3), [76, 77, 77, 77, 77, 79], [88, 77, 77, 90, 77, 79]],
  },
];
const GATE_X = [16, 30, 48, 62];

// NPC frames in Tiny Dungeon, tints recolour them for Lakeshore
const NPC_LOOK: Record<string, { frame: number; tint?: number }> = {
  relay: { frame: 100, tint: 0xfff0dc },
  agent: { frame: 86, tint: 0xffe2c8 },
  desk: { frame: 98, tint: 0xc8f2e6 },
  library: { frame: 84, tint: 0xffe6f2 },
  studio: { frame: 112, tint: 0xfff2c0 },
  fisher: { frame: 111, tint: 0xe8f4ff },
  beekeeper: { frame: 87, tint: 0xfff4b8 },
  gardener: { frame: 110, tint: 0xd8ffe0 },
  reader: { frame: 109, tint: 0xf0e0ff },
};
// Where the side characters stand (tiles). Studio stands at its door, Finn on the pier.
const EXTRA_SPOT: Record<string, [number, number]> = {
  beekeeper: [27, 8], gardener: [40, 12], reader: [59, 12],
};

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

export function buildTown(): Town {
  const grid = <T,>(v: T) => Array.from({ length: MAP_H }, () => Array.from({ length: MAP_W }, () => v));
  const ground = grid(0);
  const deco = grid(-1);
  const build = grid(-1);
  const solid = grid(false);
  const rand = rng(7);

  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) ground[y][x] = GRASS[Math.floor(rand() * GRASS.length)];

  // Forest band along the top and down both ends
  for (let y = 0; y < LAKE_TOP; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const inTop = y <= 2;
      const inSide = x <= 1 || x >= MAP_W - 2;
      if (!inTop && !inSide) continue;
      solid[y][x] = true;
      if (inTop && !inSide) deco[y][x] = y === 2 ? FOREST.b : FOREST.c;
      else deco[y][x] = FOREST.c;
    }
  }
  for (let y = 3; y < LAKE_TOP; y++) {
    deco[y][1] = y === LAKE_TOP - 1 ? FOREST.br : FOREST.r;
    deco[y][MAP_W - 2] = y === LAKE_TOP - 1 ? FOREST.bl : FOREST.l;
  }
  deco[2][1] = FOREST.c;
  deco[2][MAP_W - 2] = FOREST.c;

  // Road
  const roadEnd = MAP_W - 4;
  for (let x = 2; x <= roadEnd; x++) {
    const edge = x === 2 ? "l" : x === roadEnd ? "r" : "";
    ground[ROAD_TOP][x] = edge === "l" ? ROAD.tl : edge === "r" ? ROAD.tr : ROAD.t;
    ground[ROAD_TOP + 1][x] = edge === "l" ? ROAD.l : edge === "r" ? ROAD.r : ROAD.c;
    ground[ROAD_BOTTOM][x] = edge === "l" ? ROAD.bl : edge === "r" ? ROAD.br : ROAD.b;
  }

  // Buildings, door paths
  for (const b of BUILDINGS) {
    b.tiles.forEach((row, dy) => row.forEach((t, dx) => {
      build[b.y + dy][b.x + dx] = t;
      solid[b.y + dy][b.x + dx] = true;
    }));
    for (let y = b.y + b.tiles.length; y < ROAD_TOP; y++) ground[y][b.doorX] = PEBBLE;
  }

  // Lake
  for (let y = LAKE_TOP; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) solid[y][x] = true;
  const pier = { x: 12, y: LAKE_TOP, w: 2, h: 2 };

  // Gates: fence line across the grass, the gate itself across the road (drawn and blocked by the scene)
  const gates: Gate[] = GATE_X.map((x, index) => ({ index, x }));
  for (const g of gates) {
    for (let y = 3; y < LAKE_TOP; y++) {
      if (y >= ROAD_TOP && y <= ROAD_BOTTOM) continue;
      deco[y][g.x] = y === 3 ? FENCE.top : y === LAKE_TOP - 1 ? FENCE.bottom : FENCE.mid;
      solid[y][g.x] = true;
    }
  }

  // Scenery: trees on free grass above the road, flowers and bushes along the shore
  const busy = (x: number, y: number) =>
    BUILDINGS.some((b) => x >= b.x - 1 && x <= b.x + b.tiles[0].length && y >= b.y - 1 && y <= b.y + b.tiles.length) ||
    GATE_X.some((g) => Math.abs(g - x) <= 1);
  for (let x = 3; x < MAP_W - 3; x++) {
    for (let y = 3; y <= 6; y++) {
      if (busy(x, y) || deco[y][x] !== -1 || rand() > 0.33) continue;
      deco[y][x] = TREES[Math.floor(rand() * TREES.length)];
      solid[y][x] = true;
    }
    if (!busy(x, 12) && deco[12][x] === -1 && rand() < 0.16 && (x < pier.x - 1 || x > pier.x + pier.w)) {
      deco[12][x] = rand() < 0.5 ? 5 : 29;
      solid[12][x] = deco[12][x] === 5;
    }
  }
  // a few props
  const props: [number, number, number, boolean][] = [
    [25, 6, 94, true], [26, 6, 94, true], // beehives by the Agent House
    [40, 7, 104, true], // well beside the Help Desk
  ];
  for (const [x, y, t, s] of props) { deco[y][x] = t; solid[y][x] = s; }
  const sign = { x: 4, y: 8 };
  deco[sign.y][sign.x] = 83;
  solid[sign.y][sign.x] = true;

  // People
  const npcs: Npc[] = [];
  const feet = (tx: number, ty: number) => ({ x: tx * TILE + TILE / 2, y: ty * TILE + TILE - 2 });
  ZONES.forEach((z, i) => {
    const b = BUILDINGS.find((bb) => bb.id === z.id)!;
    const p = feet(b.doorX + 1, 8);
    npcs.push({ id: z.id, kind: "zone", zoneIndex: i, name: speakerLabel(z.role, z.character), ...NPC_LOOK[z.id], ...p });
  });
  for (const e of EXTRAS) {
    const zi = ZONES.findIndex((z) => z.id === e.zone);
    const look = NPC_LOOK[e.id] ?? { frame: 97 };
    if (e.id === "studio") {
      const b = BUILDINGS.find((bb) => bb.id === "studio")!;
      npcs.push({ id: e.id, kind: "extra", zoneIndex: zi, name: speakerLabel(e.role, e.character), ...look, ...feet(b.doorX + 1, 8) });
    } else if (e.id === "fisher") {
      npcs.push({ id: e.id, kind: "extra", zoneIndex: zi, name: speakerLabel(e.role, e.character), ...look, ...feet(pier.x, 12) });
    } else if (EXTRA_SPOT[e.id]) {
      const [tx, ty] = EXTRA_SPOT[e.id];
      deco[ty][tx] = -1; // clear any shore bush under them
      solid[ty][tx] = false;
      npcs.push({ id: e.id, kind: "extra", zoneIndex: zi, name: speakerLabel(e.role, e.character), ...look, ...feet(tx, ty) });
    }
  }

  const phone = { x: (MAP_W - 7) * TILE + TILE / 2, y: 8 * TILE + TILE - 1 };
  solid[8][MAP_W - 7] = true;
  return { ground, deco, build, solid, buildings: BUILDINGS, npcs, gates, phone, pier, spawn: feet(3, 10), sign };
}
