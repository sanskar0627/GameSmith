import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry } from "three";

let texture: CanvasTexture | null = null;

function blobTexture(): CanvasTexture {
  if (texture) return texture;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, "rgba(0,0,0,0.55)");
  grad.addColorStop(0.6, "rgba(0,0,0,0.3)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  texture = new CanvasTexture(canvas);
  return texture;
}

export function blobShadow(width: number, length = width): Mesh {
  const mesh = new Mesh(new PlaneGeometry(width, length), new MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity: 1 }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 1;
  return mesh;
}
