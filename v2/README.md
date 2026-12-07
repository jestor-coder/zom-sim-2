# Zombie Sim v2 — Layer 1 (World)

Version: `v2.L1.0`

Layer 1 builds a data-driven, real-scale 3D town in vanilla Three.js (`0.170.0`) ES modules with no bundler or external frameworks.

## Running

Serve the repository root over HTTP or open on GitHub Pages at `/v2/` (JSON data loads via `fetch()`).

```bash
python3 -m http.server 8000
# Game:  http://localhost:8000/v2/
# Check: http://localhost:8000/v2/check.html
```

## URL Parameters

- `?day=<n>` — starting day (default `1`)
- `?hour=<0..23>` — starting hour (default `8`)
- `?seed=<n>` — world RNG seed
- `?debug=1` — enable debug mode

## Credits

- **Kenney.nl** — CC0 1.0
- **Quaternius** — CC0 1.0
