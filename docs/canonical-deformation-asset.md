# Canonical Deformation 4DGS Asset Type

This is a proposed runtime asset type for a game engine built around canonical 3D Gaussian splats plus animation/deformation data.

The asset should not replace SPZ, SOG, RAD, glTF Gaussian splat extensions, or renderer-native payloads. Those formats are good canonical splat containers. This asset type wraps one canonical splat payload with the extra data a game engine needs: deformation clips, bindings, LOD policy, collision proxies, semantic masks, and streaming metadata.

Working name: `C4DGS`, for canonical 4D Gaussian splat asset.

## Design Position

Use `C4DGS` as a higher-level game asset:

```text
C4DGS asset
  canonical splats: SPZ, SOG, RAD, glTF KHR gaussian splats, or engine-native blob
  deformation bindings: splat-to-cluster, splat-to-bone, lattice, or residual-grid weights
  animation clips: transform/lattice/residual curves
  runtime metadata: LODs, bounds, streaming pages, collision, navmesh, semantic masks
```

This keeps the engine compatible with emerging static splat standards while still allowing dynamic scene behavior.

## Why This Beats Baked 4D Frames

Baked frame-sequence 4D assets store one splat set per time sample. That is easy to render, but bad for an interactive game:

- File size scales with `splat_count * frame_count`.
- Streaming pressure rises with animation duration.
- Blending and state changes are awkward.
- Gameplay edits require modifying many frames.

Canonical deformation stores one rest-pose splat set plus compact motion data. Runtime cost increases because each splat needs deformation before rasterization/sorting, but the storage and gameplay ergonomics are much better.

## MVP Asset Shape

Start with a JSON sidecar manifest. The packed binary container can come later.

```json
{
  "assetType": "C4DGS",
  "version": "0.1",
  "name": "scan_actor_walk",
  "coordinateSystem": {
    "up": "Y",
    "handedness": "right",
    "unitsPerMeter": 1
  },
  "canonical": {
    "uri": "canonical.spz",
    "format": "spz",
    "splatCount": 1800000,
    "bounds": {
      "min": [-0.9, 0.0, -0.6],
      "max": [0.9, 1.9, 0.6]
    },
    "attributeSet": ["position", "rotation", "scale", "opacity", "sh0", "sh1"]
  },
  "deformation": {
    "model": "cluster-palette-v1",
    "bindingUri": "bindings/cluster_bindings.bin",
    "maxInfluences": 4,
    "clusterCount": 512,
    "residual": {
      "enabled": true,
      "uri": "bindings/residual_grid.bin",
      "gridResolution": [32, 64, 32],
      "precision": "snorm16"
    }
  },
  "clips": [
    {
      "name": "idle",
      "uri": "clips/idle.c4clip",
      "duration": 2.0,
      "sampleRate": 30,
      "loop": true,
      "channels": ["clusterTransform", "residualWeight"]
    },
    {
      "name": "walk",
      "uri": "clips/walk.c4clip",
      "duration": 1.1,
      "sampleRate": 30,
      "loop": true,
      "channels": ["clusterTransform", "residualWeight"]
    }
  ],
  "lod": {
    "strategy": "canonical-remap",
    "levels": [
      { "name": "lod0", "splatCount": 1800000, "canonicalUri": "canonical.spz" },
      { "name": "lod1", "splatCount": 650000, "canonicalUri": "lod/lod1.spz", "bindingRemapUri": "lod/lod1_bindings.bin" },
      { "name": "lod2", "splatCount": 180000, "canonicalUri": "lod/lod2.spz", "bindingRemapUri": "lod/lod2_bindings.bin" }
    ]
  },
  "proxies": {
    "collision": { "uri": "proxy/collision.glb", "type": "convex-mesh-set" },
    "navigation": { "uri": "proxy/navmesh.glb", "type": "navmesh" },
    "semanticMask": { "uri": "proxy/semantic-mask.bin", "labels": ["body", "cloth", "hair", "background"] }
  },
  "lighting": {
    "probeUri": "lighting/probes.ktx2",
    "mode": "baked-reflection-probes"
  }
}
```

## Runtime Data Model

The engine should load the asset into four main runtime buffers:

| Buffer | Mutability | Purpose |
|---|---:|---|
| `CanonicalSplatBuffer` | immutable | Rest-pose positions, rotations, scales, opacity, SH/color |
| `SplatBindingBuffer` | mostly immutable | Up to four cluster/bone/lattice influences per splat |
| `DeformationClipBuffer` | streamable | Keyframed cluster transforms and residual field data |
| `ProxyBuffer` | mutable/editor-facing | Collision, navmesh, semantic masks, interaction volumes |

The renderer should receive a time or animation-pose object and generate deformed splat attributes on the GPU before sort/rasterization.

## Deformation Model Recommendation

For engine v1, use `cluster-palette-v1`.

It is essentially skeletal animation for splats, but the clusters do not have to correspond to visible bones. Offline training or authoring assigns each splat to up to four motion clusters. Each clip stores transform curves for those clusters. At runtime:

```glsl
deformedCenter = sum_i weight_i * (clusterMatrix_i * canonicalCenter)
deformedRotation = normalize(sum_i weight_i * clusterRotation_i * canonicalRotation)
deformedScale = canonicalScale * scaleDelta
```

Add a low-resolution residual grid for cloth, hair, facial motion, fluids, or scan artifacts. This avoids a neural MLP in the first engine version while still allowing nonrigid motion.

## GPU Implications

Compared with static 3DGS:

- Fill rate and overdraw are mostly unchanged for the same visible splats.
- Per-splat vertex/compute work increases due to deformation evaluation.
- Sorting cost can increase because centers move every frame.
- Memory bandwidth increases by binding fetches and clip palette fetches.

The asset type should therefore support:

- deformation LOD, not just splat LOD;
- frozen/far animation updates at lower Hz;
- cluster-count budgets per platform;
- sort throttling for distant animated splat objects;
- optional rigid-body fallback for very distant objects.

## File Size Implications

Approximate storage behavior:

```text
static 3DGS:
  canonical_splats

baked 4D sequence:
  frame_count * splats_per_frame

canonical deformation:
  canonical_splats + binding_data + clip_curves + optional residuals
```

For a 2M-splat actor with 60 frames, baked frames are usually not viable without aggressive compression and streaming. A canonical asset stores the splats once and pays for bindings plus clip curves.

The example manifest in `examples/actor_walk.c4dgs.json` estimates to roughly 56 MB of uncompressed runtime buffers for 1.8M canonical splats, 4-way bindings, 512 deformation clusters, and two short clips. That estimate excludes the actual compression ratio of SPZ/RAD/SOG on disk, but it is useful for comparing scaling behavior.

## Modifiability

This asset type is substantially easier to modify than frame sequences:

- gameplay can blend clips;
- designers can retime animation;
- damage or gameplay effects can perturb cluster transforms;
- semantic masks can isolate body, clothing, hair, props, etc.;
- collision/nav proxies are normal engine assets;
- LOD generation can preserve bindings through remap tables.

The main hard part is authoring. The pipeline must produce stable canonical correspondences and useful deformation clusters. Without stable correspondences, you fall back toward baked frame playback.

## Packed Container Later

The MVP should be a manifest plus referenced files. Once stable, pack it into one binary container:

```text
magic: C4GS
version
chunk table
JSON manifest chunk
canonical splat chunks
binding chunks
clip chunks
proxy chunks
thumbnail/preview chunks
```

Do not block early engine work on the packed format. The sidecar manifest is enough for iteration and source control.

## Open Questions

- Should canonical splats be stored as glTF Gaussian splat primitives once the Khronos extension lands in tools, or should the engine standardize on SPZ/RAD internally?
- What is the right deformation primitive for non-character scans: clusters, lattice, residual grid, or a tiny neural field?
- How should splat semantic masks be authored and compressed?
- Can the renderer sort using approximate deformed bounds for far objects instead of exact deformed centers?
- Should collision proxies be generated from canonical splats, deformed sample poses, or authored meshes?
