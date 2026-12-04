"""Build the Settle mark's wave from a simulated damped mass-spring system.

The wave is the impulse response of an underdamped oscillator:

    m x'' + c x' + k x = 0,   x(0) = 0,   x'(0) = v0

A mass at rest on its spring is struck once, rings, and settles back to rest.
The ODE is integrated numerically (RK4), then time maps to the horizontal axis
and displacement to the vertical axis of the 100 x 100 mark.

The SVG path is a chain of cubic Beziers built straight from the simulation:
each node is a simulated (t, x) state, and each handle points along the
simulated velocity at that node (cubic Hermite form), so the curve's slope is
the spring's real velocity everywhere, not just at the nodes.

Run from the repo root:

    python branding/settle_wave.py

It rewrites branding/muffle-mark.svg, branding/muffle-mark-small.svg,
branding/muffle-lockup.svg, icons/icon.svg and icons/icon-{16,32,48,128}.png.
Needs numpy and Pillow.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent

# ---------------------------------------------------------------- physics ---
MASS = 1.0                    # kg
NATURAL_FREQ_HZ = 1.0         # undamped natural frequency f_n
DAMPING_RATIO = 0.18          # zeta: < 1 is underdamped (it rings, then settles)
STIFFNESS = MASS * (2 * math.pi * NATURAL_FREQ_HZ) ** 2      # k = m w_n^2
DAMPING = 2 * DAMPING_RATIO * math.sqrt(STIFFNESS * MASS)    # c = 2 zeta sqrt(k m)
IMPULSE_VELOCITY = 1.0        # v0, m/s; overall size is normalised away below

# ----------------------------------------------------------------- layout ---
# All in the mark's 100 x 100 units (SVG y points down).
X_START, X_END = 14.5, 87.0   # where the line starts (t = 0) and ends
BASELINE_Y = 54.9             # rest position of the mass
FIRST_PEAK_HEIGHT = 19.0      # height of the first (largest) bend above rest
HALF_PERIOD = 14.0            # width of one bend: half a damped period
NODES_PER_HALF_PERIOD = 4     # Bezier nodes per bend (fit error is printed)

TILE_COLOR = "#3D7A68"        # Moss; dark mode #5BA18C; Hush #4A6FA5
WAVE_COLOR = "#FFFFFF"
STROKE = 7.0


# ---------------------------------------------------------------- simulate ---
def _accel(x: float, v: float) -> float:
    return -(DAMPING * v + STIFFNESS * x) / MASS


def simulate(t_end: float, steps: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Integrate the spring with classic RK4. Returns t, position, velocity."""
    dt = t_end / steps
    t = np.linspace(0.0, t_end, steps + 1)
    x = np.zeros(steps + 1)
    v = np.zeros(steps + 1)
    v[0] = IMPULSE_VELOCITY
    for i in range(steps):
        xi, vi = x[i], v[i]
        k1x, k1v = vi, _accel(xi, vi)
        k2x, k2v = vi + 0.5 * dt * k1v, _accel(xi + 0.5 * dt * k1x, vi + 0.5 * dt * k1v)
        k3x, k3v = vi + 0.5 * dt * k2v, _accel(xi + 0.5 * dt * k2x, vi + 0.5 * dt * k2v)
        k4x, k4v = vi + dt * k3v, _accel(xi + dt * k3x, vi + dt * k3v)
        x[i + 1] = xi + dt / 6 * (k1x + 2 * k2x + 2 * k3x + k4x)
        v[i + 1] = vi + dt / 6 * (k1v + 2 * k2v + 2 * k3v + k4v)
    return t, x, v


def analytic(t: np.ndarray) -> np.ndarray:
    """Closed-form impulse response, used only to check the integrator."""
    wn = 2 * math.pi * NATURAL_FREQ_HZ
    wd = wn * math.sqrt(1 - DAMPING_RATIO**2)
    return IMPULSE_VELOCITY / wd * np.exp(-DAMPING_RATIO * wn * t) * np.sin(wd * t)


@dataclass
class Wave:
    nodes: np.ndarray      # (n, 2) Bezier nodes in mark units
    tangents: np.ndarray   # (n, 2) d(point)/dt at each node, mark units per second
    dt_node: float         # seconds between nodes
    dense: np.ndarray      # (m, 2) the full simulated curve in mark units

    def path_d(self, decimals: int = 2) -> str:
        f = lambda v: f"{v:.{decimals}f}".rstrip("0").rstrip(".")
        p = self.nodes
        h = self.dt_node / 3
        parts = [f"M{f(p[0, 0])} {f(p[0, 1])}"]
        for i in range(len(p) - 1):
            c1 = p[i] + h * self.tangents[i]
            c2 = p[i + 1] - h * self.tangents[i + 1]
            parts.append(
                f"C{f(c1[0])} {f(c1[1])}, {f(c2[0])} {f(c2[1])}, {f(p[i + 1, 0])} {f(p[i + 1, 1])}"
            )
        return "\n           ".join(parts)

    def bezier_points(self, per_seg: int = 40) -> np.ndarray:
        p, h = self.nodes, self.dt_node / 3
        s = np.linspace(0, 1, per_seg, endpoint=False)[:, None]
        out = []
        for i in range(len(p) - 1):
            b0, b3 = p[i], p[i + 1]
            b1, b2 = b0 + h * self.tangents[i], b3 - h * self.tangents[i + 1]
            out.append((1 - s) ** 3 * b0 + 3 * (1 - s) ** 2 * s * b1 + 3 * (1 - s) * s**2 * b2 + s**3 * b3)
        out.append(p[-1:])
        return np.vstack(out)


def build_wave() -> Wave:
    wn = 2 * math.pi * NATURAL_FREQ_HZ
    wd = wn * math.sqrt(1 - DAMPING_RATIO**2)
    half_period_s = math.pi / wd
    x_per_s = HALF_PERIOD / half_period_s
    t_end = (X_END - X_START) / x_per_s

    n_seg = math.ceil(t_end / half_period_s * NODES_PER_HALF_PERIOD)
    sub = 64                                     # RK4 steps between Bezier nodes
    t, x, v = simulate(t_end, n_seg * sub)

    err = np.max(np.abs(x - analytic(t))) / np.max(np.abs(x))
    assert err < 1e-6, f"RK4 drifted from the closed form: {err:.2e}"

    y_per_m = FIRST_PEAK_HEIGHT / np.max(x)      # first peak lands exactly 19 up
    to_mark = lambda tt, xx: np.column_stack([X_START + x_per_s * tt, BASELINE_Y - y_per_m * xx])
    dense = to_mark(t, x)
    idx = np.arange(0, len(t), sub)
    nodes = dense[idx]
    tangents = np.column_stack([np.full(len(idx), x_per_s), -y_per_m * v[idx]])
    return Wave(nodes, tangents, t_end / n_seg, dense)


def report(w: Wave) -> None:
    zeta = DAMPING_RATIO
    ratio = math.exp(-math.pi * zeta / math.sqrt(1 - zeta**2))
    # Bezier fit error: distance from each simulated point to the Bezier polyline
    bez = w.bezier_points(200)
    fit = _dist_to_polyline(w.dense[::8], bez).max()
    print(f"m={MASS} kg  k={STIFFNESS:.3f} N/m  c={DAMPING:.4f} N*s/m  zeta={zeta}")
    print(f"each bend is {ratio:.3f}x the one before (log decrement {-math.log(ratio):.3f})")
    print(f"peak/dip heights: " + ", ".join(f"{FIRST_PEAK_HEIGHT * ratio**i:.2f}" for i in range(6)))
    print(f"{len(w.nodes) - 1} Bezier segments, max fit error {fit:.4f} units")


# ------------------------------------------------------------------- svg ---
def mark_svg(d: str, width: int, title: str, comment: str = "", stroke: float = STROKE, transform: str = "") -> str:
    tf = f'\n        transform="{transform}"' if transform else ""
    cm = f"  <!--\n{comment}\n  -->\n" if comment else ""
    t = f"  <title>{title}</title>\n" if title else ""
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="{width}" height="{width}">
{t}{cm}  <rect id="tile" x="0" y="0" width="100" height="100" rx="13" fill="{TILE_COLOR}"/>
  <path id="wave"{tf}
        d="{d}"
        fill="none" stroke="{WAVE_COLOR}" stroke-width="{stroke:g}"
        stroke-linecap="round" stroke-linejoin="round"/>
</svg>
"""


MARK_COMMENT = f"""    How the wave is built
    - Generated by branding/settle_wave.py. Do not hand-edit the path: change the
      constants in that script and re-run it.
    - The line is the impulse response of a damped mass-spring system,
      m x'' + c x' + k x = 0, struck once at rest: it starts on the rest line,
      rings, and settles. The ODE is integrated with RK4.
    - Damping ratio zeta = {DAMPING_RATIO}: every bend is
      {math.exp(-math.pi * DAMPING_RATIO / math.sqrt(1 - DAMPING_RATIO**2)):.3f}x the height of the one before.
      All bends are the same width ({HALF_PERIOD:g} units, half a damped period).
    - Each Bezier node is a simulated state; each handle points along the
      simulated velocity there, so the slope of the line is the spring's velocity.

    Colors
    - Tile: fill on #tile (Moss {TILE_COLOR}; dark mode #5BA18C; Hush #4A6FA5).
    - Wave: stroke on #wave. Hushed version: d="M{X_START:g} {BASELINE_Y:g} L{X_END:g} {BASELINE_Y:g}"."""

# Small sizes: scale the wave up about its centre and thicken the stroke so the
# bends stay open. (scale, stroke) per pixel size; 48 px and up use the plain mark.
SMALL = {16: (1.12, 7.59), 32: (1.05, 7.5)}


def wave_center(w: Wave) -> tuple[float, float]:
    lo, hi = w.dense.min(axis=0), w.dense.max(axis=0)
    return (lo + hi) / 2


def write_svgs(w: Wave) -> None:
    d = w.path_d()
    cx, cy = wave_center(w)
    s16, st16 = SMALL[16]
    small_tf = f"translate({cx:.2f} {cy:.2f}) scale({s16}) translate({-cx:.2f} {-cy:.2f})"

    (ROOT / "branding/muffle-mark.svg").write_text(
        mark_svg(d, 512, "Muffle — Settle mark", MARK_COMMENT), encoding="utf-8")
    (ROOT / "branding/muffle-mark-small.svg").write_text(
        mark_svg(d, 16, "Muffle — Settle mark, 16 px version",
                 "    Same wave as muffle-mark.svg (generated by branding/settle_wave.py).\n"
                 f"    Tuned for 16 px: the wave is scaled up {round((s16 - 1) * 100)}% about its centre and the\n"
                 f"    stroke is {st16} (vs {STROKE:g}) so the bends stay open. icon-32.png uses a\n"
                 f"    {round((SMALL[32][0] - 1) * 100)}% scale-up and a {SMALL[32][1]} stroke; 48 px and up use the plain mark.",
                 stroke=st16, transform=small_tf), encoding="utf-8")
    (ROOT / "icons/icon.svg").write_text(mark_svg(d, 32, ""), encoding="utf-8")

    lockup = ROOT / "branding/muffle-lockup.svg"
    text = lockup.read_text(encoding="utf-8")
    start = text.index('d="', text.index('<path id="wave"')) + 3
    end = text.index('"', start)
    lockup.write_text(text[:start] + d + text[end:], encoding="utf-8")


# ------------------------------------------------------------------- png ---
def _dist_to_polyline(pts: np.ndarray, line: np.ndarray, chunk: int = 4096) -> np.ndarray:
    a, b = line[:-1], line[1:]
    ab = b - a
    ab2 = np.maximum((ab**2).sum(1), 1e-12)
    out = np.empty(len(pts))
    for i in range(0, len(pts), chunk):
        p = pts[i:i + chunk, None, :]
        u = np.clip(((p - a) * ab).sum(2) / ab2, 0, 1)
        out[i:i + chunk] = np.sqrt((((a + u[..., None] * ab) - p) ** 2).sum(2)).min(1)
    return out


def _hex(c: str) -> np.ndarray:
    return np.array([int(c[i:i + 2], 16) for i in (1, 3, 5)], float)


def render_png(w: Wave, size: int, scale: float = 1.0, stroke: float = STROKE, ss: int = 8) -> Image.Image:
    """Rasterise the mark: supersampled coverage of the tile and of the stroke."""
    line = w.bezier_points(24)          # render exactly what the SVG path draws
    c = wave_center(w)
    line = (line - c) * scale + c

    n = size * ss
    g = (np.arange(n) + 0.5) / n * 100
    px, py = np.meshgrid(g, g)
    pts = np.column_stack([px.ravel(), py.ravel()])

    # rounded-rect tile, radius 13
    r = 13.0
    q = np.abs(pts - 50) - (50 - r)
    tile = (np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - r) <= 0

    # only test pixels near the wave for the stroke
    lo, hi = line.min(0) - stroke, line.max(0) + stroke
    near = np.all((pts >= lo) & (pts <= hi), axis=1)
    wave = np.zeros(len(pts), bool)
    wave[near] = _dist_to_polyline(pts[near], line) <= stroke / 2
    wave &= tile

    cov = lambda m: m.reshape(size, ss, size, ss).mean((1, 3))
    a_tile, a_wave = cov(tile), cov(wave)
    rgb = (_hex(TILE_COLOR) * (a_tile - a_wave)[..., None] + _hex(WAVE_COLOR) * a_wave[..., None])
    rgb = rgb / np.maximum(a_tile, 1e-9)[..., None]
    img = np.dstack([rgb, a_tile * 255]).round().clip(0, 255).astype(np.uint8)
    return Image.fromarray(img, "RGBA")


def write_pngs(w: Wave) -> None:
    for size in (16, 32, 48, 128):
        scale, stroke = SMALL.get(size, (1.0, STROKE))
        render_png(w, size, scale, stroke).save(ROOT / f"icons/icon-{size}.png", optimize=True)


if __name__ == "__main__":
    wave = build_wave()
    report(wave)
    write_svgs(wave)
    write_pngs(wave)
    print("wrote branding/*.svg, icons/icon.svg, icons/icon-{16,32,48,128}.png")
