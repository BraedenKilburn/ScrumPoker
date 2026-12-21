import {
  InstancedMesh,
  BoxGeometry,
  Matrix4,
  LinearMipmapLinearFilter,
  LinearFilter,
  DataTexture,
  RepeatWrapping,
  ExtrudeGeometry,
  Shape,
  Mesh,
  MeshStandardMaterial,
  TorusGeometry,
  type Scene,
} from "three";

/** A seamless herringbone height field shared by the rail and baize. */
export function weave() {
  const data = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const phase = ((x + (y % 16 < 8 ? y : -y)) * Math.PI) / 4;
      const i = (y * 64 + x) * 4;
      data[i] =
        data[i + 1] =
        data[i + 2] =
          Math.round(128 + 74 * Math.sin(phase) + 36 * Math.cos((y * Math.PI) / 2));
      data[i + 3] = 255;
    }
  const texture = new DataTexture(data, 64, 64);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(18, 18);
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function addTrim(scene: Scene, radius: number) {
  // One draw call for a continuous row of short saddle stitches.
  const count = 196;
  const stitch = new InstancedMesh(
    new BoxGeometry(0.092, 0.013, 0.018),
    new MeshStandardMaterial({ color: 0xb89672, roughness: 0.82 }),
    count,
  );
  const pose = new Matrix4();
  for (let i = 0; i < count; i++) {
    const angle = (i * 2 * Math.PI) / count;
    const r = radius - 0.12;
    pose.makeRotationY(angle);
    pose.setPosition(Math.sin(angle) * r, 0.254, Math.cos(angle) * r);
    stitch.setMatrixAt(i, pose);
  }
  scene.add(stitch);

  const brass = new MeshStandardMaterial({ color: 0xe3b579, roughness: 0.32, metalness: 0.52 });
  for (const [r, y, tube] of [
    [radius - 0.32, 0.033, 0.027],
    [radius + 0.185, -0.195, 0.035],
  ] as const) {
    const trim = new Mesh(new TorusGeometry(r, tube, 8, 160), brass);
    trim.rotation.x = Math.PI / 2;
    trim.position.y = y;
    scene.add(trim);
  }
}

/** Card stock inside the two printed faces. The bevel catches the key light
 * as the card turns edge-on. Bevel included, it stays just inside the
 * faces' printed edge (4px in on a 256×368 texture): any stock that pokes
 * past it shows as a sub-pixel cream sliver that flickers along the rim. */
export function cardStock(width: number, height: number) {
  const bevel = 0.006,
    inset = 0.004;
  const x = width * (124 / 256) - bevel - inset,
    y = height * (180 / 368) - bevel - inset,
    r = 0.07;
  const outline = new Shape();
  outline.moveTo(-x + r, -y);
  outline.lineTo(x - r, -y);
  outline.quadraticCurveTo(x, -y, x, -y + r);
  outline.lineTo(x, y - r);
  outline.quadraticCurveTo(x, y, x - r, y);
  outline.lineTo(-x + r, y);
  outline.quadraticCurveTo(-x, y, -x, y - r);
  outline.lineTo(-x, -y + r);
  outline.quadraticCurveTo(-x, -y, -x + r, -y);
  return new ExtrudeGeometry(outline, {
    depth: 0.014,
    bevelThickness: 0.004,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 5,
  }).translate(0, 0, -0.007);
}
