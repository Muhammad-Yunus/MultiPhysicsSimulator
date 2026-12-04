import * as THREE from 'three';

/**
 * Scientific Jet/Turbo continuous colormap matching the reference CAD/CFD legend:
 * t=0.0 -> Deep Blue (#0018FF)
 * t=0.25 -> Cyan (#00D4FF)
 * t=0.5 -> Green (#10F040)
 * t=0.75 -> Yellow (#FFE600)
 * t=1.0 -> Red (#FF1A00)
 */
export function sampleJetColor(t: number, target = new THREE.Color()): THREE.Color {
  const x = Math.max(0, Math.min(1, t));
  let r = 0;
  let g = 0;
  let b = 0;

  if (x < 0.25) {
    const u = x / 0.25;
    r = 0;
    g = u * 0.85;
    b = 1.0;
  } else if (x < 0.5) {
    const u = (x - 0.25) / 0.25;
    r = 0;
    g = 0.85 + u * 0.15;
    b = 1.0 - u * 0.9;
  } else if (x < 0.75) {
    const u = (x - 0.5) / 0.25;
    r = u;
    g = 1.0 - u * 0.12;
    b = 0.1 * (1 - u);
  } else {
    const u = (x - 0.75) / 0.25;
    r = 1.0;
    g = 0.88 * (1 - u);
    b = 0;
  }

  target.setRGB(r, g, b);
  return target;
}

export function evaluateCustomFieldExpression(
  expr: string,
  vars: {
    T_local: number;
    T_amb: number;
    P_total: number;
    V_mag: number;
    E_db: number;
    S11_db: number;
  }
): number {
  const clean = expr.trim();
  if (!clean || clean === 'T_local') return vars.T_local;
  try {
    const fn = new Function(
      'T_local',
      'T_amb',
      'P_total',
      'V_mag',
      'E_db',
      'S11_db',
      'abs',
      'sqrt',
      'pow',
      'log10',
      `return Number(${clean});`
    );
    const val = fn(
      vars.T_local,
      vars.T_amb,
      vars.P_total,
      vars.V_mag,
      vars.E_db,
      vars.S11_db,
      Math.abs,
      Math.sqrt,
      Math.pow,
      Math.log10
    );
    return Number.isFinite(val) ? val : vars.T_local;
  } catch {
    return vars.T_local;
  }
}
