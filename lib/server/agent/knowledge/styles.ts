/**
 * Art direction presets. Each one is a concrete, buildable look with the
 * kit and three.js only (no textures from the network): exact colours,
 * lights, materials, post-processing and motion rules. Only the chosen
 * preset is sent to the model (see context.ts), so these can be specific.
 */

export type StylePreset = {
  id: string;
  name: string;
  /** One line used in the catalog the model picks from. */
  pitch: string;
  palette: { sky: string; ground: string; primary: string; secondary: string; accent: string; glow: string };
  lighting: string;
  materials: string;
  post: string;
  motion: string;
  hud: string;
  avoid: string;
  render: StyleRender;
};

export type StyleRender = {
  pipeline: {
    grade: "neutral" | "golden" | "moonlit" | "cinematic" | "vivid" | "noir" | "dreamy" | "retro" | "neon" | "bleak";
    toneMapping: "aces" | "agx" | "neutral";
    bloom: { strength: number; radius: number; threshold: number } | false;
    vignette: number;
    grain?: number;
    ssao?: boolean;
  } | null;
  post?: string;
  sky: { elevation: number; turbidity?: number; clouds?: number; brightness?: number } | "room" | "dark";
  ui: "arcade" | "glass" | "neon" | "storybook" | "minimal" | "candy";
};

export const STYLES: readonly StylePreset[] = [
  {
    id: "neon-synthwave",
    name: "Neon synthwave",
    pitch: "Night grid, magenta and cyan glow, chrome sun, bloom.",
    palette: { sky: "#120424", ground: "#1a0b2e", primary: "#ff2fd6", secondary: "#19e3ff", accent: "#ffd23f", glow: "#ff5ef1" },
    lighting:
      "Dim hemisphere (sky #2a0a4a, ground #050010, 0.35). One rim DirectionalLight from behind in cyan at 1.2. Emissive objects carry the scene. Fog (FogExp2, sky colour, 0.025).",
    materials:
      "MeshStandardMaterial with emissive = colour and emissiveIntensity 1.5 to 3 for anything the player must see. Floor: a scrolling grid (kit makeGridTexture or LineSegments) in magenta on near-black. Metal 0.6, rough 0.3 on chrome bits.",
    post: "Strong bloom on emissive things only (see Render). Vignette 0.35.",
    motion: "Grid scrolls toward the camera. Pulse emissive intensity on the beat (sin, 2 Hz). Trails on fast movers (kit Trail).",
    hud: "Monospace, uppercase, letter-spacing 0.2em, cyan text with a magenta text-shadow glow.",
    avoid: "Daylight, grey, flat unlit colours, beige. Bloom on everything (threshold too low washes out).",
    render: { pipeline: { grade: "neon", toneMapping: "agx", bloom: { strength: 1.1, radius: 0.5, threshold: 0.6 }, vignette: 0.35 }, sky: "dark", ui: "neon" },
  },
  {
    id: "low-poly-pastel",
    name: "Low-poly pastel",
    pitch: "Soft faceted shapes, candy pastels, gentle shadows, calm.",
    palette: { sky: "#bfe6ff", ground: "#c9f2c7", primary: "#ff9fb2", secondary: "#a79bff", accent: "#ffd27a", glow: "#fff4d6" },
    lighting:
      "Warm DirectionalLight (#fff1dc, 2.2) at 45 degrees with soft shadows (PCFSoft, mapSize 1024, small frustum around the player). Hemisphere (sky #dff3ff, ground #f7d9e3, 0.9).",
    materials:
      "MeshStandardMaterial with flatShading: true, roughness 0.9, metalness 0. Use Icosahedron/Dodecahedron detail 0-1 and low-segment cylinders/cones for trees and rocks. Vary each instance's hue slightly (kit jitterColor).",
    post: "No bloom. Optional subtle vignette 0.2.",
    motion: "Everything bobs or sways slightly (sin with random phase). Squash and stretch on landings. Pickups spin and float.",
    hud: "Rounded sans, white pills with a soft shadow, dark plum text (#4a3556).",
    avoid: "Pure black, neon, harsh contrast, high-poly smooth spheres.",
    render: { pipeline: { grade: "dreamy", toneMapping: "aces", bloom: false, vignette: 0.2, ssao: true }, sky: { elevation: 35, clouds: 0.5 }, ui: "glass" },
  },
  {
    id: "toon-cel",
    name: "Toon cel-shaded",
    pitch: "Bold flat bands of colour, ink outlines, comic punch.",
    palette: { sky: "#7fd3ff", ground: "#6ad16a", primary: "#ff4d4d", secondary: "#3b6cff", accent: "#ffcc00", glow: "#ffffff" },
    lighting:
      "One strong DirectionalLight (2.5) plus Ambient 0.4. Toon look comes from materials, not lights.",
    materials:
      "MeshToonMaterial with a 3-step gradientMap (kit makeToonRamp(3)). Outlines: kit addOutline(mesh, 0.04, '#1b1b2f') (inverted hull). Saturated primaries only.",
    post: "None needed. Keep edges crisp (pixel ratio up to 2).",
    motion: "Exaggerated anticipation and overshoot (kit juice.squash, popIn). Impact frames: hitStop 60 ms + shake. Speed lines on dashes.",
    hud: "Chunky rounded display text with a thick dark stroke (paint-order stroke), yellow on dark.",
    avoid: "Gradients, PBR realism, thin outlines, desaturated colours.",
    render: { pipeline: { grade: "vivid", toneMapping: "neutral", bloom: false, vignette: 0.1 }, sky: { elevation: 40, clouds: 0.4 }, ui: "arcade" },
  },
  {
    id: "paper-craft",
    name: "Paper craft",
    pitch: "Cut paper layers, soft drop shadows, warm hand-made feel.",
    palette: { sky: "#f4ead8", ground: "#e7d3b0", primary: "#e4572e", secondary: "#2e86ab", accent: "#f3a712", glow: "#fffaf0" },
    lighting:
      "Soft key DirectionalLight (2.0) from top-left with shadows; Hemisphere 0.8. Shadows are the point: every layer casts onto the one behind.",
    materials:
      "Flat ShapeGeometry/ExtrudeGeometry (depth 0.05) cut-outs with MeshLambertMaterial and a subtle paper grain canvas texture (kit makeNoiseTexture, low contrast). Slight random rotation on each piece.",
    post: "None. Optional warm vignette 0.25.",
    motion: "Pieces flip and fold in (rotate around an edge with tween). Wobble on idle. Things pop up like a pop-up book.",
    hud: "Serif or hand-lettered style text on torn-paper cards, dark brown ink.",
    avoid: "Glow, metal, perfect symmetry, black backgrounds.",
    render: { pipeline: { grade: "golden", toneMapping: "aces", bloom: false, vignette: 0.25, grain: 0.03, ssao: true }, sky: "room", ui: "storybook" },
  },
  {
    id: "voxel",
    name: "Voxel",
    pitch: "Chunky cubes, crisp edges, bright blocky worlds.",
    palette: { sky: "#87cefa", ground: "#5fbf4a", primary: "#f25f5c", secondary: "#247ba0", accent: "#ffe066", glow: "#fffbe6" },
    lighting:
      "Sun DirectionalLight (2.4) with crisp shadows (mapSize 2048). Hemisphere (sky #bde4ff, ground #6b8e4e, 0.7). Fog in sky colour for depth.",
    materials:
      "BoxGeometry(1,1,1) shared, InstancedMesh for terrain and props (one InstancedMesh per material, setColorAt per block). MeshLambertMaterial, per-instance colour with small brightness noise. Characters are built from boxes.",
    post: "None. Optional ambient-occlusion look by darkening lower voxels.",
    motion: "Snappy, grid-aligned movement with short tweens (80-120 ms). Blocks break into smaller cube particles.",
    hud: "Pixel font look: bold monospace, hard drop shadow, no blur.",
    avoid: "Spheres, smooth curves, soft gradients.",
    render: { pipeline: { grade: "vivid", toneMapping: "aces", bloom: false, vignette: 0.2, ssao: true }, sky: { elevation: 45, clouds: 0.35 }, ui: "arcade" },
  },
  {
    id: "retro-crt",
    name: "Retro CRT arcade",
    pitch: "Vector or pixel arcade, scanlines, phosphor glow, high score chase.",
    palette: { sky: "#000000", ground: "#050a05", primary: "#39ff14", secondary: "#ff3864", accent: "#fffb00", glow: "#39ff14" },
    lighting: "Unlit. Use MeshBasicMaterial and LineBasicMaterial; light comes from bloom.",
    materials: "Wireframe or EdgesGeometry outlines on black, bright single colours. Low resolution feel: render at pixel ratio 0.5-0.75 and upscale (kit setPixelated).",
    post: "Bloom plus the kit CRT pass (createPost with crt; see Render).",
    motion: "Instant, snappy, frame-perfect. Explosions as expanding line bursts. Screen flash on big hits.",
    hud: "Blocky monospace, score top centre, 'INSERT COIN' style title blink.",
    avoid: "Soft shadows, PBR, pastel.",
    render: { pipeline: null, post: "createPost(game, { bloom: { strength: 0.9, threshold: 0.05 }, crt: { scanlines: 0.25, curvature: 0.08, chromatic: 0.002 } })", sky: "dark", ui: "neon" },
  },
  {
    id: "noir-ink",
    name: "Noir ink",
    pitch: "High-contrast black and white with one red accent, stark shadows.",
    palette: { sky: "#0d0d0d", ground: "#1c1c1c", primary: "#f2f2f2", secondary: "#8a8a8a", accent: "#e10600", glow: "#ffffff" },
    lighting: "One hard SpotLight (intensity 60, angle 0.5, penumbra 0.2) with shadows; almost no ambient (0.05). Long shadows tell the story.",
    materials: "MeshStandardMaterial in greys, roughness 1. Only goals, danger and the player's key item use the red accent (emissive a little).",
    post: "Vignette 0.5, film grain 0.06 (see Render).",
    motion: "Slow, weighty, deliberate. Rain or dust particles drifting. Red flashes on danger.",
    hud: "Condensed serif, white on black, minimal.",
    avoid: "More than one accent colour, bright skies, cartoon bounce.",
    render: { pipeline: { grade: "noir", toneMapping: "aces", bloom: false, vignette: 0.5, grain: 0.06 }, sky: "dark", ui: "minimal" },
  },
  {
    id: "sunset-desert",
    name: "Sunset desert",
    pitch: "Golden hour dunes, long shadows, warm haze, wide open space.",
    palette: { sky: "#ff9a5a", ground: "#e8b07a", primary: "#2d6a8e", secondary: "#c8553d", accent: "#ffe3a3", glow: "#fff0c9" },
    lighting:
      "Low sun DirectionalLight (#ffc58a, 3.0) almost horizontal, long shadows. Hemisphere (sky #ffb07a, ground #7a4a2a, 0.6). Warm Fog (sky colour, near 20, far 140).",
    materials: "Dunes from a displaced PlaneGeometry (kit makeTerrain with smooth noise), MeshStandardMaterial roughness 1. Rocks as flat-shaded icosahedrons in rust.",
    post: "Light bloom (strength 0.4, threshold 0.7) on the sun disc and pickups. Vignette 0.25.",
    motion: "Heat shimmer (gentle vertex wobble on far objects), dust trails behind movers, slow cloud drift.",
    hud: "Wide-tracked uppercase sans in cream with a soft brown shadow.",
    avoid: "Blue daylight, neon, cold greys.",
    render: { pipeline: { grade: "golden", toneMapping: "aces", bloom: { strength: 0.4, radius: 0.5, threshold: 0.9 }, vignette: 0.25 }, sky: { elevation: 2, turbidity: 8, clouds: 0.25 }, ui: "glass" },
  },
  {
    id: "deep-ocean",
    name: "Deep ocean",
    pitch: "Bioluminescent creatures in dark blue water, caustics, floaty motion.",
    palette: { sky: "#021526", ground: "#03263d", primary: "#00f5d4", secondary: "#9b5de5", accent: "#fee440", glow: "#5ef2ff" },
    lighting: "Very dim blue ambient (0.25). Light comes from emissive creatures and a soft top DirectionalLight (#5ec8ff, 0.8). Dense FogExp2 (0.05).",
    materials: "Emissive translucent MeshStandardMaterial (transparent, opacity 0.8) for creatures; seabed in dark teal with a caustics shader or moving light cookie (kit makeCausticsTexture).",
    post: "Bloom (strength 1.0, threshold 0.2). Vignette 0.45.",
    motion: "Everything drifts: sinusoidal sway, slow inertia (lerp velocities), bubbles rising from movers.",
    hud: "Thin rounded sans in cyan, soft glow, semi-transparent panels.",
    avoid: "Sharp snappy movement, daylight, warm colours except the accent.",
    render: { pipeline: { grade: "moonlit", toneMapping: "agx", bloom: { strength: 1, radius: 0.6, threshold: 0.5 }, vignette: 0.45 }, sky: "dark", ui: "glass" },
  },
  {
    id: "candy-pop",
    name: "Candy pop",
    pitch: "Glossy toy-like shapes, saturated sweets, bouncy and loud.",
    palette: { sky: "#ffd6f5", ground: "#fff0b3", primary: "#ff3c8e", secondary: "#28c7fa", accent: "#7cff6b", glow: "#ffffff" },
    lighting: "Bright key DirectionalLight (2.8) + RoomEnvironment-like fill: Hemisphere (sky #ffffff, ground #ffd1ec, 1.2). Soft shadows.",
    materials: "MeshPhysicalMaterial clearcoat 1, clearcoatRoughness 0.1, roughness 0.3 for glossy candy. Rounded shapes: capsules, tori, spheres. Stripes via canvas textures.",
    post: "Very light bloom (strength 0.3, threshold 0.85) for specular sparkle.",
    motion: "Boing: elastic overshoot on everything (kit tween with easeOutElastic). Confetti bursts on success.",
    hud: "Fat rounded display text, white with a pink outline, stickers and stars.",
    avoid: "Dark scenes, realism, thin lines.",
    render: { pipeline: { grade: "vivid", toneMapping: "aces", bloom: { strength: 0.3, radius: 0.4, threshold: 0.95 }, vignette: 0.15 }, sky: { elevation: 50, clouds: 0.6 }, ui: "candy" },
  },
  {
    id: "frost-crystal",
    name: "Frost crystal",
    pitch: "Icy blues and whites, faceted crystals, sparkling cold air.",
    palette: { sky: "#cfe8ff", ground: "#eef6ff", primary: "#3a86ff", secondary: "#8ecae6", accent: "#ff006e", glow: "#e0fbff" },
    lighting: "Cool DirectionalLight (#e8f4ff, 2.2) with shadows; Hemisphere (sky #ffffff, ground #9cc9ff, 0.9). Light fog in pale blue.",
    materials: "Crystals: Octahedron/Icosahedron, MeshPhysicalMaterial transmission 0.6, roughness 0.05, ior 1.3 (or emissive cyan if perf is low). Snow ground: white Lambert with faint noise.",
    post: "Bloom (strength 0.5, threshold 0.6) for sparkles.",
    motion: "Slippery momentum (low friction), snow particles falling, crystals shatter into shards.",
    hud: "Light, airy sans, deep blue text on frosted white panels (backdrop-filter blur).",
    avoid: "Warm colours other than the accent, mud, black.",
    render: { pipeline: { grade: "moonlit", toneMapping: "aces", bloom: { strength: 0.5, radius: 0.5, threshold: 0.8 }, vignette: 0.2 }, sky: { elevation: 20, clouds: 0.3 }, ui: "glass" },
  },
];

export function getStyle(id: string | undefined | null): StylePreset | undefined {
  return STYLES.find((s) => s.id === id);
}

export function styleCatalog(): string {
  return STYLES.map((s) => `- ${s.id}: ${s.pitch}`).join("\n");
}

export function renderStyle(style: StylePreset): string {
  const p = style.palette;
  return `## Art direction: ${style.name}
Palette (exact hex, pass to kit makePalette or use directly): sky ${p.sky}, ground ${p.ground}, primary ${p.primary}, secondary ${p.secondary}, accent ${p.accent}, glow ${p.glow}.
Lighting: ${style.lighting}
Materials: ${style.materials}
Post: ${style.post}
Render: ${renderCalls(style.render)}
Motion: ${style.motion}
HUD: ${style.hud}
Avoid: ${style.avoid}`;
}

export function renderCalls(render: StyleRender): string {
  const calls: string[] = [];
  if (render.pipeline) {
    const { grade, toneMapping, bloom, vignette, grain, ssao } = render.pipeline;
    const options = [
      `grade: "${grade}"`,
      `toneMapping: "${toneMapping}"`,
      bloom ? `bloom: { strength: ${bloom.strength}, radius: ${bloom.radius}, threshold: ${bloom.threshold} }` : "bloom: false",
      `vignette: ${vignette}`,
      grain ? `grain: ${grain}` : "",
      ssao ? "ssao: true" : "",
    ].filter(Boolean);
    calls.push(`createRenderPipeline(game, { ${options.join(", ")} })`);
  }
  if (render.post) calls.push(render.post);
  if (render.sky === "room") calls.push("addRoomEnvironment(game, 1)");
  else if (render.sky === "dark") calls.push("no addSky: a dark gradient background plus scene.fog in the palette's sky colour");
  else {
    const sky = render.sky;
    const options = [`elevation: ${sky.elevation}`, sky.turbidity !== undefined ? `turbidity: ${sky.turbidity}` : "", sky.clouds !== undefined ? `clouds: ${sky.clouds}` : ""].filter(Boolean);
    calls.push(`addSky(game, { ${options.join(", ")} })`);
  }
  calls.push(`ui.theme("${render.ui}") for the Hud and GameFlow`);
  return `${calls.join("; ")}. Bloom catches only emissive or very bright surfaces, so give glowing things emissiveIntensity above 1.`;
}
