import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import type {
  BoundaryConditions,
  CadPartNode,
  MaterialRecord,
  MeshSettings,
  TessellatedCadPayload,
  VisualizationSettings,
} from '../../shared/types.ts';
import { sampleJetColor } from './colormap.ts';

export interface AssemblySceneHandles {
  root: THREE.Group;
  partGroups: Map<string, THREE.Group>;
  impellerGroup: THREE.Group;
  streamlinesGroup: THREE.Group;
  streamParticles: THREE.InstancedMesh;
  streamCurves: THREE.CatmullRomCurve3[];
  streamPhaseOffsets: Float32Array;
  meshWireframeGroup: THREE.Group;
  sectionPlaneHelper: THREE.Mesh;
  rfStripMesh: THREE.Mesh;
  heatsinkMeshes: THREE.Mesh[];
  pcbTopMesh: THREE.Mesh;
  dispose: () => void;
}

const _tmpColor = new THREE.Color();
const _tmpVec = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3(1, 1, 1);
const _tmpMat = new THREE.Matrix4();
const _upVec = new THREE.Vector3(0, 1, 0);

function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const shape = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return shape;
}

function createRoundedRectPath(w: number, h: number, r: number): THREE.Path {
  const path = new THREE.Path();
  const hw = w / 2;
  const hh = h / 2;
  path.moveTo(-hw + r, -hh);
  path.lineTo(hw - r, -hh);
  path.quadraticCurveTo(hw, -hh, hw, -hh + r);
  path.lineTo(hw, hh - r);
  path.quadraticCurveTo(hw, hh, hw - r, hh);
  path.lineTo(-hw + r, hh);
  path.quadraticCurveTo(-hw, hh, -hw, hh - r);
  path.lineTo(-hw, -hh + r);
  path.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return path;
}

export function computeThermalTempAt(
  x: number,
  y: number,
  z: number,
  bc: BoundaryConditions,
  heatsinkK = 167
): number {
  const kScale = Math.pow(167 / Math.max(10, heatsinkK), 0.18);
  const flowCooling = Math.max(0.45, 1.35 - Math.min(0.85, bc.airflowCfm / 22));
  const powerScale = bc.heatDissipationW / 15.0;

  // Primary hotspot under Heatsink_Al (centered around x=-8, z=2)
  const dx = x + 8;
  const dz = z - 2;
  const dy = Math.max(0, y + 6);
  const r2 = dx * dx + dz * dz + dy * dy * 2.2;
  const dieRise = 49.5 * powerScale * flowCooling * kScale * Math.exp(-r2 / 1450);

  // Secondary RF PA warm zone near microstrip (x ~ 62, z ~ 0)
  const rRf2 = (x - 60) * (x - 60) + (z - 4) * (z - 4);
  const rfRise = 14.5 * (bc.rfInputPowerDbm / 20) * Math.exp(-rRf2 / 900);

  return bc.inletTempC + dieRise + rfRise;
}

export function computeRfDbAt(x: number, z: number, bc: BoundaryConditions): number {
  // Microstrip resonant patch along right edge (x in [45..85], z in [-68..68])
  const freqFactor = (bc.rfCenterFreqGhz || 2.45) / 2.45;
  const distFromStrip = Math.max(0, Math.abs(x - 66) - 14);
  const lateralDecay = Math.exp(-distFromStrip * 0.16);
  const standing =
    0.5 +
    0.5 * Math.cos(z * 0.095 * freqFactor) * Math.cos((x - 66) * 0.08);
  const powerBoost = (bc.rfInputPowerDbm - 20) * 0.35;
  const norm = Math.max(0, Math.min(1, standing * lateralDecay));
  return -30 + norm * 30 + powerBoost;
}

export function buildPanelThermalRfAssembly(
  clippingPlanes: THREE.Plane[]
): AssemblySceneHandles {
  const root = new THREE.Group();
  root.name = 'Panel_Thermal_RF_Assembly';

  const partGroups = new Map<string, THREE.Group>();
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // 1. ENCLOSURE (Machined dark anodized aluminum chassis + vents + SMA RF connector)
  const enclosureGroup = new THREE.Group();
  enclosureGroup.name = 'Enclosure';
  enclosureGroup.userData.partRole = 'enclosure';

  const enclosureMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x3b414c,
      metalness: 0.72,
      roughness: 0.36,
      clippingPlanes,
      clipShadows: true,
    })
  );

  const floorShape = createRoundedRectShape(216, 196, 12);
  const floorGeo = track(
    new THREE.ExtrudeGeometry(floorShape, {
      depth: 5,
      bevelEnabled: true,
      bevelThickness: 1.2,
      bevelSize: 1.2,
      bevelSegments: 2,
    })
  );
  floorGeo.rotateX(-Math.PI / 2);
  const floorMesh = new THREE.Mesh(floorGeo, enclosureMat);
  floorMesh.position.y = -22;
  floorMesh.receiveShadow = true;
  floorMesh.castShadow = true;
  floorMesh.userData.partName = 'Enclosure';
  enclosureGroup.add(floorMesh);

  // Outer perimeter walls (extruded ring)
  const wallOuter = createRoundedRectShape(216, 196, 12);
  wallOuter.holes.push(createRoundedRectPath(198, 178, 8));
  const wallGeo = track(
    new THREE.ExtrudeGeometry(wallOuter, {
      depth: 40,
      bevelEnabled: true,
      bevelThickness: 1.0,
      bevelSize: 1.0,
      bevelSegments: 2,
    })
  );
  wallGeo.rotateX(-Math.PI / 2);
  const wallMesh = new THREE.Mesh(wallGeo, enclosureMat);
  wallMesh.position.y = -18;
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  wallMesh.userData.partName = 'Enclosure';
  enclosureGroup.add(wallMesh);

  // Side cooling louver fins (dark recessed slots along left & rear walls)
  const slotMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x161b22,
      metalness: 0.4,
      roughness: 0.7,
      clippingPlanes,
    })
  );
  const slotGeo = track(new THREE.BoxGeometry(1.8, 22, 5.5));
  const sideSlotInst = new THREE.InstancedMesh(slotGeo, slotMat, 18);
  for (let i = 0; i < 18; i++) {
    _tmpMat.makeTranslation(-104, 2, -68 + i * 7.8);
    sideSlotInst.setMatrixAt(i, _tmpMat);
  }
  sideSlotInst.instanceMatrix.needsUpdate = true;
  sideSlotInst.computeBoundingSphere();
  sideSlotInst.userData.partName = 'Enclosure';
  enclosureGroup.add(sideSlotInst);

  // Front-left perforated exhaust mesh holes (matching mockup)
  const holeGeo = track(new THREE.CylinderGeometry(1.7, 1.7, 10, 8));
  holeGeo.rotateX(Math.PI / 2);
  const exhaustHoles = new THREE.InstancedMesh(holeGeo, slotMat, 36);
  let holeIdx = 0;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 12; col++) {
      _tmpMat.makeTranslation(-82 + col * 5.6, -4 + row * 5.2, 95);
      exhaustHoles.setMatrixAt(holeIdx++, _tmpMat);
    }
  }
  exhaustHoles.instanceMatrix.needsUpdate = true;
  exhaustHoles.computeBoundingSphere();
  exhaustHoles.userData.partName = 'Enclosure';
  enclosureGroup.add(exhaustHoles);

  // Corner mounting hex screws
  const screwMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xb0bac6,
      metalness: 0.9,
      roughness: 0.25,
      clippingPlanes,
    })
  );
  const screwGeo = track(new THREE.CylinderGeometry(2.6, 2.6, 2.2, 6));
  const screws = new THREE.InstancedMesh(screwGeo, screwMat, 4);
  const cornerCoords: [number, number][] = [
    [-100, -90],
    [100, -90],
    [-100, 90],
    [100, 90],
  ];
  cornerCoords.forEach(([sx, sz], i) => {
    _tmpMat.makeTranslation(sx, 23.2, sz);
    screws.setMatrixAt(i, _tmpMat);
  });
  screws.instanceMatrix.needsUpdate = true;
  screws.computeBoundingSphere();
  enclosureGroup.add(screws);

  // Gold SMA Coaxial RF Connector on front wall (right side)
  const goldMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xd4a838,
      metalness: 0.92,
      roughness: 0.22,
      clippingPlanes,
    })
  );
  const smaGroup = new THREE.Group();
  smaGroup.position.set(60, -2, 99);
  const smaFlange = new THREE.Mesh(track(new THREE.BoxGeometry(14, 14, 3)), goldMat);
  const smaNut = new THREE.Mesh(
    track(new THREE.CylinderGeometry(5.5, 5.5, 5, 6)),
    goldMat
  );
  smaNut.rotation.x = Math.PI / 2;
  smaNut.position.z = 4;
  const smaThread = new THREE.Mesh(
    track(new THREE.CylinderGeometry(4.0, 4.0, 9, 16)),
    goldMat
  );
  smaThread.rotation.x = Math.PI / 2;
  smaThread.position.z = 9;
  const smaPin = new THREE.Mesh(
    track(new THREE.CylinderGeometry(1.1, 1.1, 11, 12)),
    goldMat
  );
  smaPin.rotation.x = Math.PI / 2;
  smaPin.position.z = 10;
  smaGroup.add(smaFlange, smaNut, smaThread, smaPin);
  smaGroup.traverse((c) => {
    c.userData.partName = 'Enclosure';
  });
  enclosureGroup.add(smaGroup);

  partGroups.set('part-enclosure', enclosureGroup);
  root.add(enclosureGroup);

  // 2. PCB_MAIN (FR4 substrate + SMD ICs + Active Thermal/RF Strip)
  const pcbGroup = new THREE.Group();
  pcbGroup.name = 'PCB_Main';
  pcbGroup.userData.partRole = 'pcb';

  const pcbBaseGeo = track(new THREE.BoxGeometry(190, 3.6, 170, 36, 1, 32));
  const pcbBasePos = pcbBaseGeo.attributes.position;
  const pcbBaseColors = new Float32Array(pcbBasePos.count * 3);
  pcbBaseGeo.setAttribute('color', new THREE.BufferAttribute(pcbBaseColors, 3));

  const pcbMat = track(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.55,
      metalness: 0.12,
      clippingPlanes,
    })
  );
  const pcbTopMesh = new THREE.Mesh(pcbBaseGeo, pcbMat);
  pcbTopMesh.position.y = -11;
  pcbTopMesh.receiveShadow = true;
  pcbTopMesh.castShadow = true;
  pcbTopMesh.userData.partName = 'PCB_Main';
  pcbGroup.add(pcbTopMesh);

  // RF Microstrip Waveguide Strip along right side of PCB (matches glowing RF field strip in mockup!)
  const rfStripGeo = track(new THREE.BoxGeometry(36, 1.4, 146, 18, 1, 64));
  const rfStripColors = new Float32Array(rfStripGeo.attributes.position.count * 3);
  rfStripGeo.setAttribute('color', new THREE.BufferAttribute(rfStripColors, 3));
  const rfStripMat = track(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.3,
      metalness: 0.25,
      emissive: new THREE.Color(0x111111),
      clippingPlanes,
    })
  );
  const rfStripMesh = new THREE.Mesh(rfStripGeo, rfStripMat);
  rfStripMesh.position.set(66, -8.5, 2);
  rfStripMesh.userData.partName = 'PCB_Main';
  pcbGroup.add(rfStripMesh);

  // Copper microstrip feed line & resonator patch accents
  const copperTraceMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xd98236,
      metalness: 0.85,
      roughness: 0.25,
      clippingPlanes,
    })
  );
  const feedTrace = new THREE.Mesh(track(new THREE.BoxGeometry(3.2, 0.8, 30)), copperTraceMat);
  feedTrace.position.set(60, -7.4, 78);
  feedTrace.userData.partName = 'PCB_Main';
  pcbGroup.add(feedTrace);

  // SMD IC Packages & Inductors on PCB
  const icPackageMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x1e242b,
      roughness: 0.45,
      metalness: 0.15,
      clippingPlanes,
    })
  );
  const icSpecs: Array<[number, number, number, number, number]> = [
    [-58, -7.8, 32, 26, 26],
    [-58, -7.8, -14, 18, 22],
    [-10, -7.8, 48, 20, 14],
    [28, -7.8, 44, 16, 16],
    [-46, -7.8, 66, 14, 12],
    [24, -7.8, -44, 18, 18],
  ];
  icSpecs.forEach(([ix, iy, iz, w, d]) => {
    const ic = new THREE.Mesh(track(new THREE.BoxGeometry(w, 3.0, d)), icPackageMat);
    ic.position.set(ix, iy, iz);
    ic.castShadow = true;
    ic.userData.partName = 'PCB_Main';
    pcbGroup.add(ic);
  });

  // Main 15W Processor Die directly under Heatsink_Al
  const socDie = new THREE.Mesh(
    track(new THREE.BoxGeometry(38, 3.4, 38)),
    track(
      new THREE.MeshStandardMaterial({
        color: 0x2b313a,
        metalness: 0.6,
        roughness: 0.3,
        clippingPlanes,
      })
    )
  );
  socDie.position.set(-8, -7.6, 2);
  socDie.userData.partName = 'PCB_Main';
  pcbGroup.add(socDie);

  partGroups.set('part-pcb', pcbGroup);
  root.add(pcbGroup);

  // 3. HEATSINK_AL (Brushed extruded aluminum base + 11 vertical fins)
  const heatsinkGroup = new THREE.Group();
  heatsinkGroup.name = 'Heatsink_Al';
  heatsinkGroup.userData.partRole = 'heatsink';

  const heatsinkMeshes: THREE.Mesh[] = [];
  const createColoredAlMesh = (geo: THREE.BufferGeometry) => {
    const colors = new Float32Array(geo.attributes.position.count * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = track(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        metalness: 0.78,
        roughness: 0.28,
        clippingPlanes,
      })
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.partName = 'Heatsink_Al';
    heatsinkMeshes.push(mesh);
    return mesh;
  };

  const hsBaseGeo = track(new THREE.BoxGeometry(64, 4.0, 66, 12, 2, 12));
  const hsBaseMesh = createColoredAlMesh(hsBaseGeo);
  hsBaseMesh.position.set(-8, -3.8, 2);
  heatsinkGroup.add(hsBaseMesh);

  const finCount = 11;
  for (let f = 0; f < finCount; f++) {
    const finGeo = track(new THREE.BoxGeometry(2.4, 21, 64, 1, 8, 12));
    const finMesh = createColoredAlMesh(finGeo);
    finMesh.position.set(-37 + f * 5.8, 8.5, 2);
    heatsinkGroup.add(finMesh);
  }

  partGroups.set('part-heatsink', heatsinkGroup);
  root.add(heatsinkGroup);

  // 4. FAN_INLET (Matte polymer housing + venturi shroud + spinning 7-blade impeller)
  const fanGroup = new THREE.Group();
  fanGroup.name = 'Fan_Inlet';
  fanGroup.userData.partRole = 'fan';
  fanGroup.position.set(2, 6, -64);

  const fanFrameMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x1d2229,
      roughness: 0.58,
      metalness: 0.22,
      clippingPlanes,
    })
  );

  // Angled/vertical-tilted cooling fan housing matching mockup orientation
  const fanHousing = new THREE.Group();
  fanHousing.rotation.x = 0.42;

  const frameOuter = createRoundedRectShape(60, 60, 6);
  const shroudHole = new THREE.Path();
  shroudHole.absarc(0, 0, 26, 0, Math.PI * 2, true);
  frameOuter.holes.push(shroudHole);

  const fanFrameGeo = track(
    new THREE.ExtrudeGeometry(frameOuter, {
      depth: 16,
      bevelEnabled: true,
      bevelThickness: 0.8,
      bevelSize: 0.8,
      bevelSegments: 2,
    })
  );
  fanFrameGeo.translate(0, 0, -8);
  const fanFrameMesh = new THREE.Mesh(fanFrameGeo, fanFrameMat);
  fanFrameMesh.castShadow = true;
  fanFrameMesh.userData.partName = 'Fan_Inlet';
  fanHousing.add(fanFrameMesh);

  const impellerGroup = new THREE.Group();
  const hubMesh = new THREE.Mesh(
    track(new THREE.CylinderGeometry(9.5, 9.5, 11, 20)),
    fanFrameMat
  );
  hubMesh.rotation.x = Math.PI / 2;
  hubMesh.userData.partName = 'Fan_Inlet';
  impellerGroup.add(hubMesh);

  // Cyan hub label accent
  const hubLabel = new THREE.Mesh(
    track(new THREE.CylinderGeometry(5.5, 5.5, 11.4, 20)),
    track(
      new THREE.MeshStandardMaterial({
        color: 0x0ea5e9,
        roughness: 0.4,
        metalness: 0.5,
        clippingPlanes,
      })
    )
  );
  hubLabel.rotation.x = Math.PI / 2;
  impellerGroup.add(hubLabel);

  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0, -3);
  bladeShape.quadraticCurveTo(8, -5, 17, -2);
  bladeShape.lineTo(17, 4);
  bladeShape.quadraticCurveTo(8, 2, 0, 3);
  bladeShape.closePath();
  const bladeGeo = track(
    new THREE.ExtrudeGeometry(bladeShape, { depth: 1.4, bevelEnabled: false })
  );

  for (let b = 0; b < 7; b++) {
    const bladePivot = new THREE.Group();
    bladePivot.rotation.z = (b * Math.PI * 2) / 7;
    const blade = new THREE.Mesh(bladeGeo, fanFrameMat);
    blade.position.set(7.5, 0, -0.7);
    blade.rotation.x = 0.55;
    blade.userData.partName = 'Fan_Inlet';
    bladePivot.add(blade);
    impellerGroup.add(bladePivot);
  }

  fanHousing.add(impellerGroup);
  fanGroup.add(fanHousing);
  partGroups.set('part-fan', fanGroup);
  root.add(fanGroup);

  // 5. 3D VELOCITY STREAMLINES (Curved tubes + flowing animated velocity particles)
  const streamlinesGroup = new THREE.Group();
  streamlinesGroup.name = 'Velocity_Streamlines';
  const streamCurves: THREE.CatmullRomCurve3[] = [];

  const laneCount = 14;
  for (let i = 0; i < laneCount; i++) {
    const lat = (i / (laneCount - 1) - 0.5) * 44;
    const alt = 4 + (i % 3) * 5.2;

    const pts = [
      new THREE.Vector3(lat * 0.6 + 6, alt + 10, -118),
      new THREE.Vector3(lat * 0.55 + 2, alt + 5, -62),
      new THREE.Vector3(lat * 0.7 - 6, alt, -22),
      new THREE.Vector3(lat * 0.75 - 16, alt - 1, 14),
      new THREE.Vector3(-42 + lat * 0.5, alt - 2, 54),
      new THREE.Vector3(-56 + lat * 0.35, alt - 3, 128),
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    streamCurves.push(curve);

    const tubeGeo = track(new THREE.TubeGeometry(curve, 52, 0.78, 6, false));
    const tubePos = tubeGeo.attributes.position;
    const tubeColors = new Float32Array(tubePos.count * 3);

    for (let v = 0; v < tubePos.count; v++) {
      const px = tubePos.getX(v);
      const pz = tubePos.getZ(v);
      // Blue at intake & exhaust, red/orange when passing over hot heatsink core!
      const heatProximity = Math.exp(-((px + 10) * (px + 10) + pz * pz) / 1500);
      const tNorm = Math.max(0.06, Math.min(0.96, 0.08 + heatProximity * 0.88));
      sampleJetColor(tNorm, _tmpColor);
      tubeColors[v * 3] = _tmpColor.r;
      tubeColors[v * 3 + 1] = _tmpColor.g;
      tubeColors[v * 3 + 2] = _tmpColor.b;
    }
    tubeGeo.setAttribute('color', new THREE.BufferAttribute(tubeColors, 3));

    const tubeMat = track(
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.82,
        clippingPlanes,
      })
    );
    const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
    streamlinesGroup.add(tubeMesh);
  }

  // Secondary hot exhaust plume lines exiting rear-right louver (matching mockup)
  for (let j = 0; j < 4; j++) {
    const zOff = -48 + j * 14;
    const pCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(38, 10, zOff),
      new THREE.Vector3(78, 12, zOff - 12),
      new THREE.Vector3(122, 14, zOff - 32),
    ]);
    streamCurves.push(pCurve);
    const pGeo = track(new THREE.TubeGeometry(pCurve, 24, 0.72, 6, false));
    const pMat = track(
      new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.78,
        clippingPlanes,
      })
    );
    streamlinesGroup.add(new THREE.Mesh(pGeo, pMat));
  }

  // Animated flowing velocity cones along streamlines
  const particlesPerCurve = 3;
  const totalParticles = streamCurves.length * particlesPerCurve;
  const coneGeo = track(new THREE.ConeGeometry(1.7, 5.2, 8));
  const coneMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      clippingPlanes,
    })
  );
  const streamParticles = new THREE.InstancedMesh(coneGeo, coneMat, totalParticles);
  streamParticles.frustumCulled = false;
  const streamPhaseOffsets = new Float32Array(totalParticles);

  for (let p = 0; p < totalParticles; p++) {
    streamPhaseOffsets[p] = (p % particlesPerCurve) / particlesPerCurve + (p * 0.13) % 0.3;
  }
  streamlinesGroup.add(streamParticles);
  root.add(streamlinesGroup);

  // 6. COMPUTATIONAL MESH WIREFRAME OVERLAY
  const meshWireframeGroup = new THREE.Group();
  meshWireframeGroup.name = 'Mesh_Wireframe';
  meshWireframeGroup.visible = false;

  const gridHelper = new THREE.GridHelper(220, 22, 0x38bdf8, 0x263244);
  gridHelper.position.y = -18;
  meshWireframeGroup.add(gridHelper);

  const wireBoxGeo = track(new THREE.BoxGeometry(216, 46, 196, 16, 4, 16));
  const wireEdges = track(new THREE.WireframeGeometry(wireBoxGeo));
  const wireLines = new THREE.LineSegments(
    wireEdges,
    track(
      new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.25,
      })
    )
  );
  wireLines.position.y = 2;
  meshWireframeGroup.add(wireLines);
  root.add(meshWireframeGroup);

  // 7. SECTION CUT PLANE HELPER
  const sectionPlaneHelper = new THREE.Mesh(
    track(new THREE.PlaneGeometry(235, 62)),
    track(
      new THREE.MeshBasicMaterial({
        color: 0x0ea5e9,
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    )
  );
  sectionPlaneHelper.visible = false;
  root.add(sectionPlaneHelper);

  return {
    root,
    partGroups,
    impellerGroup,
    streamlinesGroup,
    streamParticles,
    streamCurves,
    streamPhaseOffsets,
    meshWireframeGroup,
    sectionPlaneHelper,
    rfStripMesh,
    heatsinkMeshes,
    pcbTopMesh,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

export function updateAssemblyPhysicsVisuals(
  handles: AssemblySceneHandles,
  parts: CadPartNode[],
  materials: MaterialRecord[],
  bc: BoundaryConditions,
  meshSettings: MeshSettings,
  viz: VisualizationSettings
) {
  const anyIsolated = parts.some((p) => p.isolated);

  for (const part of parts) {
    const grp = handles.partGroups.get(part.id);
    if (grp) {
      grp.visible = anyIsolated ? part.isolated : part.visible;
    }
  }

  const hsPart = parts.find((p) => p.role === 'heatsink');
  const hsMat = materials.find((m) => m.id === hsPart?.materialId);
  const heatsinkK = hsMat?.thermalConductivity ?? 167;

  const tSpan = Math.max(1, viz.tempMaxC - viz.tempMinC);
  const rfSpan = Math.max(1, viz.rfMaxDb - viz.rfMinDb);

  // Update PCB surface colors (Green FR4 solder mask or Surface Temp overlay)
  const pcbGeo = handles.pcbTopMesh.geometry;
  const pcbPos = pcbGeo.attributes.position;
  const pcbCol = pcbGeo.attributes.color;
  const basePcbColor = new THREE.Color(0x2d7a32);

  for (let i = 0; i < pcbPos.count; i++) {
    const x = pcbPos.getX(i);
    const y = pcbPos.getY(i) - 11;
    const z = pcbPos.getZ(i);

    if (viz.surfaceTemp) {
      const tempC = computeThermalTempAt(x, y, z, bc, heatsinkK);
      const tNorm = Math.max(0, Math.min(1, (tempC - viz.tempMinC) / tSpan));
      sampleJetColor(tNorm, _tmpColor);
      // Blend PCB solder mask with thermal heatmap near heated zones
      const heatAlpha = Math.min(0.88, Math.max(0.18, tNorm * 1.15));
      _tmpColor.lerpColors(basePcbColor, _tmpColor, heatAlpha);
    } else {
      _tmpColor.copy(basePcbColor);
    }
    pcbCol.setXYZ(i, _tmpColor.r, _tmpColor.g, _tmpColor.b);
  }
  pcbCol.needsUpdate = true;

  // Update RF Microstrip Antenna Strip colors (RF Field dB or copper/green)
  const rfGeo = handles.rfStripMesh.geometry;
  const rfPos = rfGeo.attributes.position;
  const rfCol = rfGeo.attributes.color;
  const rfBaseCol = new THREE.Color(0x3a6b48);

  for (let i = 0; i < rfPos.count; i++) {
    const x = rfPos.getX(i) + 66;
    const z = rfPos.getZ(i) + 2;
    if (viz.rfField || viz.surfaceTemp) {
      const db = computeRfDbAt(x, z, bc);
      const norm = Math.max(0, Math.min(1, (db - viz.rfMinDb) / rfSpan));
      sampleJetColor(norm, _tmpColor);
    } else {
      _tmpColor.copy(rfBaseCol);
    }
    rfCol.setXYZ(i, _tmpColor.r, _tmpColor.g, _tmpColor.b);
  }
  rfCol.needsUpdate = true;

  // Update Heatsink Al vertex colors (Brushed Aluminum or Surface Temp gradient)
  const alColor = new THREE.Color(hsMat?.colorHex || '#B8C2CE');
  for (const hMesh of handles.heatsinkMeshes) {
    const hGeo = hMesh.geometry;
    const hPos = hGeo.attributes.position;
    const hCol = hGeo.attributes.color;
    hMesh.updateMatrix();
    for (let i = 0; i < hPos.count; i++) {
      _tmpVec.fromBufferAttribute(hPos, i).applyMatrix4(hMesh.matrix);
      if (viz.surfaceTemp) {
        const tempC = computeThermalTempAt(_tmpVec.x, _tmpVec.y, _tmpVec.z, bc, heatsinkK);
        const tNorm = Math.max(0, Math.min(1, (tempC - viz.tempMinC) / tSpan));
        sampleJetColor(tNorm, _tmpColor);
        _tmpColor.lerpColors(alColor, _tmpColor, 0.55);
      } else {
        _tmpColor.copy(alColor);
      }
      hCol.setXYZ(i, _tmpColor.r, _tmpColor.g, _tmpColor.b);
    }
    hCol.needsUpdate = true;
  }

  // Streamlines & Mesh wireframe visibility
  handles.streamlinesGroup.visible = viz.streamlines && bc.airflowCfm > 0.3;
  handles.meshWireframeGroup.visible = viz.meshWireframe;
  handles.meshWireframeGroup.scale.setScalar(
    meshSettings.resolution === 'ultra' ? 1.0 : 1.0
  );
}

export function animateAssemblyFlow(
  handles: AssemblySceneHandles,
  elapsed: number,
  delta: number,
  airflowCfm: number,
  bc: BoundaryConditions
) {
  // Spin fan blades proportional to CFM
  const omega = (airflowCfm / 12.5) * 14.0;
  handles.impellerGroup.rotation.z -= delta * omega;

  if (!handles.streamlinesGroup.visible) return;

  const speed = 0.22 + (airflowCfm / 12.5) * 0.28;
  const total = handles.streamPhaseOffsets.length;
  const curves = handles.streamCurves;
  const pPerCurve = 3;

  for (let i = 0; i < total; i++) {
    const cIdx = Math.floor(i / pPerCurve);
    const curve = curves[cIdx];
    if (!curve) continue;
    const u = (handles.streamPhaseOffsets[i] + elapsed * speed) % 1;
    const pos = curve.getPointAt(u);
    const tangent = curve.getTangentAt(u);
    _tmpQuat.setFromUnitVectors(_upVec, tangent);
    _tmpMat.compose(pos, _tmpQuat, _tmpScale);
    handles.streamParticles.setMatrixAt(i, _tmpMat);

    const tempC = computeThermalTempAt(pos.x, pos.y, pos.z, bc);
    const tNorm = Math.max(0.05, Math.min(0.95, (tempC - bc.inletTempC) / 48));
    sampleJetColor(tNorm, _tmpColor);
    handles.streamParticles.setColorAt(i, _tmpColor);
  }
  handles.streamParticles.instanceMatrix.needsUpdate = true;
  if (handles.streamParticles.instanceColor) {
    handles.streamParticles.instanceColor.needsUpdate = true;
  }
}

export async function loadCustomCadObject(
  file: File,
  clippingPlanes: THREE.Plane[]
): Promise<THREE.Group | null> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const buffer = await file.arrayBuffer();
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x7c8a9e,
    metalness: 0.72,
    roughness: 0.34,
    clippingPlanes,
  });

  try {
    if (ext === 'stl') {
      const loader = new STLLoader();
      const geo = loader.parse(buffer);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.partName = file.name;
      group.add(mesh);
    } else if (ext === 'obj') {
      const loader = new OBJLoader();
      const text = new TextDecoder().decode(buffer);
      const obj = loader.parse(text);
      obj.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          (c as THREE.Mesh).material = mat;
          c.userData.partName = c.name || file.name;
        }
      });
      group.add(obj);
    } else if (ext === 'glb' || ext === 'gltf') {
      const loader = new GLTFLoader();
      const gltf = await loader.parseAsync(buffer, '');
      gltf.scene.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const m = (c as THREE.Mesh).material as THREE.Material;
          if (m) m.clippingPlanes = clippingPlanes;
          c.userData.partName = c.name || file.name;
        }
      });
      group.add(gltf.scene);
    } else {
      return null;
    }

    // Auto-normalize scale to ~185mm assembly footprint
    const box = new THREE.Box3().setFromObject(group);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = 185 / maxDim;
    group.scale.setScalar(scale);
    group.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
    return group;
  } catch {
    return null;
  }
}

export async function loadCustomCadFromUrl(
  url: string,
  fileName: string,
  clippingPlanes: THREE.Plane[]
): Promise<THREE.Group | null> {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    const file = new File([blob], fileName, { type: blob.type || 'application/octet-stream' });
    return loadCustomCadObject(file, clippingPlanes);
  } catch {
    return null;
  }
}

export interface CustomCadRfHotspot {
  center: THREE.Vector3;
  radius: number;
}

export interface CustomCadPowerHotspot {
  center: THREE.Vector3;
  radius: number;
  powerWatts: number;
}

export interface CustomCadSceneHandles {
  root: THREE.Group;
  partGroups: Map<string, THREE.Group>;
  meshes: Array<{
    partId: string;
    partName: string;
    role: CadPartNode['role'];
    defaultMaterialId: string;
    mesh: THREE.Mesh;
    wireframe: THREE.LineSegments;
    stepColor?: [number, number, number];
    normCenter: THREE.Vector3;
    normSize: THREE.Vector3;
  }>;
  rfHotspots: CustomCadRfHotspot[];
  powerHotspots: CustomCadPowerHotspot[];
  flowAxis: 'x' | 'z';
  activeFlowDir: '+x' | '-x' | '+z' | '-z';
  clippingPlanes: THREE.Plane[];
  normBounds: { min: THREE.Vector3; max: THREE.Vector3 };
  streamlinesGroup: THREE.Group;
  streamParticles: THREE.InstancedMesh;
  streamCurves: THREE.CatmullRomCurve3[];
  streamPhaseOffsets: Float32Array;
  gridHelper: THREE.GridHelper;
  minY: number;
  dispose: () => void;
}

export function evaluateCustomCadFieldsAt(
  x: number,
  y: number,
  z: number,
  customHandles: CustomCadSceneHandles,
  bc: BoundaryConditions,
  materialK = 167
): { tempC: number; eDb: number } {
  const kScale = Math.pow(167 / Math.max(10, materialK), 0.16);
  const flowCooling = Math.max(0.45, 1.35 - Math.min(0.85, bc.airflowCfm / 22));
  const freqFactor = (bc.rfCenterFreqGhz || 2.45) / 2.45;
  const flowDir = bc.airflowDirection || customHandles.activeFlowDir || '+z';

  let peakRf = 0;
  let peakThermal = 0;

  for (const hs of customHandles.rfHotspots) {
    const dx = x - hs.center.x;
    const dy = y - hs.center.y;
    const dz = z - hs.center.z;
    const r = Math.max(6, hs.radius);
    const dist2 = (dx * dx + dz * dz) / (r * r) + (dy * dy) / Math.max(36, r * r * 0.4);
    const envelope = Math.exp(-dist2 * 1.15);
    const standing = 0.58 + 0.42 * Math.cos((dx / r) * Math.PI * freqFactor) * Math.cos((dz / r) * Math.PI * freqFactor);
    const rfVal = envelope * standing;
    if (rfVal > peakRf) peakRf = rfVal;

    const wakeCoord =
      flowDir === '+x' ? dx : flowDir === '-x' ? -dx : flowDir === '-z' ? -dz : dz;
    const wakeShift = Math.max(0, wakeCoord) * 0.012;
    const thermDist2 = (dx * dx + dz * dz) / (r * r * 5.5) + (dy * dy) / 280;
    const thVal = Math.exp(-thermDist2) * (1 + Math.min(0.25, wakeShift));
    if (thVal > peakThermal) peakThermal = thVal;
  }

  let explicitPowerTemp = 0;
  for (const phs of customHandles.powerHotspots) {
    const dx = x - phs.center.x;
    const dy = y - phs.center.y;
    const dz = z - phs.center.z;
    const r = Math.max(8, phs.radius);
    const wakeCoord =
      flowDir === '+x' ? dx : flowDir === '-x' ? -dx : flowDir === '-z' ? -dz : dz;
    const wakeStretch = wakeCoord > 0 ? 1.55 : 1.0;
    const dist2 = (dx * dx + dz * dz) / (r * r * 3.5 * wakeStretch) + (dy * dy) / 220;
    const th = Math.exp(-dist2) * (phs.powerWatts / 15.0);
    if (th > explicitPowerTemp) explicitPowerTemp = th;
  }

  if (customHandles.rfHotspots.length === 0 && customHandles.powerHotspots.length === 0) {
    const r2 = x * x + z * z + y * y * 1.5;
    peakThermal = Math.exp(-r2 / 2400);
    peakRf = Math.exp(-r2 / 2600) * (0.5 + 0.5 * Math.cos(x * 0.09 * freqFactor));
  }

  const powerScale =
    customHandles.powerHotspots.length > 0
      ? Math.max(explicitPowerTemp, peakThermal * (bc.heatDissipationW / 24.0))
      : peakThermal * (bc.heatDissipationW / 15.0);
  const tempC = bc.inletTempC + 49.0 * flowCooling * kScale * Math.min(1.6, powerScale);
  const powerBoost = (bc.rfInputPowerDbm - 20) * 0.35;
  const eDb = -30 + Math.max(0, Math.min(1, peakRf)) * 30 + powerBoost;
  return { tempC, eDb };
}

export function buildCustomCadGroupFromTessellated(
  payload: TessellatedCadPayload,
  parts: CadPartNode[],
  clippingPlanes: THREE.Plane[]
): CustomCadSceneHandles {
  const root = new THREE.Group();
  root.name = payload.fileName;

  const assemblyGroup = new THREE.Group();
  root.add(assemblyGroup);

  const partGroups = new Map<string, THREE.Group>();
  const rawEntries: Array<{
    partId: string;
    partName: string;
    role: CadPartNode['role'];
    defaultMaterialId: string;
    mesh: THREE.Mesh;
    wireframe: THREE.LineSegments;
    stepColor?: [number, number, number];
  }> = [];
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  for (let idx = 0; idx < payload.meshes.length; idx++) {
    const mData = payload.meshes[idx];
    if (!mData.positions || mData.positions.length < 9) continue;

    const matchedPart = parts[idx] || parts.find((p) => p.id === mData.partId || p.name === mData.name);
    const partId = matchedPart?.id || mData.partId;
    const partName = matchedPart?.name || mData.name;
    const role = matchedPart?.role || 'custom';
    const defaultMaterialId = matchedPart?.materialId || 'mat-copper';

    const partGroup = new THREE.Group();
    partGroup.name = partName;

    const geo = track(new THREE.BufferGeometry());
    const posArr = new Float32Array(mData.positions);
    geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));

    if (mData.indices && mData.indices.length > 0) {
      geo.setIndex(mData.indices);
    }

    if (mData.normals && mData.normals.length === mData.positions.length) {
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(mData.normals), 3));
    } else {
      geo.computeVertexNormals();
    }

    const vCount = posArr.length / 3;
    const colors = new Float32Array(vCount * 3);
    colors.fill(0.75);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = track(
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        metalness: role === 'pcb' ? 0.16 : 0.65,
        roughness: role === 'pcb' ? 0.52 : 0.28,
        side: THREE.DoubleSide,
        clippingPlanes,
        clipShadows: true,
      })
    );

    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.partName = partName;
    mesh.userData.partId = partId;
    partGroup.add(mesh);

    const edgesGeo = track(new THREE.EdgesGeometry(geo, 24));
    const wireMat = track(
      new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.34,
        clippingPlanes,
      })
    );
    const wireframe = new THREE.LineSegments(edgesGeo, wireMat);
    wireframe.visible = false;
    partGroup.add(wireframe);

    partGroups.set(partId, partGroup);
    assemblyGroup.add(partGroup);
    rawEntries.push({
      partId,
      partName,
      role,
      defaultMaterialId,
      mesh,
      wireframe,
      stepColor: mData.color,
    });
  }

  // Auto-normalize assembly scale & center into ~185mm CAD viewport space
  const box = new THREE.Box3().setFromObject(assemblyGroup);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = 185 / maxDim;
  assemblyGroup.scale.setScalar(scale);
  assemblyGroup.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
  assemblyGroup.updateMatrixWorld(true);

  const normBox = new THREE.Box3().setFromObject(assemblyGroup);
  const normSizeTotal = new THREE.Vector3();
  normBox.getSize(normSizeTotal);
  const minY = Number.isFinite(normBox.min.y) ? normBox.min.y : -24;

  // Extract per-part normalized centers & RF patch hotspots directly from CAD meshes
  const meshes: CustomCadSceneHandles['meshes'] = [];
  const rfHotspots: CustomCadRfHotspot[] = [];

  for (const entry of rawEntries) {
    const pBox = new THREE.Box3().setFromObject(entry.mesh);
    const normCenter = new THREE.Vector3();
    const normSize = new THREE.Vector3();
    pBox.getCenter(normCenter);
    pBox.getSize(normSize);
    meshes.push({ ...entry, normCenter, normSize });

    if (entry.role === 'rf_antenna') {
      const patchSpan = Math.max(8, Math.min(28, Math.max(normSize.x, normSize.z) * 0.72));
      rfHotspots.push({ center: normCenter.clone(), radius: patchSpan });
    }
  }

  // If CAD has only 1 combined mesh or no explicitly tagged rf_antenna parts, place hotspots on its primary surface
  if (rfHotspots.length === 0) {
    const primary = meshes[0];
    if (primary) {
      const spanX = normSizeTotal.x;
      const spanZ = normSizeTotal.z;
      const yTop = normBox.max.y - normSizeTotal.y * 0.15;
      const count = 4;
      for (let i = 0; i < count; i++) {
        const t = (i / (count - 1) - 0.5) * 0.65;
        rfHotspots.push({
          center: new THREE.Vector3(
            spanX >= spanZ ? t * spanX : 0,
            yTop,
            spanZ > spanX ? t * spanZ : 0
          ),
          radius: Math.max(12, Math.min(spanX, spanZ) * 0.28),
        });
      }
    }
  }

  // Build CAD-fitted aerodynamic streamlines over the uploaded geometry's actual bounding box
  const flowAxis: 'x' | 'z' = normSizeTotal.x >= normSizeTotal.z ? 'z' : 'x';
  const activeFlowDir: '+x' | '-x' | '+z' | '-z' = flowAxis === 'z' ? '+z' : '+x';
  const streamlinesGroup = new THREE.Group();
  streamlinesGroup.name = 'Custom_CAD_Streamlines';
  const streamCurves: THREE.CatmullRomCurve3[] = [];

  const particlesPerCurve = 2;
  const laneCount = 10;
  const totalParticles = laneCount * particlesPerCurve;
  const coneGeo = track(new THREE.ConeGeometry(1.35, 4.2, 8));
  const coneMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff, clippingPlanes }));
  const streamParticles = new THREE.InstancedMesh(coneGeo, coneMat, totalParticles);
  streamParticles.frustumCulled = false;
  const streamPhaseOffsets = new Float32Array(totalParticles);
  for (let p = 0; p < totalParticles; p++) {
    streamPhaseOffsets[p] = (p % particlesPerCurve) / particlesPerCurve + ((p * 0.17) % 0.35);
  }
  root.add(streamlinesGroup);

  const gridHelper = new THREE.GridHelper(220, 22, 0x38bdf8, 0x263244);
  gridHelper.position.y = minY - 1;
  gridHelper.visible = false;
  root.add(gridHelper);

  const handlesOut: CustomCadSceneHandles = {
    root,
    partGroups,
    meshes,
    rfHotspots,
    powerHotspots: [],
    flowAxis,
    activeFlowDir,
    clippingPlanes,
    normBounds: { min: normBox.min.clone(), max: normBox.max.clone() },
    streamlinesGroup,
    streamParticles,
    streamCurves,
    streamPhaseOffsets,
    gridHelper,
    minY,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };

  rebuildCustomCadStreamlines(handlesOut, activeFlowDir);
  return handlesOut;
}

export function rebuildCustomCadStreamlines(
  customHandles: CustomCadSceneHandles,
  flowDir: '+x' | '-x' | '+z' | '-z'
) {
  customHandles.activeFlowDir = flowDir;
  customHandles.flowAxis = flowDir === '+x' || flowDir === '-x' ? 'x' : 'z';

  // Dispose old tube meshes/geometries cleanly
  const toRemove: THREE.Object3D[] = [];
  customHandles.streamlinesGroup.children.forEach((ch) => {
    if (ch !== customHandles.streamParticles) {
      toRemove.push(ch);
    }
  });
  toRemove.forEach((ch) => {
    customHandles.streamlinesGroup.remove(ch);
    const m = ch as THREE.Mesh;
    m.geometry?.dispose();
    if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
    else m.material?.dispose();
  });
  customHandles.streamCurves.length = 0;

  const { min: minB, max: maxB } = customHandles.normBounds;
  const spanX = Math.max(20, maxB.x - minB.x);
  const spanZ = Math.max(20, maxB.z - minB.z);
  const topY = maxB.y;
  const laneCount = 10;

  for (let i = 0; i < laneCount; i++) {
    const frac = laneCount > 1 ? i / (laneCount - 1) - 0.5 : 0;
    const alt = topY + 4 + (i % 2) * 5.0;
    let pts: THREE.Vector3[];

    if (flowDir === '+z' || flowDir === '-z') {
      const laneX = frac * spanX * 0.88;
      const zStart = flowDir === '+z' ? minB.z - 32 : maxB.z + 32;
      const zEnd = flowDir === '+z' ? maxB.z + 36 : minB.z - 36;
      const dirSign = flowDir === '+z' ? 1 : -1;
      pts = [
        new THREE.Vector3(laneX, alt + 2, zStart),
        new THREE.Vector3(laneX, alt + 3.5, zStart + dirSign * (spanZ * 0.35)),
        new THREE.Vector3(laneX, alt + 4.5, (minB.z + maxB.z) * 0.5),
        new THREE.Vector3(laneX, alt + 3.5, zEnd - dirSign * (spanZ * 0.35)),
        new THREE.Vector3(laneX, alt + 2, zEnd),
      ];
    } else {
      const laneZ = frac * spanZ * 0.88;
      const xStart = flowDir === '+x' ? minB.x - 32 : maxB.x + 32;
      const xEnd = flowDir === '+x' ? maxB.x + 36 : minB.x - 36;
      const dirSign = flowDir === '+x' ? 1 : -1;
      pts = [
        new THREE.Vector3(xStart, alt + 2, laneZ),
        new THREE.Vector3(xStart + dirSign * (spanX * 0.35), alt + 3.5, laneZ),
        new THREE.Vector3((minB.x + maxB.x) * 0.5, alt + 4.5, laneZ),
        new THREE.Vector3(xEnd - dirSign * (spanX * 0.35), alt + 3.5, laneZ),
        new THREE.Vector3(xEnd, alt + 2, laneZ),
      ];
    }

    const curve = new THREE.CatmullRomCurve3(pts);
    customHandles.streamCurves.push(curve);

    const tubeGeo = new THREE.TubeGeometry(curve, 44, 0.58, 6, false);
    const tubePos = tubeGeo.attributes.position;
    const tubeColors = new Float32Array(tubePos.count * 3);
    for (let v = 0; v < tubePos.count; v++) {
      const px = tubePos.getX(v);
      const pz = tubePos.getZ(v);
      let prox = 0;
      for (const hs of customHandles.rfHotspots) {
        const d2 = ((px - hs.center.x) ** 2 + (pz - hs.center.z) ** 2) / Math.max(120, hs.radius * hs.radius * 4);
        prox = Math.max(prox, Math.exp(-d2));
      }
      sampleJetColor(0.08 + prox * 0.78, _tmpColor);
      tubeColors[v * 3] = _tmpColor.r;
      tubeColors[v * 3 + 1] = _tmpColor.g;
      tubeColors[v * 3 + 2] = _tmpColor.b;
    }
    tubeGeo.setAttribute('color', new THREE.BufferAttribute(tubeColors, 3));

    const tubeMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      clippingPlanes: customHandles.clippingPlanes,
    });
    customHandles.streamlinesGroup.add(new THREE.Mesh(tubeGeo, tubeMat));
  }

  if (!customHandles.streamParticles.parent) {
    customHandles.streamlinesGroup.add(customHandles.streamParticles);
  }
}

export function animateCustomCadFlow(
  customHandles: CustomCadSceneHandles,
  elapsed: number,
  bc: BoundaryConditions
) {
  if (!customHandles.streamlinesGroup.visible) return;
  const speed = 0.22 + (bc.airflowCfm / 12.5) * 0.28;
  const total = customHandles.streamPhaseOffsets.length;
  const pPerCurve = 2;

  for (let i = 0; i < total; i++) {
    const curve = customHandles.streamCurves[Math.floor(i / pPerCurve)];
    if (!curve) continue;
    const u = (customHandles.streamPhaseOffsets[i] + elapsed * speed) % 1;
    const pos = curve.getPointAt(u);
    const tangent = curve.getTangentAt(u);
    _tmpQuat.setFromUnitVectors(_upVec, tangent);
    _tmpMat.compose(pos, _tmpQuat, _tmpScale);
    customHandles.streamParticles.setMatrixAt(i, _tmpMat);

    const { tempC } = evaluateCustomCadFieldsAt(pos.x, pos.y, pos.z, customHandles, bc);
    const tNorm = Math.max(0.05, Math.min(0.95, (tempC - bc.inletTempC) / 48));
    sampleJetColor(tNorm, _tmpColor);
    customHandles.streamParticles.setColorAt(i, _tmpColor);
  }
  customHandles.streamParticles.instanceMatrix.needsUpdate = true;
  if (customHandles.streamParticles.instanceColor) {
    customHandles.streamParticles.instanceColor.needsUpdate = true;
  }
}

export function updateCustomCadVisuals(
  customHandles: CustomCadSceneHandles,
  parts: CadPartNode[],
  materials: MaterialRecord[],
  bc: BoundaryConditions,
  viz: VisualizationSettings
) {
  const anyIsolated = parts.some((p) => p.isolated);
  const tSpan = Math.max(1, viz.tempMaxC - viz.tempMinC);
  const rfSpan = Math.max(1, viz.rfMaxDb - viz.rfMinDb);
  const baseCol = new THREE.Color();

  // Sync dynamic role/powerWatts hotspots & airflow direction
  const nextRfHotspots: CustomCadRfHotspot[] = [];
  const nextPowerHotspots: CustomCadPowerHotspot[] = [];
  for (const item of customHandles.meshes) {
    const part = parts.find((p) => p.id === item.partId || p.name === item.partName);
    const activeRole = part?.role || item.role;
    item.role = activeRole;
    if (activeRole === 'rf_antenna') {
      const patchSpan = Math.max(8, Math.min(28, Math.max(item.normSize.x, item.normSize.z) * 0.72));
      nextRfHotspots.push({ center: item.normCenter.clone(), radius: patchSpan });
    }
    if (part && (typeof part.powerWatts === 'number' && part.powerWatts > 0 || activeRole === 'heat_source')) {
      const rSpan = Math.max(10, Math.min(35, Math.max(item.normSize.x, item.normSize.z) * 0.65));
      nextPowerHotspots.push({
        center: item.normCenter.clone(),
        radius: rSpan,
        powerWatts: part.powerWatts && part.powerWatts > 0 ? part.powerWatts : bc.heatDissipationW,
      });
    }
  }
  if (nextRfHotspots.length > 0) {
    customHandles.rfHotspots = nextRfHotspots;
  }
  customHandles.powerHotspots = nextPowerHotspots;

  const targetDir = bc.airflowDirection || customHandles.activeFlowDir || '+z';
  if (customHandles.activeFlowDir !== targetDir) {
    rebuildCustomCadStreamlines(customHandles, targetDir);
  }

  for (const item of customHandles.meshes) {
    const part = parts.find((p) => p.id === item.partId || p.name === item.partName);
    const grp = customHandles.partGroups.get(item.partId);
    if (grp && part) {
      grp.visible = anyIsolated ? part.isolated : part.visible;
    }

    const matRecord = materials.find((m) => m.id === part?.materialId);
    const userChangedMaterial = Boolean(part && part.materialId !== item.defaultMaterialId);
    if (item.stepColor && item.stepColor.length === 3 && !userChangedMaterial) {
      baseCol.setRGB(item.stepColor[0], item.stepColor[1], item.stepColor[2]);
    } else {
      baseCol.set(matRecord?.colorHex || '#8B949E');
    }

    item.wireframe.visible = viz.meshWireframe;

    const geo = item.mesh.geometry;
    const posAttr = geo.attributes.position;
    const colAttr = geo.attributes.color;
    item.mesh.updateWorldMatrix(true, false);

    const matK = matRecord?.thermalConductivity ?? 167;

    for (let i = 0; i < posAttr.count; i++) {
      _tmpVec.fromBufferAttribute(posAttr, i).applyMatrix4(item.mesh.matrixWorld);
      const { tempC, eDb } = evaluateCustomCadFieldsAt(
        _tmpVec.x,
        _tmpVec.y,
        _tmpVec.z,
        customHandles,
        bc,
        matK
      );
      const dbNorm = Math.max(0, Math.min(1, (eDb - viz.rfMinDb) / rfSpan));
      const tNorm = Math.max(0, Math.min(1, (tempC - viz.tempMinC) / tSpan));

      if (item.role === 'rf_antenna') {
        if (viz.rfField) {
          sampleJetColor(Math.min(1, dbNorm * 1.15), _tmpColor);
          _tmpColor.lerpColors(baseCol, _tmpColor, 0.85);
        } else if (viz.surfaceTemp) {
          sampleJetColor(tNorm, _tmpColor);
          _tmpColor.lerpColors(baseCol, _tmpColor, 0.72);
        } else {
          _tmpColor.copy(baseCol);
        }
      } else if (item.role === 'pcb') {
        if (viz.rfField && dbNorm > 0.18) {
          sampleJetColor(dbNorm, _tmpColor);
          _tmpColor.lerpColors(baseCol, _tmpColor, Math.min(0.82, dbNorm * 0.9));
        } else if (viz.surfaceTemp) {
          sampleJetColor(tNorm, _tmpColor);
          _tmpColor.lerpColors(baseCol, _tmpColor, Math.min(0.75, 0.2 + tNorm * 0.65));
        } else {
          _tmpColor.copy(baseCol);
        }
      } else {
        // Connectors / mechanical brackets preserve metallic STEP look with subtle thermal tint
        if (viz.surfaceTemp) {
          sampleJetColor(tNorm, _tmpColor);
          _tmpColor.lerpColors(baseCol, _tmpColor, 0.22);
        } else {
          _tmpColor.copy(baseCol);
        }
      }

      colAttr.setXYZ(i, _tmpColor.r, _tmpColor.g, _tmpColor.b);
    }
    colAttr.needsUpdate = true;
  }

  customHandles.streamlinesGroup.visible = viz.streamlines && bc.airflowCfm > 0.3;
  customHandles.gridHelper.visible = viz.meshWireframe;
}
