# The Settle mark

The wave in Muffle's logo isn't drawn by hand. It's the motion of a mass on a spring that gets struck once and then settles, which is what Muffle does to a busy page.

## The physics

A mass $m$ on a spring of stiffness $k$, slowed by a damper $c$:

$$
m\ddot{x} + c\dot{x} + kx = 0
$$

The mass starts at rest and gets one sharp tap, so it starts on the rest line and moves upward:

$$
x(0) = 0, \qquad \dot{x}(0) = v_0
$$

In standard form, with natural frequency $\omega_n$ and damping ratio $\zeta$:

$$
\ddot{x} + 2\zeta\omega_n\dot{x} + \omega_n^2 x = 0,
\qquad
\omega_n = \sqrt{\frac{k}{m}},
\qquad
\zeta = \frac{c}{2\sqrt{km}}
$$

With $\zeta < 1$ the system is underdamped: it rings before it settles. Its solution is a sine wave inside an exponential envelope:

$$
x(t) = \frac{v_0}{\omega_d}\, e^{-\zeta\omega_n t} \sin(\omega_d t),
\qquad
\omega_d = \omega_n\sqrt{1-\zeta^2}
$$

Two things in the logo come straight from this equation:

- **Every bend is the same width.** Peaks and dips are spaced exactly half a damped period apart, $\pi/\omega_d$.
- **Every bend shrinks by the same factor.** The ratio from one bend to the next is fixed:

$$
\frac{|x_{n+1}|}{|x_n|} = e^{-\pi\zeta/\sqrt{1-\zeta^2}}
$$

## The numbers

| | |
|---|---|
| Mass $m$ | 1 kg |
| Stiffness $k$ | $4\pi^2 \approx 39.48$ N/m ($f_n$ = 1 Hz) |
| Damping $c$ | $\approx 2.262$ N·s/m |
| Damping ratio $\zeta$ | 0.18 |
| Ratio from one bend to the next | $\approx 0.563$ |
| Bend heights (logo units) | 19.0, 10.7, 6.0, 3.4, 1.9, … |

## From simulation to SVG

[`settle_wave.py`](settle_wave.py) doesn't just plot the formula above. It integrates the ODE numerically with RK4 and checks the result against the closed form, failing if they differ by more than one part in a million.

Time runs left to right across the 100 × 100 tile, and displacement becomes height. The first peak is scaled to 19 units above the rest line, and each bend is 14 units wide.

The path is a chain of cubic Béziers. Each node is a simulated state $(t, x)$, and each handle points along the simulated velocity $\dot{x}$ at that node. The slope of the line is therefore the spring's actual speed, not a curve fitted to it afterwards. The path stays within 0.015 units of the simulated motion.

To change the logo, edit the constants at the top of the script, then regenerate every SVG and PNG icon:

```sh
python branding/settle_wave.py
```

A lower $\zeta$ rings longer. A higher $\zeta$ settles sooner. At $\zeta = 1$ it's critically damped: no ring at all, just a single bump, which would be a much less interesting logo.
