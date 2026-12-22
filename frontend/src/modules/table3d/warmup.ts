import {
  DoubleSide,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Sprite,
  SpriteMaterial,
  type Material,
  type Texture,
} from "three";

/**
 * One tiny stand-in for each kind of material that comes and goes. Three
 * compiles a shader the first time a kind is drawn and throws it away with
 * the last material of that kind, so without these a reaction, a reveal or
 * someone leaving would each stop the table for a recompile. Compile them
 * once at the start, then keep them, undrawn, for as long as the scene lives.
 */
export function createWarmup(map: Texture, card: Material) {
  const stand = new Object3D();
  stand.name = "Warmup";
  const shape = new PlaneGeometry(0.001, 0.001);
  const chip = new MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff });
  const confetti = new InstancedMesh(shape, new MeshBasicMaterial({ side: DoubleSide }), 1);
  confetti.setColorAt(0, confetti.material.color);
  stand.add(
    // A card on the table, and in the hand.
    new Mesh(shape, card),
    new Mesh(shape, new MeshBasicMaterial({ map, alphaTest: 0.5 })),
    // A token's print and its lamp, then the outline of a focused card.
    new Mesh(shape, new MeshBasicMaterial({ map })),
    new Mesh(shape, new MeshBasicMaterial()),
    new Mesh(shape, new MeshBasicMaterial({ side: DoubleSide })),
    // The dealer button, and a stack of votes.
    new Mesh(shape, chip),
    new InstancedMesh(shape, chip, 1),
    // Reactions.
    new Sprite(new SpriteMaterial({ map })),
    confetti,
  );
  for (const part of stand.children) {
    part.frustumCulled = false;
    // Shadows have shaders of their own.
    part.castShadow = !(part instanceof Sprite);
    part.scale.setScalar(0.001);
  }
  return stand;
}
