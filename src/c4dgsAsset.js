export const C4DGS_VERSION = "0.1";

export function validateC4DGSManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object") errors.push("manifest must be an object");
  if (manifest?.assetType !== "C4DGS") errors.push("assetType must be C4DGS");
  if (manifest?.version !== C4DGS_VERSION) errors.push(`version must be ${C4DGS_VERSION}`);
  if (!manifest?.canonical?.uri) errors.push("canonical.uri is required");
  if (!manifest?.canonical?.format) errors.push("canonical.format is required");
  if (!manifest?.deformation?.model) errors.push("deformation.model is required");
  if (!Array.isArray(manifest?.clips) || manifest.clips.length === 0) errors.push("at least one clip is required");
  if (!manifest?.proxies?.collision?.uri) errors.push("collision proxy is strongly recommended for gameplay assets");
  return {
    ok: errors.length === 0,
    errors,
  };
}

export function estimateC4DGSMemory(manifest) {
  const splatCount = manifest?.canonical?.splatCount || 0;
  const clusterCount = manifest?.deformation?.clusterCount || 0;
  const maxInfluences = manifest?.deformation?.maxInfluences || 4;
  const clips = Array.isArray(manifest?.clips) ? manifest.clips : [];
  const splatBytes = splatCount * 16;
  const bindingBytes = splatCount * maxInfluences * 4;
  const clipBytes = clips.reduce((sum, clip) => {
    const samples = Math.ceil((clip.duration || 0) * (clip.sampleRate || 30));
    return sum + samples * clusterCount * 32;
  }, 0);
  return {
    splatBytes,
    bindingBytes,
    clipBytes,
    totalBytes: splatBytes + bindingBytes + clipBytes,
  };
}
