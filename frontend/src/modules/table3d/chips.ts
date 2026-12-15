import {
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Raycaster,
  type Scene,
} from "three";
import type { RoundResult } from "../roundResult";
import type { Textures } from "./textures";
import type { Timeline } from "./effects";

type Counts = RoundResult["counts"];
type ChipMesh = InstancedMesh<CylinderGeometry, MeshStandardMaterial>;

/** Between the cards and the rail, where the dealer button travels. */
const DEALER_R = 4.2;

/**
 * Where each card's stack stands, in deck order. One row while it fits, so no
 * stack hides another, and always clear of the cards around the edge.
 */
export function chipLayout(counts: Counts) {
  const columns = counts.length <= 5 ? counts.length : Math.min(5, Math.ceil(counts.length / 2));
  const rows = Math.ceil(counts.length / columns);
  const pitch = Math.min(1.15, 4.2 / columns, 3.2 / rows);
  const thickness = Math.min(0.15, 0.95 / Math.max(1, ...counts.map(({ count }) => count)));
  return counts.map(({ value, count }, i) => {
    const row = Math.floor(i / columns);
    const across = Math.min(columns, counts.length - row * columns);
    return {
      value,
      count,
      thickness,
      diameter: pitch * 0.86,
      x: ((i % columns) - (across - 1) / 2) * pitch,
      z: (row - (rows - 1) / 2) * pitch,
    };
  });
}

/** The upper 7/8 of a chip's print is its face; the strip below wraps the edge. */
function chipGeometry() {
  const geometry = new CylinderGeometry(0.5, 0.5, 1, 48);
  const { position, normal, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(normal.getY(i)) < 0.5) uv.setY(i, uv.getY(i) / 8);
    else uv.setXY(i, position.getX(i) + 0.5, 1 - ((position.getZ(i) + 0.5) * 7) / 8);
  }
  return geometry;
}

/** The poker chips: the dealer button, and a chip per vote once a round is over. */
export function createChips(
  scene: Scene,
  timeline: Timeline,
  textures: Textures,
  onMove: () => void,
) {
  const geometry = chipGeometry();
  const chipMaterial = (map: ReturnType<Textures["chip"]>) =>
    new MeshStandardMaterial({
      map,
      emissive: 0xffffff,
      emissiveMap: map,
      emissiveIntensity: 0.3,
      roughness: 0.6,
    });

  const dealer = new Mesh(geometry, chipMaterial(textures.chip("D", "#facc67")));
  dealer.name = "Dealer";
  dealer.scale.set(0.72, 0.13, 0.72);
  dealer.castShadow = true;
  dealer.visible = false;
  const tray = new Group();
  tray.name = "Vote stacks";
  scene.add(dealer);

  let angle = 0;
  let transfer = 0;
  /** Slides the button to whoever runs the room; null when they have no seat. */
  function moveDealer(to: number | null) {
    const run = ++transfer;
    const place = (next: number) => {
      angle = next;
      dealer.position.set(Math.sin(next) * DEALER_R, 0.07, Math.cos(next) * DEALER_R);
      onMove();
    };
    if (to === null || !dealer.visible) {
      dealer.visible = to !== null;
      place(to ?? 0);
      return;
    }
    // Around the rail the short way, so it never crosses a card.
    const from = angle;
    const turn = Math.atan2(Math.sin(to - from), Math.cos(to - from));
    if (Math.abs(turn) < 0.001) return;
    void timeline.tween(0.8, (k) => {
      if (run === transfer) place(from + turn * k);
    });
  }

  let key = "";
  let growth = 0;
  const stacks = new Map<string, ChipMesh>();

  function clear() {
    for (const stack of stacks.values()) {
      stack.material.dispose();
      stack.dispose();
    }
    stacks.clear();
    tray.clear();
    tray.removeFromParent();
  }

  function build(counts: Counts, deck: readonly string[]) {
    const growing = !stacks.size;
    clear();
    if (!counts.length) {
      growth++;
      return;
    }
    const pose = new Matrix4();
    for (const { value, count, x, z, diameter, thickness } of chipLayout(counts)) {
      const stack: ChipMesh = new InstancedMesh(
        geometry,
        chipMaterial(textures.chip(value, textures.toneOf(value, deck))),
        count,
      );
      stack.name = value;
      stack.castShadow = true;
      stack.receiveShadow = true;
      stack.position.set(x, 0, z);
      for (let i = 0; i < count; i++) {
        pose
          .makeScale(diameter, thickness * 0.94, diameter)
          .setPosition(0, (i + 0.5) * thickness, 0);
        stack.setMatrixAt(i, pose);
      }
      stacks.set(value, stack);
      tray.add(stack);
    }
    scene.add(tray);
    // A late vote adds its chip without raising the whole tray again.
    if (!growing) return;
    const run = ++growth;
    tray.scale.y = 0.01;
    void timeline.tween(0.45, (k) => {
      if (run !== growth) return;
      tray.scale.y = 0.01 + 0.99 * k;
      onMove();
    });
  }

  /** @param focus the card whose stack stands out, or null for none */
  function display(counts: Counts, deck: readonly string[], focus: string | null) {
    const next = JSON.stringify([counts, deck]);
    if (next !== key) {
      key = next;
      build(counts, deck);
    }
    for (const [value, stack] of stacks) {
      const shade = !focus || focus === value ? 1 : 0.35;
      stack.material.color.setScalar(shade);
      stack.material.emissiveIntensity = 0.3 * shade;
      stack.position.y = focus === value ? 0.14 : 0.004;
    }
    onMove();
  }

  return {
    moveDealer,
    display,
    /** Keeps the print upright, and the stacks in deck order, for the viewer. */
    orient(yaw: number) {
      if (Math.abs(yaw - tray.rotation.y) < 0.001) return;
      dealer.rotation.y = tray.rotation.y = yaw;
      if (stacks.size) onMove();
    },
    pick(ray: Raycaster) {
      const hit = ray.intersectObject(tray)[0];
      return hit && stacks.size ? { value: hit.object.name, distance: hit.distance } : null;
    },
    dispose() {
      transfer++;
      growth++;
      clear();
      geometry.dispose();
      dealer.material.dispose();
      dealer.removeFromParent();
    },
  };
}
