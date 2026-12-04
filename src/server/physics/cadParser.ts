import type { CadAssetRecord, CadPartNode, TessellatedMeshPart } from '../../shared/types.ts';

interface OcctMesh {
  name?: string;
  color?: [number, number, number];
  attributes?: {
    position?: { array?: number[] };
    normal?: { array?: number[] };
  };
  index?: { array?: number[] };
}

interface OcctResult {
  success: boolean;
  meshes?: OcctMesh[];
}

interface OcctModule {
  ReadStepFile: (content: Uint8Array, params: unknown) => OcctResult;
  ReadIgesFile: (content: Uint8Array, params: unknown) => OcctResult;
  ReadBrepFile: (content: Uint8Array, params: unknown) => OcctResult;
}

let occtPromise: Promise<OcctModule> | null = null;

async function getOcct(): Promise<OcctModule> {
  if (!occtPromise) {
    occtPromise = (async () => {
      const mod = (await import('occt-import-js')) as unknown as {
        default?: () => Promise<OcctModule>;
      } & (() => Promise<OcctModule>);
      const factory = typeof mod.default === 'function' ? mod.default : mod;
      return factory();
    })();
  }
  return occtPromise;
}

export function inferPartRoleFromGeometry(
  name: string,
  bbox: { min: [number, number, number]; max: [number, number, number] },
  color?: [number, number, number],
  isGenericPartName = false
): { role: CadPartNode['role']; labelSuffix: string; materialId: string } {
  const lower = name.toLowerCase();
  const dx = Math.max(0.01, bbox.max[0] - bbox.min[0]);
  const dy = Math.max(0.01, bbox.max[1] - bbox.min[1]);
  const dz = Math.max(0.01, bbox.max[2] - bbox.min[2]);
  const dims = [dx, dy, dz].sort((a, b) => a - b);
  const flatness = dims[0] / Math.max(0.01, dims[2]);
  const areaSpan = dims[1] * dims[2];

  // Explicit named-part keyword checks (skip when name was inherited from assembly filename)
  if (!isGenericPartName) {
    if (
      lower.includes('din_') ||
      lower.includes('screw') ||
      lower.includes('bolt') ||
      lower.includes('nut') ||
      lower.includes('cap') ||
      lower.includes('rosenberger') ||
      lower.includes('sma') ||
      lower.includes('connector') ||
      lower.includes('coax')
    ) {
      return {
        role: 'custom',
        labelSuffix: lower.includes('din_') || lower.includes('screw') ? 'Fastener' : 'Connector',
        materialId: lower.includes('din_') || lower.includes('cap') ? 'mat-aluminum-6061' : 'mat-copper',
      };
    }
    if (
      lower.includes('enclosure') ||
      lower.includes('chassis') ||
      lower.includes('housing') ||
      lower.includes('case')
    ) {
      return { role: 'enclosure', labelSuffix: '', materialId: 'mat-anodized-al' };
    }
    if (lower.includes('heatsink') || lower.includes('fin') || lower.includes('cooler')) {
      return { role: 'heatsink', labelSuffix: '', materialId: 'mat-aluminum-6061' };
    }
    if (lower.includes('fan') || lower.includes('impeller') || lower.includes('blower')) {
      return { role: 'fan', labelSuffix: '', materialId: 'mat-air' };
    }
    if (lower.includes('ic') || lower.includes('cpu') || lower.includes('soc') || lower.includes('die')) {
      if (!lower.includes('dielectric')) {
        return { role: 'heat_source', labelSuffix: '', materialId: 'mat-copper' };
      }
    }
    if (
      lower.includes('dielectric') ||
      lower.includes('substrate') ||
      lower.includes('pcb') ||
      lower.includes('board') ||
      lower.includes('fr4') ||
      lower.includes('rogers')
    ) {
      return { role: 'pcb', labelSuffix: 'Dielectric', materialId: 'mat-rogers-ro4003c' };
    }
  }

  // Geometry & STEP color heuristics for unnamed/assembly-inherited parts
  if (color && color.length === 3) {
    const [r, g, b] = color;
    // Greenish / teal dielectric substrate
    if (g > r * 1.15 && g > b * 0.95) {
      return { role: 'pcb', labelSuffix: 'Substrate', materialId: 'mat-rogers-ro4003c' };
    }
    // Gold / brass connector (thicker 3D body)
    if (r > 0.72 && g > 0.45 && b < 0.35 && (flatness >= 0.15 || dims[0] >= 0.8)) {
      return { role: 'custom', labelSuffix: 'Connector', materialId: 'mat-copper' };
    }
    // Copper / orange thin metallic patch element
    if (r > 0.65 && g < 0.55 && b < 0.32 && dims[0] < 0.8 && dims[2] <= 28 && dims[1] >= 1.2) {
      return { role: 'rf_antenna', labelSuffix: 'Patch_Element', materialId: 'mat-copper' };
    }
  }

  // Small/medium thin planar conductive element -> Radiating RF Patch Element
  if (dims[0] <= 0.8 && dims[1] >= 1.2 && dims[2] >= 1.5 && dims[2] <= 28 && flatness < 0.25) {
    return { role: 'rf_antenna', labelSuffix: 'Patch_Element', materialId: 'mat-copper' };
  }

  // Large thin conductive sheet -> Ground / Corporate Feed Plane (keep role distinct from dielectric PCB)
  if (flatness < 0.04 && areaSpan > 400 && dims[2] > 28) {
    return { role: 'enclosure', labelSuffix: 'Ground_Feed_Plane', materialId: 'mat-copper' };
  }

  // Thicker 3D hardware / coaxial connector bodies & center pins
  if (dims[0] >= 0.8 || flatness >= 0.25) {
    return {
      role: 'custom',
      labelSuffix: dims[2] <= 6 ? 'Connector_Pin' : 'Connector_Body',
      materialId: 'mat-copper',
    };
  }

  if (
    !isGenericPartName &&
    (lower.includes('antenna') ||
      lower.includes('rf') ||
      lower.includes('patch') ||
      lower.includes('waveguide') ||
      lower.includes('array') ||
      lower.includes('feed') ||
      lower.includes('microstrip'))
  ) {
    if (flatness < 0.2) {
      return { role: 'rf_antenna', labelSuffix: 'Patch_Element', materialId: 'mat-copper' };
    }
    return { role: 'custom', labelSuffix: 'Connector_Pin', materialId: 'mat-copper' };
  }

  return { role: 'custom', labelSuffix: 'Body', materialId: 'mat-aluminum-6061' };
}

function computeBoundingBoxFromPositions(
  meshes: TessellatedMeshPart[]
): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) {
    for (let i = 0; i < m.positions.length; i += 3) {
      const x = m.positions[i];
      const y = m.positions[i + 1];
      const z = m.positions[i + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
    }
  }
  if (!Number.isFinite(min[0])) {
    return { min: [-90, -20, -90], max: [90, 20, 90] };
  }
  return { min, max };
}

function parseStlToMeshes(fileName: string, buffer: Buffer): TessellatedMeshPart[] {
  const textSample = buffer.subarray(0, Math.min(buffer.byteLength, 250_000)).toString('utf-8');
  const isAscii = textSample.trimStart().startsWith('solid') && textSample.includes('facet normal');
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  if (isAscii) {
    const fullText = buffer.toString('utf-8');
    const facetRegex =
      /facet\s+normal\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)[\s\S]*?vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)[\s\S]*?vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)[\s\S]*?vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
    let m: RegExpExecArray | null;
    let vIdx = 0;
    while ((m = facetRegex.exec(fullText)) !== null) {
      const nx = parseFloat(m[1]);
      const ny = parseFloat(m[2]);
      const nz = parseFloat(m[3]);
      for (let k = 0; k < 3; k++) {
        positions.push(
          parseFloat(m[4 + k * 3]),
          parseFloat(m[5 + k * 3]),
          parseFloat(m[6 + k * 3])
        );
        normals.push(nx, ny, nz);
        indices.push(vIdx++);
      }
    }
  } else if (buffer.byteLength >= 84) {
    const triCount = Math.min(buffer.readUInt32LE(80), 250_000);
    let vIdx = 0;
    for (let t = 0; t < triCount; t++) {
      const offset = 84 + t * 50;
      if (offset + 48 > buffer.byteLength) break;
      const nx = buffer.readFloatLE(offset);
      const ny = buffer.readFloatLE(offset + 4);
      const nz = buffer.readFloatLE(offset + 8);
      for (let v = 0; v < 3; v++) {
        const vo = offset + 12 + v * 12;
        positions.push(
          buffer.readFloatLE(vo),
          buffer.readFloatLE(vo + 4),
          buffer.readFloatLE(vo + 8)
        );
        normals.push(nx, ny, nz);
        indices.push(vIdx++);
      }
    }
  }

  const baseName = fileName.replace(/\.[^.]+$/, '');
  return [
    {
      partId: `part-upload-${Date.now()}-0`,
      name: baseName,
      positions,
      normals,
      indices,
    },
  ];
}

function parseObjToMeshes(fileName: string, buffer: Buffer): TessellatedMeshPart[] {
  const lines = buffer.toString('utf-8').split(/\r?\n/);
  const verts: Array<[number, number, number]> = [];
  const groups = new Map<string, { positions: number[]; indices: number[] }>();
  let currentName = fileName.replace(/\.[^.]+$/, '');

  const getGroup = (name: string) => {
    let g = groups.get(name);
    if (!g) {
      g = { positions: [], indices: [] };
      groups.set(name, g);
    }
    return g;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('o ') || line.startsWith('g ')) {
      currentName = line.slice(2).trim() || currentName;
    } else if (line.startsWith('v ')) {
      const p = line.split(/\s+/);
      if (p.length >= 4) {
        verts.push([parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3])]);
      }
    } else if (line.startsWith('f ')) {
      const tokens = line.slice(2).trim().split(/\s+/);
      if (tokens.length < 3) continue;
      const g = getGroup(currentName);
      const faceVerts = tokens.map((tok) => {
        const idx = parseInt(tok.split('/')[0], 10);
        return idx < 0 ? verts.length + idx : idx - 1;
      });
      for (let k = 1; k < faceVerts.length - 1; k++) {
        const tri = [faceVerts[0], faceVerts[k], faceVerts[k + 1]];
        for (const vi of tri) {
          const v = verts[vi] || [0, 0, 0];
          const outIdx = g.positions.length / 3;
          g.positions.push(v[0], v[1], v[2]);
          g.indices.push(outIdx);
        }
      }
    }
  }

  const ts = Date.now();
  return Array.from(groups.entries()).map(([name, g], idx) => ({
    partId: `part-upload-${ts}-${idx}`,
    name,
    positions: g.positions,
    normals: [],
    indices: g.indices,
  }));
}

export async function parseCadBuffer(
  fileName: string,
  buffer: Buffer
): Promise<{
  format: CadAssetRecord['format'];
  triangleCount: number;
  boundingBox: { min: [number, number, number]; max: [number, number, number] };
  parts: CadPartNode[];
  meshes: TessellatedMeshPart[];
}> {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  let format: CadAssetRecord['format'] = 'step';
  if (ext === 'stl') format = 'stl';
  else if (ext === 'obj') format = 'obj';
  else if (ext === 'glb' || ext === 'gltf') format = 'glb';
  else if (ext === 'igs' || ext === 'iges') format = 'iges';
  else if (ext === 'step' || ext === 'stp') format = 'step';

  const ts = Date.now();
  let meshes: TessellatedMeshPart[] = [];
  const genericPartIds = new Set<string>();

  if (format === 'step' || format === 'iges') {
    const occt = await getOcct();
    const params = {
      linearUnit: 'millimeter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: 0.0025,
      angularDeflection: 0.4,
    };
    const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const result =
      format === 'iges'
        ? occt.ReadIgesFile(uint8, params)
        : occt.ReadStepFile(uint8, params);

    if (result?.success && Array.isArray(result.meshes) && result.meshes.length > 0) {
      meshes = result.meshes
        .filter((m) => (m.attributes?.position?.array?.length || 0) > 0)
        .map((m, idx) => {
          const rawName = (m.name || '').trim();
          const baseName = fileName.replace(/\.[^.]+$/, '');
          const isExplicit = Boolean(rawName && rawName !== 'Open CASCADE STEP translator');
          const partId = `part-upload-${ts}-${idx}`;
          if (!isExplicit) genericPartIds.add(partId);
          const name = isExplicit ? rawName : `${baseName}_Part_${idx + 1}`;
          return {
            partId,
            name,
            color: m.color,
            positions: Array.from(m.attributes?.position?.array || []),
            normals: Array.from(m.attributes?.normal?.array || []),
            indices: Array.from(m.index?.array || []),
          };
        });
    }
  } else if (format === 'stl') {
    meshes = parseStlToMeshes(fileName, buffer);
  } else if (format === 'obj') {
    meshes = parseObjToMeshes(fileName, buffer);
  }

  const boundingBox = computeBoundingBoxFromPositions(meshes);
  let totalTris = 0;

  // Count duplicate raw names & generic role suffixes so we can label parts cleanly
  const rawNameCounts = new Map<string, number>();
  for (const m of meshes) {
    rawNameCounts.set(m.name, (rawNameCounts.get(m.name) || 0) + 1);
  }
  const seenPerName = new Map<string, number>();
  const seenPerSuffix = new Map<string, number>();

  const parts: CadPartNode[] = meshes.map((m) => {
    const triCount =
      m.indices.length > 0
        ? Math.floor(m.indices.length / 3)
        : Math.floor(m.positions.length / 9);
    totalTris += triCount;
    const partBBox = computeBoundingBoxFromPositions([m]);
    const isGeneric = genericPartIds.has(m.partId);
    const info = inferPartRoleFromGeometry(m.name, partBBox, m.color, isGeneric);

    const count = rawNameCounts.get(m.name) || 1;
    const occ = (seenPerName.get(m.name) || 0) + 1;
    seenPerName.set(m.name, occ);

    let displayName = m.name;
    if (isGeneric && info.labelSuffix) {
      const sOcc = (seenPerSuffix.get(info.labelSuffix) || 0) + 1;
      seenPerSuffix.set(info.labelSuffix, sOcc);
      const dimsSorted = [
        partBBox.max[0] - partBBox.min[0],
        partBBox.max[1] - partBBox.min[1],
        partBBox.max[2] - partBBox.min[2],
      ].sort((a, b) => b - a);
      displayName = `${info.labelSuffix}_${sOcc} (${dimsSorted[0].toFixed(1)}×${dimsSorted[1].toFixed(1)}mm)`;
      m.name = displayName;
    } else if (count > 1) {
      const tag = info.labelSuffix || `Body`;
      displayName = `${tag}_${occ} (${m.name.slice(0, 14)})`;
      m.name = displayName;
    }

    return {
      id: m.partId,
      name: displayName,
      role: info.role,
      materialId: info.materialId,
      visible: true,
      isolated: false,
      boundingBox: partBBox,
      triangleCount: Math.max(12, triCount),
    };
  });

  if (parts.length === 0) {
    const fallbackName = fileName.replace(/\.[^.]+$/, '');
    const info = inferPartRoleFromGeometry(fallbackName, boundingBox, undefined, true);
    parts.push({
      id: `part-upload-${ts}-0`,
      name: fallbackName,
      role: info.role,
      materialId: info.materialId,
      visible: true,
      isolated: false,
      boundingBox,
      triangleCount: 2400,
    });
    totalTris = 2400;
  }

  return {
    format,
    triangleCount: Math.max(12, totalTris),
    boundingBox,
    parts,
    meshes,
  };
}
