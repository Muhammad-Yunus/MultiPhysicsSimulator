import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type {
  BoundaryConditions,
  CadPartNode,
  MaterialRecord,
  MeshSettings,
  ProbeReading,
  SimulationRunRecord,
  TessellatedCadPayload,
  VisualizationSettings,
} from '../../shared/types.ts';
import {
  animateAssemblyFlow,
  animateCustomCadFlow,
  buildCustomCadGroupFromTessellated,
  buildPanelThermalRfAssembly,
  computeRfDbAt,
  computeThermalTempAt,
  evaluateCustomCadFieldsAt,
  updateAssemblyPhysicsVisuals,
  updateCustomCadVisuals,
  type AssemblySceneHandles,
  type CustomCadSceneHandles,
} from '../engine/cadBuilder.ts';
import { evaluateCustomFieldExpression } from '../engine/colormap.ts';

interface Viewport3DProps {
  parts: CadPartNode[];
  materials: MaterialRecord[];
  boundaryConditions: BoundaryConditions;
  meshSettings: MeshSettings;
  visualization: VisualizationSettings;
  latestRun?: SimulationRunRecord;
  tessellatedCad?: TessellatedCadPayload | null;
  customCadGroup?: THREE.Group | null;
  selectedPartId?: string | null;
  onSelectPart: (partName: string) => void;
  onUpdateVisualization: (patch: Partial<VisualizationSettings>) => void;
  resetCameraSignal: number;
  exportScreenshotSignal: number;
}

type CameraPreset = 'iso' | 'top' | 'front' | 'right';

export const Viewport3D: React.FC<Viewport3DProps> = ({
  parts,
  materials,
  boundaryConditions,
  meshSettings,
  visualization,
  latestRun,
  tessellatedCad,
  customCadGroup,
  onSelectPart,
  onUpdateVisualization,
  resetCameraSignal,
  exportScreenshotSignal,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const handlesRef = useRef<AssemblySceneHandles | null>(null);
  const customCadHandlesRef = useRef<CustomCadSceneHandles | null>(null);
  const customGroupRef = useRef<THREE.Group | null>(null);
  const shadowPlaneRef = useRef<THREE.Mesh | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const clipPlaneRef = useRef<THREE.Plane>(new THREE.Plane(new THREE.Vector3(0, 0, -1), 150));

  const targetCamPosRef = useRef<THREE.Vector3 | null>(null);
  const targetLookAtRef = useRef<THREE.Vector3 | null>(null);

  const propsRef = useRef({
    parts,
    materials,
    boundaryConditions,
    meshSettings,
    visualization,
    latestRun,
    onSelectPart,
  });
  propsRef.current = {
    parts,
    materials,
    boundaryConditions,
    meshSettings,
    visualization,
    latestRun,
    onSelectPart,
  };

  const [probe, setProbe] = useState<ProbeReading | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const animateCameraPreset = (preset: CameraPreset) => {
    const camPos = new THREE.Vector3();
    if (preset === 'top') camPos.set(0, 290, 8);
    else if (preset === 'front') camPos.set(0, 35, 295);
    else if (preset === 'right') camPos.set(295, 45, 0);
    else camPos.set(215, 175, 225);

    targetCamPosRef.current = camPos;
    targetLookAtRef.current = new THREE.Vector3(0, 0, 0);
  };

  // Initialize Three.js WebGL2 Renderer Once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probeCanvas = document.createElement('canvas');
        const gl = probeCanvas.getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.localClippingEnabled = true;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 480;
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(34, width / height, 1, 2200);
    camera.position.set(215, 175, 225);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.minDistance = 90;
    controls.maxDistance = 680;
    controls.maxPolarAngle = Math.PI * 0.85;
    controls.target.set(0, 0, 0);
    controlsRef.current = controls;

    controls.addEventListener('start', () => {
      targetCamPosRef.current = null;
      targetLookAtRef.current = null;
    });

    // Studio 3-point lighting rig
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.75);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.85);
    keyLight.position.set(160, 260, 140);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -150;
    keyLight.shadow.camera.right = 150;
    keyLight.shadow.camera.top = 150;
    keyLight.shadow.camera.bottom = -150;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.7);
    rimLight.position.set(-180, 110, -160);
    scene.add(rimLight);

    // Subtle ground contact shadow disc
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(360, 320),
      new THREE.ShadowMaterial({ opacity: 0.35 })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -24.5;
    shadowPlane.receiveShadow = true;
    shadowPlaneRef.current = shadowPlane;
    scene.add(shadowPlane);

    const handles = buildPanelThermalRfAssembly([clipPlaneRef.current]);
    handlesRef.current = handles;
    scene.add(handles.root);

    updateAssemblyPhysicsVisuals(
      handles,
      propsRef.current.parts,
      propsRef.current.materials,
      propsRef.current.boundaryConditions,
      propsRef.current.meshSettings,
      propsRef.current.visualization
    );

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Raycasting for live 3D Point Probe & Part selection
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let lastProbeAt = 0;

    const handlePointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastProbeAt < 50) return;
      lastProbeAt = now;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const targets: THREE.Object3D[] = [];
      if (customCadHandlesRef.current) {
        customCadHandlesRef.current.partGroups.forEach((g) => {
          if (g.visible) targets.push(g);
        });
      } else if (customGroupRef.current) {
        targets.push(customGroupRef.current);
      } else {
        handles.partGroups.forEach((g) => {
          if (g.visible) targets.push(g);
        });
      }

      const hits = raycaster.intersectObjects(targets, true);
      if (hits.length > 0) {
        const hit = hits[0];
        const pt = hit.point;
        const { boundaryConditions: bc, latestRun: run, visualization: viz, materials: mats, parts: pts } =
          propsRef.current;
        const partName = hit.object.userData.partName || 'Assembly';
        const matchedPart = pts.find((p) => p.name === partName || p.id === hit.object.userData.partId);
        const hsPart = pts.find((p) => p.role === 'heatsink');
        const probeK =
          mats.find((m) => m.id === (matchedPart?.materialId || hsPart?.materialId))
            ?.thermalConductivity ?? 167;

        let tempC: number;
        let eDb: number;
        if (customCadHandlesRef.current) {
          const res = evaluateCustomCadFieldsAt(
            pt.x,
            pt.y,
            pt.z,
            customCadHandlesRef.current,
            bc,
            probeK
          );
          tempC = res.tempC;
          eDb = res.eDb;
        } else {
          tempC = computeThermalTempAt(pt.x, pt.y, pt.z, bc, probeK);
          eDb = computeRfDbAt(pt.x, pt.z, bc);
        }
        const eVm = Math.pow(10, (eDb + 30) / 20) * 1.4;
        const velMs = Math.max(
          0.12,
          (bc.airflowCfm / 12.5) * 3.85 * Math.exp(-Math.hypot(pt.x + 12, pt.z) / 95)
        );
        const pPa = Math.max(0, 22 * (bc.airflowCfm / 12.5) * (1 - (pt.z + 100) / 220));

        const customVal =
          viz.customExpression && viz.customExpression !== 'T_local'
            ? evaluateCustomFieldExpression(viz.customExpression, {
                T_local: tempC,
                T_amb: bc.ambientTempC,
                P_total: bc.heatDissipationW,
                V_mag: velMs,
                E_db: eDb,
                S11_db: run?.summary.minS11Db ?? -36,
              })
            : undefined;

        setProbe({
          xMm: Number(pt.x.toFixed(1)),
          yMm: Number(pt.y.toFixed(1)),
          zMm: Number(pt.z.toFixed(1)),
          partName,
          tempC: Number(tempC.toFixed(1)),
          velocityMs: Number(velMs.toFixed(2)),
          pressurePa: Number(pPa.toFixed(1)),
          eFieldDb: Number(eDb.toFixed(1)),
          eFieldVm: Number(eVm.toFixed(1)),
          customExprValue: customVal !== undefined ? Number(customVal.toFixed(2)) : undefined,
        });
      } else {
        setProbe(null);
      }
    };

    const handleClick = (e: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const targets: THREE.Object3D[] = [];
      if (customCadHandlesRef.current) {
        customCadHandlesRef.current.partGroups.forEach((g) => {
          if (g.visible) targets.push(g);
        });
      } else if (customGroupRef.current) {
        targets.push(customGroupRef.current);
      } else {
        handles.partGroups.forEach((g) => {
          if (g.visible) targets.push(g);
        });
      }
      const hits = raycaster.intersectObjects(targets, true);
      if (hits.length > 0 && hits[0].object.userData.partName) {
        propsRef.current.onSelectPart(String(hits[0].object.userData.partName));
      }
    };

    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('click', handleClick);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, entry.contentRect.width);
        const h = Math.max(100, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    // Animation loop (paced via afterDraw on software WebGL)
    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const delta = Math.min(0.05, clock.getDelta());
      const elapsed = clock.getElapsedTime();

      if (targetCamPosRef.current && targetLookAtRef.current) {
        const dampLambda = 7.5;
        camera.position.x = THREE.MathUtils.damp(
          camera.position.x,
          targetCamPosRef.current.x,
          dampLambda,
          delta
        );
        camera.position.y = THREE.MathUtils.damp(
          camera.position.y,
          targetCamPosRef.current.y,
          dampLambda,
          delta
        );
        camera.position.z = THREE.MathUtils.damp(
          camera.position.z,
          targetCamPosRef.current.z,
          dampLambda,
          delta
        );
        controls.target.lerp(targetLookAtRef.current, 1 - Math.exp(-dampLambda * delta));
        if (camera.position.distanceTo(targetCamPosRef.current) < 0.6) {
          targetCamPosRef.current = null;
          targetLookAtRef.current = null;
        }
      }

      controls.update();
      if (customCadHandlesRef.current) {
        animateCustomCadFlow(
          customCadHandlesRef.current,
          elapsed,
          propsRef.current.boundaryConditions
        );
      } else {
        animateAssemblyFlow(
          handles,
          elapsed,
          delta,
          propsRef.current.boundaryConditions.airflowCfm,
          propsRef.current.boundaryConditions
        );
      }
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('click', handleClick);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      customCadHandlesRef.current?.dispose();
      handles.dispose();
      renderer.dispose();
    };
  }, []);

  // Sync material, BC, mesh, and visualization overlays reactively without remounting WebGL
  useEffect(() => {
    const handles = handlesRef.current;
    if (!handles) return;

    if (customCadHandlesRef.current) {
      updateCustomCadVisuals(
        customCadHandlesRef.current,
        parts,
        materials,
        boundaryConditions,
        visualization
      );
      handles.streamlinesGroup.visible = false;
      handles.meshWireframeGroup.visible = false;
    } else if (customGroupRef.current) {
      handles.streamlinesGroup.visible = false;
      handles.meshWireframeGroup.visible = false;
    } else {
      updateAssemblyPhysicsVisuals(
        handles,
        parts,
        materials,
        boundaryConditions,
        meshSettings,
        visualization
      );
    }

    // Update section cut plane
    if (visualization.sectionCut) {
      const zCut = visualization.sectionCutPos * 100;
      clipPlaneRef.current.constant = zCut;
      handles.sectionPlaneHelper.visible = true;
      handles.sectionPlaneHelper.position.set(0, 0, zCut);
    } else {
      clipPlaneRef.current.constant = 500;
      handles.sectionPlaneHelper.visible = false;
    }
  }, [parts, materials, boundaryConditions, meshSettings, visualization]);

  // Swap/overlay user-uploaded custom CAD mesh (STEP/IGES/STL/OBJ tessellated or GLB)
  useEffect(() => {
    const scene = sceneRef.current;
    const handles = handlesRef.current;
    if (!scene || !handles) return;

    if (customCadHandlesRef.current) {
      scene.remove(customCadHandlesRef.current.root);
      customCadHandlesRef.current.dispose();
      customCadHandlesRef.current = null;
    }
    if (customGroupRef.current) {
      scene.remove(customGroupRef.current);
      customGroupRef.current = null;
    }

    const hasTessellated = Boolean(tessellatedCad && tessellatedCad.meshes.length > 0);
    if (hasTessellated && tessellatedCad) {
      const customHandles = buildCustomCadGroupFromTessellated(
        tessellatedCad,
        propsRef.current.parts,
        [clipPlaneRef.current]
      );
      customCadHandlesRef.current = customHandles;
      scene.add(customHandles.root);
      updateCustomCadVisuals(
        customHandles,
        propsRef.current.parts,
        propsRef.current.materials,
        propsRef.current.boundaryConditions,
        propsRef.current.visualization
      );
      handles.partGroups.forEach((g) => {
        g.visible = false;
      });
      handles.streamlinesGroup.visible = false;
      handles.meshWireframeGroup.visible = false;
      if (shadowPlaneRef.current) {
        shadowPlaneRef.current.position.y = customHandles.minY - 1.5;
      }
      animateCameraPreset('iso');
    } else if (customCadGroup) {
      customGroupRef.current = customCadGroup;
      scene.add(customCadGroup);
      handles.partGroups.forEach((g) => {
        g.visible = false;
      });
      handles.streamlinesGroup.visible = false;
      handles.meshWireframeGroup.visible = false;
      if (shadowPlaneRef.current) {
        shadowPlaneRef.current.position.y = -24.5;
      }
      animateCameraPreset('iso');
    } else {
      if (shadowPlaneRef.current) {
        shadowPlaneRef.current.position.y = -24.5;
      }
      updateAssemblyPhysicsVisuals(
        handles,
        propsRef.current.parts,
        propsRef.current.materials,
        propsRef.current.boundaryConditions,
        propsRef.current.meshSettings,
        propsRef.current.visualization
      );
    }
  }, [tessellatedCad, customCadGroup]);

  useEffect(() => {
    if (resetCameraSignal > 0) {
      animateCameraPreset('iso');
    }
  }, [resetCameraSignal]);

  useEffect(() => {
    if (exportScreenshotSignal > 0 && rendererRef.current && sceneRef.current && cameraRef.current) {
      rendererRef.current.render(sceneRef.current, cameraRef.current);
      const dataUrl = rendererRef.current.domElement.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `MultiPhysicsSimulator_Viewport_${Date.now()}.png`;
      link.href = dataUrl;
      link.click();
    }
  }, [exportScreenshotSignal]);

  const tempTicks = [
    visualization.tempMaxC,
    visualization.tempMinC + (visualization.tempMaxC - visualization.tempMinC) * 0.85,
    visualization.tempMinC + (visualization.tempMaxC - visualization.tempMinC) * 0.7,
    visualization.tempMinC + (visualization.tempMaxC - visualization.tempMinC) * 0.55,
    visualization.tempMinC + (visualization.tempMaxC - visualization.tempMinC) * 0.4,
    visualization.tempMinC + (visualization.tempMaxC - visualization.tempMinC) * 0.25,
    visualization.tempMinC + (visualization.tempMaxC - visualization.tempMinC) * 0.12,
    visualization.tempMinC,
  ];

  const rfTicks = [
    visualization.rfMaxDb,
    Math.round(visualization.rfMinDb + (visualization.rfMaxDb - visualization.rfMinDb) * 0.85),
    Math.round(visualization.rfMinDb + (visualization.rfMaxDb - visualization.rfMinDb) * 0.7),
    Math.round(visualization.rfMinDb + (visualization.rfMaxDb - visualization.rfMinDb) * 0.52),
    Math.round(visualization.rfMinDb + (visualization.rfMaxDb - visualization.rfMinDb) * 0.36),
    Math.round(visualization.rfMinDb + (visualization.rfMaxDb - visualization.rfMinDb) * 0.2),
    Math.round(visualization.rfMinDb + (visualization.rfMaxDb - visualization.rfMinDb) * 0.08),
    visualization.rfMinDb,
  ];

  return (
    <div className="relative w-full h-full viewport-radial-bg overflow-hidden">
      {/* Isolated WebGL Mount */}
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#111418]/90 text-xs text-[#8B949E]">
          WebGL context paused — restoring GPU buffers...
        </div>
      )}

      {/* Top-Right Interactive 3D ViewCube (X / Y / Z) */}
      <div className="absolute top-4 right-5 z-10 flex flex-col items-center select-none">
        <div className="relative w-16 h-16">
          <svg
            viewBox="0 0 100 100"
            className="w-full h-full drop-shadow-sm"
            aria-label="3D ViewCube Camera Presets"
          >
            {/* Axis triad */}
            <line x1="50" y1="30" x2="50" y2="8" stroke="#38BDF8" strokeWidth="2.5" />
            <text x="50" y="6" textAnchor="middle" fill="#38BDF8" fontSize="10" fontWeight="600">
              Z
            </text>
            <line x1="25" y1="68" x2="8" y2="80" stroke="#F87171" strokeWidth="2.5" />
            <text x="5" y="88" textAnchor="middle" fill="#F87171" fontSize="10" fontWeight="600">
              X
            </text>
            <line x1="75" y1="68" x2="92" y2="80" stroke="#34D399" strokeWidth="2.5" />
            <text x="95" y="88" textAnchor="middle" fill="#34D399" fontSize="10" fontWeight="600">
              Y
            </text>

            {/* Top face -> Top View */}
            <polygon
              points="50,22 76,36 50,50 24,36"
              fill="#F3F4F6"
              stroke="#6B7280"
              strokeWidth="1.2"
              className="cursor-pointer hover:fill-[#BAE6FD] transition-colors"
              onClick={() => animateCameraPreset('top')}
            />
            <text
              x="50"
              y="39"
              textAnchor="middle"
              fill="#1F2937"
              fontSize="11"
              fontWeight="600"
              className="pointer-events-none"
            >
              Z
            </text>

            {/* Left-Front face -> Front View */}
            <polygon
              points="24,36 50,50 50,80 24,66"
              fill="#D1D5DB"
              stroke="#6B7280"
              strokeWidth="1.2"
              className="cursor-pointer hover:fill-[#BAE6FD] transition-colors"
              onClick={() => animateCameraPreset('front')}
            />
            <text
              x="37"
              y="62"
              textAnchor="middle"
              fill="#1F2937"
              fontSize="11"
              fontWeight="600"
              className="pointer-events-none"
            >
              X
            </text>

            {/* Right face -> Right View */}
            <polygon
              points="50,50 76,36 76,66 50,80"
              fill="#9CA3AF"
              stroke="#6B7280"
              strokeWidth="1.2"
              className="cursor-pointer hover:fill-[#BAE6FD] transition-colors"
              onClick={() => animateCameraPreset('right')}
            />
            <text
              x="63"
              y="62"
              textAnchor="middle"
              fill="#111827"
              fontSize="11"
              fontWeight="600"
              className="pointer-events-none"
            >
              Y
            </text>
          </svg>
        </div>
        <button
          type="button"
          onClick={() => animateCameraPreset('iso')}
          className="mt-0.5 text-[10px] font-medium text-[#8B949E] hover:text-[#38BDF8] transition-colors"
          title="Reset to Isometric View"
        >
          Iso
        </button>
      </div>

      {/* Live Point-Probe Readout (Top-Left unobtrusive bar when hovering geometry) */}
      {probe && (
        <div className="absolute top-3 left-3 z-10 pointer-events-none bg-[#161B22]/90 border border-[#2D333B] rounded px-2.5 py-1.5 text-[11px] font-mono-tabular text-[#E6EDF3] flex items-center gap-3">
          <span className="text-[#38BDF8] font-medium">{probe.partName}</span>
          <span className="text-[#8B949E]">
            ({probe.xMm}, {probe.yMm}, {probe.zMm}) mm
          </span>
          <span>T: {probe.tempC.toFixed(1)} °C</span>
          <span>|v|: {probe.velocityMs.toFixed(2)} m/s</span>
          <span>E: {probe.eFieldDb.toFixed(1)} dB</span>
          {probe.customExprValue !== undefined && (
            <span className="text-[#10B981]">
              Expr: {probe.customExprValue}
            </span>
          )}
        </div>
      )}

      {/* Section Cut Interactive Slider (shown only when Section Cut enabled) */}
      {visualization.sectionCut && (
        <div className="absolute bottom-3 left-3 z-10 bg-[#161B22]/95 border border-[#2D333B] rounded px-3 py-2 flex items-center gap-2.5 text-xs">
          <span className="text-[#8B949E] whitespace-nowrap">Section Z</span>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.02}
            value={visualization.sectionCutPos}
            onChange={(e) =>
              onUpdateVisualization({ sectionCutPos: parseFloat(e.target.value) })
            }
            className="w-28 accent-[#0EA5E9]"
          />
          <span className="font-mono-tabular text-[11px] text-[#E6EDF3] w-12 text-right">
            {Math.round(visualization.sectionCutPos * 100)} mm
          </span>
        </div>
      )}

      {/* Bottom-Right Dual Vertical Color Bars (Temp °C and RF Field dB) */}
      <div className="absolute bottom-3 right-4 z-10 flex items-end gap-4 select-none">
        {/* Temperature (°C) Legend */}
        <div className="flex flex-col items-center">
          <span className="text-[11px] text-[#E6EDF3] font-medium mb-1 whitespace-nowrap">
            Temp (°C)
          </span>
          <div className="flex items-stretch gap-1.5">
            <div className="flex flex-col justify-between items-end text-[10px] font-mono-tabular text-[#C9D1D9] leading-none py-0.5">
              <input
                type="number"
                aria-label="Max Temperature Scale"
                value={visualization.tempMaxC}
                onChange={(e) =>
                  onUpdateVisualization({
                    tempMaxC: Math.max(
                      visualization.tempMinC + 5,
                      Number(e.target.value) || 82
                    ),
                  })
                }
                className="w-9 bg-transparent text-right text-[10px] font-mono-tabular text-[#E6EDF3] border-b border-transparent hover:border-[#38BDF8] focus:border-[#0EA5E9] focus:outline-none"
              />
              {tempTicks.slice(1, -1).map((v, idx) => (
                <span key={idx}>{v.toFixed(1)}</span>
              ))}
              <input
                type="number"
                aria-label="Min Temperature Scale"
                value={visualization.tempMinC}
                onChange={(e) =>
                  onUpdateVisualization({
                    tempMinC: Math.min(
                      visualization.tempMaxC - 5,
                      Number(e.target.value) || 28
                    ),
                  })
                }
                className="w-9 bg-transparent text-right text-[10px] font-mono-tabular text-[#E6EDF3] border-b border-transparent hover:border-[#38BDF8] focus:border-[#0EA5E9] focus:outline-none"
              />
            </div>
            <div
              className="w-3 h-36 rounded-[2px] border border-[#2D333B]"
              style={{
                background:
                  'linear-gradient(to bottom, #FF1A00 0%, #FFE600 25%, #10F040 50%, #00D4FF 75%, #0018FF 100%)',
              }}
            />
          </div>
        </div>

        {/* RF Field (dB) Legend */}
        <div className="flex flex-col items-center">
          <span className="text-[11px] text-[#E6EDF3] font-medium mb-1 whitespace-nowrap">
            RF Field (dB)
          </span>
          <div className="flex items-stretch gap-1.5">
            <div className="flex flex-col justify-between items-end text-[10px] font-mono-tabular text-[#C9D1D9] leading-none py-0.5">
              <input
                type="number"
                aria-label="Max RF dB Scale"
                value={visualization.rfMaxDb}
                onChange={(e) =>
                  onUpdateVisualization({
                    rfMaxDb: Math.max(
                      visualization.rfMinDb + 5,
                      Number(e.target.value) || 0
                    ),
                  })
                }
                className="w-8 bg-transparent text-right text-[10px] font-mono-tabular text-[#E6EDF3] border-b border-transparent hover:border-[#38BDF8] focus:border-[#0EA5E9] focus:outline-none"
              />
              {rfTicks.slice(1, -1).map((v, idx) => (
                <span key={idx}>{v}</span>
              ))}
              <input
                type="number"
                aria-label="Min RF dB Scale"
                value={visualization.rfMinDb}
                onChange={(e) =>
                  onUpdateVisualization({
                    rfMinDb: Math.min(
                      visualization.rfMaxDb - 5,
                      Number(e.target.value) || -30
                    ),
                  })
                }
                className="w-8 bg-transparent text-right text-[10px] font-mono-tabular text-[#E6EDF3] border-b border-transparent hover:border-[#38BDF8] focus:border-[#0EA5E9] focus:outline-none"
              />
            </div>
            <div
              className="w-3 h-36 rounded-[2px] border border-[#2D333B]"
              style={{
                background:
                  'linear-gradient(to bottom, #FF1A00 0%, #FFE600 25%, #10F040 50%, #00D4FF 75%, #0018FF 100%)',
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
