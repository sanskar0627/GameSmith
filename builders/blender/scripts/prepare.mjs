import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import draco3d from "draco3dgltf";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

const [input, output] = process.argv.slice(2);
await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    "meshopt.decoder": MeshoptDecoder,
    "meshopt.encoder": MeshoptEncoder,
    "draco3d.decoder": await draco3d.createDecoderModule(),
  });
const doc = await io.read(input);
const meshopt = doc.getRoot().listExtensionsUsed().filter((e) => e.extensionName === "EXT_meshopt_compression");
if (meshopt.length === 0) {
  console.log("unchanged");
} else {
  for (const ext of meshopt) ext.dispose();
  await io.write(output, doc);
  console.log("decoded");
}
