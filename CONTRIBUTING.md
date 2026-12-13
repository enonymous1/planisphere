# Contributing

Issues and pull requests are welcome.

```powershell
npm ci
npm run dev
```

Before opening a PR, run the same gates CI runs (each is one line,
PowerShell-safe):

```powershell
npm run typecheck
npm test
npm run build
npm run check:bundle
```

Notes:

- The architecture boundary is deliberate: React owns shell/UI state,
  `GlobeEngine` owns the Canvas and continuous view. Keep per-frame
  work out of React.
- Data files under `public/data/` are generated/committed artifacts.
  Regenerate the density dataset with `npm run data:build`; it fails
  on unmatched country rows rather than dropping them silently.
- Raising a bundle budget in `scripts/check-bundle.mjs` should be a
  deliberate, explained change.
