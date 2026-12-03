# Batch 88 — Drawings and map notes under the tokens

1. Copy (replace):
       client\src\MapNotesLayer.tsx   -> D:\vtt\client\src\MapNotesLayer.tsx
2. Patch Game.tsx (from D:\vtt):
       node apply_batch88.cjs client\src\Game.tsx
3. Restart the client. No server change.

## What changes
- Drawings (shapes) are drawn under the tokens: a token on a drawing can be clicked, dragged and selected.
  Click the drawing where no token covers it to select the drawing (GM).
- Map note symbols are under the tokens too. An open note's text stays above the tokens so it can be read
  (it never blocks clicks).
- Unchanged: area effects (fire, psychic...) and rulers still show above the tokens; they never block clicks.
