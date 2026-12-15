import {
  CircleGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  TorusGeometry,
  Vector2,
  Vector3,
  type ColorRepresentation,
  type Texture,
} from "three";

const RADIUS = 0.64;
const DEPTH = 0.07;
/** How far up from the rail the middle of a medallion sits. */
const CENTRE = 0.84;
/** Leans most of the way to the camera: enough to read, with its edge still in view. */
const LEAN = 0.8;

const WAITING = 0x52525b;

export type Token = ReturnType<ReturnType<typeof createTokens>["create"]>;

/** The medallions people sit behind: a bevelled coin on a weighted brass foot. */
export function createTokens(ready: ColorRepresentation) {
  const coinGeometry = new LatheGeometry(
    [
      new Vector2(0, -DEPTH),
      new Vector2(RADIUS - 0.05, -DEPTH),
      new Vector2(RADIUS, -DEPTH * 0.4),
      new Vector2(RADIUS, DEPTH * 0.4),
      new Vector2(RADIUS - 0.05, DEPTH),
      new Vector2(0, DEPTH),
    ],
    48,
  ).rotateX(Math.PI / 2);
  const faceGeometry = new CircleGeometry(RADIUS - 0.045, 48);
  const footGeometry = new CylinderGeometry(0.3, 0.4, 0.14, 40);
  const lampGeometry = new TorusGeometry(0.31, 0.028, 8, 40).rotateX(Math.PI / 2);
  const brass = new MeshStandardMaterial({ color: 0xc99a5b, roughness: 0.35, metalness: 0.45 });

  const toCamera = new Vector3();

  function create(hue: ColorRepresentation, face: Texture | null, size: number) {
    const coin = new Mesh(
      coinGeometry,
      new MeshStandardMaterial({ color: hue, roughness: 0.38, metalness: 0.35 }),
    );
    const print = new Mesh(faceGeometry, new MeshBasicMaterial({ map: face }));
    print.position.z = DEPTH + 0.004;
    const medal = new Group();
    medal.rotation.order = "YXZ";
    medal.add(coin, print);

    const foot = new Mesh(footGeometry, brass);
    foot.position.y = 0.07;
    foot.castShadow = true;
    const lamp = new Mesh(lampGeometry, new MeshBasicMaterial({ color: WAITING }));
    lamp.position.y = 0.145;

    const group = new Group();
    group.add(foot, lamp, medal);
    group.scale.setScalar(size);

    return {
      group,
      medal,
      /** Half the medallion's height in world units, as it stands now. */
      get radius() {
        return RADIUS * size * medal.scale.x;
      },
      /** Where the middle of the medallion is, with the group's scale applied. */
      centre: (to: Vector3) =>
        to.copy(medal.position).multiplyScalar(group.scale.x).add(group.position),
      get face() {
        return print.material.map;
      },
      setFace(map: Texture | null, color: ColorRepresentation) {
        print.material.map = map;
        coin.material.color.set(color);
      },
      /** The lamp on the foot says a vote is in, never which. */
      setReady: (voted: boolean) => lamp.material.color.set(voted ? ready : WAITING),
      setDim(dim: boolean) {
        print.material.color.setScalar(dim ? 0.4 : 1);
      },
      /** @param yaw the way the whole table faces the viewer, so every print stays level */
      pose(camera: Vector3, yaw: number, lift: number, scale: number, roll: number) {
        medal.position.y = CENTRE + lift;
        medal.scale.setScalar(scale);
        toCamera.copy(camera).sub(group.position);
        toCamera.y -= CENTRE * size;
        const pitch = Math.atan2(toCamera.y, Math.hypot(toCamera.x, toCamera.z));
        medal.rotation.set(-pitch * LEAN, yaw, roll);
      },
      dispose() {
        for (const part of [coin, print, lamp]) part.material.dispose();
      },
    };
  }

  return {
    create,
    dispose() {
      for (const shared of [coinGeometry, faceGeometry, footGeometry, lampGeometry, brass])
        shared.dispose();
    },
  };
}
