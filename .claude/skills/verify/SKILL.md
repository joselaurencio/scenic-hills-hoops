---
name: verify
description: Check a change in this repo actually works before calling it done
---

Try to break the change, don't just confirm it.

## Steps

1. `npm install` if needed, then `npm run build` and read the warnings: a fallback is not a fresh build.
2. `python3 -m http.server 8000 -d public`, then open it in a browser, click through the changed feature, check the console for errors and a phone-width layout.
3. check one team's numbers in `public/data/` against the source.

## Report

- what you ran and what it printed
- what you could not test: the `api/` functions and blob storage
